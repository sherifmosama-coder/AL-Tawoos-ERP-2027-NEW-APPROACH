/**
 * Strategic Reserve Stock & Supplier Tolling (`تصنيع لدى الغير`) Cloud Functions.
 *
 * 2nd Gen Callables (region: me-central1):
 * - inventoryDispatchTollingMaterial
 * - inventoryReceiveTollingOutput
 * - inventoryReturnTollingMaterial
 * - inventoryUpdateTollingDispatchAttachments
 * - inventoryReverseTollingDocument
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import {
  round2,
  roundQty,
  isStrategicItem,
  computeTollingSettlement,
  buildTollingReceiptJournalLines,
} from "./tollingHelpers.js";
import { getCairoTodayIso } from "../finance/bankTransactionHelpers.js";

async function assertTollingAction(db, caller, actionKeys) {
  if (caller.isGeneralAdmin) return;
  const permsSnap = await db.collection("system_config").doc("permissions").get();
  const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
  const allowed = hasServerModuleAction(permsData, caller, "tolling", actionKeys);
  if (!allowed) {
    throw new HttpsError(
      "permission-denied",
      `Missing required #tolling permission (${actionKeys.join(" / ")}).`
    );
  }
}

async function resolveAccountingGlCodes(db) {
  const linksSnap = await db.collection("system_config").doc("accounting_links").get();
  const links = linksSnap.exists ? linksSnap.data() || {} : {};
  return {
    rawGl: String(links?.rawMaterialsInventoryAccount?.code || links?.rawInventoryGlCode || "1020201"),
    strategicGl: String(links?.strategicInventoryAccount?.code || links?.strategicInventoryGlCode || "1020204"),
    heldBySupplierGl: String(links?.tollingSupplierCustodyAccount?.code || "1020205"),
    scrapVarianceGl: String(links?.tollingScrapRecoveryAccount?.code || "3020102"),
    supplierApGl: String(links?.suppliersAccount?.code || "2020101"),
    inputVatGl: String(links?.inputVatAccount?.code || "1020404"),
    whtGl: String(links?.whtPayableAccount?.code || "2020203"),
  };
}

function makeDocId(prefix, dateIso) {
  const compact = String(dateIso || getCairoTodayIso()).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${compact}-${rand}`;
}

function buildBalancedJeDoc({ jeId, date, docId, sourceType, descAr, descEn, lines, actor, nowIso }) {
  const totalDebit = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const totalCredit = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  return {
    id: jeId,
    entryDate: date,
    date,
    sourceModule: "tolling",
    sourceType,
    sourceDocId: docId,
    refNumber: docId,
    descriptionAr: descAr,
    descriptionEn: descEn,
    lines,
    totalDebit,
    totalCredit,
    isBalanced: Math.abs(totalDebit - totalCredit) <= 0.01,
    isTaxOfficial: false,
    status: "posted",
    createdBy: actor.effectiveUserName,
    createdById: actor.effectiveUserId,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * 1. Dispatch Strategic Material (`S`-flagged) into Supplier Tolling Custody.
 *    GL: Dr 1020205 (Held by Suppliers) / Cr 1020204 (Strategic Inventory) at FIFO cost.
 */
export const inventoryDispatchTollingMaterial = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertTollingAction(db, caller, ["canDispatchCustody"]);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const nowIso = new Date().toISOString();

    const itemCode = String(data.itemCode || "").trim();
    const variantCode = String(data.variantCode || "").trim();
    const supplierId = String(data.supplierId || "").trim();
    const supplierName = String(data.supplierName || supplierId).trim();
    const warehouse = String(data.warehouse || "WH-STRAT").trim();
    const dispatchedQty = roundQty(Math.max(0, Number(data.dispatchedQty) || 0));
    const fifoUnitCost = Math.max(0, Number(data.fifoUnitCost) || 0);
    const marketUnitPrice = Math.max(0, Number(data.marketUnitPrice) || 0);
    const allowedScrapPct = Math.max(0, Math.min(100, Number(data.allowedScrapPct) || 0));
    const scrapDeductionBasis = data.scrapDeductionBasis === "market_price" ? "market_price" : "fifo_cost";
    const dispatchDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.dispatchDate || ""))
      ? String(data.dispatchDate)
      : getCairoTodayIso();
    const expectedReturnDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.expectedReturnDate || ""))
      ? String(data.expectedReturnDate)
      : "";
    const lotNumber = String(data.lotNumber || "").trim();
    const notes = String(data.notes || "").trim().slice(0, 500);

    if (!itemCode || !supplierId || dispatchedQty <= 0) {
      throw new HttpsError("invalid-argument", "itemCode, supplierId, and positive dispatchedQty are required.");
    }

    const gl = await resolveAccountingGlCodes(db);
    const dispatchId = makeDocId("TOL", dispatchDate);
    const jeId = `JE-${dispatchId}`;

    const result = await db.runTransaction(async (tx) => {
      const itemRef = db.collection("items").doc(itemCode);
      const itemSnap = await tx.get(itemRef);
      if (!itemSnap.exists) {
        throw new HttpsError("not-found", `Item ${itemCode} not found.`);
      }
      const itemData = itemSnap.data() || {};
      if (!isStrategicItem({ ...itemData, code: itemCode })) {
        throw new HttpsError(
          "failed-precondition",
          `Item ${itemCode} is not flagged as Strategic (S). Only S-flagged items can be dispatched for tolling.`
        );
      }

      const vars = Array.isArray(itemData.variations) ? [...itemData.variations] : [];
      const targetVarIdx = vars.findIndex(
        (v) => (v.variantCode || `${itemCode}-${v.suffix}`) === variantCode
      );
      if (vars.length > 0 && targetVarIdx < 0) {
        throw new HttpsError("not-found", `Variation ${variantCode} not found on item ${itemCode}.`);
      }

      const chosenVar = targetVarIdx >= 0 ? vars[targetVarIdx] : null;
      const effectiveFifo = fifoUnitCost > 0
        ? round2(fifoUnitCost)
        : Math.max(0, Number(chosenVar?.openingUnitCost || itemData.openingUnitCost || 0));
      const currStock = chosenVar ? Number(chosenVar.stock) || 0 : Number(itemData.stock) || 0;
      const nextStock = roundQty(currStock - dispatchedQty);
      if (nextStock < -0.001) {
        throw new HttpsError(
          "failed-precondition",
          `Insufficient stock for ${variantCode || itemCode} (available: ${currStock}, requested: ${dispatchedQty}).`
        );
      }

      if (chosenVar) {
        vars[targetVarIdx] = { ...chosenVar, stock: Math.max(0, nextStock) };
        const totalItemStock = roundQty(vars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
        tx.update(itemRef, { variations: vars, stock: totalItemStock, updatedAt: nowIso });
      } else {
        tx.update(itemRef, { stock: Math.max(0, nextStock), updatedAt: nowIso });
      }

      const totalFifoValue = round2(dispatchedQty * effectiveFifo);
      const totalMarketValue = round2(dispatchedQty * marketUnitPrice);
      const dispatchDoc = {
        id: dispatchId,
        dispatchDate,
        expectedReturnDate,
        supplierId,
        supplierName,
        itemCode,
        variantCode: variantCode || `${itemCode}-A`,
        itemNameAr: itemData.nameAr || itemCode,
        itemNameEn: itemData.nameEn || itemData.nameAr || itemCode,
        unit: chosenVar?.smallUnit || itemData.smallUnit || "قطعة",
        warehouse,
        lotNumber,
        dispatchedQty,
        consumedQty: 0,
        scrapQty: 0,
        returnedQty: 0,
        remainingQty: dispatchedQty,
        fifoUnitCost: effectiveFifo,
        totalFifoValue,
        marketUnitPrice,
        totalMarketValue,
        allowedScrapPct,
        scrapDeductionBasis,
        linkedUsableMaterials: Array.isArray(itemData.linkedUsableMaterials)
          ? itemData.linkedUsableMaterials
          : [],
        status: "open",
        notes,
        attachments: [],
        jeId,
        createdBy: actor.effectiveUserName,
        createdById: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("supplier_tolling_dispatches").doc(dispatchId), dispatchDoc);

      tx.set(db.collection("stock_ledger").doc(`${dispatchId}-OUT`), {
        id: `${dispatchId}-OUT`,
        action: "tolling_dispatch",
        docType: "tolling_dispatch",
        originModule: "tolling",
        itemId: itemCode,
        variantCode: dispatchDoc.variantCode,
        materialNameAr: dispatchDoc.itemNameAr,
        qty: -dispatchedQty,
        unit: dispatchDoc.unit,
        warehouse,
        lotNumber: lotNumber || dispatchId,
        unitPrice: effectiveFifo,
        totalValue: -totalFifoValue,
        supplierId,
        supplierName,
        receiptDate: dispatchDate,
        receivedBy: actor.effectiveUserName,
        notes,
        isDeleted: false,
        updatedAt: nowIso,
      });

      if (totalFifoValue >= 0.01) {
        const lines = [
          {
            accountCode: gl.heldBySupplierGl,
            accountNameAr: "مخزون خامات لدى الغير — تصنيع",
            nature: "debit",
            debit: totalFifoValue,
            credit: 0,
            subledgerType: "supplier",
            subledgerId: supplierId,
            subledgerName: supplierName,
            notes: `تسليم عهدة تصنيع ${dispatchId} (${dispatchedQty} ${dispatchDoc.unit})`,
          },
          {
            accountCode: gl.strategicGl,
            accountNameAr: "مخزون خامات استراتيجية",
            nature: "credit",
            debit: 0,
            credit: totalFifoValue,
            subledgerType: "inventory",
            subledgerId: dispatchDoc.variantCode,
            subledgerName: dispatchDoc.itemNameAr,
            notes: `صرف خامة استراتيجية للتصنيع لدى الغير ${dispatchId}`,
          },
        ];
        tx.set(
          db.collection("journal_entries").doc(jeId),
          buildBalancedJeDoc({
            jeId,
            date: dispatchDate,
            docId: dispatchId,
            sourceType: "tolling_dispatch",
            descAr: `تسليم عهدة خامات استراتيجية للتصنيع لدى الغير (${supplierName}) — ${dispatchId}`,
            descEn: `Strategic material custody dispatch to supplier (${supplierName}) — ${dispatchId}`,
            lines,
            actor,
            nowIso,
          })
        );
      }

      writeAuditLogInTx(tx, db, {
        action: "tolling_dispatch_created",
        module: "purchases",
        tab: "tolling",
        collectionName: "supplier_tolling_dispatches",
        docId: dispatchId,
        summary: `Dispatched ${dispatchedQty} of ${dispatchDoc.variantCode} to ${supplierName} (FIFO: ${effectiveFifo})`,
        actor,
        before: null,
        after: { dispatchId, supplierId, variantCode: dispatchDoc.variantCode, dispatchedQty, status: "open" },
        nowIso,
      });

      return dispatchDoc;
    });

    return { success: true, dispatch: result };
  }
);

/**
 * 2. Receive Converted Usable Materials from Supplier Tolling & Settle Scrap / Blowing Fee.
 */
export const inventoryReceiveTollingOutput = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertTollingAction(db, caller, ["canReceiveTollingOutput"]);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const nowIso = new Date().toISOString();

    const dispatchId = String(data.dispatchId || "").trim();
    const outputItemCode = String(data.outputItemCode || "").trim();
    const outputVariantCode = String(data.outputVariantCode || "").trim();
    const targetWarehouse = String(data.targetWarehouse || "WH-01").trim();
    const goodOutputQty = roundQty(Math.max(0, Number(data.goodOutputQty) || 0));
    const reportedScrapQty = roundQty(Math.max(0, Number(data.reportedScrapQty) || 0));
    const blowingFeePerUnit = Math.max(0, Number(data.blowingFeePerUnit) || 0);
    const vatRate = Math.max(0, Number(data.vatRate) || 0);
    const whtRate = Math.max(0, Number(data.whtRate) || 0);
    const receiptDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.receiptDate || ""))
      ? String(data.receiptDate)
      : getCairoTodayIso();
    const supplierInvoiceNo = String(data.supplierInvoiceNo || "").trim();
    const notes = String(data.notes || "").trim().slice(0, 500);

    if (!dispatchId || !outputVariantCode || goodOutputQty <= 0) {
      throw new HttpsError("invalid-argument", "dispatchId, outputVariantCode, and positive goodOutputQty are required.");
    }

    const gl = await resolveAccountingGlCodes(db);
    const receiptId = makeDocId("TRCP", receiptDate);
    const grnId = `GRN-${receiptId}`;
    const jeId = `JE-${receiptId}`;

    const result = await db.runTransaction(async (tx) => {
      const dispatchRef = db.collection("supplier_tolling_dispatches").doc(dispatchId);
      const dispatchSnap = await tx.get(dispatchRef);
      if (!dispatchSnap.exists) {
        throw new HttpsError("not-found", `Dispatch ${dispatchId} not found.`);
      }
      const dispatch = dispatchSnap.data() || {};
      if (dispatch.status === "reversed" || dispatch.status === "closed") {
        throw new HttpsError("failed-precondition", `Dispatch ${dispatchId} is ${dispatch.status} and cannot receive output.`);
      }

      const linkedList = Array.isArray(dispatch.linkedUsableMaterials) ? dispatch.linkedUsableMaterials : [];
      const linkedMatch = linkedList.find(
        (lk) => lk.targetVariantCode === outputVariantCode || lk.targetItemCode === outputItemCode
      );
      if (linkedList.length > 0 && !linkedMatch) {
        throw new HttpsError(
          "failed-precondition",
          `Selected output (${outputVariantCode}) is not linked to strategic item ${dispatch.itemCode}.`
        );
      }

      const resolvedOutItemCode = outputItemCode || linkedMatch?.targetItemCode || outputVariantCode.split("-").slice(0, 2).join("-");
      const outItemRef = db.collection("items").doc(resolvedOutItemCode);
      const outItemSnap = await tx.get(outItemRef);
      if (!outItemSnap.exists) {
        throw new HttpsError("not-found", `Output item ${resolvedOutItemCode} not found.`);
      }
      const outItemData = outItemSnap.data() || {};
      const conversionRatio = Math.max(0.0001, Number(data.conversionRatio || linkedMatch?.conversionRatio || 1));
      const allowedScrapPct =
        data.allowedScrapPct !== undefined && data.allowedScrapPct !== ""
          ? Math.max(0, Math.min(100, Number(data.allowedScrapPct) || 0))
          : Number(dispatch.allowedScrapPct ?? linkedMatch?.defaultAllowedScrapPct ?? 0);
      const scrapDeductionBasis =
        data.scrapDeductionBasis === "market_price" || data.scrapDeductionBasis === "fifo_cost"
          ? data.scrapDeductionBasis
          : dispatch.scrapDeductionBasis || "fifo_cost";

      const settlement = computeTollingSettlement({
        dispatchedQty: dispatch.remainingQty,
        goodOutputQty,
        conversionRatio,
        reportedScrapQty,
        allowedScrapPct,
        fifoUnitCost: dispatch.fifoUnitCost,
        marketUnitPrice: dispatch.marketUnitPrice,
        blowingFeePerUnit,
        scrapDeductionBasis,
        vatRate,
        whtRate,
      });

      if (settlement.totalClearedPreforms > Number(dispatch.remainingQty) + 0.001) {
        throw new HttpsError(
          "failed-precondition",
          `Total cleared preforms (${settlement.totalClearedPreforms}) exceeds remaining custody (${dispatch.remainingQty}).`
        );
      }

      // Increment output raw material stock
      const outVars = Array.isArray(outItemData.variations) ? [...outItemData.variations] : [];
      const outVarIdx = outVars.findIndex(
        (v) => (v.variantCode || `${resolvedOutItemCode}-${v.suffix}`) === outputVariantCode
      );
      if (outVarIdx >= 0) {
        const nextVarStock = roundQty((Number(outVars[outVarIdx].stock) || 0) + goodOutputQty);
        outVars[outVarIdx] = { ...outVars[outVarIdx], stock: nextVarStock };
        const nextParentStock = roundQty(outVars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
        tx.update(outItemRef, { variations: outVars, stock: nextParentStock, updatedAt: nowIso });
      } else {
        tx.update(outItemRef, {
          stock: roundQty((Number(outItemData.stock) || 0) + goodOutputQty),
          updatedAt: nowIso,
        });
      }

      const nextConsumed = roundQty((Number(dispatch.consumedQty) || 0) + settlement.goodPreformsConsumed);
      const nextScrap = roundQty((Number(dispatch.scrapQty) || 0) + settlement.totalScrapQty);
      const nextRemaining = roundQty(Math.max(0, Number(dispatch.remainingQty) - settlement.totalClearedPreforms));
      const nextStatus = nextRemaining <= 0.001 ? "closed" : "partial";
      tx.update(dispatchRef, {
        consumedQty: nextConsumed,
        scrapQty: nextScrap,
        remainingQty: nextRemaining,
        status: nextStatus,
        updatedAt: nowIso,
      });

      const receiptDoc = {
        id: receiptId,
        dispatchId,
        grnId,
        jeId,
        receiptDate,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        supplierInvoiceNo,
        sourceItemCode: dispatch.itemCode,
        sourceVariantCode: dispatch.variantCode,
        outputItemCode: resolvedOutItemCode,
        outputVariantCode,
        outputNameAr: outItemData.nameAr || resolvedOutItemCode,
        outputNameEn: outItemData.nameEn || outItemData.nameAr || resolvedOutItemCode,
        outputUnit: outVars[outVarIdx]?.smallUnit || outItemData.smallUnit || "قطعة",
        targetWarehouse,
        ...settlement,
        status: "posted",
        notes,
        createdBy: actor.effectiveUserName,
        createdById: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("supplier_tolling_receipts").doc(receiptId), receiptDoc);

      // Approved GRN doc so stockResolver FIFO lot matrix picks up converted bottles automatically
      tx.set(db.collection("goods_receipts").doc(grnId), {
        id: grnId,
        docType: "tolling_receipt",
        originModule: "tolling",
        tollingReceiptId: receiptId,
        tollingDispatchId: dispatchId,
        receiptDate,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        taxInvoiceNumber: supplierInvoiceNo,
        status: "approved",
        isTaxOfficial: vatRate > 0,
        lines: [
          {
            itemId: resolvedOutItemCode,
            variantCode: outputVariantCode,
            code: outputVariantCode,
            materialNameAr: receiptDoc.outputNameAr,
            receivedSmallUnits: goodOutputQty,
            qty: goodOutputQty,
            smallUnit: receiptDoc.outputUnit,
            unitPrice: settlement.bottleUnitCost,
            lineTotal: settlement.bottleTotalInventoryValue,
            targetWarehouse,
            lotNumber: receiptId,
            qcStatus: "accepted",
          },
        ],
        financials: {
          currency: "EGP",
          exchangeRate: 1,
          subtotal: settlement.bottleTotalInventoryValue,
          totalVat: settlement.vatAmount,
          totalWht: settlement.whtAmount,
          netPayable: settlement.netSupplierPayable,
        },
        receivedBy: actor.effectiveUserName,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      tx.set(db.collection("stock_ledger").doc(`${receiptId}-IN`), {
        id: `${receiptId}-IN`,
        action: "tolling_receipt",
        docType: "tolling_receipt",
        originModule: "tolling",
        itemId: resolvedOutItemCode,
        variantCode: outputVariantCode,
        materialNameAr: receiptDoc.outputNameAr,
        qty: goodOutputQty,
        unit: receiptDoc.outputUnit,
        warehouse: targetWarehouse,
        lotNumber: receiptId,
        unitPrice: settlement.bottleUnitCost,
        totalValue: settlement.bottleTotalInventoryValue,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        receiptDate,
        receivedBy: actor.effectiveUserName,
        notes,
        isDeleted: false,
        updatedAt: nowIso,
      });

      const jeLines = buildTollingReceiptJournalLines(settlement, {
        ...gl,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        outputItemCode: outputVariantCode,
        outputNameAr: receiptDoc.outputNameAr,
        docId: receiptId,
      });
      tx.set(
        db.collection("journal_entries").doc(jeId),
        buildBalancedJeDoc({
          jeId,
          date: receiptDate,
          docId: receiptId,
          sourceType: "tolling_receipt",
          descAr: `استلام خامات مصنّعة لدى الغير (${dispatch.supplierName}) — ${receiptId} مقابل عهدة ${dispatchId}`,
          descEn: `Tolling output receipt (${dispatch.supplierName}) — ${receiptId} against ${dispatchId}`,
          lines: jeLines,
          actor,
          nowIso,
        })
      );

      writeAuditLogInTx(tx, db, {
        action: "tolling_receipt_posted",
        module: "purchases",
        tab: "tolling",
        collectionName: "supplier_tolling_receipts",
        docId: receiptId,
        summary: `Received ${goodOutputQty} of ${outputVariantCode} (scrap: ${settlement.totalScrapQty}, excess: ${settlement.excessScrapQty}, unitCost: ${settlement.bottleUnitCost})`,
        actor,
        before: { remainingQty: dispatch.remainingQty },
        after: { receiptId, dispatchId, nextRemaining, nextStatus },
        nowIso,
      });

      return receiptDoc;
    });

    return { success: true, receipt: result };
  }
);

/**
 * 3. Return Unused Strategic Materials from Supplier Custody back to Al-Tawoos.
 *    GL: Dr 1020204 / Cr 1020205 at original FIFO cost.
 */
export const inventoryReturnTollingMaterial = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertTollingAction(db, caller, ["canReturnCustody"]);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const nowIso = new Date().toISOString();

    const dispatchId = String(data.dispatchId || "").trim();
    const returnQty = roundQty(Math.max(0, Number(data.returnQty) || 0));
    const returnDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.returnDate || ""))
      ? String(data.returnDate)
      : getCairoTodayIso();
    const targetWarehouse = String(data.targetWarehouse || "").trim();
    const notes = String(data.notes || "").trim().slice(0, 500);

    if (!dispatchId || returnQty <= 0) {
      throw new HttpsError("invalid-argument", "dispatchId and positive returnQty are required.");
    }

    const gl = await resolveAccountingGlCodes(db);
    const returnId = makeDocId("TRET", returnDate);
    const jeId = `JE-${returnId}`;

    const result = await db.runTransaction(async (tx) => {
      const dispatchRef = db.collection("supplier_tolling_dispatches").doc(dispatchId);
      const dispatchSnap = await tx.get(dispatchRef);
      if (!dispatchSnap.exists) {
        throw new HttpsError("not-found", `Dispatch ${dispatchId} not found.`);
      }
      const dispatch = dispatchSnap.data() || {};
      if (dispatch.status === "reversed" || returnQty > Number(dispatch.remainingQty) + 0.001) {
        throw new HttpsError(
          "failed-precondition",
          `Cannot return ${returnQty} against dispatch ${dispatchId} (remaining: ${dispatch.remainingQty}, status: ${dispatch.status}).`
        );
      }

      const itemRef = db.collection("items").doc(dispatch.itemCode);
      const itemSnap = await tx.get(itemRef);
      if (!itemSnap.exists) {
        throw new HttpsError("not-found", `Item ${dispatch.itemCode} not found.`);
      }
      const itemData = itemSnap.data() || {};
      const vars = Array.isArray(itemData.variations) ? [...itemData.variations] : [];
      const vIdx = vars.findIndex(
        (v) => (v.variantCode || `${dispatch.itemCode}-${v.suffix}`) === dispatch.variantCode
      );
      if (vIdx >= 0) {
        vars[vIdx] = { ...vars[vIdx], stock: roundQty((Number(vars[vIdx].stock) || 0) + returnQty) };
        const total = roundQty(vars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
        tx.update(itemRef, { variations: vars, stock: total, updatedAt: nowIso });
      } else {
        tx.update(itemRef, { stock: roundQty((Number(itemData.stock) || 0) + returnQty), updatedAt: nowIso });
      }

      const nextReturned = roundQty((Number(dispatch.returnedQty) || 0) + returnQty);
      const nextRemaining = roundQty(Math.max(0, Number(dispatch.remainingQty) - returnQty));
      const nextStatus = nextRemaining <= 0.001 ? "closed" : "partial";
      tx.update(dispatchRef, {
        returnedQty: nextReturned,
        remainingQty: nextRemaining,
        status: nextStatus,
        updatedAt: nowIso,
      });

      const totalFifoValue = round2(returnQty * (Number(dispatch.fifoUnitCost) || 0));
      const wh = targetWarehouse || dispatch.warehouse || "WH-STRAT";
      const retDoc = {
        id: returnId,
        dispatchId,
        jeId,
        returnDate,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        itemCode: dispatch.itemCode,
        variantCode: dispatch.variantCode,
        itemNameAr: dispatch.itemNameAr,
        unit: dispatch.unit,
        targetWarehouse: wh,
        returnQty,
        fifoUnitCost: Number(dispatch.fifoUnitCost) || 0,
        totalFifoValue,
        status: "posted",
        notes,
        createdBy: actor.effectiveUserName,
        createdById: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("supplier_tolling_returns").doc(returnId), retDoc);

      tx.set(db.collection("stock_ledger").doc(`${returnId}-IN`), {
        id: `${returnId}-IN`,
        action: "tolling_return",
        docType: "tolling_return",
        originModule: "tolling",
        itemId: dispatch.itemCode,
        variantCode: dispatch.variantCode,
        materialNameAr: dispatch.itemNameAr,
        qty: returnQty,
        unit: dispatch.unit,
        warehouse: wh,
        lotNumber: dispatch.lotNumber || dispatchId,
        unitPrice: Number(dispatch.fifoUnitCost) || 0,
        totalValue: totalFifoValue,
        supplierId: dispatch.supplierId,
        supplierName: dispatch.supplierName,
        receiptDate: returnDate,
        receivedBy: actor.effectiveUserName,
        notes,
        isDeleted: false,
        updatedAt: nowIso,
      });

      if (totalFifoValue >= 0.01) {
        const lines = [
          {
            accountCode: gl.strategicGl,
            accountNameAr: "مخزون خامات استراتيجية",
            nature: "debit",
            debit: totalFifoValue,
            credit: 0,
            subledgerType: "inventory",
            subledgerId: dispatch.variantCode,
            subledgerName: dispatch.itemNameAr,
            notes: `مرتجع خامة استراتيجية من المورد ${returnId}`,
          },
          {
            accountCode: gl.heldBySupplierGl,
            accountNameAr: "مخزون خامات لدى الغير — تصنيع",
            nature: "credit",
            debit: 0,
            credit: totalFifoValue,
            subledgerType: "supplier",
            subledgerId: dispatch.supplierId,
            subledgerName: dispatch.supplierName,
            notes: `إقفال عهدة مرتجعة ${returnId} (إذن ${dispatchId})`,
          },
        ];
        tx.set(
          db.collection("journal_entries").doc(jeId),
          buildBalancedJeDoc({
            jeId,
            date: returnDate,
            docId: returnId,
            sourceType: "tolling_return",
            descAr: `استرداد خامات استراتيجية غير مستخدمة من المورد (${dispatch.supplierName}) — ${returnId}`,
            descEn: `Unused strategic material return from supplier (${dispatch.supplierName}) — ${returnId}`,
            lines,
            actor,
            nowIso,
          })
        );
      }

      writeAuditLogInTx(tx, db, {
        action: "tolling_return_posted",
        module: "purchases",
        tab: "tolling",
        collectionName: "supplier_tolling_returns",
        docId: returnId,
        summary: `Returned ${returnQty} of ${dispatch.variantCode} from ${dispatch.supplierName}`,
        actor,
        before: { remainingQty: dispatch.remainingQty },
        after: { returnId, dispatchId, nextRemaining, nextStatus },
        nowIso,
      });

      return retDoc;
    });

    return { success: true, returnDoc: result };
  }
);

/**
 * 4. Upload / Update Signed Custody Acknowledgment Attachments on a Dispatch.
 */
export const inventoryUpdateTollingDispatchAttachments = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertTollingAction(db, caller, ["canDispatchCustody", "canApproveOrReverse"]);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const nowIso = new Date().toISOString();

    const dispatchId = String(data.dispatchId || "").trim();
    const attachments = Array.isArray(data.attachments) ? data.attachments : [];
    if (!dispatchId) {
      throw new HttpsError("invalid-argument", "dispatchId is required.");
    }

    await db.runTransaction(async (tx) => {
      const ref = db.collection("supplier_tolling_dispatches").doc(dispatchId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError("not-found", `Dispatch ${dispatchId} not found.`);
      tx.update(ref, { attachments, updatedAt: nowIso });
      writeAuditLogInTx(tx, db, {
        action: "tolling_dispatch_attachments_updated",
        module: "purchases",
        tab: "tolling",
        collectionName: "supplier_tolling_dispatches",
        docId: dispatchId,
        summary: `Updated signed custody attachments (${attachments.length}) on ${dispatchId}`,
        actor,
        before: null,
        after: { count: attachments.length },
        nowIso,
      });
    });

    return { success: true };
  }
);

/**
 * 5. Reverse a Posted Tolling Dispatch (if untouched), Receipt, or Return.
 */
export const inventoryReverseTollingDocument = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertTollingAction(db, caller, ["canApproveOrReverse"]);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const nowIso = new Date().toISOString();

    const docType = String(data.docType || "").trim(); // 'dispatch' | 'receipt' | 'return'
    const docId = String(data.docId || "").trim();
    const reason = String(data.reason || "").trim().slice(0, 240);
    if (!["dispatch", "receipt", "return"].includes(docType) || !docId) {
      throw new HttpsError("invalid-argument", "Valid docType (dispatch|receipt|return) and docId are required.");
    }

    const colName =
      docType === "dispatch"
        ? "supplier_tolling_dispatches"
        : docType === "receipt"
        ? "supplier_tolling_receipts"
        : "supplier_tolling_returns";

    await db.runTransaction(async (tx) => {
      const ref = db.collection(colName).doc(docId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError("not-found", `${colName}/${docId} not found.`);
      const docData = snap.data() || {};
      if (docData.status === "reversed") {
        throw new HttpsError("failed-precondition", `${docId} is already reversed.`);
      }

      const origJeRef = docData.jeId ? db.collection("journal_entries").doc(docData.jeId) : null;
      const origJeSnap = origJeRef ? await tx.get(origJeRef) : null;

      if (docType === "dispatch") {
        if ((Number(docData.consumedQty) || 0) > 0 || (Number(docData.scrapQty) || 0) > 0 || (Number(docData.returnedQty) || 0) > 0) {
          throw new HttpsError("failed-precondition", "Cannot reverse dispatch after receipts or returns exist.");
        }
        const itemRef = db.collection("items").doc(docData.itemCode);
        const itemSnap = await tx.get(itemRef);
        if (itemSnap.exists) {
          const it = itemSnap.data() || {};
          const vars = Array.isArray(it.variations) ? [...it.variations] : [];
          const vIdx = vars.findIndex((v) => (v.variantCode || `${docData.itemCode}-${v.suffix}`) === docData.variantCode);
          if (vIdx >= 0) {
            vars[vIdx] = { ...vars[vIdx], stock: roundQty((Number(vars[vIdx].stock) || 0) + Number(docData.dispatchedQty || 0)) };
            const total = roundQty(vars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
            tx.update(itemRef, { variations: vars, stock: total, updatedAt: nowIso });
          } else {
            tx.update(itemRef, { stock: roundQty((Number(it.stock) || 0) + Number(docData.dispatchedQty || 0)), updatedAt: nowIso });
          }
        }
        tx.set(db.collection("stock_ledger").doc(`${docId}-OUT`), { isDeleted: true, updatedAt: nowIso }, { merge: true });
      } else if (docType === "receipt") {
        const dispatchRef = db.collection("supplier_tolling_dispatches").doc(docData.dispatchId);
        const dispatchSnap = await tx.get(dispatchRef);
        const outItemRef = db.collection("items").doc(docData.outputItemCode);
        const outItemSnap = await tx.get(outItemRef);
        if (outItemSnap.exists) {
          const it = outItemSnap.data() || {};
          const vars = Array.isArray(it.variations) ? [...it.variations] : [];
          const vIdx = vars.findIndex((v) => (v.variantCode || `${docData.outputItemCode}-${v.suffix}`) === docData.outputVariantCode);
          if (vIdx >= 0) {
            const nextVarStock = roundQty((Number(vars[vIdx].stock) || 0) - Number(docData.goodOutputQty || 0));
            if (nextVarStock < -0.001) {
              throw new HttpsError("failed-precondition", "Output bottles already consumed; cannot reverse receipt.");
            }
            vars[vIdx] = { ...vars[vIdx], stock: Math.max(0, nextVarStock) };
            const total = roundQty(vars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
            tx.update(outItemRef, { variations: vars, stock: total, updatedAt: nowIso });
          }
        }
        if (dispatchSnap.exists) {
          const d = dispatchSnap.data() || {};
          const nextConsumed = roundQty(Math.max(0, (Number(d.consumedQty) || 0) - (Number(docData.goodPreformsConsumed) || 0)));
          const nextScrap = roundQty(Math.max(0, (Number(d.scrapQty) || 0) - (Number(docData.totalScrapQty) || 0)));
          const nextRemaining = roundQty((Number(d.remainingQty) || 0) + (Number(docData.totalClearedPreforms) || 0));
          tx.update(dispatchRef, {
            consumedQty: nextConsumed,
            scrapQty: nextScrap,
            remainingQty: nextRemaining,
            status: nextConsumed <= 0 && nextScrap <= 0 && (Number(d.returnedQty) || 0) <= 0 ? "open" : "partial",
            updatedAt: nowIso,
          });
        }
        if (docData.grnId) {
          tx.set(db.collection("goods_receipts").doc(docData.grnId), { status: "reversed", isReversed: true, updatedAt: nowIso }, { merge: true });
        }
        tx.set(db.collection("stock_ledger").doc(`${docId}-IN`), { isDeleted: true, updatedAt: nowIso }, { merge: true });
      } else if (docType === "return") {
        const dispatchRef = db.collection("supplier_tolling_dispatches").doc(docData.dispatchId);
        const dispatchSnap = await tx.get(dispatchRef);
        const itemRef = db.collection("items").doc(docData.itemCode);
        const itemSnap = await tx.get(itemRef);
        if (itemSnap.exists) {
          const it = itemSnap.data() || {};
          const vars = Array.isArray(it.variations) ? [...it.variations] : [];
          const vIdx = vars.findIndex((v) => (v.variantCode || `${docData.itemCode}-${v.suffix}`) === docData.variantCode);
          if (vIdx >= 0) {
            const nextVarStock = roundQty((Number(vars[vIdx].stock) || 0) - Number(docData.returnQty || 0));
            if (nextVarStock < -0.001) {
              throw new HttpsError("failed-precondition", "Returned strategic stock already used; cannot reverse return.");
            }
            vars[vIdx] = { ...vars[vIdx], stock: Math.max(0, nextVarStock) };
            const total = roundQty(vars.reduce((s, v) => s + Math.max(0, Number(v?.stock) || 0), 0));
            tx.update(itemRef, { variations: vars, stock: total, updatedAt: nowIso });
          }
        }
        if (dispatchSnap.exists) {
          const d = dispatchSnap.data() || {};
          const nextReturned = roundQty(Math.max(0, (Number(d.returnedQty) || 0) - (Number(docData.returnQty) || 0)));
          const nextRemaining = roundQty((Number(d.remainingQty) || 0) + (Number(docData.returnQty) || 0));
          tx.update(dispatchRef, {
            returnedQty: nextReturned,
            remainingQty: nextRemaining,
            status: nextReturned <= 0 && (Number(d.consumedQty) || 0) <= 0 && (Number(d.scrapQty) || 0) <= 0 ? "open" : "partial",
            updatedAt: nowIso,
          });
        }
        tx.set(db.collection("stock_ledger").doc(`${docId}-IN`), { isDeleted: true, updatedAt: nowIso }, { merge: true });
      }

      tx.update(ref, { status: "reversed", reversedAt: nowIso, reversedBy: actor.effectiveUserName, reversalReason: reason, updatedAt: nowIso });

      if (origJeSnap && origJeSnap.exists) {
        const orig = origJeSnap.data() || {};
        const revLines = (Array.isArray(orig.lines) ? orig.lines : []).map((l) => ({
          ...l,
          nature: l.nature === "debit" ? "credit" : "debit",
          debit: Number(l.credit) || 0,
          credit: Number(l.debit) || 0,
          notes: `عكس ${l.notes || orig.id}`,
        }));
        const revJeId = `REV-${orig.id}`;
        tx.set(
          db.collection("journal_entries").doc(revJeId),
          buildBalancedJeDoc({
            jeId: revJeId,
            date: getCairoTodayIso(),
            docId,
            sourceType: `tolling_${docType}_reversal`,
            descAr: `قيد عكسي لـ ${orig.id}${reason ? ` — ${reason}` : ""}`,
            descEn: `Reversal of ${orig.id}${reason ? ` — ${reason}` : ""}`,
            lines: revLines,
            actor,
            nowIso,
          })
        );
      }

      writeAuditLogInTx(tx, db, {
        action: `tolling_${docType}_reversed`,
        module: "purchases",
        tab: "tolling",
        collectionName: colName,
        docId,
        summary: `Reversed tolling ${docType} ${docId}${reason ? ` (${reason})` : ""}`,
        actor,
        before: { status: docData.status },
        after: { status: "reversed" },
        nowIso,
      });
    });

    return { success: true, docType, docId, status: "reversed" };
  }
);
