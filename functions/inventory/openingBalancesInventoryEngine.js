/**
 * Go-Live Opening Balances — Phase 3 Inventory Posting Engine (Cloud Function).
 *
 * General Admin callable: `inventoryPostOpeningStockTab`
 * Supported `tabId`: "raw_materials" | "wip_liquids" | "finished_goods"
 * Supported `action`: "post" | "unlock"
 *
 * Uses chunked `writeBatch` (max 350 ops per batch) after full read-phase validation
 * so large catalogs never hit Firestore's 500-op transaction limit.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  compactAuditValue,
} from "../shared/serverAuthAndAudit.js";
import { getCairoTodayIso } from "../finance/bankTransactionHelpers.js";

const OPENING_SUSPENSE_CODE = "20105";
const JE_ID_BY_TAB = {
  raw_materials: "JE-OB-RAW",
  wip_liquids: "JE-OB-WIP",
  finished_goods: "JE-OB-FG",
};

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function roundQty(val, decimals = 3) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const f = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * f) / f;
}

async function commitChunkedOps(db, ops) {
  for (let i = 0; i < ops.length; i += 350) {
    const batch = db.batch();
    ops.slice(i, i + 350).forEach((fn) => fn(batch));
    await batch.commit();
  }
}

function writeAuditStandalone(ops, db, { actor, action, tab, collectionName, docId, summary, before, after, nowIso }) {
  const ref = db.collection("audit_logs").doc();
  ops.push((b) =>
    b.set(ref, {
      id: ref.id,
      action,
      module: "opening_balances",
      tab,
      collectionName,
      docId,
      summary,
      before: compactAuditValue(before),
      after: compactAuditValue(after),
      actorId: actor.effectiveUserId,
      actorName: actor.effectiveUserName,
      actorRole: actor.effectiveUserRole || "general_admin",
      timestamp: nowIso,
      createdAt: nowIso,
    })
  );
}

export const inventoryPostOpeningStockTab = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can approve, post, or unlock Opening Balances inventory tabs."
      );
    }

    const data = request.data || {};
    const tabId = String(data.tabId || "").trim();
    const action = String(data.action || "post").trim();
    const reason = String(data.reason || "").trim().slice(0, 240);

    if (!["raw_materials", "wip_liquids", "finished_goods"].includes(tabId)) {
      throw new HttpsError("invalid-argument", `Unsupported inventory tabId: ${tabId}`);
    }
    if (!["post", "unlock"].includes(action)) {
      throw new HttpsError("invalid-argument", `Unsupported action: ${action}`);
    }

    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const sessionRef = db.collection("opening_balance_sessions").doc(tabId);

    // ─── UNLOCK FOR EDIT ───
    if (action === "unlock") {
      const sessionSnap = await sessionRef.get();
      const prev = sessionSnap.exists ? sessionSnap.data() || {} : {};
      const prevHistory = Array.isArray(prev.revisionHistory) ? prev.revisionHistory : [];
      const ops = [
        (b) =>
          b.set(
            sessionRef,
            {
              tabId,
              status: "unlocked_for_edit",
              lastActiveUserId: actor.effectiveUserId,
              lastActiveUserName: actor.effectiveUserName,
              lastSavedAt: nowIso,
              revisionHistory: [
                ...prevHistory.slice(-29),
                {
                  action: "unlocked_for_edit",
                  actorId: actor.effectiveUserId,
                  actorName: actor.effectiveUserName,
                  reason: reason || "General Admin unlocked inventory tab for edit",
                  at: nowIso,
                },
              ],
            },
            { merge: true }
          ),
      ];
      writeAuditStandalone(ops, db, {
        actor,
        action: "opening_balances_unlock",
        tab: `ob_${tabId}`,
        collectionName: "opening_balance_sessions",
        docId: tabId,
        summary: `Unlocked Opening Balances tab (${tabId}) for edit`,
        before: { status: prev.status || null },
        after: { status: "unlocked_for_edit" },
        nowIso,
      });
      await commitChunkedOps(db, ops);
      return { success: true, tabId, status: "unlocked_for_edit" };
    }

    // ─── POST & LOCK TAB ───
    const [configSnap, linksSnap, sessionSnap, recsSnap] = await Promise.all([
      db.collection("system_config").doc("opening_balances_config").get(),
      db.collection("system_config").doc("accounting_links").get(),
      sessionRef.get(),
      db.collection("opening_balance_records").where("tabId", "==", tabId).get(),
    ]);

    const configData = configSnap.exists ? configSnap.data() || {} : {};
    const cutoverDate = /^\d{4}-\d{2}-\d{2}$/.test(String(configData.cutoverDate || ""))
      ? String(configData.cutoverDate)
      : getCairoTodayIso();
    const links = linksSnap.exists ? linksSnap.data() || {} : {};
    const prevSession = sessionSnap.exists ? sessionSnap.data() || {} : {};
    const nextVersion = (Number(prevSession.postedVersion) || 0) + 1;
    const records = recsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => r.recordKind !== "tab_attachment" && r.recordKind !== "session_entry");

    const jeId = JE_ID_BY_TAB[tabId];
    const jeRef = db.collection("journal_entries").doc(jeId);
    const lines = [];
    const ops = [];
    let totalItems = 0;
    let completedItems = 0;
    let totalDebitEgp = 0;

    if (tabId === "raw_materials") {
      const rawGl = String(links?.rawInventoryGlCode || links?.rawMaterialsInventoryAccount?.code || "1020201");
      const strategicGl = String(links?.strategicInventoryGlCode || links?.strategicInventoryAccount?.code || "1020204");
      const [itemsSnap, existingLedgerSnap] = await Promise.all([
        db.collection("items").get(),
        db.collection("stock_ledger").where("originModule", "==", "opening_balances").get(),
      ]);

      const itemsById = {};
      itemsSnap.docs.forEach((d) => {
        itemsById[d.id] = { ref: d.ref, data: d.data() || {} };
      });
      const existingLedgerByKey = {};
      existingLedgerSnap.docs.forEach((d) => {
        const ld = d.data() || {};
        if (ld.isOpeningBalance) {
          existingLedgerByKey[d.id] = { ref: d.ref, data: ld };
        }
      });

      const activeLots = records.filter((r) => !r.isDeleted && Number(r.qtySmall) > 0);
      const touchedItemDeltas = {}; // itemId -> { [suffix]: { qty, value, wh, cost, batchNo } }
      const writtenLedgerIds = new Set();
      totalItems = itemsSnap.docs.filter((d) => !d.data().isDeleted && !d.data().isStocklessUtility).length;
      const countedVariants = new Set();

      for (const r of activeLots) {
        const itemId = String(r.itemCode || "").trim();
        const itemEntry = itemsById[itemId];
        if (!itemEntry) continue;

        const suffix = String(r.suffix || "A").trim().toUpperCase();
        const qty = roundQty(Math.max(0, Number(r.qtySmall) || 0));
        const unitCost = Math.max(0, Number(r.unitCost) || 0);
        const totalValue = round2(qty * unitCost);
        const ledgerId = `OB-RAW-${String(r.entityId || r.id.replace(/^OBREC-raw_materials-/, ""))}`;
        writtenLedgerIds.add(ledgerId);
        countedVariants.add(`${itemId}::${suffix}`);

        const prevQty = Number(existingLedgerByKey[ledgerId]?.data?.qty || 0);
        (touchedItemDeltas[itemId] ||= {});
        const slot = (touchedItemDeltas[itemId][suffix] ||= {
          newQty: 0,
          prevQty: 0,
          value: 0,
          wh: r.warehouse || "WH-01",
          batchNo: r.batchNo || "OB-LOT",
          expiryDate: r.expiryDate || "",
        });
        slot.newQty = roundQty(slot.newQty + qty);
        slot.prevQty = roundQty(slot.prevQty + prevQty);
        slot.value = round2(slot.value + totalValue);

        ops.push((b) =>
          b.set(
            db.collection("stock_ledger").doc(ledgerId),
            {
              action: "opening_balance",
              docType: "opening_balance",
              originModule: "opening_balances",
              isOpeningBalance: true,
              isDeleted: false,
              lotNumber: r.batchNo || ledgerId,
              itemId,
              variantCode: r.variantCode || `${itemId}-${suffix}`,
              materialNameAr: r.nameAr || itemEntry.data.nameAr || itemId,
              materialNameEn: r.nameEn || itemEntry.data.nameEn || "",
              qty,
              unit: r.smallUnit || itemEntry.data.smallUnit || "وحدة",
              warehouse: r.warehouse || "WH-01",
              unitPrice: unitCost,
              totalValue,
              currency: "EGP",
              batchNo: r.batchNo || "OB-LOT",
              expiryDate: r.expiryDate || "",
              supplierId: "INITIAL_BALANCE",
              supplierName: "رصيد افتتاحي أولي",
              receiptDate: cutoverDate,
              receivedBy: actor.effectiveUserName,
              countBreakdown: r.countBreakdown || null,
              notes: r.notes || "",
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );

        if (totalValue >= 0.01) {
          const isStrat =
            (Array.isArray(itemEntry.data.flags) && itemEntry.data.flags.includes("S")) ||
            String(itemId).toUpperCase().startsWith("S-");
          totalDebitEgp = round2(totalDebitEgp + totalValue);
          lines.push({
            accountCode: isStrat ? strategicGl : rawGl,
            accountNameAr: isStrat ? "مخزون خامات استراتيجية" : "مخزون المواد الخام",
            nature: "debit",
            debit: totalValue,
            credit: 0,
            subledgerType: "inventory",
            subledgerId: r.variantCode || itemId,
            subledgerName: `${r.nameAr || itemId}${r.batchNo ? ` (${r.batchNo})` : ""}`,
            notes: r.notes || `رصيد افتتاحي ${r.variantCode || itemId}`,
          });
        }
      }

      // Soft-delete removed opening lots & include negative delta
      for (const [ledgerId, ex] of Object.entries(existingLedgerByKey)) {
        if (writtenLedgerIds.has(ledgerId) || ex.data.isDeleted) continue;
        const prevQty = Number(ex.data.qty || 0);
        const itemId = String(ex.data.itemId || "");
        const suffix = String(ex.data.variantCode || "").split("-").pop() || "A";
        if (prevQty > 0 && itemsById[itemId]) {
          (touchedItemDeltas[itemId] ||= {});
          const slot = (touchedItemDeltas[itemId][suffix] ||= { newQty: 0, prevQty: 0, value: 0, wh: "WH-01", batchNo: "" });
          slot.prevQty = roundQty(slot.prevQty + prevQty);
        }
        ops.push((b) =>
          b.set(ex.ref, { isDeleted: true, qty: 0, totalValue: 0, updatedAt: nowIso }, { merge: true })
        );
      }

      // Validate downstream stock consumption & update items/{itemId}
      for (const [itemId, suffixes] of Object.entries(touchedItemDeltas)) {
        const itemEntry = itemsById[itemId];
        if (!itemEntry) continue;
        const vars = Array.isArray(itemEntry.data.variations) ? [...itemEntry.data.variations] : [];
        let itemTotalStock = 0;

        for (let i = 0; i < vars.length; i++) {
          const v = vars[i];
          const sfx = String(v?.suffix || "A").toUpperCase();
          const slot = suffixes[sfx];
          if (!slot) {
            itemTotalStock = roundQty(itemTotalStock + (Number(v?.stock) || 0));
            continue;
          }
          const delta = roundQty(slot.newQty - slot.prevQty);
          const currStock = Number(v?.stock) || 0;
          const nextStock = roundQty(currStock + delta);
          if (nextStock < -0.001) {
            throw new HttpsError(
              "failed-precondition",
              `Cannot reduce opening stock for ${itemId}-${sfx} below already-consumed quantity (current: ${currStock}, delta: ${delta}).`
            );
          }
          const weightedCost = slot.newQty > 0 ? round2(slot.value / slot.newQty) : Number(v?.openingUnitCost || 0);
          vars[i] = {
            ...v,
            stock: Math.max(0, nextStock),
            openingQtySmall: slot.newQty,
            openingWarehouse: slot.wh,
            openingUnitCost: weightedCost,
            openingBatchNo: slot.batchNo,
            openingProdDate: cutoverDate,
            openingExpDate: slot.expiryDate || "",
          };
          itemTotalStock = roundQty(itemTotalStock + Math.max(0, nextStock));
        }

        let emptyVarStock = Number(itemEntry.data.stock) || 0;
        if (vars.length === 0) {
          for (const slot of Object.values(slotMap)) {
            emptyVarStock = roundQty(emptyVarStock + (slot.newQty - slot.prevQty));
          }
        }

        ops.push((b) =>
          b.update(itemEntry.ref, {
            ...(vars.length > 0 ? { variations: vars } : {}),
            stock: vars.length > 0 ? itemTotalStock : Math.max(0, emptyVarStock),
            updatedAt: nowIso,
          })
        );
      }

      completedItems = countedVariants.size;
    } else if (tabId === "wip_liquids") {
      const wipGl = String(links?.wipInventoryGlCode || "1020202");
      const vesselsSnap = await db.collection("floor_liquid_vessels").get();
      const vesselsById = {};
      vesselsSnap.docs.forEach((d) => {
        vesselsById[d.id] = { ref: d.ref, data: d.data() || {} };
      });

      const activeRecs = records.filter((r) => !r.isDeleted && Number(r.volumeLiters) > 0 && String(r.materialCode || "").trim());
      totalItems = activeRecs.length;
      const vesselBuckets = {};
      const activeTankIds = new Set();
      const activeWipIds = new Set();

      for (const r of activeRecs) {
        const key = String(r.entityId || r.id.replace(/^OBREC-wip_liquids-/, ""));
        const vol = roundQty(Math.max(0, Number(r.volumeLiters) || 0));
        const uc = Math.max(0, Number(r.unitCost) || 0);
        const val = round2(vol * uc);
        const matCode = String(r.materialCode || "").trim();

        if (r.entryType === "vessel" && vesselsById[matCode]) {
          (vesselBuckets[matCode] ||= []).push({ key, vol, uc, val, r });
        } else if (r.entryType === "tank") {
          const tankDocId = `OB-TANK-${key}`;
          activeTankIds.add(tankDocId);
          ops.push((b) =>
            b.set(
              db.collection("liquid_tanks").doc(tankDocId),
              {
                id: tankDocId,
                tankNumber: r.tankNumber || key,
                itemCode: matCode,
                itemNameAr: r.materialNameAr || matCode,
                lotNumber: r.batchNo || tankDocId,
                volumeLiters: vol,
                batchYieldQty: vol,
                transferQuantity: vol,
                remainingVolume: vol,
                unitCost: uc,
                totalCost: val,
                status: "qa_approved",
                qaStatus: "passed",
                isOpeningBalance: true,
                isDeleted: false,
                originModule: "opening_balances",
                cutoverDate,
                createdAt: cutoverDate,
                notes: r.notes || "",
                updatedAt: nowIso,
              },
              { merge: true }
            )
          );
        } else {
          const wipDocId = `OB-WIP-${key}`;
          activeWipIds.add(wipDocId);
          ops.push((b) =>
            b.set(
              db.collection("staged_floor_materials").doc(wipDocId),
              {
                id: wipDocId,
                materialCode: matCode,
                itemCode: matCode,
                materialNameAr: r.materialNameAr || matCode,
                itemNameAr: r.materialNameAr || matCode,
                batchNo: r.batchNo || wipDocId,
                lotNumber: r.batchNo || wipDocId,
                qty: vol,
                quantity: vol,
                unitCost: uc,
                totalCost: val,
                status: "staged_on_floor",
                stagedAt: nowIso,
                isOpeningBalance: true,
                isDeleted: false,
                originModule: "opening_balances",
                cutoverDate,
                notes: r.notes || "",
                updatedAt: nowIso,
              },
              { merge: true }
            )
          );
        }

        completedItems += 1;
        if (val >= 0.01) {
          totalDebitEgp = round2(totalDebitEgp + val);
          lines.push({
            accountCode: wipGl,
            accountNameAr: "مخزون المواد تحت التشغيل",
            nature: "debit",
            debit: val,
            credit: 0,
            subledgerType: "inventory",
            subledgerId: matCode,
            subledgerName: `${r.materialNameAr || matCode}${r.tankNumber ? ` #${r.tankNumber}` : ""}`,
            notes: r.notes || `رصيد افتتاحي WIP (${matCode})`,
          });
        }
      }

      // Soft-delete removed OB liquid tanks & staged floor materials on re-post
      const existingObTanksSnap = await db
        .collection("liquid_tanks")
        .where("originModule", "==", "opening_balances")
        .get();
      existingObTanksSnap.docs.forEach((d) => {
        if (!activeTankIds.has(d.id)) {
          ops.push((b) => b.set(d.ref, { isDeleted: true, status: "cancelled", updatedAt: nowIso }, { merge: true }));
        }
      });
      const existingObWipSnap = await db
        .collection("staged_floor_materials")
        .where("originModule", "==", "opening_balances")
        .get();
      existingObWipSnap.docs.forEach((d) => {
        if (!activeWipIds.has(d.id)) {
          ops.push((b) => b.set(d.ref, { isDeleted: true, status: "cancelled", updatedAt: nowIso }, { merge: true }));
        }
      });

      // Upsert floor_liquid_vessels activeTanks[] deterministically
      for (const [matCode, entries] of Object.entries(vesselBuckets)) {
        const vEntry = vesselsById[matCode];
        if (!vEntry) continue;
        const currTanks = Array.isArray(vEntry.data.activeTanks) ? [...vEntry.data.activeTanks] : [];

        for (const item of entries) {
          const tankId = `OB-VESSEL-${item.key}`;
          const existingIdx = currTanks.findIndex((t) => t.tankId === tankId);
          if (existingIdx >= 0) {
            const prevInit = Number(currTanks[existingIdx].initialVolume || 0);
            const prevRem = Number(currTanks[existingIdx].remainingVolume || 0);
            const nextRem = roundQty(prevRem + (item.vol - prevInit));
            if (nextRem < -0.001) {
              throw new HttpsError(
                "failed-precondition",
                `Cannot reduce opening liquid volume in vessel "${matCode}" below already-consumed volume.`
              );
            }
            currTanks[existingIdx] = {
              ...currTanks[existingIdx],
              initialVolume: item.vol,
              remainingVolume: Math.max(0, nextRem),
              unitCost: item.uc,
              totalCost: item.val,
            };
          } else {
            currTanks.push({
              tankId,
              tankNumber: item.r.tankNumber || "OB",
              lotNumber: item.r.batchNo || tankId,
              initialVolume: item.vol,
              remainingVolume: item.vol,
              unitCost: item.uc,
              totalCost: item.val,
              isOpeningBalance: true,
              status: "active",
              pumpFinishedAt: nowIso,
              pumpedBy: actor.effectiveUserName,
            });
          }
        }
        const newPoolVolume = roundQty(
          currTanks.reduce((sum, t) => sum + (Number(t.remainingVolume) || 0), 0)
        );
        ops.push((b) =>
          b.update(vEntry.ref, {
            activeTanks: currTanks,
            currentVolume: newPoolVolume,
            updatedAt: nowIso,
          })
        );
      }
    } else if (tabId === "finished_goods") {
      const fgGl = String(links?.fgInventoryGlCode || "1020203");
      const prodsSnap = await db.collection("finished_products").get();
      const recsByProduct = {};
      let totalOpts = 0;

      records
        .filter((r) => !r.isDeleted)
        .forEach((r) => {
          const pId = String(r.productId || r.productCode || "").trim();
          if (!pId) return;
          (recsByProduct[pId] ||= []).push(r);
        });

      for (const pDoc of prodsSnap.docs) {
        const pd = pDoc.data() || {};
        if (pd.isDeleted) continue;
        const pOpts = Array.isArray(pd.packagingOptions) ? [...pd.packagingOptions] : [];
        totalOpts += Math.max(1, pOpts.length);
        const prodRecs = recsByProduct[pDoc.id] || recsByProduct[pd.code] || [];
        if (prodRecs.length === 0) continue;

        let touched = false;
        const nextOpts = (pOpts.length > 0 ? pOpts : [{ suffix: "A", packagingRatio: Number(pd.packagingRatio) || 1 }]).map(
          (opt) => {
            const sfx = String(opt?.suffix || "A").toUpperCase();
            const matched = prodRecs.find((r) => String(r.suffix || "A").toUpperCase() === sfx);
            if (!matched) return opt;
            touched = true;
            const qtyLarge = roundQty(Math.max(0, Number(matched.qtyLarge) || 0));
            const ratio = Math.max(1, Number(opt?.packagingRatio || matched.packagingRatio || 1));
            const qtySmall = roundQty(qtyLarge * ratio);
            const costPerLarge = Math.max(0, Number(matched.costPerLarge) || 0);
            const val = round2(qtyLarge * costPerLarge);
            if (qtyLarge > 0) completedItems += 1;

            if (val >= 0.01) {
              totalDebitEgp = round2(totalDebitEgp + val);
              lines.push({
                accountCode: fgGl,
                accountNameAr: "مخزون الإنتاج التام",
                nature: "debit",
                debit: val,
                credit: 0,
                subledgerType: "inventory",
                subledgerId: matched.optionCode || `${pDoc.id}-${sfx}`,
                subledgerName: `${matched.nameAr || pd.nameAr || pDoc.id} (${sfx})`,
                notes: matched.notes || `رصيد افتتاحي منتج تام (${matched.optionCode || pDoc.id})`,
              });
            }

            return {
              ...opt,
              openingQtyLarge: qtyLarge,
              openingQtySmall: qtySmall,
              openingCostPerLarge: costPerLarge,
              openingWarehouse: matched.warehouse || opt?.openingWarehouse || "",
              openingBatchNo: matched.batchNo || "",
              openingProdDate: cutoverDate,
              openingCountBreakdown: matched.countBreakdown || null,
            };
          }
        );

        if (touched) {
          ops.push((b) =>
            b.update(pDoc.ref, {
              packagingOptions: nextOpts,
              updatedAt: nowIso,
            })
          );
        }
      }
      totalItems = totalOpts;
    }

    // Balance against Suspense 20105
    if (totalDebitEgp >= 0.01) {
      lines.push({
        accountCode: OPENING_SUSPENSE_CODE,
        accountNameAr: "تسوية الأرصدة الافتتاحية",
        nature: "credit",
        debit: 0,
        credit: totalDebitEgp,
        subledgerType: null,
        subledgerId: null,
        subledgerName: null,
        notes: `مقابل الأرصدة الافتتاحية (${tabId})`,
      });
      ops.push((b) =>
        b.set(
          jeRef,
          {
            id: jeId,
            entryNumber: jeId,
            sourceDocType: `opening_balances_${tabId}`,
            sourceDocId: `OB-${tabId.toUpperCase()}`,
            docLabelAr: `قيد الأرصدة الافتتاحية (${tabId})`,
            docLabelEn: `Opening Balances JE (${tabId})`,
            entryDate: cutoverDate,
            descriptionAr: `قيد ترحيل الأرصدة الافتتاحية لتبويب (${tabId}) — إصدار v${nextVersion}`,
            descriptionEn: `Opening Balances posted for ${tabId} (v${nextVersion})`,
            referenceNumber: `OB-${tabId.toUpperCase()}`,
            status: "posted",
            isTaxOfficial: true,
            lines,
            totalDebit: totalDebitEgp,
            totalCredit: totalDebitEgp,
            postedVersion: nextVersion,
            updatedBy: actor.effectiveUserName,
            updatedAt: nowIso,
            createdAt: prevSession.approvedAt || nowIso,
          },
          { merge: false }
        )
      );
    }

    const prevHistory = Array.isArray(prevSession.revisionHistory) ? prevSession.revisionHistory : [];
    ops.push((b) =>
      b.set(
        sessionRef,
        {
          tabId,
          status: "posted_locked",
          totalItems,
          completedItems,
          totalDebitEgp,
          totalCreditEgp: 0,
          netSuspenseDeltaEgp: totalDebitEgp,
          approvedBy: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          approvedAt: nowIso,
          postedJeId: jeId,
          postedVersion: nextVersion,
          lastActiveUserId: actor.effectiveUserId,
          lastActiveUserName: actor.effectiveUserName,
          lastSavedAt: nowIso,
          isPaused: false,
          revisionHistory: [
            ...prevHistory.slice(-29),
            {
              action: "posted_locked",
              version: nextVersion,
              actorId: actor.effectiveUserId,
              actorName: actor.effectiveUserName,
              totalDebitEgp,
              totalCreditEgp: 0,
              jeId,
              at: nowIso,
            },
          ],
        },
        { merge: true }
      )
    );

    writeAuditStandalone(ops, db, {
      actor,
      action: "opening_balances_post",
      tab: `ob_${tabId}`,
      collectionName: "journal_entries",
      docId: jeId,
      summary: `Posted Opening Balances tab (${tabId}) v${nextVersion} — DR ${totalDebitEgp} EGP`,
      before: { postedVersion: prevSession.postedVersion || 0 },
      after: { postedVersion: nextVersion, totalDebitEgp, jeId },
      nowIso,
    });

    await commitChunkedOps(db, ops);

    return {
      success: true,
      tabId,
      status: "posted_locked",
      jeId,
      postedVersion: nextVersion,
      totalDebitEgp,
      totalCreditEgp: 0,
      suspenseDelta: totalDebitEgp,
    };
  }
);
