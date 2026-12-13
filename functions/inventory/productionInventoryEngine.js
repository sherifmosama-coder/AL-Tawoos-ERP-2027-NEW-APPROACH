/**
 * Server-Side Production Work Order Materialization & Pallet Reversal Engine
 * Atomically updates Floor Liquid Vessels, Production Transformations,
 * Staged Floor Pallets, Work Orders, and Audit Logs in ONE Firestore transaction.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer, round2 } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";

export const inventoryRegisterWorkOrderPallet = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const workOrderId = String(data.workOrderId || "").trim();
    const palletId = String(data.palletId || "").trim();
    const transformationDoc = data.transformationDoc || null;
    const stagedPalletDoc = data.stagedPalletDoc || null;
    const updatedPallets = Array.isArray(data.updatedPallets) ? data.updatedPallets : null;
    const vesselPatches = data.vesselPatches && typeof data.vesselPatches === "object"
      ? data.vesselPatches
      : {};
    const allowUpdate = Boolean(data.allowUpdate);
    const oldPalletIdToClean = String(data.oldPalletIdToClean || "").trim();
    const workOrderPatch = data.workOrderPatch && typeof data.workOrderPatch === "object"
      ? data.workOrderPatch
      : {};

    if (!workOrderId || !palletId || !transformationDoc || !stagedPalletDoc || !updatedPallets) {
      throw new HttpsError(
        "invalid-argument",
        "workOrderId, palletId, transformationDoc, stagedPalletDoc, and updatedPallets are required."
      );
    }

    const db = getFirestore();
    const pTransId = transformationDoc.id || `TRANS-PAL-${palletId}`;

    await db.runTransaction(async (tx) => {
      const woRef = db.collection("work_orders").doc(workOrderId);
      const prodWoRef = db.collection("production_work_orders").doc(workOrderId);
      const stagedRef = db.collection("staged_floor_pallets").doc(palletId);
      const transRef = db.collection("production_transformations").doc(pTransId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const wipJeRef = db.collection("journal_entries").doc(`JE-WIP-${palletId}`);
      const wipRevRef = db.collection("journal_entries").doc(`JE-REV-WIP-${palletId}`);

      const hasOldCleanup = Boolean(oldPalletIdToClean && oldPalletIdToClean !== palletId);
      const oldStagedRef = hasOldCleanup ? db.collection("staged_floor_pallets").doc(oldPalletIdToClean) : null;
      const oldTransRef = hasOldCleanup ? db.collection("production_transformations").doc(`TRANS-PAL-${oldPalletIdToClean}`) : null;
      const oldWipJeRef = hasOldCleanup ? db.collection("journal_entries").doc(`JE-WIP-${oldPalletIdToClean}`) : null;

      const vesselKeys = Object.keys(vesselPatches);
      const [
        woSnap,
        prodWoSnap,
        existingStagedSnap,
        linksSnap,
        wipJeSnap,
        wipRevSnap,
        oldStagedSnap,
        oldWipJeSnap,
        ...vesselSnaps
      ] = await Promise.all([
        tx.get(woRef),
        tx.get(prodWoRef),
        tx.get(stagedRef),
        tx.get(linksRef),
        tx.get(wipJeRef),
        tx.get(wipRevRef),
        oldStagedRef ? tx.get(oldStagedRef) : Promise.resolve(null),
        oldWipJeRef ? tx.get(oldWipJeRef) : Promise.resolve(null),
        ...vesselKeys.map((matCode) => tx.get(db.collection("floor_liquid_vessels").doc(matCode))),
      ]);

      if (!woSnap.exists && !prodWoSnap.exists) {
        throw new HttpsError("not-found", `Work order ${workOrderId} not found.`);
      }
      if (!allowUpdate && existingStagedSnap.exists && existingStagedSnap.data()?.status !== "reversed") {
        throw new HttpsError(
          "already-exists",
          `Pallet ${palletId} is already staged (${existingStagedSnap.data()?.status}).`
        );
      }

      const prevStagedData = existingStagedSnap.exists ? existingStagedSnap.data() || {} : {};
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const palletCost = round2(Number(stagedPalletDoc.palletTotalCost || 0));
      const qtyLargeInit = Number(stagedPalletDoc.qtyLarge || 0);
      const prevDispatched = allowUpdate ? Number(prevStagedData.dispatchedQtyLarge || 0) : 0;
      const prevReturned = allowUpdate ? Number(prevStagedData.returnedQtyLarge || 0) : 0;
      const computedRemaining = round2(Math.max(0, qtyLargeInit - prevDispatched + prevReturned));
      const nowIso = new Date().toISOString();

      const activeWipJeId = prevStagedData.wipJeId || `JE-WIP-${palletId}`;
      const existingWipData = wipJeSnap.exists ? wipJeSnap.data() : null;
      const existingWipCost = existingWipData && existingWipData.status !== "reversed" && !wipRevSnap.exists
        ? round2(Number(existingWipData.totalDebit || 0))
        : 0;
      const wipCostChanged = Math.abs(existingWipCost - palletCost) >= 0.01;
      const shouldPostWipJe = palletCost > 0 && (!existingWipData || existingWipData.status === "reversed" || wipRevSnap.exists || wipCostChanged);

      // --- WRITE PHASE ---
      if (hasOldCleanup && oldStagedSnap?.exists) {
        if (Number(oldStagedSnap.data()?.dispatchedQtyLarge || 0) > 0) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot renumber pallet ${oldPalletIdToClean}: stock has already been dispatched from it.`
          );
        }
        tx.delete(oldStagedRef);
        tx.delete(oldTransRef);
        if (oldWipJeSnap?.exists && oldWipJeSnap.data()?.status !== "reversed") {
          const revOldWip = buildServerReversalJournalEntry(
            { id: oldWipJeSnap.id, ...oldWipJeSnap.data() },
            `تغيير رقم الباليتة إلى ${palletId}`,
            actor.effectiveUserName
          );
          if (revOldWip) {
            revOldWip.id = `JE-REV-WIP-${oldPalletIdToClean}`;
            revOldWip.entryNumber = revOldWip.id;
            revOldWip.sourceDocType = "work_order_pallet_reversal";
            assertBalancedJournalEntryServer(revOldWip);
            tx.set(db.collection("journal_entries").doc(revOldWip.id), revOldWip);
          }
        }
      }

      vesselKeys.forEach((matCode, idx) => {
        const patch = vesselPatches[matCode];
        const vSnap = vesselSnaps[idx];
        const baseVessel = vSnap?.exists ? vSnap.data() : patch.originalData || {};
        const activeTanks = Array.isArray(patch.activeTanks) ? patch.activeTanks : [];
        const historyTanks = Array.isArray(patch.historyTanks) ? patch.historyTanks : [];
        const newVol = activeTanks.reduce((s, t) => s + (Number(t.remainingVolume) || 0), 0);

        tx.set(
          db.collection("floor_liquid_vessels").doc(matCode),
          {
            ...baseVessel,
            activeTanks,
            historyTanks,
            currentVolume: newVol,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      tx.set(
        transRef,
        {
          ...transformationDoc,
          id: pTransId,
          registeredBy: transformationDoc.registeredBy || actor.effectiveUserName,
          createdAt: prevStagedData.createdAt || FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      let postedWipJeId = prevStagedData.wipJeId || null;

      if (shouldPostWipJe) {
        if (existingWipData && existingWipData.status !== "reversed" && !wipRevSnap.exists) {
          const revPrevWip = buildServerReversalJournalEntry(
            { id: wipJeSnap.id, ...existingWipData },
            `تحديث تكلفة أو كمية باليتة الإنتاج #${palletId}`,
            actor.effectiveUserName
          );
          if (revPrevWip) {
            const revId = `JE-REV-WIP-${palletId}-U${Date.now()}`;
            revPrevWip.id = revId;
            revPrevWip.entryNumber = revId;
            revPrevWip.sourceDocType = "work_order_pallet_reversal";
            assertBalancedJournalEntryServer(revPrevWip);
            tx.set(db.collection("journal_entries").doc(revId), revPrevWip);
          }
        }
        const wipCode =
          accountingLinks?.wipInventoryAccount?.primaryCode ||
          accountingLinks?.wipInventoryAccount?.code ||
          "1020202";
        const wipNameAr =
          accountingLinks?.wipInventoryAccount?.nameAr || "مخزون المواد تحت التشغيل";
        const rmCode =
          accountingLinks?.rawMaterialsInventoryAccount?.primaryCode ||
          accountingLinks?.rawMaterialsInventoryAccount?.code ||
          "1020201";
        const rmNameAr =
          accountingLinks?.rawMaterialsInventoryAccount?.nameAr || "مخزون خامات ومواد تعبئة";
        const wipJeId = wipJeSnap.exists ? `JE-WIP-${palletId}-R${Date.now()}` : `JE-WIP-${palletId}`;
        const orderLabel = stagedPalletDoc.orderNumber || workOrderId;
        const wipJe = {
          id: wipJeId,
          entryNumber: wipJeId,
          sourceDocType: "work_order_pallet",
          sourceDocId: palletId,
          workOrderId,
          orderNumber: stagedPalletDoc.orderNumber || "",
          docLabelAr: "قيد سحب خامات وتعبئة تحت التشغيل",
          docLabelEn: "WIP Production Pallet Materialization",
          entryDate: nowIso.slice(0, 10),
          descriptionAr: `صرف خامات ومواد تعبئة لتصنيع باليتة #${palletId} (أمر تشغيل ${orderLabel})`,
          descriptionEn: `WIP Materialization for Pallet #${palletId} (WO ${orderLabel})`,
          referenceNumber: palletId,
          status: "posted",
          isTaxOfficial: true,
          financials: { totalCost: palletCost },
          lines: [
            {
              accountCode: wipCode,
              accountNameAr: wipNameAr,
              nature: "debit",
              debit: palletCost,
              credit: 0,
              subledgerId: null,
              subledgerName: null,
              subledgerType: null,
              notes: `إثبات تكلفة تحت التشغيل — باليتة #${palletId}`,
            },
            {
              accountCode: rmCode,
              accountNameAr: rmNameAr,
              nature: "credit",
              debit: 0,
              credit: palletCost,
              subledgerId: null,
              subledgerName: null,
              subledgerType: null,
              notes: `صرف خامات وتعبئة — باليتة #${palletId}`,
            },
          ],
          totalDebit: palletCost,
          totalCredit: palletCost,
          isBalanced: true,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserName,
        };
        assertBalancedJournalEntryServer(wipJe);
        tx.set(db.collection("journal_entries").doc(wipJeId), wipJe);
        postedWipJeId = wipJeId;
      }

      tx.set(
        stagedRef,
        {
          ...stagedPalletDoc,
          id: palletId,
          palletId,
          dispatchedQtyLarge: prevDispatched,
          returnedQtyLarge: prevReturned,
          remainingQtyLarge: computedRemaining,
          ...(postedWipJeId ? { wipJeId: postedWipJeId } : {}),
          materializedBy: stagedPalletDoc.materializedBy || actor.effectiveUserName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const safeWorkOrderPatch = { ...workOrderPatch };
      if (safeWorkOrderPatch.auditEntry) {
        const curWoData = (woSnap.exists ? woSnap.data() : prodWoSnap.data()) || {};
        const prevAuditTrail = Array.isArray(curWoData.auditTrail) ? curWoData.auditTrail : [];
        safeWorkOrderPatch.auditTrail = [safeWorkOrderPatch.auditEntry, ...prevAuditTrail].slice(0, 40);
        delete safeWorkOrderPatch.auditEntry;
      }

      const woWritePayload = {
        ...safeWorkOrderPatch,
        pallets: updatedPallets,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (woSnap.exists) {
        tx.set(woRef, woWritePayload, { merge: true });
      }
      if (prodWoSnap.exists) {
        tx.set(prodWoRef, woWritePayload, { merge: true });
      }

      writeAuditLogInTx(tx, db, {
        action: allowUpdate ? "update_work_order_pallet" : "register_work_order_pallet",
        module: "inventory",
        collectionName: "work_orders",
        docId: workOrderId,
        actor,
        summary: `${allowUpdate ? "Updated" : "Materialized"} Pallet ${palletId} on Work Order ${workOrderId} (WIP Cost: ${palletCost})`,
        after: {
          palletId,
          pTransId,
          wipJeId: postedWipJeId,
          qtyLarge: stagedPalletDoc.qtyLarge || 0,
          vesselsTouched: vesselKeys,
        },
      });
    });

    return { success: true, workOrderId, palletId, transformationId: pTransId };
  }
);

export const inventoryReverseWorkOrderPallet = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Admin pallet reversal requires General Admin privileges."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const workOrderId = String(data.workOrderId || "").trim();
    const palletId = String(data.palletId || "").trim();
    const reason = String(data.reason || "").trim();
    const vesselUpdates = data.vesselUpdates && typeof data.vesselUpdates === "object"
      ? data.vesselUpdates
      : {};
    const updatedPallets = Array.isArray(data.updatedPallets) ? data.updatedPallets : [];
    const orderSummaryUpdates = data.orderSummaryUpdates || {};

    if (!workOrderId || !palletId || !reason) {
      throw new HttpsError(
        "invalid-argument",
        "workOrderId, palletId, and reversal reason are required."
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const transId = `TRANS-PAL-${palletId}`;

    await db.runTransaction(async (tx) => {
      const woRef = db.collection("work_orders").doc(workOrderId);
      const prodWoRef = db.collection("production_work_orders").doc(workOrderId);
      const transRef = db.collection("production_transformations").doc(transId);
      const stagedRef = db.collection("staged_floor_pallets").doc(palletId);
      const wipJeRef = db.collection("journal_entries").doc(`JE-WIP-${palletId}`);
      const wipRevRef = db.collection("journal_entries").doc(`JE-REV-WIP-${palletId}`);

      const vesselKeys = Object.keys(vesselUpdates);
      const [woSnap, prodWoSnap, stagedSnap, wipJeSnap, wipRevSnap, ...vesselSnaps] = await Promise.all([
        tx.get(woRef),
        tx.get(prodWoRef),
        tx.get(stagedRef),
        tx.get(wipJeRef),
        tx.get(wipRevRef),
        ...vesselKeys.map((vId) => tx.get(db.collection("floor_liquid_vessels").doc(vId))),
      ]);

      if (!woSnap.exists && !prodWoSnap.exists) {
        throw new HttpsError("not-found", `Work order ${workOrderId} not found.`);
      }
      if (stagedSnap.exists) {
        const sData = stagedSnap.data() || {};
        if (Number(sData.dispatchedQtyLarge || 0) > 0) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot reverse Pallet ${palletId} because ${sData.dispatchedQtyLarge} ctn have already been dispatched.`
          );
        }
        if (sData.status === "transferred_to_fg" || sData.stagingStatus === "transferred_to_fg") {
          throw new HttpsError(
            "failed-precondition",
            `Cannot reverse Pallet ${palletId} after FG Warehouse acceptance.`
          );
        }
      }

      // Restore vessels
      vesselKeys.forEach((vId, idx) => {
        const vSnap = vesselSnaps[idx];
        const vPatch = vesselUpdates[vId];
        if (!vSnap?.exists || !vPatch) return;
        const activeTanks = Array.isArray(vPatch.activeTanks) ? vPatch.activeTanks : [];
        const historyTanks = Array.isArray(vPatch.historyTanks) ? vPatch.historyTanks : [];
        const updatedVol = activeTanks.reduce((sum, t) => sum + (Number(t.remainingVolume) || 0), 0);
        tx.update(db.collection("floor_liquid_vessels").doc(vId), {
          ...vSnap.data(),
          activeTanks,
          historyTanks,
          currentVolume: updatedVol,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      tx.set(
        transRef,
        {
          status: "reversed",
          isReversed: true,
          reversalReason: reason,
          reversedBy: actor.effectiveUserName,
          reversedById: actor.effectiveUserId,
          reversedAt: nowIso,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      tx.set(
        stagedRef,
        {
          status: "reversed",
          stagingStatus: "reversed",
          isReversed: true,
          reversalReason: reason,
          reversedBy: actor.effectiveUserName,
          reversedById: actor.effectiveUserId,
          reversedAt: nowIso,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      if (wipJeSnap.exists && !wipRevSnap.exists) {
        const revWipJe = buildServerReversalJournalEntry(
          { id: wipJeSnap.id, ...wipJeSnap.data() },
          reason,
          actor.effectiveUserName
        );
        if (revWipJe) {
          revWipJe.id = `JE-REV-WIP-${palletId}`;
          revWipJe.entryNumber = revWipJe.id;
          revWipJe.sourceDocType = "work_order_pallet_reversal";
          assertBalancedJournalEntryServer(revWipJe);
          tx.set(wipRevRef, revWipJe);
        }
      }

      const orderUpdatePayload = {
        pallets: updatedPallets,
        ...orderSummaryUpdates,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (woSnap.exists) tx.update(woRef, orderUpdatePayload);
      if (prodWoSnap.exists) tx.update(prodWoRef, orderUpdatePayload);

      writeAuditLogInTx(tx, db, {
        action: "admin_reverse_work_order_pallet",
        module: "inventory",
        collectionName: "work_orders",
        docId: workOrderId,
        actor,
        summary: `Admin reversed Pallet ${palletId} on Work Order ${workOrderId}: ${reason}`,
        after: { palletId, newOrderStatus: orderSummaryUpdates.status || null },
      });
    });

    return { success: true, workOrderId, palletId };
  }
);
