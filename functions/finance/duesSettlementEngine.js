/**
 * Server-Side Dues Settlements, Batch Releases & Sequential 1% WHT Certificates Engine
 * - Atomically commits multi-row supplier batch releases inside ONE Firestore `runTransaction`
 * - Enforces live server-side anti-overpayment checks against current Firestore balances
 * - Allocates monotonic, collision-free `PAY-YYYYMMDD-NNN` and `WHT-YYYY-NNNN` serial numbers
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import { round2, assertValidDuesReleaseServer } from "./financeValidators.js";
import { resolveBankRuleDefaultsServer } from "./bankTransactionHelpers.js";

/**
 * Restores reserved `dues_settlements` tranches when a Dues-originated pending
 * Cash Voucher or Bank Transaction is rejected, cancelled, or reversed.
 * Caller MUST pass pre-read `batchSnap` and `duesSnaps` from the tx READ PHASE.
 */
export function restoreDuesBatchTranchesInTx(
  tx,
  db,
  { batchSnap, duesSnaps = [], targetStatus = "cancelled", reason = "", actor = {}, nowIso = new Date().toISOString() }
) {
  if (!batchSnap?.exists) return;
  const batchData = batchSnap.data() || {};
  if (["cancelled", "rejected", "reversed"].includes(batchData.executionStatus)) return;

  const duesMap = new Map();
  duesSnaps.forEach((s) => {
    if (s?.exists) duesMap.set(s.id, { ref: s.ref, ...s.data() });
  });

  (batchData.allocatedItems || []).forEach((alloc) => {
    const row = duesMap.get(alloc.trancheId);
    if (!row) return;
    const prevPaid = round2(Number(row.paidAmount) || 0);
    const relAmt = round2(Number(alloc.releasedAmount) || 0);
    const nextPaid = round2(prevPaid - relAmt);
    const origDue = Number(row.originalDueAmount) || 0;
    const nextRemaining =
      row.docType === "return"
        ? Math.min(0, round2(origDue - nextPaid))
        : Math.max(0, round2(origDue - nextPaid));
    const nextStatus =
      Math.abs(nextPaid) <= 0.009
        ? "open"
        : Math.abs(nextRemaining) <= 0.009
          ? "closed"
          : "partially_closed";

    const nextHistory = (Array.isArray(row.paymentsHistory) ? row.paymentsHistory : []).map((h) =>
      h && h.batchId === batchData.id
        ? { ...h, reversed: true, reversalReason: reason, reversedAt: nowIso }
        : h
    );

    tx.set(
      row.ref,
      {
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextStatus,
        paymentsHistory: nextHistory,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });

  tx.set(
    batchSnap.ref,
    {
      executionStatus: targetStatus,
      reversalReason: reason,
      reversedBy: actor.effectiveUserName || "System",
      reversedAt: nowIso,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

export const financeReleaseDuesBatchPayment = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const supplierId = String(data.supplierId || "").trim();
    const supplierName = String(data.supplierName || "").trim();
    const paymentDate = String(data.paymentDate || new Date().toISOString().slice(0, 10)).trim();
    const paymentMethod = String(data.paymentMethod || "cash").trim();
    const sourceLabel = String(data.sourceLabel || "").trim();
    const sourceSafeId = paymentMethod === "cash" ? data.sourceSafeId || null : null;
    const sourceBankId = paymentMethod !== "cash" ? data.sourceBankId || null : null;
    const transferRefNumber = paymentMethod === "transfer" ? data.transferRefNumber || null : null;
    const chequeNumber = paymentMethod === "cheque" ? data.chequeNumber || null : null;
    const chequeBookId = paymentMethod === "cheque" ? String(data.chequeBookId || "").trim() : "";
    const chequeDueDate = paymentMethod === "cheque" ? data.chequeDueDate || null : null;
    const paymentNotes = String(data.paymentNotes || "");
    const paymentAttachment = data.paymentAttachment || null;
    const items = Array.isArray(data.items) ? data.items : [];

    if (!supplierId || items.length === 0) {
      throw new HttpsError("invalid-argument", "Supplier ID and at least 1 due item are required.");
    }
    if (paymentMethod === "cash" && !sourceSafeId) {
      throw new HttpsError("invalid-argument", "Source Cash Safe ID is required for cash settlements.");
    }
    if (paymentMethod !== "cash" && !sourceBankId) {
      throw new HttpsError("invalid-argument", "Source Bank Account ID is required for bank settlements.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const dateCompact = paymentDate.replace(/-/g, "");
    const counterId = `dues_batch_${dateCompact}`;

    const result = await db.runTransaction(async (tx) => {
      // ─── READ PHASE (ALL tx.get BEFORE WRITES) ───
      const counterRef = db.collection("system_counters").doc(counterId);
      const bankCounterRef = paymentMethod !== "cash" ? db.collection("system_counters").doc(`bank_tx_${dateCompact}`) : null;
      const bankRef = sourceBankId ? db.collection("corporate_banks").doc(sourceBankId) : null;
      const safeRef = sourceSafeId ? db.collection("cash_safes").doc(sourceSafeId) : null;
      const bankCfgRef = paymentMethod !== "cash" ? db.collection("system_config").doc("bank_configuration") : null;

      const [counterSnap, bankCounterSnap, bankSnap, safeSnap, bankCfgSnap, rowReads] = await Promise.all([
        tx.get(counterRef),
        bankCounterRef ? tx.get(bankCounterRef) : Promise.resolve(null),
        bankRef ? tx.get(bankRef) : Promise.resolve(null),
        safeRef ? tx.get(safeRef) : Promise.resolve(null),
        bankCfgRef ? tx.get(bankCfgRef) : Promise.resolve(null),
        Promise.all(
          items.map(async (item) => {
            const rowId = String(item.id || "").trim();
            if (!rowId) {
              throw new HttpsError("invalid-argument", "Every batch item requires a due row ID.");
            }
            const ref = db.collection("dues_settlements").doc(rowId);
            const snap = await tx.get(ref);
            return { item, ref, snap };
          })
        ),
      ]);

      if (bankRef && !bankSnap?.exists) {
        throw new HttpsError("not-found", `Bank account ${sourceBankId} not found in corporate_banks.`);
      }
      if (safeRef && !safeSnap?.exists) {
        throw new HttpsError("not-found", `Cash safe ${sourceSafeId} not found.`);
      }

      const seqPlan = prepareSequentialCounterFromSnap(
        counterSnap,
        counterRef,
        `PAY-${dateCompact}-`,
        3
      );
      const batchId = seqPlan.formattedId;

      let bankSeqPlan = null;
      if (bankCounterRef && bankCounterSnap) {
        bankSeqPlan = prepareSequentialCounterFromSnap(
          bankCounterSnap,
          bankCounterRef,
          `BNK-${dateCompact}-`,
          3
        );
      }

      let totalPositiveRelease = 0;
      let totalReturnDeduction = 0;
      const allocatedItems = [];

      const stagedWrites = [];
      let batchHasTaxItem = false;
      let allItemsExplicitlyTaxChecked = rowReads.length > 0;

      for (const { item, ref, snap } of rowReads) {
        const existingDoc = snap.exists ? snap.data() : {};
        const docType = item.docType || existingDoc.docType || "invoice";
        const itemTaxFlag =
          item.isTaxOfficial !== undefined
            ? Boolean(item.isTaxOfficial)
            : existingDoc.isTaxOfficial !== undefined
            ? Boolean(existingDoc.isTaxOfficial)
            : null;
        if (itemTaxFlag === null) allItemsExplicitlyTaxChecked = false;
        if (itemTaxFlag === true) batchHasTaxItem = true;
        const originalDueAmount = Number(
          existingDoc.originalDueAmount !== undefined
            ? existingDoc.originalDueAmount
            : item.originalDueAmount
        ) || 0;
        const prevDirectPaid = round2(Number(existingDoc.paidAmount) || 0);
        const prePaidViaPoAdvanceAmount = round2(
          Number(item.prePaidViaPoAdvanceAmount) || 0
        );

        const currentServerRemaining =
          docType === "return"
            ? Math.min(0, round2(originalDueAmount - prevDirectPaid))
            : Math.max(
                0,
                round2(originalDueAmount - round2(prevDirectPaid + prePaidViaPoAdvanceAmount))
              );

        const releaseAmt = assertValidDuesReleaseServer({
          remainingAmount: currentServerRemaining,
          releaseAmount: item.releaseAmount,
          docType,
        });

        if (docType === "return") {
          totalReturnDeduction = round2(totalReturnDeduction + Math.abs(releaseAmt));
        } else {
          totalPositiveRelease = round2(totalPositiveRelease + releaseAmt);
        }

        const newDirectPaid = round2(prevDirectPaid + releaseAmt);
        const totalEffectivePaid = round2(newDirectPaid + prePaidViaPoAdvanceAmount);
        const newRemaining =
          docType === "return"
            ? Math.min(0, round2(originalDueAmount - newDirectPaid))
            : Math.max(0, round2(originalDueAmount - totalEffectivePaid));

        const resultingStatus = Math.abs(newRemaining) <= 0.009 ? "closed" : "partially_closed";

        const paymentEntry = {
          batchId,
          amount: releaseAmt,
          paymentDate,
          paymentMethod,
          sourceLabel,
          sourceSafeId,
          sourceBankId,
          transferRefNumber,
          chequeNumber,
          chequeDueDate,
          notes: paymentNotes,
          attachment: paymentAttachment,
          recordedBy: actor.effectiveUserName,
          recordedAt: nowIso,
        };

        const updatedHistory = [
          ...(Array.isArray(existingDoc.paymentsHistory) ? existingDoc.paymentsHistory : []),
          paymentEntry,
        ];

        stagedWrites.push({
          ref,
          payload: {
            id: item.id,
            docId: item.docId || existingDoc.docId || item.id,
            docType,
            poId: item.poId || existingDoc.poId || null,
            supplierId,
            supplierName: supplierName || existingDoc.supplierName || "",
            trancheIndex: item.trancheIndex ?? existingDoc.trancheIndex ?? 0,
            originalDueAmount,
            paidAmount: newDirectPaid,
            remainingAmount: newRemaining,
            status: resultingStatus,
            lastPaymentMethod: paymentMethod,
            lastPaymentSource: sourceLabel,
            lastPaymentDate: paymentDate,
            paymentsHistory: updatedHistory,
            updatedAt: FieldValue.serverTimestamp(),
          },
        });

        allocatedItems.push({
          trancheId: item.id,
          docId: item.docId || item.id,
          docType,
          dueDate: item.dueDate || null,
          remainingBefore: currentServerRemaining,
          releasedAmount: releaseAmt,
          remainingAfter: newRemaining,
          resultingStatus,
        });
      }

      const netReleaseAmount = round2(totalPositiveRelease - totalReturnDeduction);
      if (netReleaseAmount < 0) {
        throw new HttpsError(
          "invalid-argument",
          "صافي الدفعة بالسالب — إجمالي المرتجعات المخصومة أكبر من إجمالي الدفعات المختارة."
        );
      }

      const batchIsTaxOfficial = batchHasTaxItem
        ? true
        : allItemsExplicitlyTaxChecked
        ? false
        : data.isTaxOfficial !== undefined
        ? Boolean(data.isTaxOfficial)
        : false;
      const resolvedTaxDocumentType = batchIsTaxOfficial ? "taxable" : "non_taxable";

      // Commit phase: counters + settlements + pending Bank/Cash tx + task action + batch doc + audit log
      seqPlan.commitCounter(tx);
      if (bankSeqPlan && netReleaseAmount > 0) {
        bankSeqPlan.commitCounter(tx);
      }
      for (const w of stagedWrites) {
        tx.set(w.ref, w.payload, { merge: true });
      }

      let linkedBankTxId = "";
      let linkedCashTxId = "";

      if (netReleaseAmount > 0 && paymentMethod === "cash" && safeSnap?.exists) {
        const safeData = safeSnap.data() || {};
        const randSuffix = Math.floor(1000 + Math.random() * 9000);
        linkedCashTxId = `VCH-${sourceSafeId}-${dateCompact}-${randSuffix}`;
        const vchDoc = {
          id: linkedCashTxId,
          safeId: sourceSafeId,
          safeNameAr: safeData.nameAr || sourceSafeId,
          safeNameEn: safeData.nameEn || safeData.nameAr || sourceSafeId,
          type: "disbursement",
          typeAr: "صرف نقدية (سداد مورد)",
          typeEn: "Supplier Cash Disbursement",
          direction: "out",
          amount: netReleaseAmount,
          amountInEGP: netReleaseAmount,
          currency: "EGP",
          exchangeRate: 1,
          denominations: {},
          mainAccount: "2020101",
          mainAccountAr: "موردين خامات",
          subAccountId: supplierId,
          subAccountName: supplierName,
          description: paymentNotes || `دفعة سداد مورد (${batchId}) — ${supplierName}`,
          referenceNumber: batchId,
          originModule: "dues_tracking",
          duesBatchId: batchId,
          allocatedAmount: netReleaseAmount,
          unallocatedAmount: 0,
          isBank: false,
          isTaxOfficial: batchIsTaxOfficial,
          taxDocumentType: resolvedTaxDocumentType,
          status: "pending_approval",
          requiresApproval: true,
          attachments: paymentAttachment ? [paymentAttachment] : [],
          date: paymentDate,
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tx.set(db.collection("cash_transactions").doc(linkedCashTxId), vchDoc);

        const queueId = `dues_cash_payment_finalize_${linkedCashTxId}`;
        tx.set(db.collection("user_actions_queue").doc(queueId), {
          id: queueId,
          actionType: "dues_cash_payment_finalize",
          docId: linkedCashTxId,
          docNumber: linkedCashTxId,
          title: `اعتماد وصرف دفعة مورد نقداً: ${supplierName} (${netReleaseAmount.toLocaleString()} ج.م)`,
          titleEn: `Finalize Supplier Cash Payout: ${supplierName} (${netReleaseAmount.toLocaleString()} EGP)`,
          message: `تم جدولة دفعة ${batchId} من ${safeData.nameAr || sourceSafeId} — يرجى عد الفئات النقدية والاعتماد.`,
          messageEn: `Scheduled from Dues Batch ${batchId} on ${safeData.nameAr || sourceSafeId}. Count banknotes and approve.`,
          targetTab: "cash_safes",
          targetModule: "finance",
          highlightId: linkedCashTxId,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
          includeGeneralAdmins: true,
          status: "pending",
          createdAt: FieldValue.serverTimestamp(),
          metadata: {
            safeId: sourceSafeId,
            batchId,
            supplierId,
            supplierName,
            amount: netReleaseAmount,
          },
        });
      } else if (netReleaseAmount > 0 && bankSnap?.exists && bankSeqPlan) {
        const bankData = { id: bankSnap.id, ...bankSnap.data() };
        const bankConfig = bankCfgSnap?.exists ? bankCfgSnap.data() : {};
        const tranxType = paymentMethod === "cheque" ? "cheque_out" : "transfer_out";
        const defaults = resolveBankRuleDefaultsServer({
          account: bankData,
          bankConfig,
          tranxType,
          amount: netReleaseAmount,
          postingDate: paymentDate,
          chequeDueDate: chequeDueDate || "",
        });
        linkedBankTxId = bankSeqPlan.formattedId;
        const bnkDoc = {
          id: linkedBankTxId,
          parentTxId: null,
          linkKind: "primary",
          bankAccountId: sourceBankId,
          bankGroup: bankData.bankGroup || "",
          bankAccountNameAr: bankData.bankNameAr || bankData.accountLabel || sourceBankId,
          bankAccountNameEn: bankData.accountLabel || bankData.bankNameEn || sourceBankId,
          currency: bankData.currency || "EGP",
          tranxType,
          tranxTypeLabelAr: paymentMethod === "cheque" ? "شيك صادر (صرف)" : "تحويل بنكي صادر",
          tranxTypeLabelEn: paymentMethod === "cheque" ? "Outgoing Cheque Payment" : "Outgoing Transfer",
          postingDate: paymentDate,
          documentDate: chequeDueDate || paymentDate,
          chequeDueDate: paymentMethod === "cheque" ? (chequeDueDate || "") : "",
          expectedValueDate: defaults.expectedValueDate || chequeDueDate || paymentDate,
          valueDate: "",
          status: "not_yet",
          debit: 0,
          credit: netReleaseAmount,
          feeAmount: defaults.feeAmount,
          feeRuleSource: defaults.ruleSource,
          counterpartyBankCode: "",
          toOwnAccountId: "",
          linkedSafeId: "",
          chequeBookId,
          chequeSerial: paymentMethod === "cheque" ? (chequeNumber || "") : "",
          refNumber: paymentMethod === "cheque" ? (chequeNumber || "") : (transferRefNumber || ""),
          description: paymentNotes || `دفعة سداد مورد (${batchId}) — ${supplierName}`,
          counterAccountCode: "2020101",
          counterAccountNameAr: "موردين خامات",
          partnerType: "supplier",
          partnerId: supplierId,
          partnerName: supplierName,
          originModule: "dues_tracking",
          duesBatchId: batchId,
          allocatedAmount: netReleaseAmount,
          unallocatedAmount: 0,
          settlementRefs: [batchId],
          isTaxOfficial: batchIsTaxOfficial,
          isRevised: false,
          isDeleted: false,
          hasFeeChild: defaults.feeAmount > 0,
          feeChildId: defaults.feeAmount > 0 ? `${linkedBankTxId}.2` : "",
          attachments: paymentAttachment ? [paymentAttachment] : [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
          auditTrail: [
            {
              id: `AUD-${Date.now()}-100`,
              action: "created",
              actorId: actor.effectiveUserId,
              actorName: actor.effectiveUserName,
              summaryAr: `إنشاء حركة بنكية معلقة من استحقاقات الموردين (${batchId})`,
              summaryEn: `Created pending bank payment from Dues Batch ${batchId}`,
              fieldDiffs: [],
              timestamp: nowIso,
            },
          ],
        };
        tx.set(db.collection("bank_transactions").doc(linkedBankTxId), bnkDoc);

        if (defaults.feeAmount > 0) {
          tx.set(db.collection("bank_transactions").doc(`${linkedBankTxId}.2`), {
            id: `${linkedBankTxId}.2`,
            parentTxId: linkedBankTxId,
            linkKind: "fee",
            bankAccountId: sourceBankId,
            bankGroup: bankData.bankGroup || "",
            bankAccountNameAr: bnkDoc.bankAccountNameAr,
            bankAccountNameEn: bnkDoc.bankAccountNameEn,
            currency: bnkDoc.currency,
            tranxType: "fees",
            tranxTypeLabelAr: "مصاريف وعمولات بنكية",
            tranxTypeLabelEn: "Bank Charges & Fees",
            postingDate: paymentDate,
            expectedValueDate: bnkDoc.expectedValueDate,
            valueDate: "",
            status: "not_yet",
            debit: 0,
            credit: defaults.feeAmount,
            feeAmount: 0,
            description: `عمولة بنكية (${linkedBankTxId}): ${bnkDoc.description}`,
            counterAccountCode: "3020301",
            counterAccountNameAr: "مصروف ورسوم بنكية",
            isTaxOfficial: batchIsTaxOfficial,
            isRevised: false,
            isDeleted: false,
            createdBy: actor.effectiveUserName,
            createdByUserId: actor.effectiveUserId,
            createdAt: nowIso,
            updatedAt: nowIso,
            auditTrail: [],
          });
        }

        const queueId = `dues_bank_payment_finalize_${linkedBankTxId}`;
        tx.set(db.collection("user_actions_queue").doc(queueId), {
          id: queueId,
          actionType: "dues_bank_payment_finalize",
          docId: linkedBankTxId,
          docNumber: linkedBankTxId,
          title: `تأكيد تنفيذ سداد بنكي للمورد: ${supplierName} (${netReleaseAmount.toLocaleString()} ${bnkDoc.currency})`,
          titleEn: `Finalize Supplier Bank Payment: ${supplierName} (${netReleaseAmount.toLocaleString()} ${bnkDoc.currency})`,
          message: `مرتبط بدفعة الاستحقاق ${batchId} على ${bnkDoc.bankAccountNameAr}. يرجى مراجعة المرجع وتأكيد تاريخ القيمة الفعلي (Done).`,
          messageEn: `Linked to Dues Batch ${batchId} on ${bnkDoc.bankAccountNameEn}. Confirm ref & Value Date (Done).`,
          targetTab: "banks",
          targetModule: "finance",
          highlightId: linkedBankTxId,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
          includeGeneralAdmins: true,
          status: "pending",
          createdAt: FieldValue.serverTimestamp(),
          metadata: {
            subTab: "journal",
            bankAccountId: sourceBankId,
            batchId,
            supplierId,
            supplierName,
            amount: netReleaseAmount,
          },
        });
      }

      const batchDoc = {
        id: batchId,
        supplierId,
        supplierName,
        paymentDate,
        paymentMethod,
        sourceLabel,
        sourceSafeId,
        sourceBankId,
        transferRefNumber,
        chequeNumber,
        chequeBookId,
        chequeDueDate,
        linkedBankTxId,
        linkedCashTxId,
        isTaxOfficial: batchIsTaxOfficial,
        executionStatus: netReleaseAmount > 0 ? "pending_execution" : "completed",
        totalPositiveRelease,
        totalReturnDeduction,
        netReleaseAmount,
        allocatedItems,
        notes: paymentNotes,
        attachment: paymentAttachment,
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAtIso: nowIso,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(db.collection("dues_batches").doc(batchId), batchDoc);

      writeAuditLogInTx(tx, db, {
        action: "dues_batch_payment_released",
        module: "finance",
        collectionName: "dues_batches",
        docId: batchId,
        actor,
        summary: `Released batch ${batchId} for supplier ${supplierId}: net ${netReleaseAmount} (pending finalization)`,
        after: batchDoc,
      });

      return { batchId, netReleaseAmount, allocatedItems, linkedBankTxId, linkedCashTxId };
    });

    return { success: true, ...result };
  }
);

export const financeIssueWhtNote = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const record = data.record || {};
    const supplier = data.supplier || {};
    const docId = String(record.docId || "").trim();

    if (!docId) {
      throw new HttpsError("invalid-argument", "Document ID is required to issue a WHT note.");
    }

    const yearStr = String(
      record.invoiceDate || record.sourceDate || new Date().toISOString()
    ).slice(0, 4);
    const issueDate = new Date().toISOString().slice(0, 10);

    const db = getFirestore();
    const whtPayload = await db.runTransaction(async (tx) => {
      const whtRef = db.collection("wht_notes").doc(docId);
      const existingSnap = await tx.get(whtRef);
      if (existingSnap.exists) {
        return { existing: true, whtData: existingSnap.data() };
      }

      const counterRef = db.collection("system_counters").doc(`wht_${yearStr}`);
      const counterSnap = await tx.get(counterRef);
      const seqPlan = prepareSequentialCounterFromSnap(
        counterSnap,
        counterRef,
        `WHT-${yearStr}-`,
        4
      );

      seqPlan.commitCounter(tx);
      const payload = {
        id: docId,
        grnId: docId,
        docType: record.docType || "invoice",
        serialNumber: seqPlan.formattedId,
        issueDate,
        supplierId: record.supplierId || "",
        supplierName: supplier.name || record.supplierName || "",
        taxpayerLegalName: supplier.taxpayerLegalName || supplier.name || "",
        taxCardNumber: supplier.taxCardNumber || "",
        taxFileNumber: supplier.taxFileNumber || "",
        taxDistrict: supplier.taxDistrict || "",
        invoiceNumber: record.invoiceNumber || "",
        invoiceDate: record.invoiceDate || record.sourceDate || issueDate,
        receiptDate: record.sourceDate || issueDate,
        subtotal: Math.abs(Number(record.docSubtotal) || 0),
        totalVat: Math.abs(Number(record.docTotalVat) || 0),
        totalWht: Math.abs(Number(record.docTotalWht) || 0),
        netPayable: Math.abs(Number(record.docNetPayable) || 0),
        whtPercent: 1,
        isDeliveredToSupplier: false,
        issuedBy: actor.effectiveUserName,
        issuedByUserId: actor.effectiveUserId,
        createdAt: new Date().toISOString(),
      };
      tx.set(whtRef, payload, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "wht_note_issued",
        module: "finance",
        collectionName: "wht_notes",
        docId,
        actor,
        summary: `Issued WHT ${payload.serialNumber} for ${docId}`,
        after: payload,
      });

      return { existing: false, whtData: payload };
    });

    return { success: true, ...whtPayload };
  }
);
