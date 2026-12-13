/**
 * Server-Side Stock Transfers, Floor Liquid Cleanout, Stock Count Reconciliation,
 * Direct Adjustments, and Spare Parts Consumption Engine
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer, round2 } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";
import {
  buildDirectRawAdjustmentJournalEntry,
  buildRawStockCountBatchJournalEntry,
  buildSparePartsConsumptionJournalEntry,
  buildFloorCleanoutJournalEntry,
  buildFaultyFgScrapJournalEntry,
} from "./stockAdjustmentHelpers.js";
import { reconcilePendingStockDispatchesCore } from "../sales/truckDispatchEngine.js";

export const inventoryCreateStockTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const transferDoc = data.transferDoc || null;
    const requestedId = String(data.transferId || transferDoc?.id || "").trim();

    if (!transferDoc || !Array.isArray(transferDoc.lines) || transferDoc.lines.length === 0) {
      throw new HttpsError("invalid-argument", "Transfer document and lines are required.");
    }
    if (
      transferDoc.sourceWarehouse &&
      transferDoc.targetWarehouse &&
      transferDoc.sourceWarehouse === transferDoc.targetWarehouse
    ) {
      throw new HttpsError("invalid-argument", "Source and target warehouses must differ.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const todayCompact = nowIso.slice(0, 10).replace(/-/g, "");
    const counterId = `stock_transfer_${todayCompact}`;

    const createdId = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_counters").doc(counterId);
      const counterSnap = await tx.get(counterRef);
      const existingSnap = requestedId
        ? await tx.get(db.collection("stock_transfers").doc(requestedId))
        : null;

      if (existingSnap?.exists) {
        throw new HttpsError("already-exists", `Transfer ${requestedId} already exists.`);
      }

      const counter = prepareSequentialCounterFromSnap(
        counterSnap,
        counterRef,
        `TRN-${todayCompact}-`,
        3
      );
      const finalId = requestedId || counter.formattedId;
      const trnRef = db.collection("stock_transfers").doc(finalId);

      const finalDoc = {
        ...transferDoc,
        id: finalId,
        issuedById: transferDoc.issuedById || actor.effectiveUserId,
        issuedBy: transferDoc.issuedBy || actor.effectiveUserName,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      tx.set(trnRef, finalDoc);
      if (!requestedId) {
        counter.commitCounter(tx);
      }

      writeAuditLogInTx(tx, db, {
        action: "create_stock_transfer",
        module: "inventory",
        collectionName: "stock_transfers",
        docId: finalId,
        actor,
        summary: `Stock Transfer ${finalId} (${transferDoc.sourceWarehouse || ""} -> ${transferDoc.targetWarehouse || ""}) [${transferDoc.status}]`,
        after: {
          status: finalDoc.status,
          sourceWarehouse: finalDoc.sourceWarehouse || null,
          targetWarehouse: finalDoc.targetWarehouse || null,
          linesCount: finalDoc.lines.length,
        },
      });

      return finalId;
    });

    return { success: true, transferId: createdId };
  }
);

export const inventoryRespondStockTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const transferId = String(data.transferId || "").trim();
    const action = data.action === "reject" ? "reject" : "verify";
    const reason = String(data.reason || "").trim();

    if (!transferId) {
      throw new HttpsError("invalid-argument", "Transfer ID is required.");
    }
    if (action === "reject" && !reason) {
      throw new HttpsError("invalid-argument", "Rejection reason is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const trnRef = db.collection("stock_transfers").doc(transferId);
      const trnSnap = await tx.get(trnRef);
      if (!trnSnap.exists) {
        throw new HttpsError("not-found", `Stock transfer ${transferId} not found.`);
      }
      const trn = trnSnap.data();
      if (trn.status === "completed" || trn.status === "rejected" || trn.status === "cancelled") {
        throw new HttpsError(
          "failed-precondition",
          `Transfer ${transferId} already resolved (${trn.status}).`
        );
      }

      // Server-side Segregation of Duties & Admin-Only Custom Date Gate
      if (
        action === "verify" &&
        trn.status === "pending_admin_verification" &&
        !caller.isGeneralAdmin
      ) {
        throw new HttpsError(
          "permission-denied",
          "Custom-date stock transfers require General Admin verification."
        );
      }
      if (!caller.isGeneralAdmin && trn.issuedById && trn.issuedById === actor.effectiveUserId) {
        throw new HttpsError(
          "permission-denied",
          "Creator cannot verify or reject their own stock transfer."
        );
      }

      const existingAudit = Array.isArray(trn.auditTrail) ? trn.auditTrail : [];
      const nextStatus = action === "verify" ? "completed" : "rejected";
      const auditEntry = {
        version: "1.1",
        action: action === "verify" ? "transfer_verified_accepted" : "transfer_rejected",
        status: nextStatus,
        performedBy: actor.effectiveUserName,
        timestamp: nowIso,
        noteAr:
          action === "verify"
            ? data.noteAr || "تم فحص الشحنة واستلامها واعتماد التحويل المخزني بنجاح"
            : data.noteAr || `تم رفض استلام التحويل: ${reason}`,
        noteEn:
          action === "verify"
            ? "Transfer verified and completed"
            : `Transfer rejected: ${reason}`,
      };

      const updateFields =
        action === "verify"
          ? {
              status: "completed",
              verifiedBy: actor.effectiveUserName,
              verifiedById: actor.effectiveUserId,
              verifiedAt: nowIso,
              auditTrail: [...existingAudit, auditEntry],
              updatedAt: FieldValue.serverTimestamp(),
            }
          : {
              status: "rejected",
              rejectionReason: reason,
              rejectedBy: actor.effectiveUserName,
              rejectedById: actor.effectiveUserId,
              rejectedAt: nowIso,
              auditTrail: [...existingAudit, auditEntry],
              updatedAt: FieldValue.serverTimestamp(),
            };

      tx.set(trnRef, updateFields, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: action === "verify" ? "verify_stock_transfer" : "reject_stock_transfer",
        module: "inventory",
        collectionName: "stock_transfers",
        docId: transferId,
        actor,
        summary: `${action === "verify" ? "Verified" : "Rejected"} Stock Transfer ${transferId}`,
        before: { status: trn.status },
        after: { status: nextStatus, reason: reason || null },
      });
    });

    return { success: true, transferId, status: action === "verify" ? "completed" : "rejected" };
  }
);

export const inventoryExecuteFloorCleanout = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Floor tank CIP cleanout is restricted to General Admin."
      );
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const materialCode = String(data.materialCode || "").trim();
    if (!materialCode) {
      throw new HttpsError("invalid-argument", "Material code is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const transferDoc = data.transferDoc || null;
    const trnId = transferDoc?.id || null;
    const retiredActiveTanks = Array.isArray(data.retiredActiveTanks) ? data.retiredActiveTanks : [];
    const scrappedVol = Number(data.scrappedVolume) || 0;
    const flushedVol = Number(data.flushedVolume) || 0;

    await db.runTransaction(async (tx) => {
      const vesselRef = db.collection("floor_liquid_vessels").doc(materialCode);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const itemRef = db.collection("items").doc(materialCode);
      const [vesselSnap, linksSnap, itemSnap] = await Promise.all([
        tx.get(vesselRef),
        tx.get(linksRef),
        tx.get(itemRef),
      ]);
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const itemData = itemSnap.exists ? itemSnap.data() : {};
      const vesselData = vesselSnap.exists ? vesselSnap.data() : {};
      const existingHistory = Array.isArray(vesselData.historyTanks)
        ? vesselData.historyTanks
        : [];
      const fallbackTankCost =
        Number(data.unitCost || 0) ||
        Number(vesselData.activeTanks?.find((t) => Number(t?.unitCost) > 0)?.unitCost || 0) ||
        Number(itemData.openingUnitCost || itemData.unitCost || 0);

      const cleanoutJe = buildFloorCleanoutJournalEntry({
        cleanoutId: trnId || `${materialCode}-${Date.now()}`,
        materialCode,
        materialNameAr: itemData.nameAr || vesselData.materialNameAr || materialCode,
        retiredActiveTanks:
          retiredActiveTanks.length > 0
            ? retiredActiveTanks
            : Array.isArray(vesselData.activeTanks)
            ? vesselData.activeTanks
            : [],
        scrappedVolume: scrappedVol,
        flushedVolume: flushedVol,
        fallbackUnitCost: fallbackTankCost,
        reason: data.reason || "CIP Cleanout",
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
      });

      if (trnId && transferDoc) {
        tx.set(db.collection("stock_transfers").doc(trnId), {
          ...transferDoc,
          id: trnId,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (cleanoutJe) {
        assertBalancedJournalEntryServer(cleanoutJe);
        tx.set(db.collection("journal_entries").doc(cleanoutJe.id), cleanoutJe);
      }

      tx.set(
        vesselRef,
        {
          ...vesselData,
          materialCode,
          currentVolume: 0,
          activeTanks: [],
          historyTanks: [...retiredActiveTanks, ...existingHistory],
          lastCleanoutAt: nowIso,
          lastCleanoutBy: actor.effectiveUserName,
          lastCleanoutReason: data.reason || "CIP Cleanout",
          lastCleanoutScrappedVolume: scrappedVol,
          lastCleanoutFlushedVolume: flushedVol,
          lastCleanoutScrapWarehouseId: scrappedVol > 0 ? data.targetWarehouseId || null : null,
          lastCleanoutTransferDocId: trnId,
          lastCleanoutJeId: cleanoutJe?.id || null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "floor_vessel_cip_cleanout",
        module: "inventory",
        collectionName: "floor_liquid_vessels",
        docId: materialCode,
        actor,
        summary: `CIP Cleanout ${materialCode}: scrapped=${scrappedVol}L, flushed=${flushedVol}L${cleanoutJe ? ` (GL ${cleanoutJe.id})` : ""}`,
        after: { trnId, scrappedVol, flushedVol, jeId: cleanoutJe?.id || null },
      });
    });

    return { success: true, materialCode, transferId: trnId };
  }
);

export const inventoryPostDirectStockAdjustment = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const receiptPayload = data.receiptPayload || null;
    const ledgerPayload = data.ledgerPayload || null;
    const adjId = String(data.adjId || receiptPayload?.id || "").trim();

    if (!adjId || !receiptPayload || !ledgerPayload) {
      throw new HttpsError("invalid-argument", "Adjustment receipt and ledger payloads are required.");
    }

    const db = getFirestore();
    const affectSupplierBalance = Boolean(data.affectSupplierBalance);
    const supplierId = String(data.supplierId || "").trim();
    const financialImpact = Number(data.financialImpact) || 0;
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const receiptRef = db.collection("goods_receipts").doc(adjId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const jeRef = db.collection("journal_entries").doc(`JE-RADJ-${adjId}`);
      const supRef =
        affectSupplierBalance && supplierId
          ? db.collection("suppliers").doc(supplierId)
          : null;

      const [existingSnap, linksSnap, jeSnap, supSnap] = await Promise.all([
        tx.get(receiptRef),
        tx.get(linksRef),
        tx.get(jeRef),
        supRef ? tx.get(supRef) : Promise.resolve(null),
      ]);
      if (existingSnap.exists) {
        throw new HttpsError("already-exists", `Adjustment ${adjId} already exists.`);
      }

      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const adjJePayload = !jeSnap.exists
        ? buildDirectRawAdjustmentJournalEntry({
            adjId,
            receiptPayload,
            ledgerPayload,
            financialImpact,
            affectSupplierBalance,
            supplierId,
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
          })
        : null;

      tx.set(receiptRef, {
        ...receiptPayload,
        id: adjId,
        jeId: adjJePayload?.id || "",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection("stock_ledger").doc(), {
        ...ledgerPayload,
        grnId: adjId,
        timestamp: FieldValue.serverTimestamp(),
      });

      if (adjJePayload) {
        assertBalancedJournalEntryServer(adjJePayload);
        tx.set(jeRef, adjJePayload);
      }

      if (supSnap?.exists && financialImpact !== 0) {
        const currentBal = Number(supSnap.data()?.currentBalance || 0);
        const updatedBal = Math.max(0, currentBal + financialImpact);
        tx.set(
          supRef,
          {
            currentBalance: updatedBal,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: "post_direct_stock_adjustment",
        module: "inventory",
        collectionName: "goods_receipts",
        docId: adjId,
        actor,
        summary: `Direct stock adjustment ${adjId}: variance=${ledgerPayload.variance || 0}${adjJePayload ? ` (GL ${adjJePayload.id})` : ""}`,
        after: {
          itemId: ledgerPayload.itemId,
          variance: ledgerPayload.variance || 0,
          affectSupplierBalance,
          jeId: adjJePayload?.id || null,
        },
      });
    });

    return { success: true, adjId };
  }
);

export const inventoryApproveStockCountLines = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Stock count reconciliation approval is strictly restricted to General Admin."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const sessionId = String(data.sessionId || "").trim();
    const indicesToApprove = Array.isArray(data.indicesToApprove)
      ? data.indicesToApprove.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0)
      : [];

    if (!sessionId || indicesToApprove.length === 0) {
      throw new HttpsError("invalid-argument", "Session ID and line indices are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.slice(0, 10);
    const todayCompact = todayStr.replace(/-/g, "");

    const nextStatus = await db.runTransaction(async (tx) => {
      const sessionRef = db.collection("stock_counts").doc(sessionId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const [sessionSnap, linksSnap] = await Promise.all([
        tx.get(sessionRef),
        tx.get(linksRef),
      ]);
      if (!sessionSnap.exists) {
        throw new HttpsError("not-found", `Stock count session ${sessionId} not found.`);
      }

      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const session = sessionSnap.data();
      const updatedLines = Array.isArray(session.lines)
        ? session.lines.map((l) => ({ ...l }))
        : [];
      let approvedNow = 0;
      let surplusTotal = 0;
      let shortageTotal = 0;

      for (const idx of indicesToApprove) {
        const line = updatedLines[idx];
        if (!line || line.status === "approved" || line.actualSmallQty === null) {
          continue;
        }
        line.status = "approved";
        line.approvedBy = actor.effectiveUserName;
        line.approvedAt = todayStr;
        approvedNow += 1;

        const variance = Number(line.variance) || 0;
        if (variance !== 0) {
          const adjId = `ADJ-${todayCompact}-${session.id}-${line.lotNumber}`;
          const isSurplus = variance > 0;
          const varianceAbs = Math.abs(variance);
          const lineImpact = round2(varianceAbs * (Number(line.unitCost) || 0));
          if (isSurplus) surplusTotal = round2(surplusTotal + lineImpact);
          else shortageTotal = round2(shortageTotal + lineImpact);

          tx.set(db.collection("goods_receipts").doc(adjId), {
            id: adjId,
            docType: "inventory_reconciliation",
            status: "approved",
            supplierId: "STOCK_COUNT_RECONCILIATION",
            supplierName: `تسوية جرد فعلي (${session.id})`,
            receiptDate: todayStr,
            targetWarehouse: line.warehouseId,
            placedBy: session.createdBy || "",
            oldBalance: line.bookSmallQty,
            actualBalance: line.actualSmallQty,
            lines: [
              {
                lotNumber: line.lotNumber,
                itemId: line.itemId,
                code: line.variantCode,
                variantCode: line.variantCode,
                nameAr: line.itemNameAr || "",
                nameEn: line.itemNameEn || "",
                specs: line.variantSpecs || "",
                targetWarehouse: line.warehouseId,
                smallUnit: line.smallUnit || "",
                receivedSmallUnits: isSurplus ? varianceAbs : -varianceAbs,
                oldBookBalance: line.bookSmallQty,
                actualFoundQty: line.actualSmallQty,
                variance,
                placedBy: session.createdBy || "",
                unitPrice: line.unitCost || 0,
                currency: line.currency || "EGP",
                qcStatus: "accepted",
                notes: `Reconciliation: Book=${line.bookSmallQty}, Actual=${line.actualSmallQty}, Diff=${variance}`,
              },
            ],
            receivedBy: actor.effectiveUserName,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(db.collection("stock_ledger").doc(), {
            grnId: adjId,
            lotNumber: line.lotNumber,
            action: isSurplus ? "reconciliation_surplus" : "reconciliation_deficit",
            docType: "inventory_reconciliation",
            sessionId: session.id,
            itemId: line.itemId,
            variantCode: line.variantCode,
            materialNameAr: line.itemNameAr || "",
            oldBalance: line.bookSmallQty,
            newActualBalance: line.actualSmallQty,
            qty: isSurplus ? varianceAbs : -varianceAbs,
            variance,
            unit: line.smallUnit || "",
            warehouse: line.warehouseId,
            placedBy: session.createdBy || "",
            receiptDate: todayStr,
            unitPrice: line.unitCost || 0,
            currency: line.currency || "EGP",
            financialImpact: variance * (Number(line.unitCost) || 0),
            approvedBy: actor.effectiveUserName,
            approverId: actor.effectiveUserId,
            timestamp: FieldValue.serverTimestamp(),
          });
        }
      }

      if (approvedNow === 0) {
        throw new HttpsError("failed-precondition", "No eligible unapproved lines selected.");
      }

      const allApproved = updatedLines.every((l) => l.status === "approved");
      const anyApproved = updatedLines.some((l) => l.status === "approved");
      const finalStatus = allApproved ? "done" : anyApproved ? "under-review" : session.status;

      const rawCountJe = buildRawStockCountBatchJournalEntry({
        sessionId,
        todayCompact,
        todayStr,
        surplusTotal,
        shortageTotal,
        approvedCount: approvedNow,
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
      });
      if (rawCountJe) {
        assertBalancedJournalEntryServer(rawCountJe);
        tx.set(db.collection("journal_entries").doc(rawCountJe.id), rawCountJe);
      }

      const approveLog = {
        action: "lines_approved",
        userName: actor.effectiveUserName,
        timestamp: nowIso,
        noteAr: `اعتماد وتسوية (${approvedNow}) بند من بنود الجرد المخزني`,
        noteEn: `Approved and reconciled (${approvedNow}) inventory line(s)`,
        approvedCount: approvedNow,
        allCompleted: allApproved,
        jeId: rawCountJe?.id || null,
      };

      tx.set(
        sessionRef,
        {
          lines: updatedLines,
          status: finalStatus,
          ...(rawCountJe ? { lastVarianceJeId: rawCountJe.id } : {}),
          auditLogs: [...(Array.isArray(session.auditLogs) ? session.auditLogs : []), approveLog],
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "approve_stock_count_reconciliation",
        module: "inventory",
        collectionName: "stock_counts",
        docId: sessionId,
        actor,
        summary: `Reconciled ${approvedNow} line(s) on Stock Count ${sessionId} -> ${finalStatus}${rawCountJe ? ` (GL ${rawCountJe.id})` : ""}`,
        after: { status: finalStatus, approvedNow, jeId: rawCountJe?.id || null },
      });

      return finalStatus;
    });

    return { success: true, sessionId, status: nextStatus };
  }
);

export const inventoryPostSparePartsConsumption = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const lines = Array.isArray(data.lines) ? data.lines : [];
    if (lines.length === 0) {
      throw new HttpsError("invalid-argument", "At least one spare parts line is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const todayCompact = nowIso.slice(0, 10).replace(/-/g, "");
    const counterId = `spare_parts_${todayCompact}`;

    const needsServerCostLookup = lines.some((l) => !(Number(l?.unitCost) > 0));
    const serverCostMap = {};
    if (needsServerCostLookup) {
      const [itemsSnap, grnsSnap] = await Promise.all([
        db.collection("items").get(),
        db.collection("goods_receipts").get(),
      ]);
      itemsSnap.docs.forEach((d) => {
        const it = d.data() || {};
        const uc = Number(it.openingUnitCost || it.unitCost || 0);
        if (uc > 0) serverCostMap[d.id] = uc;
        (Array.isArray(it.variations) ? it.variations : []).forEach((v) => {
          const vUc = Number(v?.openingUnitCost || uc || 0);
          if (v?.variantCode && vUc > 0) serverCostMap[v.variantCode] = vUc;
        });
      });
      const grnsSorted = grnsSnap.docs
        .map((d) => d.data() || {})
        .filter((g) => !["cancelled", "rejected", "reversed"].includes(String(g.status || "").toLowerCase()) && g.docType !== "return")
        .sort((a, b) => String(b.receiptDate || "").localeCompare(String(a.receiptDate || "")));
      grnsSorted.forEach((g) => {
        (Array.isArray(g.lines) ? g.lines : []).forEach((ln) => {
          const p = Number(ln?.unitPrice || 0);
          if (p <= 0) return;
          const vKey = ln.variantCode || ln.code || "";
          const iKey = ln.itemId || "";
          if (vKey && serverCostMap[vKey] === undefined) serverCostMap[vKey] = p;
          if (iKey && serverCostMap[iKey] === undefined) serverCostMap[iKey] = p;
        });
      });
    }

    const voucherId = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_counters").doc(counterId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const [counterSnap, linksSnap] = await Promise.all([
        tx.get(counterRef),
        tx.get(linksRef),
      ]);
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const counter = prepareSequentialCounterFromSnap(
        counterSnap,
        counterRef,
        `XISS-${todayCompact}-`,
        2
      );
      const vId = counter.formattedId;

      const processedLines = [];
      lines.forEach((line, lIdx) => {
        const qty = Math.abs(Number(line.qty) || 0);
        if (!line.itemId || qty <= 0) {
          throw new HttpsError("invalid-argument", `Invalid spare parts line #${lIdx + 1}.`);
        }
        const resolvedUnitCost =
          Number(line.unitCost) > 0
            ? Number(line.unitCost)
            : Number(serverCostMap[line.variantCode || ""] || serverCostMap[line.itemId] || 0);
        const lineLotNo = `XISS-LOT-${vId}-${String(lIdx + 1).padStart(2, "0")}`;
        tx.set(db.collection("stock_ledger").doc(), {
          grnId: vId,
          lotNumber: lineLotNo,
          action: "spare_parts_consumption",
          docType: "spare_parts_issue",
          itemId: line.itemId,
          variantCode: line.variantCode || line.itemId,
          variantColorCode: line.variantColorCode || "",
          identifierBadgeText: line.identifierBadgeText || "",
          materialNameAr: line.materialNameAr || line.itemId,
          materialNameEn: line.materialNameEn || "",
          qty: -qty,
          unit: line.unit || "قطعة",
          unitPrice: resolvedUnitCost,
          financialImpact: -round2(qty * resolvedUnitCost),
          warehouse: line.targetWarehouse || "",
          purpose: String(line.notes || "").trim(),
          receiptDate: line.issueDate || nowIso.slice(0, 10),
          receivedBy: actor.effectiveUserName,
          timestamp: FieldValue.serverTimestamp(),
        });

        processedLines.push({
          itemId: line.itemId,
          variantCode: line.variantCode || line.itemId,
          variantColorCode: line.variantColorCode || "",
          identifierBadgeText: line.identifierBadgeText || "",
          materialNameAr: line.materialNameAr || line.itemId,
          materialNameEn: line.materialNameEn || "",
          targetWarehouse: line.targetWarehouse || "",
          qty,
          unitCost: resolvedUnitCost,
          totalCost: round2(qty * resolvedUnitCost),
          unit: line.unit || "قطعة",
          notes: String(line.notes || "").trim(),
          issueDate: line.issueDate || nowIso.slice(0, 10),
        });
      });

      const xissJe = buildSparePartsConsumptionJournalEntry({
        voucherId: vId,
        processedLines,
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
      });
      if (xissJe) {
        assertBalancedJournalEntryServer(xissJe);
        tx.set(db.collection("journal_entries").doc(xissJe.id), xissJe);
      }

      tx.set(db.collection("spare_parts_issues").doc(vId), {
        id: vId,
        voucherNumber: vId,
        status: "completed",
        linesCount: processedLines.length,
        totalCost: xissJe?.totalDebit || 0,
        jeId: xissJe?.id || null,
        lines: processedLines,
        issuedBy: {
          uid: actor.effectiveUserId,
          name: actor.effectiveUserName,
          email: actor.authEmail,
        },
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      counter.commitCounter(tx);

      writeAuditLogInTx(tx, db, {
        action: "post_spare_parts_consumption",
        module: "inventory",
        collectionName: "spare_parts_issues",
        docId: vId,
        actor,
        summary: `Issued Spare Parts Voucher ${vId} (${processedLines.length} lines)${xissJe ? ` (GL ${xissJe.id})` : ""}`,
        after: { linesCount: processedLines.length, jeId: xissJe?.id || null },
      });

      return vId;
    });

    return { success: true, voucherId };
  }
);

export const inventoryCancelSparePartsConsumption = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();

    if (!voucherId) {
      throw new HttpsError("invalid-argument", "Voucher ID is required.");
    }

    const db = getFirestore();
    const todayStr = new Date().toISOString().slice(0, 10);

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("spare_parts_issues").doc(voucherId);
      const xissJeRef = db.collection("journal_entries").doc(`JE-XISS-${voucherId}`);
      const xissRevRef = db.collection("journal_entries").doc(`JE-REV-XISS-${voucherId}`);
      const [voucherSnap, xissJeSnap, xissRevSnap] = await Promise.all([
        tx.get(voucherRef),
        tx.get(xissJeRef),
        tx.get(xissRevRef),
      ]);
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", `Voucher ${voucherId} not found.`);
      }
      const voucher = voucherSnap.data();
      if (voucher.status === "cancelled") {
        throw new HttpsError("failed-precondition", `Voucher ${voucherId} is already cancelled.`);
      }

      if (xissJeSnap.exists && !xissRevSnap.exists && xissJeSnap.data()?.status !== "reversed") {
        const revXiss = buildServerReversalJournalEntry(
          { id: xissJeSnap.id, ...xissJeSnap.data() },
          `إلغاء إذن صرف قطع غيار ${voucherId}`,
          actor.effectiveUserName
        );
        if (revXiss) {
          revXiss.id = `JE-REV-XISS-${voucherId}`;
          revXiss.entryNumber = revXiss.id;
          revXiss.sourceDocType = "spare_parts_issue_reversal";
          assertBalancedJournalEntryServer(revXiss);
          tx.set(xissRevRef, revXiss);
        }
      }

      for (const line of voucher.lines || []) {
        tx.set(db.collection("stock_ledger").doc(), {
          grnId: `REV-${voucher.id}`,
          action: "spare_parts_reversal",
          docType: "spare_parts_reversal",
          itemId: line.itemId,
          variantCode: line.variantCode || line.itemId,
          materialNameAr: line.materialNameAr || line.itemId,
          qty: Math.abs(Number(line.qty) || 0),
          unit: line.unit || "قطعة",
          warehouse: line.targetWarehouse || "",
          purpose: `إلغاء ورد إذن الصرف ${voucher.id}`,
          receiptDate: todayStr,
          receivedBy: actor.effectiveUserName,
          timestamp: FieldValue.serverTimestamp(),
        });
      }

      tx.set(
        voucherRef,
        {
          status: "cancelled",
          cancelledAt: FieldValue.serverTimestamp(),
          cancelledBy: actor.effectiveUserName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "cancel_spare_parts_consumption",
        module: "inventory",
        collectionName: "spare_parts_issues",
        docId: voucherId,
        actor,
        summary: `Cancelled Spare Parts Voucher ${voucherId}`,
        before: { status: voucher.status },
        after: { status: "cancelled" },
      });
    });

    return { success: true, voucherId, status: "cancelled" };
  }
);

export const inventoryAcceptFgTransfer = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const transferId = String(data.transferId || "").trim();
    const palletId = String(data.palletId || "").trim();
    const applyToAll = Boolean(data.applyToAll);
    const resolvedCostsByPalletId =
      data.resolvedCostsByPalletId && typeof data.resolvedCostsByPalletId === "object"
        ? data.resolvedCostsByPalletId
        : {};

    if (!transferId || (!palletId && !applyToAll)) {
      throw new HttpsError(
        "invalid-argument",
        "transferId and either palletId or applyToAll=true are required."
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const txResult = await db.runTransaction(async (tx) => {
      const trnRef = db.collection("stock_transfers").doc(transferId);
      const linksRef = db.collection("system_config").doc("accounting_links");

      const [trnSnap, linksSnap] = await Promise.all([
        tx.get(trnRef),
        tx.get(linksRef),
      ]);
      if (!trnSnap.exists) {
        throw new HttpsError("not-found", `Stock transfer ${transferId} not found.`);
      }
      const transfer = trnSnap.data() || {};
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
      const trnLines = Array.isArray(transfer.lines) ? transfer.lines : [];

      const targetLines = applyToAll
        ? trnLines.filter((l) => !l.isAccepted && l.status !== "accepted")
        : trnLines.filter((l) => l.palletId === palletId);

      const palletIds = [
        ...new Set(targetLines.map((l) => String(l.palletId || "").trim()).filter(Boolean)),
      ];
      const workOrderIds = [
        ...new Set(targetLines.map((l) => String(l.workOrderId || "").trim()).filter(Boolean)),
      ];

      // Strict READ PHASE before any writes
      const [stagedSnaps, fgiJeSnaps, woSnaps, prodWoSnaps] = await Promise.all([
        palletIds.length > 0
          ? Promise.all(palletIds.map((pid) => tx.get(db.collection("staged_floor_pallets").doc(pid))))
          : Promise.resolve([]),
        palletIds.length > 0
          ? Promise.all(palletIds.map((pid) => tx.get(db.collection("journal_entries").doc(`JE-FGI-${pid}`))))
          : Promise.resolve([]),
        workOrderIds.length > 0
          ? Promise.all(workOrderIds.map((wid) => tx.get(db.collection("work_orders").doc(wid))))
          : Promise.resolve([]),
        workOrderIds.length > 0
          ? Promise.all(workOrderIds.map((wid) => tx.get(db.collection("production_work_orders").doc(wid))))
          : Promise.resolve([]),
      ]);

      const stagedMap = {};
      const fgiJeSnapMap = {};
      palletIds.forEach((pid, i) => {
        stagedMap[pid] = stagedSnaps[i];
        fgiJeSnapMap[pid] = fgiJeSnaps[i];
      });
      const woMap = {};
      const prodWoMap = {};
      workOrderIds.forEach((wid, i) => {
        woMap[wid] = woSnaps[i];
        prodWoMap[wid] = prodWoSnaps[i];
      });

      const fgInvCode =
        accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
        accountingLinks?.finishedGoodsInventoryAccount?.code ||
        "1020203";
      const fgInvNameAr =
        accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";
      const wipInvCode =
        accountingLinks?.wipInventoryAccount?.primaryCode ||
        accountingLinks?.wipInventoryAccount?.code ||
        "1020202";
      const wipInvNameAr =
        accountingLinks?.wipInventoryAccount?.nameAr || "مخزون المواد تحت التشغيل";

      // --- WRITE PHASE ---
      const woPalletPatchById = {};
      const acceptedPalletIds = [];

      for (const line of targetLines) {
        const pid = String(line.palletId || "").trim();
        if (!pid) continue;
        if (line.isAccepted || line.status === "accepted") continue;
        acceptedPalletIds.push(pid);

        const stagedSnap = stagedMap[pid];
        const stagedData = stagedSnap?.exists ? stagedSnap.data() || {} : {};
        const clientCost = resolvedCostsByPalletId[pid] || {};

        const qtyLarge = Number(stagedData.qtyLarge ?? line.qtyLargeUnits ?? line.qtyLarge ?? 0);
        const totalCost = round2(
          Number(clientCost.totalCost || 0) > 0
            ? Number(clientCost.totalCost)
            : Number(stagedData.palletTotalCost || 0) > 0
            ? Number(stagedData.palletTotalCost)
            : Number(line.totalPrice || 0)
        );
        const costPerLarge =
          Number(clientCost.costPerLarge || 0) > 0
            ? Number(clientCost.costPerLarge)
            : Number(stagedData.costPerLarge || 0) > 0
            ? Number(stagedData.costPerLarge)
            : qtyLarge > 0 && totalCost > 0
            ? totalCost / qtyLarge
            : Number(line.unitPrice || 0);
        const costPerSmall =
          Number(clientCost.costPerSmall || 0) > 0
            ? Number(clientCost.costPerSmall)
            : Number(stagedData.costPerSmall || 0);

        const prevDisp = Number(stagedData.dispatchedQtyLarge || 0);
        const prevRet = Number(stagedData.returnedQtyLarge || 0);
        const remLarge =
          stagedData.remainingQtyLarge !== undefined
            ? Number(stagedData.remainingQtyLarge)
            : Math.max(0, Math.round((qtyLarge - prevDisp + prevRet) * 1000) / 1000);

        if (stagedSnap?.exists) {
          tx.update(stagedSnap.ref, {
            status: "transferred_to_fg",
            stagingStatus: "transferred_to_fg",
            transferAcceptedAt: nowIso,
            verifiedBy: actor.effectiveUserName,
            verifiedById: actor.effectiveUserId,
            targetWarehouseId: transfer.targetWarehouse || "",
            palletTotalCost: totalCost,
            costPerLarge,
            costPerSmall,
            dispatchedQtyLarge: prevDisp,
            returnedQtyLarge: prevRet,
            remainingQtyLarge: remLarge,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        if (line.workOrderId) {
          const wid = String(line.workOrderId).trim();
          if (!woPalletPatchById[wid]) woPalletPatchById[wid] = {};
          woPalletPatchById[wid][pid] = {
            palletNumber: line.palletNumber,
            patch: {
              stagingStatus: "transferred_to_fg",
              targetWarehouseId: transfer.targetWarehouse || "",
              transferAcceptedAt: nowIso,
              palletTotalCost: totalCost,
              costPerLarge,
              costPerSmall,
            },
          };
        }

        const fgiJeId = `JE-FGI-${pid}`;
        if (totalCost > 0 && !fgiJeSnapMap[pid]?.exists) {
          const fgiJe = {
            id: fgiJeId,
            entryNumber: fgiJeId,
            sourceDocType: "fg_inward_pallet",
            sourceDocId: pid,
            transferId,
            workOrderId: line.workOrderId || "",
            orderNumber: line.orderNumber || transfer.workOrderNumber || "",
            docLabelAr: "قيد استلام إنتاج تام بالمستودع",
            docLabelEn: "FG Warehouse Pallet Acceptance",
            entryDate: nowIso.slice(0, 10),
            descriptionAr: `استلام باليتة منتج تام #${pid} (إذن تحويل ${transferId})`,
            descriptionEn: `Accepted FG Pallet #${pid} (Transfer ${transferId})`,
            referenceNumber: pid,
            status: "posted",
            isTaxOfficial: true,
            financials: { totalCost },
            lines: [
              {
                accountCode: fgInvCode,
                accountNameAr: fgInvNameAr,
                nature: "debit",
                debit: totalCost,
                credit: 0,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `إضافة لمخزون الإنتاج التام — باليتة #${pid}`,
              },
              {
                accountCode: wipInvCode,
                accountNameAr: wipInvNameAr,
                nature: "credit",
                debit: 0,
                credit: totalCost,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `إقفال تحت التشغيل بالاستلام — باليتة #${pid}`,
              },
            ],
            totalDebit: totalCost,
            totalCredit: totalCost,
            isBalanced: true,
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: actor.effectiveUserName,
          };
          assertBalancedJournalEntryServer(fgiJe);
          tx.set(db.collection("journal_entries").doc(fgiJeId), fgiJe);
        }
      }

      // Apply Work Order pallet array syncs (at most once per WO doc)
      Object.entries(woPalletPatchById).forEach(([wid, patchByPid]) => {
        const applyToSnap = (woSnap) => {
          if (!woSnap?.exists) return;
          const woData = woSnap.data() || {};
          if (!Array.isArray(woData.pallets)) return;
          const nextPallets = woData.pallets.map((pl) => {
            const matched = Object.entries(patchByPid).find(
              ([pid, info]) =>
                pl.palletId === pid ||
                (pl.palletNumber &&
                  info.palletNumber &&
                  String(pl.palletNumber) === String(info.palletNumber))
            );
            return matched ? { ...pl, ...matched[1].patch } : pl;
          });
          tx.update(woSnap.ref, {
            pallets: nextPallets,
            updatedAt: FieldValue.serverTimestamp(),
          });
        };
        applyToSnap(woMap[wid]);
        applyToSnap(prodWoMap[wid]);
      });

      const acceptedSet = new Set(acceptedPalletIds);
      const updatedLines = trnLines.map((line) => {
        const isAcceptedNow =
          applyToAll ? !line.isAccepted && line.status !== "accepted" : line.palletId === palletId;
        if (!isAcceptedNow || line.isAccepted || line.status === "accepted") return line;

        const pid = String(line.palletId || "").trim();
        const stagedData = stagedMap[pid]?.exists ? stagedMap[pid].data() || {} : {};
        const clientCost = resolvedCostsByPalletId[pid] || {};
        const pQtyL = Number(line.qtyLargeUnits ?? line.qtyLarge ?? stagedData.qtyLarge ?? 0);
        const totalVal = round2(
          Number(clientCost.totalCost || 0) > 0
            ? Number(clientCost.totalCost)
            : Number(stagedData.palletTotalCost || 0) > 0
            ? Number(stagedData.palletTotalCost)
            : Number(line.totalPrice || 0)
        );
        const unitCtn =
          Number(clientCost.costPerLarge || 0) > 0
            ? Number(clientCost.costPerLarge)
            : Number(stagedData.costPerLarge || 0) > 0
            ? Number(stagedData.costPerLarge)
            : pQtyL > 0 && totalVal > 0
            ? totalVal / pQtyL
            : Number(line.unitPrice || 0);
        const cSmall =
          Number(clientCost.costPerSmall || 0) > 0
            ? Number(clientCost.costPerSmall)
            : Number(stagedData.costPerSmall || 0);

        return {
          ...line,
          status: "accepted",
          isAccepted: true,
          stagingStatus: "transferred_to_fg",
          acceptedAt: nowIso,
          acceptedBy: actor.effectiveUserName,
          unitPrice: unitCtn,
          totalPrice: totalVal,
          palletTotalCost: totalVal,
          costPerLarge: unitCtn,
          costPerSmall: cSmall,
        };
      });

      const remainingPending = updatedLines.filter(
        (l) => !l.isAccepted && l.status !== "accepted" && !l.isRejected && l.status !== "rejected"
      );
      const finalStatus =
        remainingPending.length === 0 ? "completed" : "pending_custodian_verification";

      const prevAudit = Array.isArray(transfer.auditTrail) ? transfer.auditTrail : [];
      const notePid = palletId || acceptedPalletIds[0] || transferId;
      const newAudit = {
        version: "1.0",
        action: "fg_inward_custodian_accepted",
        status: finalStatus,
        performedBy: actor.effectiveUserName,
        timestamp: nowIso,
        noteAr: applyToAll
          ? `تم فحص واستلام كافة باليتات التحويل (#${transferId}) رسمياً في عهدة المستودع بواسطة (${actor.effectiveUserName})`
          : `تم فحص واستلام الباليتة (#${notePid}) رسمياً في عهدة المستودع بواسطة أمين العهدة (${actor.effectiveUserName})`,
        noteEn: applyToAll
          ? `All pallets in transfer #${transferId} inspected and accepted by (${actor.effectiveUserName})`
          : `Pallet #${notePid} inspected and accepted in warehouse custody by (${actor.effectiveUserName})`,
      };

      tx.update(trnRef, {
        lines: updatedLines,
        status: finalStatus,
        verifiedBy: actor.effectiveUserName,
        verifiedById: actor.effectiveUserId,
        verifiedAt: nowIso,
        auditTrail: [...prevAudit, newAudit],
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeAuditLogInTx(tx, db, {
        action: "accept_fg_transfer_pallet",
        module: "inventory",
        collectionName: "stock_transfers",
        docId: transferId,
        actor,
        summary: `Accepted FG transfer ${transferId} (${acceptedSet.size} pallet(s)) -> ${finalStatus}`,
        after: { status: finalStatus, acceptedPallets: [...acceptedSet] },
      });

      return { finalStatus, remainingCount: remainingPending.length, acceptedCount: acceptedSet.size };
    });

    const autoReconcile = await reconcilePendingStockDispatchesCore(db, actor).catch((err) => {
      console.error("Post-FG-transfer auto-reconcile warn:", err);
      return { reconciledTrips: 0, deductedQtyTotal: 0 };
    });

    return { success: true, transferId, ...txResult, autoReconcile };
  }
);

export const inventoryResolveFaultyFgReturn = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const voucherId = String(data.voucherId || "").trim();
    const resolutionType = String(data.resolutionType || "").trim(); // 'reworked' | 'scrapped'
    const notes = String(data.notes || "").trim();

    if (!voucherId || !["reworked", "scrapped"].includes(resolutionType)) {
      throw new HttpsError("invalid-argument", "Valid voucherId and resolutionType ('reworked' | 'scrapped') are required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const voucherRef = db.collection("faulty_fg_returns").doc(voucherId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const scrapJeRef = db.collection("journal_entries").doc(`JE-FLT-SCRAP-${voucherId}`);

      const [voucherSnap, linksSnap, scrapJeSnap, prodsSnap, palletsSnap] = await Promise.all([
        tx.get(voucherRef),
        tx.get(linksRef),
        tx.get(scrapJeRef),
        resolutionType === "scrapped" ? tx.get(db.collection("finished_products")) : Promise.resolve(null),
        resolutionType === "scrapped" ? tx.get(db.collection("staged_floor_pallets")) : Promise.resolve(null),
      ]);

      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", `Faulty FG voucher ${voucherId} not found.`);
      }

      const voucher = voucherSnap.data() || {};
      const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

      let resolvedCostTotal = 0;
      if (resolutionType === "scrapped" && voucher.sourceType === "fg_warehouse") {
        const palletCostMap = {};
        const prodCostMap = {};
        if (palletsSnap) {
          palletsSnap.docs.forEach((pDoc) => {
            const p = pDoc.data() || {};
            const c = Number(p.costPerLarge || 0);
            if (c > 0) {
              palletCostMap[pDoc.id] = c;
              const sku = String(p.finishedProductId || p.productCode || "").trim();
              if (sku && !prodCostMap[sku]) prodCostMap[sku] = c;
            }
          });
        }
        if (prodsSnap) {
          prodsSnap.docs.forEach((prDoc) => {
            const pr = prDoc.data() || {};
            const code = String(pr.code || prDoc.id || "").trim();
            (Array.isArray(pr.packagingOptions) ? pr.packagingOptions : []).forEach((opt) => {
              const oc = Number(opt?.openingCostPerLarge || 0);
              if (oc > 0 && code) {
                prodCostMap[`${code}::${opt?.suffix || "A"}`] = prodCostMap[`${code}::${opt?.suffix || "A"}`] || oc;
                if (!prodCostMap[code]) prodCostMap[code] = oc;
              }
            });
          });
        }

        const items = Array.isArray(voucher.items) && voucher.items.length > 0 ? voucher.items : [voucher];
        items.forEach((it) => {
          const sku = String(it?.finishedProductId || it?.productCode || "").trim();
          const sfx = String(it?.packagingOptionSuffix || it?.optionSuffix || "A").trim();
          const ratio = Math.max(1, Number(it?.packagingRatio || 1));
          const qtyL = Number(it?.qtyLarge || 0) > 0 ? Number(it.qtyLarge) : Number(it?.qtySmall || 0) / ratio;
          const uc =
            Number(it?.costPerLarge || it?.unitCost || 0) ||
            Number(it?.palletId ? palletCostMap[it.palletId] : 0) ||
            Number(prodCostMap[`${sku}::${sfx}`] || prodCostMap[sku] || 0);
          if (qtyL > 0 && uc > 0) {
            resolvedCostTotal = round2(resolvedCostTotal + round2(qtyL * uc));
          }
        });
      }

      const scrapJe =
        resolutionType === "scrapped" && !scrapJeSnap.exists
          ? buildFaultyFgScrapJournalEntry({
              voucherId,
              voucher,
              resolvedCostTotal,
              accountingLinks,
              actorName: actor.effectiveUserName,
              nowIso,
            })
          : null;

      if (scrapJe) {
        assertBalancedJournalEntryServer(scrapJe);
        tx.set(scrapJeRef, scrapJe);
      }

      tx.set(
        voucherRef,
        {
          status: resolutionType,
          ...(scrapJe ? { scrapJeId: scrapJe.id } : {}),
          resolution: {
            type: resolutionType,
            resolvedBy: {
              userId: actor.effectiveUserId,
              userName: actor.effectiveUserName,
            },
            resolvedAt: nowIso,
            notes,
          },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: `resolve_faulty_fg_${resolutionType}`,
        module: "inventory",
        collectionName: "faulty_fg_returns",
        docId: voucherId,
        actor,
        summary: `Resolved Faulty FG Voucher ${voucherId} as ${resolutionType}${scrapJe ? ` (GL ${scrapJe.id})` : ""}`,
        before: { status: voucher.status || "pending" },
        after: { status: resolutionType, jeId: scrapJe?.id || null },
      });
    });

    return { success: true, voucherId, status: resolutionType };
  }
);
