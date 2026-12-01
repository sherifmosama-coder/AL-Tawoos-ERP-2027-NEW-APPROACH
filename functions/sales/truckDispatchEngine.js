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
  computePalletDeltaMap,
  computeTripSkuWeightedCost,
  roundMoney,
  roundQty,
} from "./palletCogsHelpers.js";

function formatSeqDocNumber(prefix, seq, padLen = 5) {
  const n = Math.max(1, Math.floor(Number(seq) || 0));
  return `${prefix}${String(n).padStart(padLen, "0")}`;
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

    if (!tripId || !payload) {
      throw new HttpsError("invalid-argument", "tripId and dispatch payload are required.");
    }

    const orderIds = Array.isArray(payload.orderIds)
      ? payload.orderIds.filter(Boolean)
      : [];
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      const existing = dispSnap.exists ? dispSnap.data() : null;

      const orderRefs = orderIds.map((oid) => db.collection("sales_orders").doc(oid));
      const orderSnaps = orderRefs.length > 0
        ? await Promise.all(orderRefs.map((ref) => tx.get(ref)))
        : [];

      let activeRegistryDocs = [];
      if (isEditDispatch) {
        const regSnap = await tx.get(
          db.collection("dispatch_documents").where("tripId", "==", tripId)
        );
        activeRegistryDocs = regSnap.docs;
      }

      const nextCols = Array.isArray(payload.columns) ? payload.columns : [];
      const palletDeltaMap = computePalletDeltaMap({
        prevColumns: existing?.columns || [],
        nextColumns: nextCols,
      });

      const floorDeltas = Object.values(palletDeltaMap).filter(
        (d) => !d.palletId.startsWith("OB-") && Math.abs(d.deltaQtyLarge) > 0.0001
      );
      const obDeltas = Object.values(palletDeltaMap).filter(
        (d) => d.palletId.startsWith("OB-") && Math.abs(d.deltaQtyLarge) > 0.0001
      );

      const floorPalletRefs = floorDeltas.map((d) =>
        db.collection("staged_floor_pallets").doc(d.palletId)
      );
      const floorPalletSnaps = floorPalletRefs.length > 0
        ? await Promise.all(floorPalletRefs.map((ref) => tx.get(ref)))
        : [];

      const uniqueObProdIds = [
        ...new Set(
          obDeltas
            .map((d) => String(d.productId || d.productCode || "").trim())
            .filter(Boolean)
        ),
      ];
      const obProdRefs = uniqueObProdIds.map((pid) =>
        db.collection("finished_products").doc(pid)
      );
      const obProdSnaps = obProdRefs.length > 0
        ? await Promise.all(obProdRefs.map((ref) => tx.get(ref)))
        : [];

      const tripSkuCostsByCol = { ...(payload.tripSkuCostsByCol || {}) };
      nextCols.forEach((col) => {
        if (!col?.colKey) return;
        const calc = computeTripSkuWeightedCost({
          allocations: col.palletAllocations || [],
        });
        tripSkuCostsByCol[col.colKey] = {
          colKey: col.colKey,
          productId: col.productId || "",
          productCode: col.productCode || "",
          optionSuffix: col.optionSuffix || "A",
          optionCode: col.optionCode || "",
          packagingRatio: Number(col.packagingRatio || 1),
          totalDispatchedQty: Number(col.totalDispatchedQty || 0),
          weightedCostPerLarge: calc.weightedCostPerLarge,
          totalPalletCost: calc.totalCost,
        };
      });

      // Validate running balances before any writes
      floorDeltas.forEach((d, idx) => {
        const snap = floorPalletSnaps[idx];
        if (!snap.exists) {
          throw new HttpsError(
            "not-found",
            `Selected pallet ${d.palletId} does not exist.`
          );
        }
        const pData = snap.data() || {};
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

      // --- WRITE PHASE ---
      floorDeltas.forEach((d, idx) => {
        const snap = floorPalletSnaps[idx];
        const pData = snap.data() || {};
        const qtyLarge = Number(pData.qtyLarge || 0);
        const prevDisp = Number(pData.dispatchedQtyLarge || 0);
        const prevRet = Number(pData.returnedQtyLarge || 0);
        const currRem =
          pData.remainingQtyLarge !== undefined
            ? Number(pData.remainingQtyLarge)
            : roundQty(Math.max(0, qtyLarge - prevDisp + prevRet));
        const nextDisp = roundQty(Math.max(0, prevDisp + d.deltaQtyLarge));
        const nextRem = roundQty(Math.max(0, currRem - d.deltaQtyLarge));
        tx.update(floorPalletRefs[idx], {
          dispatchedQtyLarge: nextDisp,
          remainingQtyLarge: nextRem,
          lastDispatchedAt: nowIso,
          lastDispatchTripId: tripId,
        });
      });

      const obProdDataById = {};
      obProdSnaps.forEach((snap, idx) => {
        if (!snap.exists) return;
        obProdDataById[uniqueObProdIds[idx]] = {
          ref: obProdRefs[idx],
          data: snap.data() || {},
        };
      });
      const updatedObTrackingByProdId = {};
      obDeltas.forEach((d) => {
        const prodKey = String(d.productId || d.productCode || "").trim();
        const prodWrap = obProdDataById[prodKey];
        if (!prodWrap) return;
        const pData = prodWrap.data;
        const optCode =
          d.optionCode || d.palletId.replace(/^OB-/, "");
        const prevTrackingAll =
          updatedObTrackingByProdId[prodKey] ||
          { ...(pData.openingLotTracking || {}) };
        const matchedOpt = (Array.isArray(pData.packagingOptions)
          ? pData.packagingOptions
          : []
        ).find(
          (o) =>
            String(o.optionCode || `${pData.code || prodKey}-${o.suffix || "A"}`) === optCode
        );
        const obQtyLarge = Number(matchedOpt?.openingQtyLarge || 0);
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
      Object.entries(updatedObTrackingByProdId).forEach(([prodKey, nextTracking]) => {
        tx.update(obProdDataById[prodKey].ref, {
          openingLotTracking: nextTracking,
        });
      });

      tx.set(dispRef, { ...payload, id: tripId, tripSkuCostsByCol }, { merge: true });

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
        summary: `${isEditDispatch ? "Updated" : "Confirmed"} dispatch ${tripId} (${orderIds.length} order(s))`,
        before: existing ? { dispatchStatus: existing.dispatchStatus } : null,
        after: { dispatchStatus: payload.dispatchStatus, orderIds },
      });
    });

    return { success: true, tripId, orderIds };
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
      targetDeltas[targetPalletId] = {
        targetPalletId,
        isOpeningLot: String(targetPalletId).startsWith("OB-"),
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
  Object.values(targetDeltas).forEach((entry) => {
    if (entry.isOpeningLot) {
      const pid = String(entry.meta?.productId || entry.meta?.productCode || "").trim();
      if (pid && !obProdIds.includes(pid)) obProdIds.push(pid);
    } else {
      floorPalletIds.push(entry.targetPalletId);
    }
  });

  return { targetDeltas, nextRestoredByCol, floorPalletIds, obProdIds };
}

async function readReturnPalletPlanInTx(tx, db, plan) {
  const floorRefs = plan.floorPalletIds.map((pid) => db.collection("staged_floor_pallets").doc(pid));
  const obRefs = plan.obProdIds.map((pid) => db.collection("finished_products").doc(pid));

  const [floorSnaps, obSnaps] = await Promise.all([
    floorRefs.length > 0 ? Promise.all(floorRefs.map((r) => tx.get(r))) : Promise.resolve([]),
    obRefs.length > 0 ? Promise.all(obRefs.map((r) => tx.get(r))) : Promise.resolve([]),
  ]);

  const floorSnapsMap = {};
  floorRefs.forEach((ref, i) => {
    floorSnapsMap[plan.floorPalletIds[i]] = { ref, snap: floorSnaps[i] };
  });
  const obSnapsMap = {};
  obRefs.forEach((ref, i) => {
    obSnapsMap[plan.obProdIds[i]] = { ref, snap: obSnaps[i] };
  });

  return { floorSnapsMap, obSnapsMap };
}

function writeReturnPalletPlanInTx({ tx, plan, reads, tripId, payload, nowIso, actor }) {
  const obUpdatesByProd = {};

  Object.values(plan.targetDeltas).forEach((entry) => {
    const pid = entry.targetPalletId;
    const delta = entry.deltaQtyLarge;

    if (entry.isOpeningLot) {
      const prodKey = String(entry.meta?.productId || entry.meta?.productCode || "").trim();
      const wrap = reads.obSnapsMap[prodKey];
      if (!wrap || !wrap.snap.exists) return;
      const pData = wrap.snap.data() || {};
      const optCode = entry.meta?.optionCode || pid.replace(/^OB-/, "");
      const prevAll = obUpdatesByProd[prodKey] || { ...(pData.openingLotTracking || {}) };
      const matchedOpt = (Array.isArray(pData.packagingOptions) ? pData.packagingOptions : []).find(
        (o) => String(o.optionCode || `${pData.code || prodKey}-${o.suffix || "A"}`) === optCode
      );
      const obQtyLarge = Number(matchedOpt?.openingQtyLarge || 0);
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
        tx.update(wrap.ref, {
          qtyLarge: newAbsQty,
          qtySmall: roundQty(newAbsQty * ratio),
          returnedQtyLarge: newAbsQty,
          remainingQtyLarge: roundQty(Math.max(0, newAbsQty - alreadyDispatched)),
          costPerLarge: unitCost,
          costPerSmall: ratio > 0 ? unitCost / ratio : 0,
          palletTotalCost: roundMoney(newAbsQty * unitCost),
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

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      const existing = dispSnap.exists ? dispSnap.data() : {};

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

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(tripId);
      const dispSnap = await tx.get(dispRef);
      if (!dispSnap.exists && actionType === "admin_reopen") {
        throw new HttpsError("not-found", `Dispatch ${tripId} not found.`);
      }
      const existing = dispSnap.exists ? dispSnap.data() : {};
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
