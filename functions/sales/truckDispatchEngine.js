/**
 * Server-Side Truck Dispatch & Return Two-Party Handshake Engine (Sub-Phase 3C)
 * - Atomic dispatch confirmation + sales_orders gate locking + dispatch_documents superseding
 * - Server-enforced Separation of Duties for Return Warehouse <-> Accounting handshake
 * - Admin finalization (admin_settle_both, admin_writeoff, admin_reopen) strictly gated to isGeneralAdmin
 * - Atomic DD-XXXXX & RET-XXXXX sequential counters (`system_config/*`) + immutable registry & audit_logs
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import {
  allocateFifoLots,
  buildAvailableLotsByCol,
  computeAllExistingStockWeightedCost,
  computePalletDeltaMap,
  computeTripSkuWeightedCost,
  resolveBestSameSkuCostPerLarge,
  roundMoney,
  roundQty,
} from "./palletCogsHelpers.js";
import { buildReturnWriteOffJournalEntry } from "./salesAccountingHelpers.js";
import { syncOrderDeliveryGlCore } from "./salesAccountingEngine.js";
import { assertBalancedJournalEntryServer } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";
import { sendFcmPushToUsers } from "../system/pushNotificationEngine.js";

function formatSeqDocNumber(prefix, seq, padLen = 5) {
  const n = Math.max(1, Math.floor(Number(seq) || 0));
  return `${prefix}${String(n).padStart(padLen, "0")}`;
}

function buildTripSkuCostEntry(col, weightedCostPerLarge, totalPalletCost) {
  return {
    colKey: col.colKey,
    productId: col.productId || "",
    productCode: col.productCode || "",
    optionSuffix: col.optionSuffix || "A",
    optionCode: col.optionCode || "",
    packagingRatio: Number(col.packagingRatio || 1),
    totalDispatchedQty: Number(col.totalDispatchedQty || 0),
    weightedCostPerLarge,
    totalPalletCost,
  };
}

function mergeAllocationsList(existingAllocs = [], extraAllocs = []) {
  const byId = new Map();
  const order = [];
  const push = (alloc) => {
    if (!alloc?.palletId) return;
    const qty = roundQty(Math.max(0, Number(alloc.pickedQtyLarge || 0)));
    if (qty <= 0) return;
    const pid = String(alloc.palletId);
    if (!byId.has(pid)) {
      byId.set(pid, { ...alloc, pickedQtyLarge: qty, totalCost: roundMoney(qty * Number(alloc.costPerLarge || 0)) });
      order.push(pid);
    } else {
      const prev = byId.get(pid);
      const nextQty = roundQty(prev.pickedQtyLarge + qty);
      const unitCost = Number(prev.costPerLarge || 0) > 0 ? Number(prev.costPerLarge) : Number(alloc.costPerLarge || 0);
      byId.set(pid, {
        ...prev,
        pickedQtyLarge: nextQty,
        costPerLarge: unitCost,
        totalCost: roundMoney(nextQty * unitCost),
      });
    }
  };
  (Array.isArray(existingAllocs) ? existingAllocs : []).forEach(push);
  (Array.isArray(extraAllocs) ? extraAllocs : []).forEach(push);
  return order.map((pid) => byId.get(pid));
}

function partitionPalletDeltas(palletDeltaMap = {}) {
  const all = Object.values(palletDeltaMap).filter((d) => Math.abs(d.deltaQtyLarge) > 0.0001);
  return {
    floorDeltas: all.filter((d) => !d.palletId.startsWith("OB-") && !d.palletId.startsWith("ST::")),
    obDeltas: all.filter((d) => d.palletId.startsWith("OB-")),
    stDeltas: all.filter((d) => d.palletId.startsWith("ST::")),
  };
}

function resolveStocktakeLineEffectiveCap(stData = {}, optCode = "") {
  const lines = Array.isArray(stData?.lines) ? stData.lines : [];
  const normCode = String(optCode || "").trim();
  let matched = lines.find((l) => {
    const lCode = String(l?.optionCode || `${l?.skuCode || ""}-${l?.optionSuffix || "A"}`).trim();
    return lCode === normCode;
  });
  if (!matched && /-ANY$/i.test(normCode)) {
    const baseSku = normCode.replace(/-ANY$/i, "").trim().toUpperCase();
    matched = lines.find((l) => {
      const lSku = String(l?.skuCode || "").trim().toUpperCase();
      const lCode = String(l?.optionCode || "").trim().toUpperCase();
      return (lSku && lSku === baseSku) || (lCode && lCode.startsWith(`${baseSku}-`));
    });
  }
  if (!matched) return 0;
  const ratio = Math.max(1, Number(matched.packagingRatio || 1));
  const varLarge =
    matched.varianceLarge !== undefined &&
    matched.varianceLarge !== null &&
    Number.isFinite(Number(matched.varianceLarge))
      ? roundQty(Number(matched.varianceLarge))
      : roundQty((Number(matched.varianceSmall) || 0) / ratio);
  if (varLarge <= 0) return 0;
  const hasActual =
    matched.actualLargeQty !== undefined &&
    matched.actualLargeQty !== null &&
    Number.isFinite(Number(matched.actualLargeQty));
  return hasActual
    ? Math.max(0, roundQty(Math.min(varLarge, Number(matched.actualLargeQty))))
    : varLarge;
}

function applyStockDeltasInTx({
  tx,
  db,
  floorDeltas,
  floorSnapsById,
  obDeltas,
  obProdSnapsById,
  stDeltas = [],
  stSnapsById = {},
  tripId,
  nowIso,
}) {
  floorDeltas.forEach((d) => {
    const entry = floorSnapsById[d.palletId];
    if (!entry || !entry.snap.exists) {
      throw new HttpsError("not-found", `Selected pallet ${d.palletId} does not exist.`);
    }
    const pData = entry.snap.data() || {};
    const qtyLarge = Number(pData.qtyLarge || 0);
    const prevDisp = Number(pData.dispatchedQtyLarge || 0);
    const prevRet = Number(pData.returnedQtyLarge || 0);
    const currRem =
      pData.remainingQtyLarge !== undefined
        ? Number(pData.remainingQtyLarge)
        : roundQty(Math.max(0, qtyLarge - prevDisp + prevRet));
    if (d.deltaQtyLarge > 0 && d.deltaQtyLarge - currRem > 0.001) {
      throw new HttpsError(
        "failed-precondition",
        `Insufficient stock on pallet ${d.palletId}: remaining ${currRem}, requested delta ${d.deltaQtyLarge}.`
      );
    }
  });

  const updatedObTrackingByProdId = {};
  obDeltas.forEach((d) => {
    const prodKey = String(d.productId || d.productCode || "").trim();
    const entry = obProdSnapsById[prodKey];
    if (!entry || !entry.snap.exists) return;
    const pData = entry.snap.data() || {};
    const optCode =
      d.optionCode && !/-ANY$/i.test(String(d.optionCode).trim())
        ? String(d.optionCode).trim()
        : d.palletId.replace(/^OB-/, "");
    const prevTrackingAll =
      updatedObTrackingByProdId[prodKey] || { ...(pData.openingLotTracking || {}) };
    const matchedOpt = (Array.isArray(pData.packagingOptions)
      ? pData.packagingOptions
      : []
    ).find(
      (o) => String(o.optionCode || `${pData.code || prodKey}-${o.suffix || "A"}`) === optCode
    );
    const obQtyLarge =
      Number(matchedOpt?.openingQtyLarge || 0) > 0
        ? Number(matchedOpt.openingQtyLarge)
        : Number(matchedOpt?.openingQtySmall || 0) > 0
        ? roundQty(Number(matchedOpt.openingQtySmall) / Math.max(1, Number(matchedOpt?.packagingRatio || pData.packagingRatio || 1)))
        : 0;
    const prevTr = prevTrackingAll[optCode] || {};
    const prevDisp = Number(prevTr.dispatchedQtyLarge || 0);
    const prevRet = Number(prevTr.returnedQtyLarge || 0);
    const currRem =
      prevTr.remainingQtyLarge !== undefined
        ? Number(prevTr.remainingQtyLarge)
        : roundQty(Math.max(0, obQtyLarge - prevDisp + prevRet));
    if (d.deltaQtyLarge > 0 && d.deltaQtyLarge - currRem > 0.001) {
      throw new HttpsError(
        "failed-precondition",
        `Insufficient Opening Stock on ${d.palletId}: remaining ${currRem}, requested delta ${d.deltaQtyLarge}.`
      );
    }
    prevTrackingAll[optCode] = {
      dispatchedQtyLarge: roundQty(Math.max(0, prevDisp + d.deltaQtyLarge)),
      returnedQtyLarge: roundQty(prevRet),
      remainingQtyLarge: roundQty(Math.max(0, currRem - d.deltaQtyLarge)),
      lastDispatchedAt: nowIso,
    };
    updatedObTrackingByProdId[prodKey] = prevTrackingAll;
  });

  const updatedStTrackingByStId = {};
  stDeltas.forEach((d) => {
    const parts = String(d.palletId || "").split("::");
    const stId = String(d.stocktakeId || parts[1] || "").trim();
    const optCode = String(
      parts[2] && !/-ANY$/i.test(parts[2]) ? parts[2] : d.optionCode || parts[2] || ""
    ).trim();
    const entry = stSnapsById[stId];
    if (!entry || !entry.snap.exists) {
      throw new HttpsError("not-found", `Selected stocktake lot ${d.palletId} does not exist.`);
    }
    const stData = entry.snap.data() || {};
    const prevTrackingAll =
      updatedStTrackingByStId[stId] || { ...(stData.stocktakeLotTracking || {}) };
    const prevTr = prevTrackingAll[optCode] || {};
    const prevDisp = Number(prevTr.dispatchedQtyLarge || 0);
    const prevRet = Number(prevTr.returnedQtyLarge || 0);
    const lineCap = resolveStocktakeLineEffectiveCap(stData, optCode);
    const currRem =
      prevTr.remainingQtyLarge !== undefined
        ? Number(prevTr.remainingQtyLarge)
        : roundQty(Math.max(0, lineCap - prevDisp + prevRet));
    if (d.deltaQtyLarge > 0 && d.deltaQtyLarge - currRem > 0.001) {
      throw new HttpsError(
        "failed-precondition",
        `Insufficient Stocktake Balance on ${stId} (${optCode}): remaining ${currRem}, requested delta ${d.deltaQtyLarge}.`
      );
    }
    prevTrackingAll[optCode] = {
      dispatchedQtyLarge: roundQty(Math.max(0, prevDisp + d.deltaQtyLarge)),
      returnedQtyLarge: roundQty(prevRet),
      remainingQtyLarge: roundQty(Math.max(0, currRem - d.deltaQtyLarge)),
      lastDispatchedAt: nowIso,
    };
    updatedStTrackingByStId[stId] = prevTrackingAll;
  });

  // Perform writes only after all validations pass
  floorDeltas.forEach((d) => {
    const entry = floorSnapsById[d.palletId];
    const pData = entry.snap.data() || {};
    const qtyLarge = Number(pData.qtyLarge || 0);
    const prevDisp = Number(pData.dispatchedQtyLarge || 0);
    const prevRet = Number(pData.returnedQtyLarge || 0);
    const currRem =
      pData.remainingQtyLarge !== undefined
        ? Number(pData.remainingQtyLarge)
        : roundQty(Math.max(0, qtyLarge - prevDisp + prevRet));
    const nextDisp = roundQty(Math.max(0, prevDisp + d.deltaQtyLarge));
    const nextRem = roundQty(Math.max(0, currRem - d.deltaQtyLarge));
    tx.update(entry.ref, {
      dispatchedQtyLarge: nextDisp,
      remainingQtyLarge: nextRem,
      lastDispatchedAt: nowIso,
      lastDispatchTripId: tripId,
    });
  });

  Object.entries(updatedObTrackingByProdId).forEach(([prodKey, nextTracking]) => {
    tx.update(obProdSnapsById[prodKey].ref, {
      openingLotTracking: nextTracking,
    });
  });

  Object.entries(updatedStTrackingByStId).forEach(([stId, nextTracking]) => {
    tx.update(stSnapsById[stId].ref, {
      stocktakeLotTracking: nextTracking,
    });
  });
}

async function executeDispatchConfirmationCore({
  tx,
  db,
  tripId,
  payload,
  isEditDispatch = false,
  supersedureMeta = {},
  bypassPalletPicking = false,
  allowInsufficientStockTempSave = false,
  callerIsGeneralAdmin = false,
  approvalMeta = null,
  queueDocRef = null,
  queueSnap = null,
  actor,
  nowIso,
}) {
  const orderIds = Array.isArray(payload.orderIds)
    ? payload.orderIds.filter(Boolean)
    : [];

  const dispRef = db.collection("truck_dispatches").doc(tripId);
  const dispSnap = await tx.get(dispRef);
  const existing = dispSnap.exists ? dispSnap.data() : null;

  if (
    (bypassPalletPicking || allowInsufficientStockTempSave) &&
    !callerIsGeneralAdmin &&
    existing?.approvalRequestStatus !== "approved"
  ) {
    throw new HttpsError(
      "permission-denied",
      "General Admin approval is required to bypass pallet picking or save with insufficient stock."
    );
  }

  const orderRefs = orderIds.map((oid) => db.collection("sales_orders").doc(oid));
  const [
    orderSnaps,
    regSnap,
    allPalletsSnap,
    allProdsSnap,
    allStocktakesSnap,
    allBomsSnap,
    allIntRecipesSnap,
    allItemsSnap,
    allGrnsSnap,
    allFaultySnap,
  ] = await Promise.all([
    orderRefs.length > 0 ? Promise.all(orderRefs.map((ref) => tx.get(ref))) : Promise.resolve([]),
    isEditDispatch
      ? tx.get(db.collection("dispatch_documents").where("tripId", "==", tripId))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("staged_floor_pallets"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("finished_products"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("fg_daily_stocktakes"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("bom_recipes"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("intermediate_recipes"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("items"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("goods_receipts"))
      : Promise.resolve(null),
    bypassPalletPicking || allowInsufficientStockTempSave
      ? tx.get(db.collection("faulty_fg_returns"))
      : Promise.resolve(null),
  ]);

  const activeRegistryDocs = regSnap ? regSnap.docs : [];
  let nextCols = (Array.isArray(payload.columns) ? payload.columns : []).map((c) => ({ ...c }));
  const pendingDeductionQtyByCol = {};
  const tripSkuCostsByCol = { ...(payload.tripSkuCostsByCol || {}) };

  const floorSnapsById = {};
  const obProdSnapsById = {};
  const stSnapsById = {};

  if (bypassPalletPicking || allowInsufficientStockTempSave) {
    const stagedList = allPalletsSnap.docs.map((d) => {
      floorSnapsById[d.id] = { ref: d.ref, snap: d };
      return { id: d.id, palletId: d.id, ...d.data() };
    });
    const prodsList = allProdsSnap.docs.map((d) => {
      const data = d.data() || {};
      obProdSnapsById[d.id] = { ref: d.ref, snap: d };
      const code = String(data.code || "").trim();
      if (code && !obProdSnapsById[code]) obProdSnapsById[code] = { ref: d.ref, snap: d };
      return { id: d.id, ...data };
    });
    const stocktakesList = allStocktakesSnap
      ? allStocktakesSnap.docs.map((d) => {
          stSnapsById[d.id] = { ref: d.ref, snap: d };
          return { id: d.id, ...d.data() };
        })
      : [];
    const bomsList = allBomsSnap ? allBomsSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })) : [];
    const intRecipesList = allIntRecipesSnap ? allIntRecipesSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })) : [];
    const itemsList = allItemsSnap ? allItemsSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })) : [];
    const grnsList = allGrnsSnap ? allGrnsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
    const faultyList = allFaultySnap ? allFaultySnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];

    const prodsByCode = {};
    prodsList.forEach((p) => {
      const code = String(p.code || p.id || "").trim();
      if (code) prodsByCode[code] = p;
      prodsByCode[p.id] = p;
    });

    const availLotsByCol = buildAvailableLotsByCol({
      columns: nextCols,
      stagedPallets: stagedList,
      finishedProducts: prodsList,
      fgStocktakes: stocktakesList,
      faultyReturns: faultyList,
      bomRecipes: bomsList,
      intermediateRecipes: intRecipesList,
      itemsMaster: itemsList,
      goodsReceipts: grnsList,
      existingDispatch: existing,
    });

    nextCols = nextCols.map((col) => {
      if (!col?.colKey) return col;
      const requiredQty = roundQty(Math.max(0, Number(col.totalDispatchedQty || 0)));
      if (requiredQty <= 0) {
        tripSkuCostsByCol[col.colKey] = buildTripSkuCostEntry(col, 0, 0);
        return { ...col, palletAllocations: [], weightedCostPerLarge: 0, totalPalletCost: 0 };
      }

      const prod = prodsByCode[col.productCode] || prodsByCode[col.productId] || null;
      const availLots = availLotsByCol[col.colKey] || [];
      const fallbackCatalogCost = resolveBestSameSkuCostPerLarge({
        ratio: Math.max(1, Number(col.packagingRatio || prod?.packagingRatio || 1)),
        prod,
        productIds: [col.productCode, col.productId].filter(Boolean),
        optSuffix: col.optionSuffix || "A",
        stagedPallets: stagedList,
        bomRecipes: bomsList,
        intermediateRecipes: intRecipesList,
        itemsMaster: itemsList,
        goodsReceipts: grnsList,
      });
      const { weightedCostPerLarge: allStockWeightedCost } = computeAllExistingStockWeightedCost({
        availableLots: availLots,
        fallbackCatalogCost,
      });

      const manualPicks = Array.isArray(col.palletAllocations) ? col.palletAllocations : [];
      const manualTotal = roundQty(
        manualPicks.reduce((s, p) => s + Number(p?.pickedQtyLarge || 0), 0)
      );

      // If manual picks are complete and bypass wasn't requested, keep manual picks
      if (!bypassPalletPicking && Math.abs(requiredQty - manualTotal) <= 0.001) {
        const calc = computeTripSkuWeightedCost({ allocations: manualPicks });
        tripSkuCostsByCol[col.colKey] = buildTripSkuCostEntry(
          col,
          calc.weightedCostPerLarge,
          calc.totalCost
        );
        return col;
      }

      // Auto-allocate FIFO across available lots (weighted cost across ALL existing stock at dispatch time)
      const fifoRes = allocateFifoLots({
        availableLots: availLots,
        targetQtyLarge: requiredQty,
      });

      if (fifoRes.shortfallQtyLarge > 0.001 && !allowInsufficientStockTempSave) {
        throw new HttpsError(
          "failed-precondition",
          `Insufficient stock for ${col.productCode || col.colKey}: available ${fifoRes.allocatedQtyLarge}, required ${requiredQty}.`
        );
      }

      if (fifoRes.shortfallQtyLarge > 0.001) {
        pendingDeductionQtyByCol[col.colKey] = fifoRes.shortfallQtyLarge;
      }

      const totalEstimatedCost = roundMoney(requiredQty * allStockWeightedCost);
      tripSkuCostsByCol[col.colKey] = buildTripSkuCostEntry(
        col,
        allStockWeightedCost,
        totalEstimatedCost
      );
      return {
        ...col,
        palletAllocations: fifoRes.allocations,
        weightedCostPerLarge: allStockWeightedCost,
        totalPalletCost: totalEstimatedCost,
        pendingShortfallQtyLarge: fifoRes.shortfallQtyLarge,
      };
    });
  } else {
    nextCols.forEach((col) => {
      if (!col?.colKey) return;
      const calc = computeTripSkuWeightedCost({
        allocations: col.palletAllocations || [],
      });
      tripSkuCostsByCol[col.colKey] = buildTripSkuCostEntry(
        col,
        calc.weightedCostPerLarge,
        calc.totalCost
      );
    });
  }

  const palletDeltaMap = computePalletDeltaMap({
    prevColumns: existing?.columns || [],
    nextColumns: nextCols,
  });

  const { floorDeltas, obDeltas, stDeltas } = partitionPalletDeltas(palletDeltaMap);

  // If strict manual mode was used, read only the touched floor/OB/stocktake docs
  if (!(bypassPalletPicking || allowInsufficientStockTempSave)) {
    const missingFloorIds = floorDeltas.map((d) => d.palletId).filter((pid) => !floorSnapsById[pid]);
    const uniqueObProdIds = [
      ...new Set(
        obDeltas.map((d) => String(d.productId || d.productCode || "").trim()).filter(Boolean)
      ),
    ];
    const uniqueStIds = [
      ...new Set(
        stDeltas
          .map((d) => String(d.stocktakeId || d.palletId.split("::")[1] || "").trim())
          .filter((sid) => sid && !stSnapsById[sid])
      ),
    ];
    const [floorSnaps, obProdSnaps, stSnaps] = await Promise.all([
      missingFloorIds.length > 0
        ? Promise.all(
            missingFloorIds.map((pid) => tx.get(db.collection("staged_floor_pallets").doc(pid)))
          )
        : Promise.resolve([]),
      uniqueObProdIds.length > 0
        ? Promise.all(
            uniqueObProdIds.map((pid) => tx.get(db.collection("finished_products").doc(pid)))
          )
        : Promise.resolve([]),
      uniqueStIds.length > 0
        ? Promise.all(
            uniqueStIds.map((sid) => tx.get(db.collection("fg_daily_stocktakes").doc(sid)))
          )
        : Promise.resolve([]),
    ]);
    missingFloorIds.forEach((pid, i) => {
      floorSnapsById[pid] = {
        ref: db.collection("staged_floor_pallets").doc(pid),
        snap: floorSnaps[i],
      };
    });
    uniqueObProdIds.forEach((pid, i) => {
      obProdSnapsById[pid] = {
        ref: db.collection("finished_products").doc(pid),
        snap: obProdSnaps[i],
      };
    });
    uniqueStIds.forEach((sid, i) => {
      stSnapsById[sid] = {
        ref: db.collection("fg_daily_stocktakes").doc(sid),
        snap: stSnaps[i],
      };
    });
  }

  applyStockDeltasInTx({
    tx,
    db,
    floorDeltas,
    floorSnapsById,
    obDeltas,
    obProdSnapsById,
    stDeltas,
    stSnapsById,
    tripId,
    nowIso,
  });

  const totalPendingShortfall = roundQty(
    Object.values(pendingDeductionQtyByCol).reduce((s, q) => s + Number(q || 0), 0)
  );
  const pendingStockDeduction = totalPendingShortfall > 0.001;
  const needsPalletizing = Boolean(bypassPalletPicking);

  const mergedAuditTrail = Array.isArray(payload.auditTrail)
    ? [...payload.auditTrail]
    : Array.isArray(existing?.auditTrail)
    ? [...existing.auditTrail]
    : [];

  if (approvalMeta?.approvedBy) {
    mergedAuditTrail.push({
      id: `AUD-TD-APR-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      userId: actor.effectiveUserId,
      userName: actor.effectiveUserName,
      performedBy: actor.effectiveUserName,
      performedById: actor.effectiveUserId,
      action: "dispatch_exception_approved",
      summaryAr: `موافقة المسؤول العام (${approvalMeta.approvedByName}) على الاستثناء وتأكيد الصرف${needsPalletizing ? " [يحتاج تخصيص باليتات]" : ""}${pendingStockDeduction ? ` [عجز ${totalPendingShortfall} قيد الخصم التلقائي]` : ""}`,
      summaryEn: `General Admin (${approvalMeta.approvedByName}) approved dispatch exception${needsPalletizing ? " [Needs Palletizing]" : ""}${pendingStockDeduction ? ` [Pending Auto-Deduct: ${totalPendingShortfall}]` : ""}`,
    });
  }

  const finalPayload = {
    ...payload,
    id: tripId,
    columns: nextCols,
    tripSkuCostsByCol,
    needsPalletizing,
    bypassPalletPicking: Boolean(bypassPalletPicking),
    allowInsufficientStockTempSave: Boolean(allowInsufficientStockTempSave),
    pendingStockDeduction,
    pendingDeductionQtyByCol,
    pendingDeductionTotalQty: totalPendingShortfall,
    approvalRequestStatus:
      bypassPalletPicking || allowInsufficientStockTempSave
        ? "approved"
        : existing?.approvalRequestStatus === "pending_admin_approval"
        ? "approved"
        : existing?.approvalRequestStatus || "none",
    pendingApprovalDraft: null,
    auditTrail: mergedAuditTrail,
    ...(approvalMeta ||
      (callerIsGeneralAdmin && (bypassPalletPicking || allowInsufficientStockTempSave)
        ? {
            approvedBy: actor.effectiveUserId,
            approvedByName: actor.effectiveUserName,
            approvedAt: nowIso,
          }
        : {})),
  };

  tx.set(dispRef, finalPayload, { merge: true });

  if (queueDocRef && queueSnap?.exists) {
    tx.update(queueDocRef, {
      status: "completed",
      completedBy: actor.effectiveUserId,
      completedByName: actor.effectiveUserName,
      completedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const stampedAt = existing?.dispatchedAt || payload.dispatchedAt || nowIso;
  const stampedByName =
    existing?.dispatchedByName || payload.dispatchedByName || actor.effectiveUserName;

  orderSnaps.forEach((oSnap, idx) => {
    if (!oSnap.exists) return;
    tx.update(orderRefs[idx], {
      fgWarehouseDispatched: true,
      fgWarehouseDispatchId: tripId,
      fgWarehouseDispatchedAt: stampedAt,
      fgWarehouseDispatchedByName: stampedByName,
      dispatchCogsSnapshot: {
        tripId,
        tripSkuCostsByCol,
        needsPalletizing,
        pendingStockDeduction,
        pendingDeductionTotalQty: totalPendingShortfall,
        updatedAt: nowIso,
      },
    });
  });

  if (isEditDispatch && activeRegistryDocs.length > 0) {
    for (const regDoc of activeRegistryDocs) {
      const rData = regDoc.data();
      if (!rData || rData.storedStatus === "superseded") continue;
      tx.update(regDoc.ref, {
        storedStatus: "superseded",
        supersededAt: rData.supersededAt || nowIso,
        supersededBy: rData.supersededBy || actor.effectiveUserName,
        supersededReasonAr:
          supersedureMeta.reasonAr || "تم تعديل بيان الصرف بعد الطباعة",
        supersededReasonEn:
          supersedureMeta.reasonEn || "Dispatch slip modified after printing",
      });
    }
  }

  writeAuditLogInTx(tx, db, {
    action: isEditDispatch ? "update_truck_dispatch" : "confirm_truck_dispatch",
    module: "sales",
    collectionName: "truck_dispatches",
    docId: tripId,
    actor,
    summary: `${isEditDispatch ? "Updated" : "Confirmed"} dispatch ${tripId} (${orderIds.length} order(s))${needsPalletizing ? " [Needs Palletizing]" : ""}${pendingStockDeduction ? ` [Pending Stock Deduction: ${totalPendingShortfall}]` : ""}`,
    before: existing ? { dispatchStatus: existing.dispatchStatus || null } : null,
    after: {
      dispatchStatus: finalPayload.dispatchStatus || null,
      orderIds,
      needsPalletizing,
      pendingStockDeduction,
      pendingDeductionTotalQty: totalPendingShortfall,
    },
  });

  return {
    success: true,
    tripId,
    orderIds,
    needsPalletizing,
    pendingStockDeduction,
    pendingDeductionTotalQty: totalPendingShortfall,
  };
}

export const salesConfirmTruckDispatch = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const tripId = String(data.tripId || data.payload?.id || "").trim();
    const payload = data.payload || null;
    const isEditDispatch = Boolean(data.isEditDispatch);
    const supersedureMeta = data.supersedureMeta || {};
    const bypassPalletPicking = Boolean(data.bypassPalletPicking);
    const allowInsufficientStockTempSave = Boolean(data.allowInsufficientStockTempSave);

    if (!tripId || !payload) {
      throw new HttpsError("invalid-argument", "tripId and dispatch payload are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    return db.runTransaction((tx) =>
      executeDispatchConfirmationCore({
        tx,
        db,
        tripId,
        payload,
        isEditDispatch,
        supersedureMeta,
        bypassPalletPicking,
        allowInsufficientStockTempSave,
        callerIsGeneralAdmin: Boolean(caller.isGeneralAdmin),
        actor,
        nowIso,
      })
    );
  }
);

export const salesRequestDispatchExceptionApproval = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const tripId = String(data.tripId || data.payload?.id || "").trim();
    const payload = data.payload || null;
    const isEditDispatch = Boolean(data.isEditDispatch);
    const supersedureMeta = data.supersedureMeta || {};
    const bypassPalletPicking = Boolean(data.bypassPalletPicking);
    const allowInsufficientStockTempSave = Boolean(data.allowInsufficientStockTempSave);
    const shortfallByCol = data.shortfallByCol && typeof data.shortfallByCol === "object"
      ? data.shortfallByCol
      : {};
    const reason = String(data.reason || "").trim();

    if (!tripId || !payload || (!bypassPalletPicking && !allowInsufficientStockTempSave)) {
      throw new HttpsError(
        "invalid-argument",
        "tripId, dispatch payload, and at least one exception flag are required."
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const queueId = `td_exception_${tripId}`;
    const totalShortfall = roundQty(
      Object.values(shortfallByCol).reduce((s, q) => s + Math.max(0, Number(q || 0)), 0)
    );

    const flagsLabelAr = [
      bypassPalletPicking ? "تجاوز انتقاء الباليتات" : "",
      allowInsufficientStockTempSave ? `حفظ مؤقت مع نقص رصيد (${totalShortfall})` : "",
    ]
      .filter(Boolean)
      .join(" + ");
    const flagsLabelEn = [
      bypassPalletPicking ? "Bypass Pallet Picking" : "",
      allowInsufficientStockTempSave ? `Insufficient Stock Temp Save (${totalShortfall})` : "",
    ]
      .filter(Boolean)
      .join(" + ");

    const txOut = await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      const existing = dispSnap.exists ? dispSnap.data() : {};
      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];

      const reqAuditEntry = {
        id: `AUD-TD-REQ-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        userId: actor.effectiveUserId,
        userName: actor.effectiveUserName,
        performedBy: actor.effectiveUserName,
        performedById: actor.effectiveUserId,
        action: "dispatch_exception_requested",
        summaryAr: `طلب موافقة المسؤول العام على: ${flagsLabelAr}${reason ? ` — ${reason}` : ""}`,
        summaryEn: `Requested General Admin approval for: ${flagsLabelEn}${reason ? ` — ${reason}` : ""}`,
      };

      const loNum = payload.loadingOrderNumber || existing.loadingOrderNumber || tripId;
      tx.set(
        dispRef,
        {
          id: tripId,
          tripKey: payload.tripKey || existing.tripKey || tripId,
          loadingDate: payload.loadingDate || existing.loadingDate || "",
          loadingOrderNumber: loNum,
          vehicleId: payload.vehicleId || existing.vehicleId || "",
          vehicleName: payload.vehicleName || existing.vehicleName || "",
          orderIds: payload.orderIds || existing.orderIds || [],
          approvalRequestStatus: "pending_admin_approval",
          approvalRequestedBy: actor.effectiveUserId,
          approvalRequestedByName: actor.effectiveUserName,
          approvalRequestedAt: nowIso,
          approvalRequestReason: reason,
          approvalRequestFlags: {
            bypassPalletPicking,
            allowInsufficientStockTempSave,
          },
          approvalShortfallByCol: shortfallByCol,
          approvalShortfallTotal: totalShortfall,
          pendingApprovalDraft: {
            payload,
            isEditDispatch,
            supersedureMeta,
          },
          auditTrail: [...prevAudit, reqAuditEntry],
          updatedBy: actor.effectiveUserId,
          updatedByName: actor.effectiveUserName,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      tx.set(db.collection("user_actions_queue").doc(queueId), {
        id: queueId,
        actionType: "truck_dispatch_exception_approval",
        docId: tripId,
        docNumber: `LO-${loNum}`,
        title: `اعتماد استثناء صرف شاحنة #${loNum}: ${flagsLabelAr}`,
        titleEn: `Approve Dispatch Exception Trip #${loNum}: ${flagsLabelEn}`,
        message: `طلب ${actor.effectiveUserName} موافقة المسؤول العام (${flagsLabelAr})${reason ? ` — ${reason}` : ""}`,
        messageEn: `${actor.effectiveUserName} requested General Admin approval (${flagsLabelEn})${reason ? ` — ${reason}` : ""}`,
        targetTab: "truck_dispatch",
        targetModule: "sales",
        highlightId: tripId,
        createdBy: actor.effectiveUserId,
        createdByName: actor.effectiveUserName,
        targetUserId: "",
        targetUserIds: [],
        targetDepartmentIds: [],
        targetRoles: ["general_admin"],
        includeGeneralAdmins: true,
        status: "pending",
        createdAt: nowIso,
        metadata: {
          tripId,
          loadingOrderNumber: loNum,
          bypassPalletPicking,
          allowInsufficientStockTempSave,
          totalShortfall,
        },
      });

      const notifId = `notif_td_exc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      tx.set(db.collection("system_notifications").doc(notifId), {
        id: notifId,
        type: "action_required",
        title: `طلب موافقة صرف شاحنة #${loNum}`,
        titleEn: `Dispatch Approval Required — Trip #${loNum}`,
        message: `${actor.effectiveUserName}: ${flagsLabelAr}`,
        messageEn: `${actor.effectiveUserName}: ${flagsLabelEn}`,
        targetRoles: ["general_admin"],
        includeGeneralAdmins: true,
        targetTab: "truck_dispatch",
        targetModule: "sales",
        highlightId: tripId,
        createdBy: actor.effectiveUserId,
        createdByName: actor.effectiveUserName,
        readBy: [],
        createdAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "request_truck_dispatch_exception",
        module: "sales",
        collectionName: "truck_dispatches",
        docId: tripId,
        actor,
        summary: `Requested General Admin approval on ${tripId} (${flagsLabelEn})`,
        after: { bypassPalletPicking, allowInsufficientStockTempSave, totalShortfall },
      });

      return { loNum };
    });

    try {
      const usersSnap = await db.collection("users").get();
      const adminIds = [];
      usersSnap.forEach((docSnap) => {
        const u = docSnap.data() || {};
        if (u.status === "inactive" || u.isActive === false || u.disabled === true) return;
        const isAdmin = Boolean(u.isGeneralAdmin || u.role === "general_admin" || u.role === "admin");
        if (isAdmin && docSnap.id !== actor.effectiveUserId) {
          adminIds.push(docSnap.id);
        }
      });
      if (adminIds.length > 0) {
        const loNum = txOut?.loNum || payload.loadingOrderNumber || tripId;
        await sendFcmPushToUsers(db, {
          targetUserIds: adminIds,
          title: `اعتماد استثناء صرف شاحنة #${loNum}: ${flagsLabelAr}`,
          body: `طلب ${actor.effectiveUserName} موافقة المسؤول العام (${flagsLabelAr})${reason ? ` — ${reason}` : ""}`,
          targetModule: "sales",
          targetTab: "truck_dispatch",
          highlightId: tripId,
          actionType: "truck_dispatch_exception_approval",
          priority: "high",
          tag: queueId,
        });
      }
    } catch (pushErr) {
      console.warn("FCM push failed for truck_dispatch_exception_approval:", pushErr?.message || pushErr);
    }

    return { success: true, tripId, queueId };
  }
);

export const salesResolveDispatchExceptionApproval = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admins can approve or reject dispatch exception requests."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const tripId = String(data.tripId || "").trim();
    const decision = String(data.decision || "").trim().toLowerCase();
    const rejectionReason = String(data.reason || "").trim();

    if (!tripId || !["approve", "reject"].includes(decision)) {
      throw new HttpsError("invalid-argument", "tripId and decision ('approve'|'reject') are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const queueRef = db.collection("user_actions_queue").doc(`td_exception_${tripId}`);

    if (decision === "reject") {
      await db.runTransaction(async (tx) => {
        const dispRef = db.collection("truck_dispatches").doc(tripId);
        const [dispSnap, queueSnap] = await Promise.all([tx.get(dispRef), tx.get(queueRef)]);
        if (!dispSnap.exists) {
          throw new HttpsError("not-found", `Dispatch ${tripId} not found.`);
        }
        const existing = dispSnap.data() || {};
        const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];
        const rejAuditEntry = {
          id: `AUD-TD-REJ-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowIso,
          userId: actor.effectiveUserId,
          userName: actor.effectiveUserName,
          performedBy: actor.effectiveUserName,
          performedById: actor.effectiveUserId,
          action: "dispatch_exception_rejected",
          summaryAr: `رفض المسؤول العام (${actor.effectiveUserName}) طلب استثناء الصرف${rejectionReason ? `: ${rejectionReason}` : ""}`,
          summaryEn: `General Admin (${actor.effectiveUserName}) rejected dispatch exception request${rejectionReason ? `: ${rejectionReason}` : ""}`,
        };

        tx.update(dispRef, {
          approvalRequestStatus: "rejected",
          rejectedBy: actor.effectiveUserId,
          rejectedByName: actor.effectiveUserName,
          rejectedAt: nowIso,
          rejectionReason,
          pendingApprovalDraft: null,
          auditTrail: [...prevAudit, rejAuditEntry],
          updatedBy: actor.effectiveUserId,
          updatedByName: actor.effectiveUserName,
          updatedAt: nowIso,
        });

        if (queueSnap.exists) {
          tx.update(queueRef, {
            status: "cancelled",
            cancelledBy: actor.effectiveUserId,
            cancelledAt: nowIso,
            resolutionNote: rejectionReason || "Rejected by General Admin",
            updatedAt: nowIso,
          });
        }

        writeAuditLogInTx(tx, db, {
          action: "reject_truck_dispatch_exception",
          module: "sales",
          collectionName: "truck_dispatches",
          docId: tripId,
          actor,
          summary: `Rejected dispatch exception on ${tripId}${rejectionReason ? `: ${rejectionReason}` : ""}`,
        });
      });

      return { success: true, tripId, decision: "reject" };
    }

    const txResult = await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const [dispSnap, queueSnap] = await Promise.all([tx.get(dispRef), tx.get(queueRef)]);
      if (!dispSnap.exists) {
        throw new HttpsError("not-found", `Dispatch ${tripId} not found.`);
      }
      const existing = dispSnap.data() || {};
      const draft = existing.pendingApprovalDraft || null;
      if (existing.approvalRequestStatus !== "pending_admin_approval" || !draft?.payload) {
        throw new HttpsError(
          "failed-precondition",
          "No pending dispatch exception approval request found on this trip."
        );
      }

      const flags = existing.approvalRequestFlags || {};
      return executeDispatchConfirmationCore({
        tx,
        db,
        tripId,
        payload: draft.payload,
        isEditDispatch: Boolean(draft.isEditDispatch),
        supersedureMeta: draft.supersedureMeta || {},
        bypassPalletPicking: Boolean(flags.bypassPalletPicking),
        allowInsufficientStockTempSave: Boolean(flags.allowInsufficientStockTempSave),
        callerIsGeneralAdmin: true,
        approvalMeta: {
          approvedBy: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          approvedAt: nowIso,
        },
        queueDocRef: queueRef,
        queueSnap,
        actor,
        nowIso,
      });
    });
  }
);

export const salesAssignDeferredPallets = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const tripId = String(data.tripId || "").trim();
    const palletPicksByCol =
      data.palletPicksByCol && typeof data.palletPicksByCol === "object"
        ? data.palletPicksByCol
        : null;

    if (!tripId || !palletPicksByCol) {
      throw new HttpsError("invalid-argument", "tripId and palletPicksByCol are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    let affectedOrderIds = [];

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      if (!dispSnap.exists) {
        throw new HttpsError("not-found", `Dispatch ${tripId} not found.`);
      }
      const existing = dispSnap.data() || {};
      const orderIds = Array.isArray(existing.orderIds) ? existing.orderIds.filter(Boolean) : [];
      affectedOrderIds = [...orderIds];
      const orderRefs = orderIds.map((oid) => db.collection("sales_orders").doc(oid));
      const orderSnaps = orderRefs.length > 0 ? await Promise.all(orderRefs.map((r) => tx.get(r))) : [];

      const prevCols = Array.isArray(existing.columns) ? existing.columns : [];
      const pendingByCol = existing.pendingDeductionQtyByCol || {};
      const nextCols = prevCols.map((col) => {
        if (!col?.colKey) return col;
        const requiredTotal = roundQty(Math.max(0, Number(col.totalDispatchedQty || 0)));
        const pendingShort = roundQty(Math.max(0, Number(pendingByCol[col.colKey] || 0)));
        const expectedAllocated = roundQty(Math.max(0, requiredTotal - pendingShort));
        const newPicks = Array.isArray(palletPicksByCol[col.colKey])
          ? palletPicksByCol[col.colKey]
          : col.palletAllocations || [];
        const pickedSum = roundQty(
          newPicks.reduce((s, p) => s + Math.max(0, Number(p?.pickedQtyLarge || 0)), 0)
        );
        if (Math.abs(expectedAllocated - pickedSum) > 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Column ${col.colKey} requires ${expectedAllocated} allocated pallets (picked ${pickedSum}).`
          );
        }
        const calc = computeTripSkuWeightedCost({ allocations: newPicks });
        const costPerLarge =
          pendingShort > 0 && Number(col.weightedCostPerLarge || 0) > 0
            ? Number(col.weightedCostPerLarge)
            : calc.weightedCostPerLarge;
        return {
          ...col,
          palletAllocations: newPicks.filter((p) => Number(p?.pickedQtyLarge || 0) > 0),
          weightedCostPerLarge: costPerLarge,
          totalPalletCost: roundMoney(requiredTotal * costPerLarge),
        };
      });

      const palletDeltaMap = computePalletDeltaMap({
        prevColumns: prevCols,
        nextColumns: nextCols,
      });
      const { floorDeltas, obDeltas, stDeltas } = partitionPalletDeltas(palletDeltaMap);

      const floorRefs = floorDeltas.map((d) => db.collection("staged_floor_pallets").doc(d.palletId));
      const uniqueObProdIds = [
        ...new Set(
          obDeltas.map((d) => String(d.productId || d.productCode || "").trim()).filter(Boolean)
        ),
      ];
      const obProdRefs = uniqueObProdIds.map((pid) => db.collection("finished_products").doc(pid));
      const uniqueStIds = [
        ...new Set(
          stDeltas
            .map((d) => String(d.stocktakeId || d.palletId.split("::")[1] || "").trim())
            .filter(Boolean)
        ),
      ];
      const stRefs = uniqueStIds.map((sid) => db.collection("fg_daily_stocktakes").doc(sid));

      const [floorSnaps, obProdSnaps, stSnaps] = await Promise.all([
        floorRefs.length > 0 ? Promise.all(floorRefs.map((r) => tx.get(r))) : Promise.resolve([]),
        obProdRefs.length > 0 ? Promise.all(obProdRefs.map((r) => tx.get(r))) : Promise.resolve([]),
        stRefs.length > 0 ? Promise.all(stRefs.map((r) => tx.get(r))) : Promise.resolve([]),
      ]);

      const floorSnapsById = {};
      floorDeltas.forEach((d, i) => {
        floorSnapsById[d.palletId] = { ref: floorRefs[i], snap: floorSnaps[i] };
      });
      const obProdSnapsById = {};
      uniqueObProdIds.forEach((pid, i) => {
        obProdSnapsById[pid] = { ref: obProdRefs[i], snap: obProdSnaps[i] };
      });
      const stSnapsById = {};
      uniqueStIds.forEach((sid, i) => {
        stSnapsById[sid] = { ref: stRefs[i], snap: stSnaps[i] };
      });

      applyStockDeltasInTx({
        tx,
        db,
        floorDeltas,
        floorSnapsById,
        obDeltas,
        obProdSnapsById,
        stDeltas,
        stSnapsById,
        tripId,
        nowIso,
      });

      const tripSkuCostsByCol = { ...(existing.tripSkuCostsByCol || {}) };
      nextCols.forEach((col) => {
        if (!col?.colKey) return;
        tripSkuCostsByCol[col.colKey] = buildTripSkuCostEntry(
          col,
          Number(col.weightedCostPerLarge || 0),
          Number(col.totalPalletCost || 0)
        );
      });

      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];
      const assignAuditEntry = {
        id: `AUD-TD-PAL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        userId: actor.effectiveUserId,
        userName: actor.effectiveUserName,
        performedBy: actor.effectiveUserName,
        performedById: actor.effectiveUserId,
        action: "deferred_pallets_assigned",
        summaryAr: `تم تخصيص الباليتات الفعلية وإغلاق علامة (يحتاج تخصيص باليتات)`,
        summaryEn: `Assigned actual pallets and cleared Needs Palletizing flag`,
      };

      tx.update(dispRef, {
        columns: nextCols,
        tripSkuCostsByCol,
        needsPalletizing: false,
        palletizedBy: actor.effectiveUserId,
        palletizedByName: actor.effectiveUserName,
        palletizedAt: nowIso,
        auditTrail: [...prevAudit, assignAuditEntry],
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
        updatedAt: nowIso,
      });

      orderSnaps.forEach((oSnap, idx) => {
        if (!oSnap.exists) return;
        tx.update(orderRefs[idx], {
          dispatchCogsSnapshot: {
            ...(oSnap.data()?.dispatchCogsSnapshot || {}),
            tripId,
            tripSkuCostsByCol,
            needsPalletizing: false,
            updatedAt: nowIso,
          },
        });
      });

      writeAuditLogInTx(tx, db, {
        action: "assign_deferred_pallets",
        module: "sales",
        collectionName: "truck_dispatches",
        docId: tripId,
        actor,
        summary: `Assigned deferred pallets on dispatch ${tripId} (Needs Palletizing cleared)`,
      });
    });

    for (const oid of affectedOrderIds) {
      await syncOrderDeliveryGlCore(db, oid, actor).catch((e) =>
        console.error(`Post-assign-pallets COGS GL sync warn (${oid}):`, e)
      );
    }

    return { success: true, tripId, needsPalletizing: false };
  }
);

export async function reconcilePendingStockDispatchesCore(db, actor = null) {
  const actorInfo = actor || {
    effectiveUserId: "system_auto_reconcile",
    effectiveUserName: "System Auto-Deduct",
    authUid: "system",
    authEmail: "",
    realErpUserId: "system_auto_reconcile",
    isGeneralAdmin: true,
    actedAsPersona: null,
  };

  const pendingSnap = await db
    .collection("truck_dispatches")
    .where("pendingStockDeduction", "==", true)
    .get();

  if (pendingSnap.empty) {
    return { reconciledTrips: 0, deductedQtyTotal: 0 };
  }

  const tripRefsSorted = pendingSnap.docs
    .map((d) => ({ ref: d.ref, dispatchedAt: String(d.data()?.dispatchedAt || d.data()?.createdAt || "") }))
    .sort((a, b) => a.dispatchedAt.localeCompare(b.dispatchedAt))
    .map((x) => x.ref);

  const txResult = await db.runTransaction(async (tx) => {
    const [
      tripSnaps,
      allPalletsSnap,
      allProdsSnap,
      allStocktakesSnap,
      allBomsSnap,
      allIntRecipesSnap,
      allItemsSnap,
      allGrnsSnap,
      allFaultySnap,
    ] = await Promise.all([
      Promise.all(tripRefsSorted.map((r) => tx.get(r))),
      tx.get(db.collection("staged_floor_pallets")),
      tx.get(db.collection("finished_products")),
      tx.get(db.collection("fg_daily_stocktakes")),
      tx.get(db.collection("bom_recipes")),
      tx.get(db.collection("intermediate_recipes")),
      tx.get(db.collection("items")),
      tx.get(db.collection("goods_receipts")),
      tx.get(db.collection("faulty_fg_returns")),
    ]);

    const floorSnapsById = {};
    const stagedList = allPalletsSnap.docs.map((d) => {
      const obj = { id: d.id, palletId: d.id, ...d.data() };
      floorSnapsById[d.id] = { ref: d.ref, snap: d };
      return obj;
    });

    const obProdSnapsById = {};
    const prodsList = allProdsSnap.docs.map((d) => {
      const data = d.data() || {};
      const obj = { id: d.id, ...data };
      obProdSnapsById[d.id] = { ref: d.ref, snap: d };
      const code = String(data.code || "").trim();
      if (code && !obProdSnapsById[code]) obProdSnapsById[code] = { ref: d.ref, snap: d };
      return obj;
    });

    const stSnapsById = {};
    const stocktakesList = allStocktakesSnap.docs.map((d) => {
      stSnapsById[d.id] = { ref: d.ref, snap: d };
      return { id: d.id, ...d.data() };
    });
    const bomsList = allBomsSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() }));
    const intRecipesList = allIntRecipesSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() }));
    const itemsList = allItemsSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() }));
    const grnsList = allGrnsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const faultyList = allFaultySnap ? allFaultySnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];

    const prodsByCode = {};
    prodsList.forEach((p) => {
      const code = String(p.code || p.id || "").trim();
      if (code) prodsByCode[code] = p;
      prodsByCode[p.id] = p;
    });

    // Track in-tx remaining quantities so multiple pending trips don't double-consume the same newly arrived lot
    const inTxRemainingByLotKey = {};
    const getLiveRemainingLots = (cols) => {
      const lotsMap = buildAvailableLotsByCol({
        columns: cols,
        stagedPallets: stagedList,
        finishedProducts: prodsList,
        fgStocktakes: stocktakesList,
        faultyReturns: faultyList,
        bomRecipes: bomsList,
        intermediateRecipes: intRecipesList,
        itemsMaster: itemsList,
        goodsReceipts: grnsList,
        existingDispatch: null,
      });
      Object.values(lotsMap).forEach((lotArr) => {
        lotArr.forEach((lot) => {
          if (inTxRemainingByLotKey[lot.palletId] !== undefined) {
            lot.remainingQtyLarge = inTxRemainingByLotKey[lot.palletId];
          }
        });
      });
      return lotsMap;
    };

    const allOrderIdsSet = new Set();
    tripSnaps.forEach((tSnap) => {
      if (!tSnap.exists) return;
      (tSnap.data()?.orderIds || []).forEach((oid) => oid && allOrderIdsSet.add(oid));
    });
    const orderIdsArr = Array.from(allOrderIdsSet);
    const orderRefs = orderIdsArr.map((oid) => db.collection("sales_orders").doc(oid));
    const orderSnaps = orderRefs.length > 0 ? await Promise.all(orderRefs.map((r) => tx.get(r))) : [];
    const orderSnapById = {};
    orderIdsArr.forEach((oid, i) => {
      orderSnapById[oid] = { ref: orderRefs[i], snap: orderSnaps[i] };
    });

    const nowIso = new Date().toISOString();
    let reconciledTrips = 0;
    let deductedQtyTotal = 0;

    const aggregatedPrevCols = [];
    const aggregatedNextCols = [];
    const tripUpdates = [];
    const orderSnapshotsUpdates = {};

    for (const tSnap of tripSnaps) {
      if (!tSnap.exists) continue;
      const disp = tSnap.data() || {};
      if (!disp.pendingStockDeduction) continue;
      const prevPendingMap = disp.pendingDeductionQtyByCol || {};
      const prevCols = Array.isArray(disp.columns) ? disp.columns : [];
      const availLotsByCol = getLiveRemainingLots(prevCols);

      let tripChanged = false;
      let tripDeductedQty = 0;
      const nextPendingMap = { ...prevPendingMap };
      const nextCostsByCol = { ...(disp.tripSkuCostsByCol || {}) };

      const nextCols = prevCols.map((col) => {
        if (!col?.colKey) return col;
        const shortfall = roundQty(Math.max(0, Number(nextPendingMap[col.colKey] || 0)));
        if (shortfall <= 0.001) return col;

        const availLots = (availLotsByCol[col.colKey] || []).filter(
          (l) => Number(l.remainingQtyLarge || 0) > 0.001
        );
        if (availLots.length === 0) return col;

        const fifoRes = allocateFifoLots({
          availableLots: availLots,
          targetQtyLarge: shortfall,
        });
        if (fifoRes.allocatedQtyLarge <= 0.001) return col;

        tripChanged = true;
        tripDeductedQty = roundQty(tripDeductedQty + fifoRes.allocatedQtyLarge);
        deductedQtyTotal = roundQty(deductedQtyTotal + fifoRes.allocatedQtyLarge);

        // Decrement in-memory lot remaining so next trip in loop sees remaining balance
        fifoRes.allocations.forEach((al) => {
          const lotObj = availLots.find((l) => l.palletId === al.palletId);
          const prevAvail =
            inTxRemainingByLotKey[al.palletId] !== undefined
              ? inTxRemainingByLotKey[al.palletId]
              : Number(lotObj?.remainingQtyLarge || 0);
          inTxRemainingByLotKey[al.palletId] = roundQty(Math.max(0, prevAvail - al.pickedQtyLarge));
        });

        const mergedAllocs = mergeAllocationsList(col.palletAllocations || [], fifoRes.allocations);
        const newShortfall = fifoRes.shortfallQtyLarge;
        if (newShortfall > 0.001) {
          nextPendingMap[col.colKey] = newShortfall;
        } else {
          delete nextPendingMap[col.colKey];
        }

        const totalRequired = roundQty(Math.max(0, Number(col.totalDispatchedQty || 0)));
        const allocCalc = computeTripSkuWeightedCost({ allocations: mergedAllocs });
        let updatedUnitCost = allocCalc.weightedCostPerLarge;
        if (newShortfall > 0.001) {
          const prod = prodsByCode[col.productCode] || prodsByCode[col.productId] || null;
          const fallbackUnit =
            Number(col.weightedCostPerLarge || 0) > 0
              ? Number(col.weightedCostPerLarge)
              : resolveBestSameSkuCostPerLarge({
                  ratio: Math.max(1, Number(col.packagingRatio || prod?.packagingRatio || 1)),
                  prod,
                  productIds: [col.productCode, col.productId].filter(Boolean),
                  optSuffix: col.optionSuffix || "A",
                  stagedPallets: stagedList,
                  bomRecipes: bomsList,
                  intermediateRecipes: intRecipesList,
                  itemsMaster: itemsList,
                  goodsReceipts: grnsList,
                });
          const blendedTotal = roundMoney(allocCalc.totalCost + newShortfall * fallbackUnit);
          updatedUnitCost =
            totalRequired > 0 ? Math.round((blendedTotal / totalRequired) * 10000) / 10000 : fallbackUnit;
        }
        const totalPalletCost = roundMoney(totalRequired * updatedUnitCost);
        nextCostsByCol[col.colKey] = buildTripSkuCostEntry(col, updatedUnitCost, totalPalletCost);

        return {
          ...col,
          palletAllocations: mergedAllocs,
          weightedCostPerLarge: updatedUnitCost,
          totalPalletCost,
          pendingShortfallQtyLarge: newShortfall,
        };
      });

      if (!tripChanged) continue;
      reconciledTrips += 1;

      prevCols.forEach((c) => aggregatedPrevCols.push(c));
      nextCols.forEach((c) => aggregatedNextCols.push(c));

      const remainingTotalShortfall = roundQty(
        Object.values(nextPendingMap).reduce((s, q) => s + Math.max(0, Number(q || 0)), 0)
      );
      const stillPending = remainingTotalShortfall > 0.001;
      const prevAudit = Array.isArray(disp.auditTrail) ? disp.auditTrail : [];
      const autoAuditEntry = {
        id: `AUD-TD-AUTO-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        userId: actorInfo.effectiveUserId,
        userName: actorInfo.effectiveUserName,
        performedBy: actorInfo.effectiveUserName,
        performedById: actorInfo.effectiveUserId,
        action: "auto_stock_deducted",
        summaryAr: `خصم تلقائي لـ ${tripDeductedQty} من الرصيد الوارد حديثاً${stillPending ? ` (متبقي عجز: ${remainingTotalShortfall})` : " (اكتمل خصم العجز بالكامل)"}`,
        summaryEn: `Auto-deducted ${tripDeductedQty} from replenished stock${stillPending ? ` (remaining shortfall: ${remainingTotalShortfall})` : " (shortfall fully cleared)"}`,
      };

      tripUpdates.push({
        ref: tSnap.ref,
        tripId: tSnap.id,
        patch: {
          columns: nextCols,
          tripSkuCostsByCol: nextCostsByCol,
          pendingDeductionQtyByCol: nextPendingMap,
          pendingDeductionTotalQty: remainingTotalShortfall,
          pendingStockDeduction: stillPending,
          autoStockReconciledAt: nowIso,
          auditTrail: [...prevAudit, autoAuditEntry],
          updatedAt: nowIso,
        },
      });

      (disp.orderIds || []).forEach((oid) => {
        if (!oid || !orderSnapById[oid]?.snap?.exists) return;
        const oData = orderSnapById[oid].snap.data() || {};
        orderSnapshotsUpdates[oid] = {
          ref: orderSnapById[oid].ref,
          dispatchCogsSnapshot: {
            ...(oData.dispatchCogsSnapshot || {}),
            tripId: tSnap.id,
            tripSkuCostsByCol: nextCostsByCol,
            pendingStockDeduction: stillPending,
            pendingDeductionTotalQty: remainingTotalShortfall,
            updatedAt: nowIso,
          },
        };
      });
    }

    if (tripUpdates.length === 0) {
      return { reconciledTrips: 0, deductedQtyTotal: 0 };
    }

    const palletDeltaMap = computePalletDeltaMap({
      prevColumns: aggregatedPrevCols,
      nextColumns: aggregatedNextCols,
    });
    const { floorDeltas, obDeltas, stDeltas } = partitionPalletDeltas(palletDeltaMap);

    applyStockDeltasInTx({
      tx,
      db,
      floorDeltas,
      floorSnapsById,
      obDeltas,
      obProdSnapsById,
      stDeltas,
      stSnapsById,
      tripId: tripUpdates.map((u) => u.tripId).join(","),
      nowIso,
    });

    tripUpdates.forEach((u) => {
      tx.update(u.ref, u.patch);
      writeAuditLogInTx(tx, db, {
        action: "auto_reconcile_pending_dispatch_stock",
        module: "sales",
        collectionName: "truck_dispatches",
        docId: u.tripId,
        actor: actorInfo,
        summary: `Auto-deducted replenished stock for ${u.tripId} (pendingStockDeduction=${u.patch.pendingStockDeduction})`,
        after: {
          pendingStockDeduction: u.patch.pendingStockDeduction,
          pendingDeductionTotalQty: u.patch.pendingDeductionTotalQty,
        },
      });
    });

    Object.values(orderSnapshotsUpdates).forEach((oUpd) => {
      tx.update(oUpd.ref, { dispatchCogsSnapshot: oUpd.dispatchCogsSnapshot });
    });

    const affectedOrderIds = Array.from(
      new Set(
        tripUpdates
          .flatMap((u) => {
            const snap = tripSnaps.find((ts) => ts.id === u.tripId);
            return Array.isArray(snap?.data()?.orderIds) ? snap.data().orderIds : [];
          })
          .filter(Boolean)
      )
    );

    return { reconciledTrips, deductedQtyTotal, affectedOrderIds };
  });

  if (Array.isArray(txResult?.affectedOrderIds)) {
    for (const oid of txResult.affectedOrderIds) {
      await syncOrderDeliveryGlCore(db, oid, actorInfo).catch((e) =>
        console.error(`Post-reconcile-stock COGS GL sync warn (${oid}):`, e)
      );
    }
  }

  return {
    reconciledTrips: txResult.reconciledTrips || 0,
    deductedQtyTotal: txResult.deductedQtyTotal || 0,
  };
}

export const salesReconcilePendingDispatchStock = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    return reconcilePendingStockDispatchesCore(db, actor);
  }
);

function makeReturnPalletId(tripId, col) {
  const safeTrip = String(tripId || "TRIP")
    .slice(-8)
    .replace(/[^a-zA-Z0-9_-]/g, "");
  const safeCol = String(col?.optionCode || col?.colKey || "SKU")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  return `RET-PAL-${safeTrip}-${safeCol}`;
}

function buildReturnPalletPlan({ tripId, existing, payload }) {
  const prevRestored = existing?.whRestoredByCol || {};
  const nextDests = payload?.returnPalletDestinations || {};
  const retByCol = payload?.returnByCol || existing?.returnByCol || {};
  const cols =
    Array.isArray(payload?.columns) && payload.columns.length > 0
      ? payload.columns
      : Array.isArray(existing?.columns)
      ? existing.columns
      : [];

  const targetDeltas = {};
  const nextRestoredByCol = {};

  const allColKeys = new Set([
    ...Object.keys(prevRestored),
    ...Object.keys(retByCol),
  ]);

  const colMetaByKey = {};
  cols.forEach((c) => {
    if (c?.colKey) colMetaByKey[c.colKey] = c;
  });

  const addDelta = (targetPalletId, delta, meta) => {
    if (!targetPalletId || Math.abs(delta) <= 0.0001) return;
    if (!targetDeltas[targetPalletId]) {
      const pidStr = String(targetPalletId);
      const stParts = pidStr.startsWith("ST::") ? pidStr.split("::") : [];
      targetDeltas[targetPalletId] = {
        targetPalletId,
        isOpeningLot: pidStr.startsWith("OB-"),
        isStocktakeLot: pidStr.startsWith("ST::"),
        stocktakeId: String(meta?.stocktakeId || stParts[1] || ""),
        isNewReturnPallet: Boolean(meta?.isNewReturnPallet),
        deltaQtyLarge: 0,
        nextAbsQtyLarge: 0,
        meta: meta || {},
      };
    }
    targetDeltas[targetPalletId].deltaQtyLarge = roundQty(
      targetDeltas[targetPalletId].deltaQtyLarge + delta
    );
    if (meta?.nextAbsQtyLarge !== undefined) {
      targetDeltas[targetPalletId].nextAbsQtyLarge = meta.nextAbsQtyLarge;
    }
    if (meta?.isNewReturnPallet) {
      targetDeltas[targetPalletId].isNewReturnPallet = true;
      targetDeltas[targetPalletId].meta = meta;
    }
  };

  for (const colKey of allColKeys) {
    const prevRec = prevRestored[colKey] || null;
    if (prevRec && Number(prevRec.restoredQtyLarge || 0) > 0 && prevRec.targetPalletId) {
      addDelta(prevRec.targetPalletId, -Number(prevRec.restoredQtyLarge || 0), {
        productId: prevRec.productId || "",
        productCode: prevRec.productCode || "",
        optionCode: prevRec.optionCode || "",
        isNewReturnPallet: prevRec.mode === "new_return_pallet",
      });
    }

    const col = colMetaByKey[colKey] || {};
    const cell = retByCol[colKey] || {};
    const whQty = roundQty(Math.max(0, Number(cell.whReceivedTotal || 0)));
    if (whQty <= 0) continue;

    const dest = nextDests[colKey] || { mode: "new_return_pallet" };
    const isExisting = dest.mode === "existing_pallet" && String(dest.targetPalletId || "").trim();
    const targetPalletId = isExisting
      ? String(dest.targetPalletId).trim()
      : makeReturnPalletId(tripId, col);

    const tripCostEntry = existing?.tripSkuCostsByCol?.[colKey] || payload?.tripSkuCostsByCol?.[colKey] || {};
    const unitCost = Math.max(
      0,
      Number(col.weightedCostPerLarge || tripCostEntry.weightedCostPerLarge || dest.whCostPerLarge || 0)
    );

    const recMeta = {
      mode: isExisting ? "existing_pallet" : "new_return_pallet",
      targetPalletId,
      restoredQtyLarge: whQty,
      productId: col.productId || tripCostEntry.productId || "",
      productCode: col.productCode || tripCostEntry.productCode || String(colKey).split("::")[0] || "",
      optionSuffix: col.optionSuffix || tripCostEntry.optionSuffix || String(colKey).split("::")[1] || "A",
      optionCode: col.optionCode || tripCostEntry.optionCode || "",
      packagingRatio: Number(col.packagingRatio || tripCostEntry.packagingRatio || 1),
      nameAr: col.nameAr || "",
      nameEn: col.nameEn || "",
      unitCostPerLarge: unitCost,
      isNewReturnPallet: !isExisting,
      nextAbsQtyLarge: whQty,
    };

    nextRestoredByCol[colKey] = recMeta;
    addDelta(targetPalletId, whQty, recMeta);
  }

  const floorPalletIds = [];
  const obProdIds = [];
  const stocktakeIds = [];
  Object.values(targetDeltas).forEach((entry) => {
    if (entry.isOpeningLot) {
      const pid = String(entry.meta?.productId || entry.meta?.productCode || "").trim();
      if (pid && !obProdIds.includes(pid)) obProdIds.push(pid);
    } else if (entry.isStocktakeLot) {
      const stId = String(entry.stocktakeId || entry.targetPalletId.split("::")[1] || "").trim();
      if (stId && !stocktakeIds.includes(stId)) stocktakeIds.push(stId);
    } else {
      floorPalletIds.push(entry.targetPalletId);
    }
  });

  return { targetDeltas, nextRestoredByCol, floorPalletIds, obProdIds, stocktakeIds };
}

async function readReturnPalletPlanInTx(tx, db, plan) {
  const floorRefs = plan.floorPalletIds.map((pid) => db.collection("staged_floor_pallets").doc(pid));
  const obRefs = plan.obProdIds.map((pid) => db.collection("finished_products").doc(pid));
  const stRefs = (plan.stocktakeIds || []).map((sid) => db.collection("fg_daily_stocktakes").doc(sid));

  const [floorSnaps, obSnaps, stSnaps] = await Promise.all([
    floorRefs.length > 0 ? Promise.all(floorRefs.map((r) => tx.get(r))) : Promise.resolve([]),
    obRefs.length > 0 ? Promise.all(obRefs.map((r) => tx.get(r))) : Promise.resolve([]),
    stRefs.length > 0 ? Promise.all(stRefs.map((r) => tx.get(r))) : Promise.resolve([]),
  ]);

  const floorSnapsMap = {};
  floorRefs.forEach((ref, i) => {
    floorSnapsMap[plan.floorPalletIds[i]] = { ref, snap: floorSnaps[i] };
  });
  const obSnapsMap = {};
  obRefs.forEach((ref, i) => {
    obSnapsMap[plan.obProdIds[i]] = { ref, snap: obSnaps[i] };
  });
  const stSnapsMap = {};
  stRefs.forEach((ref, i) => {
    stSnapsMap[plan.stocktakeIds[i]] = { ref, snap: stSnaps[i] };
  });

  return { floorSnapsMap, obSnapsMap, stSnapsMap };
}

function writeReturnPalletPlanInTx({ tx, plan, reads, tripId, payload, nowIso, actor }) {
  const obUpdatesByProd = {};
  const stUpdatesByStId = {};

  Object.values(plan.targetDeltas).forEach((entry) => {
    const pid = entry.targetPalletId;
    const delta = entry.deltaQtyLarge;

    if (entry.isStocktakeLot) {
      const parts = String(pid).split("::");
      const stId = String(entry.stocktakeId || parts[1] || "").trim();
      const optCode = String(
        parts[2] && !/-ANY$/i.test(parts[2]) ? parts[2] : entry.meta?.optionCode || parts[2] || ""
      ).trim();
      const wrap = reads.stSnapsMap?.[stId];
      if (!wrap || !wrap.snap.exists || !optCode) return;
      const stData = wrap.snap.data() || {};
      const prevAll = stUpdatesByStId[stId] || { ...(stData.stocktakeLotTracking || {}) };
      const lineCap = resolveStocktakeLineEffectiveCap(stData, optCode);
      const prevTr = prevAll[optCode] || {};
      const prevDisp = Number(prevTr.dispatchedQtyLarge || 0);
      const prevRet = Number(prevTr.returnedQtyLarge || 0);
      const currRem =
        prevTr.remainingQtyLarge !== undefined
          ? Number(prevTr.remainingQtyLarge)
          : roundQty(Math.max(0, lineCap - prevDisp + prevRet));
      prevAll[optCode] = {
        dispatchedQtyLarge: roundQty(prevDisp),
        returnedQtyLarge: roundQty(Math.max(0, prevRet + delta)),
        remainingQtyLarge: roundQty(Math.max(0, currRem + delta)),
        lastReturnedAt: nowIso,
      };
      stUpdatesByStId[stId] = prevAll;
      return;
    }

    if (entry.isOpeningLot) {
      const prodKey = String(entry.meta?.productId || entry.meta?.productCode || "").trim();
      const wrap = reads.obSnapsMap[prodKey];
      if (!wrap || !wrap.snap.exists) return;
      const pData = wrap.snap.data() || {};
      const optCode =
        entry.meta?.optionCode && !/-ANY$/i.test(String(entry.meta.optionCode).trim())
          ? String(entry.meta.optionCode).trim()
          : pid.replace(/^OB-/, "");
      const prevAll = obUpdatesByProd[prodKey] || { ...(pData.openingLotTracking || {}) };
      const matchedOpt = (Array.isArray(pData.packagingOptions) ? pData.packagingOptions : []).find(
        (o) => String(o.optionCode || `${pData.code || prodKey}-${o.suffix || "A"}`) === optCode
      );
      const obQtyLarge =
        Number(matchedOpt?.openingQtyLarge || 0) > 0
          ? Number(matchedOpt.openingQtyLarge)
          : Number(matchedOpt?.openingQtySmall || 0) > 0
          ? roundQty(Number(matchedOpt.openingQtySmall) / Math.max(1, Number(matchedOpt?.packagingRatio || pData.packagingRatio || 1)))
          : 0;
      const prevTr = prevAll[optCode] || {};
      const prevDisp = Number(prevTr.dispatchedQtyLarge || 0);
      const prevRet = Number(prevTr.returnedQtyLarge || 0);
      const currRem =
        prevTr.remainingQtyLarge !== undefined
          ? Number(prevTr.remainingQtyLarge)
          : roundQty(Math.max(0, obQtyLarge - prevDisp + prevRet));
      prevAll[optCode] = {
        dispatchedQtyLarge: roundQty(prevDisp),
        returnedQtyLarge: roundQty(Math.max(0, prevRet + delta)),
        remainingQtyLarge: roundQty(Math.max(0, currRem + delta)),
        lastReturnedAt: nowIso,
      };
      obUpdatesByProd[prodKey] = prevAll;
      return;
    }

    const wrap = reads.floorSnapsMap[pid];
    if (!wrap) return;
    if (wrap.snap.exists) {
      const pData = wrap.snap.data() || {};
      if (pData.isReturnPallet && entry.isNewReturnPallet) {
        const ratio = Math.max(1, Number(entry.meta?.packagingRatio || pData.packagingRatio || 1));
        const unitCost = Number(entry.meta?.unitCostPerLarge ?? pData.costPerLarge ?? 0);
        const alreadyDispatched = Number(pData.dispatchedQtyLarge || 0);
        const newAbsQty = Math.max(0, Number(entry.nextAbsQtyLarge || 0));
        const availDate = String(payload?.stockReturnDate || pData.availableFromDate || nowIso.slice(0, 10)).slice(0, 10);
        tx.update(wrap.ref, {
          qtyLarge: newAbsQty,
          qtySmall: roundQty(newAbsQty * ratio),
          returnedQtyLarge: newAbsQty,
          remainingQtyLarge: roundQty(Math.max(0, newAbsQty - alreadyDispatched)),
          costPerLarge: unitCost,
          costPerSmall: ratio > 0 ? unitCost / ratio : 0,
          palletTotalCost: roundMoney(newAbsQty * unitCost),
          availableFromDate: availDate,
          updatedAt: nowIso,
          lastReturnedAt: nowIso,
        });
      } else {
        const qtyLarge = Number(pData.qtyLarge || 0);
        const prevDisp = Number(pData.dispatchedQtyLarge || 0);
        const prevRet = Number(pData.returnedQtyLarge || 0);
        const currRem =
          pData.remainingQtyLarge !== undefined
            ? Number(pData.remainingQtyLarge)
            : roundQty(Math.max(0, qtyLarge - prevDisp + prevRet));
        tx.update(wrap.ref, {
          returnedQtyLarge: roundQty(Math.max(0, prevRet + delta)),
          remainingQtyLarge: roundQty(Math.max(0, currRem + delta)),
          lastReturnedAt: nowIso,
          lastReturnTripId: tripId,
        });
      }
    } else if (entry.isNewReturnPallet && delta > 0) {
      const m = entry.meta || {};
      const ratio = Math.max(1, Number(m.packagingRatio || 1));
      const qtyLarge = roundQty(entry.nextAbsQtyLarge || delta);
      const qtySmall = roundQty(qtyLarge * ratio);
      const unitCost = Math.max(0, Number(m.unitCostPerLarge || 0));
      tx.set(wrap.ref, {
        palletId: pid,
        palletNumber: pid,
        isReturnPallet: true,
        status: "return_accepted",
        stagingStatus: "return_accepted",
        sourceTripId: tripId,
        orderNumber: `RET LO-${payload?.loadingOrderNumber || ""}`.trim(),
        productId: m.productId || "",
        productCode: m.productCode || "",
        optionSuffix: m.optionSuffix || "A",
        optionCode: m.optionCode || `${m.productCode || ""}-${m.optionSuffix || "A"}`,
        productNameAr: m.nameAr || "",
        productNameEn: m.nameEn || "",
        packagingRatio: ratio,
        qtyLarge,
        qtySmall,
        dispatchedQtyLarge: 0,
        returnedQtyLarge: qtyLarge,
        remainingQtyLarge: qtyLarge,
        costPerLarge: unitCost,
        costPerSmall: ratio > 0 ? unitCost / ratio : 0,
        palletTotalCost: roundMoney(qtyLarge * unitCost),
        batchRangeDisplay: `RET-${payload?.loadingOrderNumber || tripId.slice(-6)}`,
        availableFromDate: String(payload?.stockReturnDate || nowIso.slice(0, 10)).slice(0, 10),
        acceptedAt: nowIso,
        acceptedBy: actor.effectiveUserId,
        acceptedByName: actor.effectiveUserName,
        createdAt: nowIso,
      });
    }
  });

  Object.entries(obUpdatesByProd).forEach(([prodKey, nextTracking]) => {
    tx.update(reads.obSnapsMap[prodKey].ref, { openingLotTracking: nextTracking });
  });

  Object.entries(stUpdatesByStId).forEach(([stId, nextTracking]) => {
    tx.update(reads.stSnapsMap[stId].ref, { stocktakeLotTracking: nextTracking });
  });
}

export const salesSubmitReturnStep = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const mode = String(data.mode || "submit_step").trim();
    const tripId = String(data.tripId || "").trim();
    const payload = data.payload || {};

    if (!tripId) {
      throw new HttpsError("invalid-argument", "tripId is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    let tripOrderIds = [];

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      const existing = dispSnap.exists ? dispSnap.data() : {};
      tripOrderIds = Array.from(
        new Set([
          ...(Array.isArray(existing.orderIds) ? existing.orderIds : []),
          ...(Array.isArray(payload.orderIds) ? payload.orderIds : []),
        ].filter(Boolean))
      );

      if (mode === "assign_task") {
        const taskEntry = data.taskEntry;
        const taskAuditEntry = data.taskAuditEntry;
        if (!taskEntry) {
          throw new HttpsError("invalid-argument", "taskEntry is required.");
        }
        const prevTasks = Array.isArray(existing.returnSettlementTasks)
          ? existing.returnSettlementTasks
          : [];
        const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];

        tx.set(
          dispRef,
          {
            ...payload,
            id: tripId,
            returnSettlementTasks: [...prevTasks, taskEntry],
            auditTrail: taskAuditEntry ? [...prevAudit, taskAuditEntry] : prevAudit,
            updatedAt: nowIso,
            updatedBy: actor.effectiveUserId,
            updatedByName: actor.effectiveUserName,
          },
          { merge: true }
        );

        writeAuditLogInTx(tx, db, {
          action: "assign_return_settlement_task",
          module: "sales",
          collectionName: "truck_dispatches",
          docId: tripId,
          actor,
          summary: `Assigned return settlement task ${taskEntry.id} on ${tripId}`,
          after: { taskId: taskEntry.id },
        });
        return;
      }

      if (mode === "auto_clear") {
        const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];
        const clearAudit = data.clearAudit;
        tx.set(
          dispRef,
          {
            ...payload,
            id: tripId,
            auditTrail: clearAudit ? [...prevAudit, clearAudit] : prevAudit,
            updatedAt: nowIso,
            updatedBy: actor.effectiveUserId,
            updatedByName: actor.effectiveUserName,
          },
          { merge: true }
        );

        writeAuditLogInTx(tx, db, {
          action: "auto_clear_return_variance",
          module: "sales",
          collectionName: "truck_dispatches",
          docId: tripId,
          actor,
          summary: `Auto-cleared return discrepancy on ${tripId} -> ${payload.returnHandshakeStatus || "pending_wh_confirm"}`,
          after: { returnHandshakeStatus: payload.returnHandshakeStatus || "pending_wh_confirm" },
        });
        return;
      }

      // Standard submit_step ('warehouse' | 'accountant')
      const submitRole = String(data.submitRole || "").trim();
      if (submitRole !== "warehouse" && submitRole !== "accountant") {
        throw new HttpsError(
          "invalid-argument",
          "submitRole must be 'warehouse' or 'accountant'."
        );
      }

      // Server-side Separation-of-Duties guard for two-party handshake (unless General Admin)
      if (!caller.isGeneralAdmin) {
        if (
          submitRole === "accountant" &&
          existing.whReturnConfirmedBy &&
          existing.whReturnConfirmedBy === actor.effectiveUserId
        ) {
          throw new HttpsError(
            "permission-denied",
            "Separation of Duties violation: Warehouse receiver cannot self-confirm Accounting alignment."
          );
        }
        if (
          submitRole === "warehouse" &&
          existing.accountantReturnSubmittedBy &&
          existing.accountantReturnSubmittedBy === actor.effectiveUserId
        ) {
          throw new HttpsError(
            "permission-denied",
            "Separation of Duties violation: Accounting submitter cannot self-confirm Warehouse physical receipt."
          );
        }
      }

      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];
      const returnAuditEntry = data.returnAuditEntry;
      const mergedAudit = returnAuditEntry ? [...prevAudit, returnAuditEntry] : prevAudit;

      let returnPalletPlan = null;
      let returnPalletReads = null;
      if (submitRole === "warehouse" && payload.returnPalletDestinations) {
        returnPalletPlan = buildReturnPalletPlan({ tripId, existing, payload });
        returnPalletReads = await readReturnPalletPlanInTx(tx, db, returnPalletPlan);
      }

      const stepUpdate = {
        ...payload,
        id: tripId,
        auditTrail: mergedAudit,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
        updatedAt: nowIso,
      };
      if (submitRole === "accountant") {
        stepUpdate.accountantReturnSubmittedBy = actor.effectiveUserId;
        stepUpdate.accountantReturnSubmittedByName = actor.effectiveUserName;
        stepUpdate.accountantReturnSubmittedAt = nowIso;
      } else {
        stepUpdate.whReturnConfirmedBy = actor.effectiveUserId;
        stepUpdate.whReturnConfirmedByName = actor.effectiveUserName;
        stepUpdate.whReturnConfirmedAt = nowIso;
        if (returnPalletPlan && returnPalletReads) {
          writeReturnPalletPlanInTx({
            tx,
            plan: returnPalletPlan,
            reads: returnPalletReads,
            tripId,
            payload,
            nowIso,
            actor,
          });
          stepUpdate.whRestoredByCol = returnPalletPlan.nextRestoredByCol;
          stepUpdate.whReturnPalletProcessed = true;
        }
      }

      tx.set(dispRef, stepUpdate, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: `submit_return_step_${submitRole}`,
        module: "sales",
        collectionName: "truck_dispatches",
        docId: tripId,
        actor,
        summary: `${submitRole} submitted return step on ${tripId} -> ${stepUpdate.returnHandshakeStatus}`,
        before: { returnHandshakeStatus: existing.returnHandshakeStatus || "none" },
        after: { returnHandshakeStatus: stepUpdate.returnHandshakeStatus },
      });
    });

    await reconcilePendingStockDispatchesCore(db, actor).catch((e) =>
      console.error("Post-return stock reconcile warn:", e)
    );

    for (const oid of tripOrderIds) {
      await syncOrderDeliveryGlCore(db, oid, actor).catch((e) =>
        console.error(`Post-return-step GL sync warn (${oid}):`, e)
      );
    }

    return { success: true, tripId };
  }
);

export const salesFinalizeReturnHandshake = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Finalizing admin settlement, variance write-off, or reopening returns requires General Admin privileges."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const tripId = String(data.tripId || "").trim();
    const actionType = String(data.actionType || "").trim(); // 'admin_settle_both' | 'admin_writeoff' | 'admin_reopen'
    const reason = String(data.reason || "").trim();
    const payload = data.payload || {};

    if (!tripId || !["admin_settle_both", "admin_writeoff", "admin_reopen"].includes(actionType)) {
      throw new HttpsError("invalid-argument", "Valid tripId and admin actionType are required.");
    }
    if ((actionType === "admin_writeoff" || actionType === "admin_reopen") && !reason) {
      throw new HttpsError("invalid-argument", "Mandatory audit reason is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    let tripOrderIds = [];

    const fallbackCostsByCol = {};
    if (actionType === "admin_writeoff") {
      const prodsSnap = await db.collection("finished_products").get();
      prodsSnap.docs.forEach((pSnap) => {
        const pData = pSnap.data() || {};
        const code = String(pData.code || pSnap.id || "").trim();
        (Array.isArray(pData.packagingOptions) ? pData.packagingOptions : []).forEach((opt) => {
          const obCost = Math.max(0, Number(opt?.openingCostPerLarge || 0));
          if (obCost <= 0) return;
          const sfx = String(opt?.suffix || "A").trim();
          if (code) {
            fallbackCostsByCol[`${code}::${sfx}`] = obCost;
            if (!fallbackCostsByCol[code]) fallbackCostsByCol[code] = obCost;
          }
        });
      });
    }

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const woJeRef = db.collection("journal_entries").doc(`JE-RET-WO-${tripId}`);
      const woRevRef = db.collection("journal_entries").doc(`JE-REV-RET-WO-${tripId}`);

      const [dispSnap, linksSnap, woJeSnap, woRevSnap] = await Promise.all([
        tx.get(dispRef),
        tx.get(linksRef),
        tx.get(woJeRef),
        tx.get(woRevRef),
      ]);
      if (!dispSnap.exists && actionType === "admin_reopen") {
        throw new HttpsError("not-found", `Dispatch ${tripId} not found.`);
      }
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const existing = dispSnap.exists ? dispSnap.data() : {};
      tripOrderIds = Array.from(
        new Set([
          ...(Array.isArray(existing.orderIds) ? existing.orderIds : []),
          ...(Array.isArray(payload.orderIds) ? payload.orderIds : []),
        ].filter(Boolean))
      );
      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];
      const auditEntry = data.auditEntry;

      let returnPalletPlan = null;
      let returnPalletReads = null;
      if (
        actionType !== "admin_reopen" &&
        !existing.whReturnConfirmedAt &&
        payload.returnPalletDestinations
      ) {
        returnPalletPlan = buildReturnPalletPlan({ tripId, existing, payload });
        returnPalletReads = await readReturnPalletPlanInTx(tx, db, returnPalletPlan);
      }

      const updateFields = {
        ...payload,
        id: tripId,
        auditTrail: auditEntry ? [...prevAudit, auditEntry] : prevAudit,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
        updatedAt: nowIso,
      };

      if (actionType === "admin_reopen") {
        updateFields.returnHandshakeStatus = "discrepancy_pending_accounting";
        updateFields.dispatchStatus = "dispatched";
        updateFields.adminReopenReason = reason;
        updateFields.adminReopenedBy = actor.effectiveUserId;
        updateFields.adminReopenedByName = actor.effectiveUserName;
        updateFields.adminReopenedAt = nowIso;

        const prevWoId = String(existing.returnWriteOffJeId || "").trim();
        if (woJeSnap.exists && !woRevSnap.exists && (!prevWoId || prevWoId === woJeSnap.id)) {
          const revWoJe = buildServerReversalJournalEntry(
            { id: woJeSnap.id, ...woJeSnap.data() },
            reason,
            actor.effectiveUserName
          );
          if (revWoJe) {
            revWoJe.id = `JE-REV-RET-WO-${tripId}`;
            revWoJe.entryNumber = revWoJe.id;
            revWoJe.sourceDocType = "truck_return_writeoff_reversal";
            assertBalancedJournalEntryServer(revWoJe);
            tx.set(woRevRef, revWoJe);
            updateFields.returnWriteOffJePosted = false;
          }
        }
      } else {
        if (!existing.whReturnConfirmedAt) {
          updateFields.whReturnConfirmedBy = actor.effectiveUserId;
          updateFields.whReturnConfirmedByName = actor.effectiveUserName;
          updateFields.whReturnConfirmedAt = nowIso;
          if (returnPalletPlan && returnPalletReads) {
            writeReturnPalletPlanInTx({
              tx,
              plan: returnPalletPlan,
              reads: returnPalletReads,
              tripId,
              payload,
              nowIso,
              actor,
            });
            updateFields.whRestoredByCol = returnPalletPlan.nextRestoredByCol;
            updateFields.whReturnPalletProcessed = true;
          }
        }
        updateFields.accountantReturnSubmittedBy = actor.effectiveUserId;
        updateFields.accountantReturnSubmittedByName = actor.effectiveUserName;
        updateFields.accountantReturnSubmittedAt = nowIso;
        if (actionType === "admin_writeoff") {
          updateFields.adminWriteOffReason = reason;
          updateFields.adminWriteOffBy = actor.effectiveUserId;
          updateFields.adminWriteOffByName = actor.effectiveUserName;
          updateFields.adminWriteOffAt = nowIso;

          const alreadyPostedWo =
            existing.returnWriteOffJePosted && woJeSnap.exists && !woRevSnap.exists;
          if (!alreadyPostedWo) {
            const woJe = buildReturnWriteOffJournalEntry({
              tripId,
              existing,
              payload,
              fallbackCostsByCol,
              reason,
              accountingLinks,
              actorName: actor.effectiveUserName,
              nowIso,
            });
            if (woJe) {
              if (woJeSnap.exists || woRevSnap.exists) {
                const repostId = `JE-RET-WO-${tripId}-R${Date.now()}`;
                woJe.id = repostId;
                woJe.entryNumber = repostId;
              }
              assertBalancedJournalEntryServer(woJe);
              tx.set(db.collection("journal_entries").doc(woJe.id), woJe);
              updateFields.returnWriteOffJePosted = true;
              updateFields.returnWriteOffJeId = woJe.id;
            }
          }
        }
      }

      tx.set(dispRef, updateFields, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: `finalize_return_${actionType}`,
        module: "sales",
        collectionName: "truck_dispatches",
        docId: tripId,
        actor,
        summary: `General Admin ${actionType} on ${tripId}${reason ? `: ${reason}` : ""}`,
        before: { returnHandshakeStatus: existing.returnHandshakeStatus || "none" },
        after: { returnHandshakeStatus: updateFields.returnHandshakeStatus },
      });
    });

    await reconcilePendingStockDispatchesCore(db, actor).catch((e) =>
      console.error("Post-finalize-return stock reconcile warn:", e)
    );

    for (const oid of tripOrderIds) {
      await syncOrderDeliveryGlCore(db, oid, actor).catch((e) =>
        console.error(`Post-finalize-return GL sync warn (${oid}):`, e)
      );
    }

    return { success: true, tripId, actionType };
  }
);

export const salesMintPrintDocNumber = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const kind = data.kind === "return" ? "return" : "dispatch";
    const counterDocId = kind === "return" ? "return_doc_counter" : "dispatch_doc_counter";
    const prefix = kind === "return" ? "RET-" : "DD-";

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const minted = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_config").doc(counterDocId);
      const snap = await tx.get(counterRef);
      const currentSeq = snap.exists ? Number(snap.data()?.lastSeq || 0) : 0;
      const incremented = currentSeq + 1;
      const formattedNumber = formatSeqDocNumber(prefix, incremented, 5);

      tx.set(
        counterRef,
        {
          lastSeq: incremented,
          lastDocNumber: formattedNumber,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: kind === "return" ? "mint_return_doc_number" : "mint_dispatch_doc_number",
        module: "sales",
        collectionName: "system_config",
        docId: counterDocId,
        actor,
        summary: `Minted sequential document number ${formattedNumber}`,
        after: { seq: incremented, docNumber: formattedNumber },
      });

      return { seq: incremented, docNumber: formattedNumber };
    });

    if (kind === "return") {
      return { returnDocSeq: minted.seq, returnDocNumber: minted.docNumber };
    }
    return { docSeq: minted.seq, docNumber: minted.docNumber };
  }
);

export const salesCommitPrintedDocument = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const tripId = String(data.tripId || "").trim();
    const kind = data.kind === "return" ? "return" : "dispatch";
    const printPayload = data.printPayload || {};
    const registryEntry = data.registryEntry || null;

    if (!tripId) {
      throw new HttpsError("invalid-argument", "tripId is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);

      let priorDocs = [];
      let regDocExists = false;
      if (kind === "dispatch" && registryEntry?.docNumber) {
        const regRef = db.collection("dispatch_documents").doc(registryEntry.docNumber);
        const [regSnap, tripRegsSnap] = await Promise.all([
          tx.get(regRef),
          tx.get(db.collection("dispatch_documents").where("tripId", "==", tripId)),
        ]);
        regDocExists = regSnap.exists;
        priorDocs = tripRegsSnap.docs;
      }

      // --- WRITE PHASE ---
      if (kind === "dispatch" && registryEntry?.docNumber) {
        if (!regDocExists) {
          tx.set(
            db.collection("dispatch_documents").doc(registryEntry.docNumber),
            registryEntry
          );
        }
        for (const docSnap of priorDocs) {
          const rData = docSnap.data();
          if (!rData || rData.storedStatus === "superseded") continue;
          if (rData.docNumber === registryEntry.docNumber) continue;
          tx.update(docSnap.ref, {
            storedStatus: "superseded",
            supersededAt: rData.supersededAt || nowIso,
            supersededBy: rData.supersededBy || actor.effectiveUserName,
            supersededByDocNumber: registryEntry.docNumber,
            supersededReasonAr: `تم إصدار مستند صرف أحدث (${registryEntry.docNumber})`,
            supersededReasonEn: `Superseded by newer dispatch document (${registryEntry.docNumber})`,
          });
        }
      }

      if (dispSnap.exists || Object.keys(printPayload).length > 0) {
        tx.set(dispRef, printPayload, { merge: true });
      }

      writeAuditLogInTx(tx, db, {
        action: kind === "return" ? "commit_return_print" : "commit_dispatch_print",
        module: "sales",
        collectionName: "truck_dispatches",
        docId: tripId,
        actor,
        summary: `Recorded ${kind} print (${registryEntry?.docNumber || printPayload.latestReturnDocNumber || printPayload.latestDispatchDocNumber || tripId})`,
        after: {
          docNumber:
            registryEntry?.docNumber ||
            printPayload.latestReturnDocNumber ||
            printPayload.latestDispatchDocNumber ||
            null,
        },
      });
    });

    return { success: true, tripId };
  }
);
