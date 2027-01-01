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
import { round2, assertValidDuesReleaseServer, assertBalancedJournalEntryServer } from "./financeValidators.js";
import { buildServerReversalJournalEntry } from "./journalEngine.js";
import { resolveBankRuleDefaultsServer } from "./bankTransactionHelpers.js";
import { extractInvoiceGlTotals, computeInvoicePaymentRollup } from "../sales/salesAccountingHelpers.js";
import { sendFcmPushToUsers, resolveSsotEventAudience } from "../system/pushNotificationEngine.js";

export async function ensureSupplierAdvancesCoaExists(db) {
  const accRef = db.collection("chart_of_accounts").doc("1020407");
  const snap = await accRef.get();
  if (!snap.exists) {
    const nowIso = new Date().toISOString();
    await accRef.set({
      id: "1020407",
      code: "1020407",
      nameAr: "دفعات مقدمة للموردين",
      nameEn: "Supplier Advances (Prepayments)",
      level: 4,
      accountType: "sub",
      parentCode: "10204",
      parentAccountId: "10204",
      statement: "balance_sheet",
      reportCategory: "current_asset",
      statementImpact: "add",
      nature: "debit",
      cashFlowCategory: "operating",
      subType: "supplier",
      requiresCostCenter: false,
      allowPosting: true,
      displayOrder: 43.5,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
}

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
    const mode = String(data.mode || "direct").trim(); // 'direct' | 'prepared_for_treasury'
    const isPreparedVoucher = mode === "prepared_for_treasury";
    const paymentDate = String(data.paymentDate || new Date().toISOString().slice(0, 10)).trim();
    const paymentMethod = isPreparedVoucher ? "prepared" : String(data.paymentMethod || "cash").trim();
    const sourceLabel = isPreparedVoucher
      ? String(data.sourceLabel || "إذن سداد مُجهز (بانتظار الخزينة أو البنك)")
      : String(data.sourceLabel || "").trim();
    const sourceSafeId = !isPreparedVoucher && paymentMethod === "cash" ? data.sourceSafeId || null : null;
    const sourceBankId = !isPreparedVoucher && paymentMethod !== "cash" ? data.sourceBankId || null : null;
    const transferRefNumber = !isPreparedVoucher && paymentMethod === "transfer" ? data.transferRefNumber || null : null;
    const chequeNumber = !isPreparedVoucher && paymentMethod === "cheque" ? data.chequeNumber || null : null;
    const chequeBookId = !isPreparedVoucher && paymentMethod === "cheque" ? String(data.chequeBookId || "").trim() : "";
    const chequeDueDate = !isPreparedVoucher && paymentMethod === "cheque" ? data.chequeDueDate || null : null;
    const paymentNotes = String(data.paymentNotes || "");
    const paymentAttachment = data.paymentAttachment || null;
    const items = Array.isArray(data.items) ? data.items : [];

    if (!supplierId || items.length === 0) {
      throw new HttpsError("invalid-argument", "Supplier ID and at least 1 due item are required.");
    }
    if (!isPreparedVoucher && paymentMethod === "cash" && !sourceSafeId) {
      throw new HttpsError("invalid-argument", "Source Cash Safe ID is required for cash settlements.");
    }
    if (!isPreparedVoucher && paymentMethod !== "cash" && !sourceBankId) {
      throw new HttpsError("invalid-argument", "Source Bank Account ID is required for bank settlements.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const dateCompact = paymentDate.replace(/-/g, "");
    const counterId = `dues_batch_${dateCompact}`;

    const ssotDuesAudience = !isPreparedVoucher && paymentMethod === "cash"
      ? await resolveSsotEventAudience(db, "dues_cash_payment_finalize", {
          fallbackRoles: ["general_admin", "finance_manager", "accountant"],
          fallbackIncludeGeneralAdmins: true,
          excludeUserId: actor.effectiveUserId,
        })
      : { enabled: true, targetUserIds: [], targetDepartmentIds: [], targetRoles: ["general_admin", "finance_manager", "accountant"], includeGeneralAdmins: true };

    const result = await db.runTransaction(async (tx) => {
      // ─── READ PHASE (ALL tx.get BEFORE WRITES) ───
      const counterRef = db.collection("system_counters").doc(counterId);
      const bankCounterRef =
        !isPreparedVoucher && paymentMethod !== "cash"
          ? db.collection("system_counters").doc(`bank_tx_${dateCompact}`)
          : null;
      const bankRef = sourceBankId ? db.collection("corporate_banks").doc(sourceBankId) : null;
      const safeRef = sourceSafeId ? db.collection("cash_safes").doc(sourceSafeId) : null;
      const bankCfgRef =
        !isPreparedVoucher && paymentMethod !== "cash"
          ? db.collection("system_config").doc("bank_configuration")
          : null;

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
        const prevDirectPaid = round2(Number(existingDoc.paidAmount) || 0);
        const hasActivePayments =
          prevDirectPaid > 0.009 ||
          (Array.isArray(existingDoc.paymentsHistory) &&
            existingDoc.paymentsHistory.some((p) => p && !p.reversed));
        const liveItemOriginalDue = Number(item.originalDueAmount);
        const originalDueAmount =
          !hasActivePayments && Number.isFinite(liveItemOriginalDue) && liveItemOriginalDue !== 0
            ? liveItemOriginalDue
            : Number(
                existingDoc.originalDueAmount !== undefined
                  ? existingDoc.originalDueAmount
                  : item.originalDueAmount
              ) || 0;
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

        let releaseAmt;
        try {
          releaseAmt = assertValidDuesReleaseServer({
            remainingAmount: currentServerRemaining,
            releaseAmount: item.releaseAmount,
            docType,
          });
        } catch (valErr) {
          throw new HttpsError("failed-precondition", valErr.message);
        }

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
      let pushPayload = null;

      if (!isPreparedVoucher && netReleaseAmount > 0 && paymentMethod === "cash" && safeSnap?.exists) {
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
        const queueTitleAr = `اعتماد وصرف دفعة مورد نقداً: ${supplierName} (${netReleaseAmount.toLocaleString()} ج.م)`;
        const queueMsgAr = `تم جدولة دفعة ${batchId} من ${safeData.nameAr || sourceSafeId} — يرجى عد الفئات النقدية والاعتماد.`;
        if (ssotDuesAudience.enabled) {
          const isNotifOnly = ssotDuesAudience.kindOverride === "notification";
          const targetColl = isNotifOnly ? "system_notifications" : "user_actions_queue";
          const targetDocId = isNotifOnly ? `notif_dues_cash_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : queueId;
          tx.set(db.collection(targetColl).doc(targetDocId), {
            id: targetDocId,
            ...(isNotifOnly
              ? { type: "dues_cash_payment_finalize", readBy: [] }
              : { actionType: "dues_cash_payment_finalize", docId: linkedCashTxId, status: "pending" }),
            docNumber: linkedCashTxId,
            title: queueTitleAr,
            titleEn: `Finalize Supplier Cash Payout: ${supplierName} (${netReleaseAmount.toLocaleString()} EGP)`,
            message: queueMsgAr,
            messageEn: `Scheduled from Dues Batch ${batchId} on ${safeData.nameAr || sourceSafeId}. Count banknotes and approve.`,
            targetTab: "cash_safes",
            targetModule: "finance",
            highlightId: linkedCashTxId,
            createdBy: actor.effectiveUserId,
            createdByName: actor.effectiveUserName,
            targetUserId: ssotDuesAudience.targetUserIds[0] || "",
            targetUserIds: ssotDuesAudience.targetUserIds,
            targetDepartmentIds: ssotDuesAudience.targetDepartmentIds,
            targetRoles: ssotDuesAudience.targetRoles,
            includeGeneralAdmins: ssotDuesAudience.includeGeneralAdmins,
            createdAt: FieldValue.serverTimestamp(),
            metadata: {
              safeId: sourceSafeId,
              batchId,
              supplierId,
              supplierName,
              amount: netReleaseAmount,
              eventKey: "dues_cash_payment_finalize",
            },
          });
          pushPayload = {
            title: queueTitleAr,
            body: queueMsgAr,
            targetModule: "finance",
            targetTab: "cash_safes",
            highlightId: linkedCashTxId,
            actionType: "dues_cash_payment_finalize",
            priority: isNotifOnly ? "normal" : "high",
            tag: queueId,
          };
        }
      } else if (!isPreparedVoucher && netReleaseAmount > 0 && bankSnap?.exists && bankSeqPlan) {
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
          status: "draft",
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
            status: "draft",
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
        const queueTitleAr = `تأكيد تنفيذ سداد بنكي للمورد: ${supplierName} (${netReleaseAmount.toLocaleString()} ${bnkDoc.currency})`;
        const queueMsgAr = `مرتبط بدفعة الاستحقاق ${batchId} على ${bnkDoc.bankAccountNameAr}. يرجى مراجعة المرجع وتأكيد تاريخ القيمة الفعلي (Done).`;
        tx.set(db.collection("user_actions_queue").doc(queueId), {
          id: queueId,
          actionType: "dues_bank_payment_finalize",
          docId: linkedBankTxId,
          docNumber: linkedBankTxId,
          title: queueTitleAr,
          titleEn: `Finalize Supplier Bank Payment: ${supplierName} (${netReleaseAmount.toLocaleString()} ${bnkDoc.currency})`,
          message: queueMsgAr,
          messageEn: `Linked to Dues Batch ${batchId} on ${bnkDoc.bankAccountNameEn}. Confirm ref & Value Date (Done).`,
          targetTab: "banks",
          targetModule: "finance",
          highlightId: linkedBankTxId,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
          targetRoles: ["general_admin", "finance_manager", "accountant"],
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
        pushPayload = {
          title: queueTitleAr,
          body: queueMsgAr,
          targetModule: "finance",
          targetTab: "banks",
          subTab: "journal",
          highlightId: linkedBankTxId,
          actionType: "dues_bank_payment_finalize",
          priority: "high",
          tag: queueId,
        };
      }

      const batchDoc = {
        id: batchId,
        voucherKind: "supplier_payment",
        batchType: isPreparedVoucher ? "prepared_payment_voucher" : "direct_dues_release",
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
        executionStatus:
          netReleaseAmount <= 0
            ? "completed"
            : isPreparedVoucher
              ? "prepared_for_treasury"
              : paymentMethod === "cash"
                ? "pending_execution"
                : "draft_in_bank",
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

      return { batchId, netReleaseAmount, allocatedItems, linkedBankTxId, linkedCashTxId, pushPayload };
    });

    const { pushPayload, ...publicResult } = result;
    if (pushPayload && ssotDuesAudience.enabled && ssotDuesAudience.targetUserIds.length > 0) {
      try {
        await sendFcmPushToUsers(db, {
          targetUserIds: ssotDuesAudience.targetUserIds,
          includeGeneralAdmins: false,
          excludeUserId: actor.effectiveUserId,
          ...pushPayload,
        });
      } catch (pushErr) {
        console.warn("FCM push failed for dues payment finalize:", pushErr?.message || pushErr);
      }
    }

    return { success: true, ...publicResult };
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

/**
 * Allocates already-posted unallocated Supplier payments (Cleared Bank Outflows or Posted Cash Outflows)
 * against open Supplier `dues_settlements` tranches without touching GL, Safe, or Bank balances.
 */
export const financeAllocateSupplierPaymentsToDues = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const supplierId = String(data.supplierId || "").trim();
    const supplierName = String(data.supplierName || "").trim();
    const settlementDate = String(data.settlementDate || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
    const notes = String(data.notes || "").trim();
    const rawSources = Array.isArray(data.sources) ? data.sources : [];
    const items = Array.isArray(data.items) ? data.items : [];

    if (!supplierId || items.length === 0) {
      throw new HttpsError("invalid-argument", "Supplier ID and at least 1 due item are required.");
    }

    const sources = rawSources
      .map((s) => ({
        sourceType: String(s?.sourceType || "").trim(),
        sourceId: String(s?.sourceId || "").trim(),
        amount: round2(Number(s?.amount) || 0),
      }))
      .filter((s) => s.sourceId && s.amount > 0.009);

    for (const s of sources) {
      if (s.sourceType !== "bank_tx" && s.sourceType !== "cash_tx") {
        throw new HttpsError("invalid-argument", `Unsupported payment source type: ${s.sourceType}`);
      }
    }

    const db = getFirestore();
    await ensureSupplierAdvancesCoaExists(db);
    const nowIso = new Date().toISOString();
    const dateCompact = settlementDate.replace(/-/g, "");
    const counterId = `dues_batch_${dateCompact}`;

    const bankIds = Array.from(new Set(sources.filter((s) => s.sourceType === "bank_tx").map((s) => s.sourceId)));
    const cashIds = Array.from(new Set(sources.filter((s) => s.sourceType === "cash_tx").map((s) => s.sourceId)));

    const result = await db.runTransaction(async (tx) => {
      // ─── READ PHASE (ALL tx.get BEFORE WRITES) ───
      const counterRef = db.collection("system_counters").doc(counterId);
      const linksRef = db.collection("system_config").doc("accounting_links");
      const [counterSnap, linksSnap, bankSnaps, cashSnaps, rowReads] = await Promise.all([
        tx.get(counterRef),
        tx.get(linksRef),
        Promise.all(bankIds.map((id) => tx.get(db.collection("bank_transactions").doc(id)))),
        Promise.all(cashIds.map((id) => tx.get(db.collection("cash_transactions").doc(id)))),
        Promise.all(
          items.map(async (item) => {
            const rowId = String(item.id || "").trim();
            if (!rowId) {
              throw new HttpsError("invalid-argument", "Every due item requires a tranche ID.");
            }
            const ref = db.collection("dues_settlements").doc(rowId);
            const snap = await tx.get(ref);
            return { item, ref, snap };
          })
        ),
      ]);

      const accountingLinks = linksSnap.exists ? linksSnap.data() || {} : {};
      const supApCode =
        accountingLinks?.suppliersAccount?.primaryCode ||
        accountingLinks?.suppliersAccount?.code ||
        "2020101";
      const supApNameAr = accountingLinks?.suppliersAccount?.nameAr || "موردين خامات";
      const supAdvCode =
        accountingLinks?.supplierAdvancesAccount?.primaryCode ||
        accountingLinks?.supplierAdvancesAccount?.code ||
        "1020407";
      const supAdvNameAr = accountingLinks?.supplierAdvancesAccount?.nameAr || "دفعات مقدمة للموردين";

      const bankMap = new Map(bankSnaps.filter((s) => s?.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const cashMap = new Map(cashSnaps.filter((s) => s?.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));

      const seqPlan = prepareSequentialCounterFromSnap(counterSnap, counterRef, `PAY-${dateCompact}-`, 3);
      const batchId = seqPlan.formattedId;

      // 1. Validate tranches — restrict unlinked/in-advance supplier allocations strictly to delivered GRNs & Returns
      let totalPositiveRelease = 0;
      let totalReturnDeduction = 0;
      const allocatedItems = [];
      const stagedDueWrites = [];

      for (const { item, ref, snap } of rowReads) {
        const existingDoc = snap.exists ? snap.data() : {};
        const docType = item.docType || existingDoc.docType || "invoice";
        if (docType === "po_advance") {
          throw new HttpsError(
            "failed-precondition",
            "لا يمكن ربط الدفعات المقدمة غير المخصصة بأوامر الشراء قبل التوريد — تبقى دفعة مقدمة حتى وصول إذن الاستلام (GRN)."
          );
        }
        const originalDueAmount =
          Number(existingDoc.originalDueAmount !== undefined ? existingDoc.originalDueAmount : item.originalDueAmount) || 0;
        const prevDirectPaid = round2(Number(existingDoc.paidAmount) || 0);
        const prePaidViaPoAdvanceAmount = round2(Number(item.prePaidViaPoAdvanceAmount) || 0);

        const currentServerRemaining =
          docType === "return"
            ? Math.min(0, round2(originalDueAmount - prevDirectPaid))
            : Math.max(0, round2(originalDueAmount - round2(prevDirectPaid + prePaidViaPoAdvanceAmount)));

        let releaseAmt;
        try {
          releaseAmt = assertValidDuesReleaseServer({
            remainingAmount: currentServerRemaining,
            releaseAmount: item.releaseAmount,
            docType,
          });
        } catch (valErr) {
          throw new HttpsError("failed-precondition", valErr.message);
        }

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

        stagedDueWrites.push({
          ref,
          docType,
          item,
          existingDoc,
          originalDueAmount,
          newDirectPaid,
          newRemaining,
          resultingStatus,
          currentServerRemaining,
          releaseAmt,
        });

        allocatedItems.push({
          trancheId: item.id,
          docId: item.docId || existingDoc.docId || item.id,
          docType,
          dueDate: item.dueDate || existingDoc.dueDate || null,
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
          "صافي التخصيص بالسالب — إجمالي المرتجعات المخصومة أكبر من إجمالي المستحقات المختارة."
        );
      }

      // 2. Validate payment sources
      let sourcesTotal = 0;
      const enrichedSources = [];
      for (const src of sources) {
        if (src.sourceType === "bank_tx") {
          const txDoc = bankMap.get(src.sourceId);
          if (!txDoc || txDoc.isDeleted) {
            throw new HttpsError("not-found", `Bank transaction ${src.sourceId} was not found.`);
          }
          if (txDoc.status !== "done") {
            throw new HttpsError(
              "failed-precondition",
              `Bank transaction ${src.sourceId} must be Done (cleared) before allocating to supplier dues.`
            );
          }
          const grossAmt = round2(Number(txDoc.credit) || 0);
          if (grossAmt <= 0) {
            throw new HttpsError("failed-precondition", `Bank transaction ${src.sourceId} is not an outgoing payment.`);
          }
          if (txDoc.partnerId && String(txDoc.partnerId) !== supplierId) {
            throw new HttpsError("failed-precondition", `Bank transaction ${src.sourceId} belongs to another supplier.`);
          }
          const alreadyAlloc = round2(Number(txDoc.allocatedAmount) || 0);
          const avail = round2(
            txDoc.unallocatedAmount !== undefined ? Number(txDoc.unallocatedAmount) : Math.max(0, grossAmt - alreadyAlloc)
          );
          if (src.amount > avail + 0.05) {
            throw new HttpsError(
              "failed-precondition",
              `Requested ${src.amount} EGP from bank tx ${src.sourceId} exceeds unallocated balance (${avail} EGP).`
            );
          }
          sourcesTotal = round2(sourcesTotal + src.amount);
          enrichedSources.push({
            ...src,
            grossAmt,
            prevAllocated: alreadyAlloc,
            paymentMethod: txDoc.tranxType === "cheque_out" ? "cheque" : "transfer",
            glCode: String(txDoc.counterAccountCode || "").trim(),
            isTaxOfficial: txDoc.isTaxOfficial !== false,
            label: `${txDoc.bankAccountNameAr || txDoc.bankAccountId || "Bank"} (${txDoc.refNumber || txDoc.chequeSerial || src.sourceId})`,
          });
        } else {
          const v = cashMap.get(src.sourceId);
          if (!v) {
            throw new HttpsError("not-found", `Cash voucher ${src.sourceId} was not found.`);
          }
          if (v.status !== "posted") {
            throw new HttpsError(
              "failed-precondition",
              `Cash voucher ${src.sourceId} must be posted before allocating (current: ${v.status}).`
            );
          }
          if (v.direction !== "out") {
            throw new HttpsError("failed-precondition", `Cash voucher ${src.sourceId} is not a cash disbursement.`);
          }
          const vSupId = String(v.supplierAllocation?.supplierId || v.subAccountId || "");
          if (vSupId && vSupId !== supplierId) {
            throw new HttpsError("failed-precondition", `Cash voucher ${src.sourceId} belongs to another supplier.`);
          }
          const grossAmt = round2(Number(v.amountInEGP ?? v.amount) || 0);
          const alreadyAlloc = round2(Number(v.allocatedAmount) || 0);
          const avail = round2(
            v.unallocatedAmount !== undefined ? Number(v.unallocatedAmount) : Math.max(0, grossAmt - alreadyAlloc)
          );
          if (src.amount > avail + 0.05) {
            throw new HttpsError(
              "failed-precondition",
              `Requested ${src.amount} EGP from cash voucher ${src.sourceId} exceeds unallocated balance (${avail} EGP).`
            );
          }
          sourcesTotal = round2(sourcesTotal + src.amount);
          enrichedSources.push({
            ...src,
            grossAmt,
            prevAllocated: alreadyAlloc,
            paymentMethod: "cash",
            glCode: String(v.mainAccount || "").trim(),
            isTaxOfficial: v.isTaxOfficial !== false,
            label: `${v.safeNameAr || v.safeId || "Cash"} (${src.sourceId})`,
          });
        }
      }

      if (Math.abs(sourcesTotal - netReleaseAmount) > 0.05) {
        throw new HttpsError(
          "failed-precondition",
          `Total selected payment sources (${sourcesTotal.toFixed(2)} EGP) must match net allocated dues (${netReleaseAmount.toFixed(2)} EGP).`
        );
      }
      if (netReleaseAmount <= 0 && totalReturnDeduction <= 0) {
        throw new HttpsError("invalid-argument", "Allocation amount must be greater than zero.");
      }

      // ─── WRITE PHASE ───
      seqPlan.commitCounter(tx);

      const sourceLabel = enrichedSources.map((s) => s.label).join(" + ") || "Return Netting";
      const docSummary = allocatedItems
        .map((a) => `${a.docId} (${a.releasedAmount.toFixed(2)})`)
        .join(", ");

      // Accumulate multiple slices from same source if ever duplicated
      const bankAllocAccum = new Map();
      const cashAllocAccum = new Map();
      for (const src of enrichedSources) {
        if (src.sourceType === "bank_tx") {
          bankAllocAccum.set(src.sourceId, round2((bankAllocAccum.get(src.sourceId) || 0) + src.amount));
        } else {
          cashAllocAccum.set(src.sourceId, round2((cashAllocAccum.get(src.sourceId) || 0) + src.amount));
        }
      }

      for (const [bId, addAmt] of bankAllocAccum.entries()) {
        const txDoc = bankMap.get(bId);
        const grossAmt = round2(Number(txDoc.credit) || 0);
        const prevAlloc = round2(Number(txDoc.allocatedAmount) || 0);
        const nextAlloc = round2(Math.min(grossAmt, prevAlloc + addAmt));
        const nextUnalloc = round2(Math.max(0, grossAmt - nextAlloc));
        const nextRefs = [
          ...(Array.isArray(txDoc.settlementRefs) ? txDoc.settlementRefs : []),
          {
            supplierAllocId: batchId,
            settlementId: batchId,
            date: settlementDate,
            amount: addAmt,
            docIds: docSummary,
            createdAt: nowIso,
          },
        ];
        tx.update(txDoc.ref, {
          allocatedAmount: nextAlloc,
          unallocatedAmount: nextUnalloc,
          settlementRefs: nextRefs,
          updatedAt: nowIso,
        });
      }

      for (const [cId, addAmt] of cashAllocAccum.entries()) {
        const v = cashMap.get(cId);
        const grossAmt = round2(Number(v.amountInEGP ?? v.amount) || 0);
        const prevAlloc = round2(Number(v.allocatedAmount) || 0);
        const nextAlloc = round2(Math.min(grossAmt, prevAlloc + addAmt));
        const nextUnalloc = round2(Math.max(0, grossAmt - nextAlloc));
        const nextRefs = [
          ...(Array.isArray(v.settlementRefs) ? v.settlementRefs : []),
          {
            supplierAllocId: batchId,
            settlementId: batchId,
            date: settlementDate,
            amount: addAmt,
            docIds: docSummary,
            createdAt: nowIso,
          },
        ];
        tx.update(v.ref, {
          allocatedAmount: nextAlloc,
          unallocatedAmount: nextUnalloc,
          settlementRefs: nextRefs,
          updatedAt: nowIso,
        });
      }

      for (const w of stagedDueWrites) {
        const paymentEntry = {
          batchId,
          isM2mAllocation: true,
          amount: w.releaseAmt,
          paymentDate: settlementDate,
          paymentMethod: enrichedSources[0]?.paymentMethod || "allocated_payment",
          sourceLabel,
          sources: enrichedSources.map((s) => ({
            sourceType: s.sourceType,
            sourceId: s.sourceId,
            amount: s.amount,
            label: s.label,
          })),
          notes,
          recordedBy: actor.effectiveUserName,
          recordedAt: nowIso,
        };
        const updatedHistory = [
          ...(Array.isArray(w.existingDoc.paymentsHistory) ? w.existingDoc.paymentsHistory : []),
          paymentEntry,
        ];
        tx.set(
          w.ref,
          {
            id: w.item.id,
            docId: w.item.docId || w.existingDoc.docId || w.item.id,
            docType: w.docType,
            poId: w.item.poId || w.existingDoc.poId || null,
            supplierId,
            supplierName: supplierName || w.existingDoc.supplierName || "",
            trancheIndex: w.item.trancheIndex ?? w.existingDoc.trancheIndex ?? 0,
            originalDueAmount: w.originalDueAmount,
            paidAmount: w.newDirectPaid,
            remainingAmount: w.newRemaining,
            status: w.resultingStatus,
            lastPaymentMethod: enrichedSources[0]?.paymentMethod || "allocated_payment",
            lastPaymentSource: sourceLabel,
            lastPaymentDate: settlementDate,
            paymentsHistory: updatedHistory,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      // Reclassify any sources originally posted to Supplier Advances GL (1020407) -> Suppliers AP (2020101)
      const advanceGlTotal = round2(
        enrichedSources
          .filter((s) => s.glCode === supAdvCode)
          .reduce((sum, s) => sum + (Number(s.amount) || 0), 0)
      );
      let jeId = null;
      if (advanceGlTotal > 0.01) {
        jeId = `JE-SUP-ALLOC-${batchId}`;
        const resolvedSupName = supplierName || stagedDueWrites[0]?.existingDoc?.supplierName || supplierId;
        const anyTax =
          enrichedSources.some((s) => s.isTaxOfficial) ||
          stagedDueWrites.some((w) => Boolean(w.existingDoc?.isTaxOfficial));
        const jePayload = {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "dues_settlement",
          sourceDocId: batchId,
          docLabelAr: "تسوية وإقفال دفعة مقدمة لمورد مقابل استلام مخزون",
          docLabelEn: "Supplier Advance Reclassification to AP",
          entryDate: settlementDate,
          descriptionAr: `إقفال رصيد دفعات مقدمة للمورد (${resolvedSupName}) مقابل أذون الاستلام (${docSummary}) — ${batchId}`,
          descriptionEn: `Reclassify Supplier Advance (${supAdvCode} -> ${supApCode}) for ${resolvedSupName}: ${batchId}`,
          referenceNumber: batchId,
          supplierId,
          supplierName: resolvedSupName,
          status: "posted",
          isTaxOfficial: anyTax,
          lines: [
            {
              accountCode: supApCode,
              accountNameAr: supApNameAr,
              nature: "debit",
              debit: advanceGlTotal,
              credit: 0,
              subledgerId: supplierId,
              subledgerName: resolvedSupName,
              subledgerType: "supplier",
              notes: `تخفيض حساب المورد عند ربط الدفعة المقدمة (${batchId})`,
            },
            {
              accountCode: supAdvCode,
              accountNameAr: supAdvNameAr,
              nature: "credit",
              debit: 0,
              credit: advanceGlTotal,
              subledgerId: supplierId,
              subledgerName: resolvedSupName,
              subledgerType: "supplier",
              notes: `إقفال دفعة مقدمة للمورد (${batchId})`,
            },
          ],
          totalDebit: advanceGlTotal,
          totalCredit: advanceGlTotal,
          isBalanced: true,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserName,
        };
        assertBalancedJournalEntryServer(jePayload);
        tx.set(db.collection("journal_entries").doc(jeId), jePayload);
      }

      const batchDoc = {
        id: batchId,
        batchType: "existing_payments_allocation",
        voucherKind: "supplier_payment",
        supplierId,
        supplierName,
        paymentDate: settlementDate,
        paymentMethod: enrichedSources[0]?.paymentMethod || "allocated_payment",
        sourceLabel,
        sources: enrichedSources.map((s) => ({
          sourceType: s.sourceType,
          sourceId: s.sourceId,
          amount: s.amount,
          label: s.label,
          glCode: s.glCode || "",
        })),
        jeId,
        advanceReclassifiedAmount: advanceGlTotal,
        executionStatus: "completed",
        executedAt: nowIso,
        executedBy: actor.effectiveUserName,
        totalPositiveRelease,
        totalReturnDeduction,
        netReleaseAmount,
        allocatedItems,
        notes,
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAtIso: nowIso,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(db.collection("dues_batches").doc(batchId), batchDoc);

      writeAuditLogInTx(tx, db, {
        action: "dues_existing_payments_allocated",
        module: "finance",
        collectionName: "dues_batches",
        docId: batchId,
        actor,
        summary: `Allocated existing supplier payments (${sourceLabel}) = ${netReleaseAmount} EGP across ${allocatedItems.length} tranche(s) for ${supplierId}`,
        after: batchDoc,
      });

      return { batchId, netReleaseAmount, allocatedItems, sources: batchDoc.sources, jeId };
    });

    return { success: true, ...result };
  }
);

/**
 * Reverses a supplier existing-payment allocation (`batchType === 'existing_payments_allocation'`),
 * restoring open balances on `dues_settlements` and `unallocatedAmount` on Cash/Bank sources.
 */
export const financeReverseSupplierPaymentAllocation = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const batchId = String(data.batchId || "").trim();
    const reason = String(data.reason || "").trim() || "تم عكس التخصيص من متابعة المستحقات";

    if (!batchId) {
      throw new HttpsError("invalid-argument", "Batch ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preBatchSnap = await db.collection("dues_batches").doc(batchId).get();
    if (!preBatchSnap.exists) {
      throw new HttpsError("not-found", `Allocation batch ${batchId} not found.`);
    }
    const preBatch = preBatchSnap.data() || {};
    if (preBatch.batchType !== "existing_payments_allocation") {
      throw new HttpsError(
        "failed-precondition",
        `Batch ${batchId} is linked to a live voucher/bank tx. Reverse the Cash Voucher or Bank Transaction instead.`
      );
    }

    const trancheIds = Array.from(
      new Set((preBatch.allocatedItems || []).map((a) => a?.trancheId).filter(Boolean))
    );
    const sources = Array.isArray(preBatch.sources) ? preBatch.sources : [];
    const bankIds = Array.from(new Set(sources.filter((s) => s.sourceType === "bank_tx").map((s) => s.sourceId)));
    const cashIds = Array.from(new Set(sources.filter((s) => s.sourceType === "cash_tx").map((s) => s.sourceId)));

    await db.runTransaction(async (tx) => {
      const batchRef = db.collection("dues_batches").doc(batchId);
      const jeRef = preBatch.jeId ? db.collection("journal_entries").doc(preBatch.jeId) : null;
      const [batchSnap, jeSnap, duesSnaps, bankSnaps, cashSnaps] = await Promise.all([
        tx.get(batchRef),
        jeRef ? tx.get(jeRef) : Promise.resolve(null),
        Promise.all(trancheIds.map((id) => tx.get(db.collection("dues_settlements").doc(id)))),
        Promise.all(bankIds.map((id) => tx.get(db.collection("bank_transactions").doc(id)))),
        Promise.all(cashIds.map((id) => tx.get(db.collection("cash_transactions").doc(id)))),
      ]);

      if (!batchSnap.exists) {
        throw new HttpsError("not-found", `Allocation batch ${batchId} not found.`);
      }
      const batchData = batchSnap.data() || {};
      if (["cancelled", "rejected", "reversed"].includes(batchData.executionStatus)) {
        throw new HttpsError("failed-precondition", `Batch ${batchId} is already ${batchData.executionStatus}.`);
      }

      const bankMap = new Map(bankSnaps.filter((s) => s?.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const cashMap = new Map(cashSnaps.filter((s) => s?.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));

      restoreDuesBatchTranchesInTx(tx, db, {
        batchSnap,
        duesSnaps,
        targetStatus: "reversed",
        reason,
        actor,
        nowIso,
      });

      const bankRestoreMap = new Map();
      const cashRestoreMap = new Map();
      (batchData.sources || []).forEach((src) => {
        if (src.sourceType === "bank_tx") {
          bankRestoreMap.set(src.sourceId, round2((bankRestoreMap.get(src.sourceId) || 0) + (Number(src.amount) || 0)));
        } else if (src.sourceType === "cash_tx") {
          cashRestoreMap.set(src.sourceId, round2((cashRestoreMap.get(src.sourceId) || 0) + (Number(src.amount) || 0)));
        }
      });

      for (const [bId, subAmt] of bankRestoreMap.entries()) {
        const txDoc = bankMap.get(bId);
        if (!txDoc) continue;
        const grossAmt = round2(Number(txDoc.credit) || 0);
        const nextAlloc = round2(Math.max(0, (Number(txDoc.allocatedAmount) || 0) - subAmt));
        const nextUnalloc = round2(Math.max(0, grossAmt - nextAlloc));
        const nextRefs = (Array.isArray(txDoc.settlementRefs) ? txDoc.settlementRefs : []).filter(
          (r) => r?.supplierAllocId !== batchId && r?.settlementId !== batchId
        );
        tx.update(txDoc.ref, {
          allocatedAmount: nextAlloc,
          unallocatedAmount: nextUnalloc,
          settlementRefs: nextRefs,
          updatedAt: nowIso,
        });
      }

      for (const [cId, subAmt] of cashRestoreMap.entries()) {
        const v = cashMap.get(cId);
        if (!v) continue;
        const grossAmt = round2(Number(v.amountInEGP ?? v.amount) || 0);
        const nextAlloc = round2(Math.max(0, (Number(v.allocatedAmount) || 0) - subAmt));
        const nextUnalloc = round2(Math.max(0, grossAmt - nextAlloc));
        const nextRefs = (Array.isArray(v.settlementRefs) ? v.settlementRefs : []).filter(
          (r) => r?.supplierAllocId !== batchId && r?.settlementId !== batchId
        );
        tx.update(v.ref, {
          allocatedAmount: nextAlloc,
          unallocatedAmount: nextUnalloc,
          settlementRefs: nextRefs,
          updatedAt: nowIso,
        });
      }

      if (jeSnap?.exists) {
        const revJe = buildServerReversalJournalEntry(jeSnap.data(), reason, actor.effectiveUserName);
        if (revJe) {
          tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
        }
        tx.update(jeRef, {
          status: "reversed",
          reversalReason: reason,
          reversedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      writeAuditLogInTx(tx, db, {
        action: "dues_existing_payments_allocation_reversed",
        module: "finance",
        collectionName: "dues_batches",
        docId: batchId,
        actor,
        summary: `Reversed supplier payment allocation ${batchId}: ${reason}`,
        before: batchData,
      });
    });

    return { success: true, batchId };
  }
);

/**
 * Prepares an Open Client Collection Voucher from `#dues_tracking` (without choosing a Safe or Bank yet).
 * Treasury / Bank operators can later select this Prepared Voucher inside Cash Safes or Banks.
 */
export const financePrepareClientCollectionVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const clientId = String(data.clientId || "").trim();
    const clientName = String(data.clientName || "").trim();
    const collectionDate = String(data.collectionDate || new Date().toISOString().slice(0, 10)).trim().slice(0, 10);
    const notes = String(data.notes || "").trim();
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const mode = String(data.mode || "prepared_for_treasury").trim(); // 'prepared_for_treasury' | 'direct_bank_draft'
    const isDirectBankDraft = mode === "direct_bank_draft";
    const sourceBankId = String(data.sourceBankId || "").trim();
    const paymentMethod = String(data.paymentMethod || "cheque").trim(); // 'cheque' | 'transfer'
    const chequeNumber = String(data.chequeNumber || "").trim();
    const chequeDueDate = String(data.chequeDueDate || "").trim();
    const transferRefNumber = String(data.transferRefNumber || "").trim();

    if (!clientId || rawItems.length === 0) {
      throw new HttpsError("invalid-argument", "Client ID and at least 1 open invoice are required.");
    }
    if (isDirectBankDraft && !sourceBankId) {
      throw new HttpsError("invalid-argument", "Bank Account ID is required to auto-place a Draft bank collection.");
    }

    const cleanItems = rawItems
      .map((it) => ({
        docId: String(it?.docId || it?.id || "").trim(),
        amount: round2(Number(it?.amount) || 0),
      }))
      .filter((it) => it.docId && it.amount > 0.009);

    if (cleanItems.length === 0) {
      throw new HttpsError("invalid-argument", "At least one positive invoice amount is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const dateCompact = collectionDate.replace(/-/g, "");
    const counterId = `dues_batch_${dateCompact}`;

    const result = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_counters").doc(counterId);
      const bankCounterRef = isDirectBankDraft ? db.collection("system_counters").doc(`bank_tx_${dateCompact}`) : null;
      const bankRef = isDirectBankDraft ? db.collection("corporate_banks").doc(sourceBankId) : null;
      const bankCfgRef = isDirectBankDraft ? db.collection("system_config").doc("bank_configuration") : null;

      const [counterSnap, bankCounterSnap, bankSnap, bankCfgSnap, invSnaps] = await Promise.all([
        tx.get(counterRef),
        bankCounterRef ? tx.get(bankCounterRef) : Promise.resolve(null),
        bankRef ? tx.get(bankRef) : Promise.resolve(null),
        bankCfgRef ? tx.get(bankCfgRef) : Promise.resolve(null),
        Promise.all(cleanItems.map((it) => tx.get(db.collection("sales_invoices").doc(it.docId)))),
      ]);

      if (isDirectBankDraft && !bankSnap?.exists) {
        throw new HttpsError("not-found", `Bank account ${sourceBankId} not found.`);
      }

      const invMap = new Map(
        invSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }])
      );

      let totalAmount = 0;
      let anyTax = false;
      const allocations = [];

      for (const item of cleanItems) {
        const inv = invMap.get(item.docId);
        if (!inv) {
          throw new HttpsError("not-found", `Sales invoice ${item.docId} not found.`);
        }
        const st = String(inv.status || "issued").toLowerCase();
        if (st === "voided" || st === "superseded" || inv.isLatestVersion === false) {
          throw new HttpsError("failed-precondition", `Invoice #${inv.serialNo || item.docId} is voided or superseded.`);
        }
        if (inv.clientId && String(inv.clientId) !== clientId) {
          throw new HttpsError("failed-precondition", `Invoice #${inv.serialNo || item.docId} belongs to another client.`);
        }
        const totals = extractInvoiceGlTotals(inv);
        const rollup = computeInvoicePaymentRollup(totals.grandTotal, inv.paymentAllocations || []);
        if (item.amount > rollup.remainingAmount + 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Requested amount (${item.amount} EGP) exceeds remaining balance (${rollup.remainingAmount} EGP) on #${inv.serialNo || item.docId}.`
          );
        }
        if (inv.docType !== "DeliveryNote") anyTax = true;
        totalAmount = round2(totalAmount + item.amount);
        allocations.push({
          docId: inv.id,
          orderId: inv.orderId || "",
          orderNo: inv.orderNo || "",
          serialNo: inv.serialNo || inv.id,
          docType: inv.docType || "",
          amount: item.amount,
        });
      }

      const seqPlan = prepareSequentialCounterFromSnap(counterSnap, counterRef, `COL-PREP-${dateCompact}-`, 3);
      const batchId = seqPlan.formattedId;
      seqPlan.commitCounter(tx);

      let linkedBankTxId = "";
      let sourceLabel = "إذن تحصيل عميل مُجهز (بانتظار الخزينة أو البنك)";

      if (isDirectBankDraft && bankSnap?.exists && bankCounterSnap) {
        const bankSeqPlan = prepareSequentialCounterFromSnap(bankCounterSnap, bankCounterRef, `BNK-${dateCompact}-`, 3);
        bankSeqPlan.commitCounter(tx);
        linkedBankTxId = bankSeqPlan.formattedId;

        const bankData = { id: bankSnap.id, ...bankSnap.data() };
        const bankConfig = bankCfgSnap?.exists ? bankCfgSnap.data() : {};
        const tranxType = paymentMethod === "cheque" ? "cheque_in" : "transfer_in";
        const defaults = resolveBankRuleDefaultsServer({
          account: bankData,
          bankConfig,
          tranxType,
          amount: totalAmount,
          postingDate: collectionDate,
          chequeDueDate: chequeDueDate || "",
        });
        const bankTitle = bankData.bankNameAr || bankData.accountLabel || sourceBankId;
        sourceLabel =
          paymentMethod === "cheque"
            ? `${bankTitle} — شيك وارد ${chequeNumber || "(مسودة)"}`
            : `${bankTitle} — تحويل وارد ${transferRefNumber || "(مسودة)"}`;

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
          tranxTypeLabelAr: paymentMethod === "cheque" ? "شيك وارد (تحصيل)" : "تحويل بنكي وارد",
          tranxTypeLabelEn: paymentMethod === "cheque" ? "Incoming Cheque Receipt" : "Incoming Bank Transfer",
          postingDate: collectionDate,
          documentDate: chequeDueDate || collectionDate,
          chequeDueDate: paymentMethod === "cheque" ? (chequeDueDate || "") : "",
          expectedValueDate: defaults.expectedValueDate || chequeDueDate || collectionDate,
          valueDate: "",
          status: "draft",
          debit: totalAmount,
          credit: 0,
          feeAmount: defaults.feeAmount,
          feeRuleSource: defaults.ruleSource,
          counterpartyBankCode: "",
          toOwnAccountId: "",
          linkedSafeId: "",
          chequeBookId: "",
          chequeSerial: paymentMethod === "cheque" ? chequeNumber : "",
          refNumber: paymentMethod === "cheque" ? chequeNumber : transferRefNumber,
          description: notes || `إذن تحصيل عميل (${batchId}) — ${clientName || clientId}`,
          counterAccountCode: "1020301",
          counterAccountNameAr: "عملاء مبيعات",
          partnerType: "client",
          partnerId: clientId,
          partnerName: clientName || clientId,
          originModule: "dues_tracking",
          duesBatchId: batchId,
          allocatedAmount: 0,
          unallocatedAmount: totalAmount,
          settlementRefs: [batchId],
          clientAllocation: {
            mode: "invoices",
            clientId,
            allocations: allocations.map((a) => ({ docId: a.docId, amount: a.amount })),
          },
          clientAllocationApplied: false,
          isTaxOfficial: anyTax,
          isRevised: false,
          isDeleted: false,
          hasFeeChild: defaults.feeAmount > 0,
          feeChildId: defaults.feeAmount > 0 ? `${linkedBankTxId}.2` : "",
          attachments: [],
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
              summaryAr: `إنشاء مسودة تحصيل بنكي من متابعة مستحقات العملاء (${batchId})`,
              summaryEn: `Created Draft bank collection from Client Receivables (${batchId})`,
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
            postingDate: collectionDate,
            expectedValueDate: bnkDoc.expectedValueDate,
            valueDate: "",
            status: "draft",
            debit: 0,
            credit: defaults.feeAmount,
            feeAmount: 0,
            description: `عمولة بنكية (${linkedBankTxId}): ${bnkDoc.description}`,
            counterAccountCode: "3020301",
            counterAccountNameAr: "مصروف ورسوم بنكية",
            isTaxOfficial: anyTax,
            isRevised: false,
            isDeleted: false,
            createdBy: actor.effectiveUserName,
            createdByUserId: actor.effectiveUserId,
            createdAt: nowIso,
            updatedAt: nowIso,
            auditTrail: [],
          });
        }
      }

      const batchDoc = {
        id: batchId,
        voucherKind: "client_collection",
        batchType: isDirectBankDraft ? "direct_bank_collection_draft" : "prepared_collection_voucher",
        clientId,
        clientName: clientName || clientId,
        paymentDate: collectionDate,
        paymentMethod: isDirectBankDraft ? paymentMethod : "prepared",
        sourceBankId: isDirectBankDraft ? sourceBankId : "",
        linkedBankTxId,
        transferRefNumber: isDirectBankDraft ? transferRefNumber : "",
        chequeNumber: isDirectBankDraft ? chequeNumber : "",
        chequeDueDate: isDirectBankDraft ? chequeDueDate : "",
        sourceLabel,
        isTaxOfficial: anyTax,
        executionStatus: isDirectBankDraft ? "draft_in_bank" : "prepared_for_treasury",
        totalPositiveRelease: totalAmount,
        totalReturnDeduction: 0,
        netReleaseAmount: totalAmount,
        allocations,
        allocatedItems: allocations.map((a) => ({
          trancheId: a.docId,
          docId: a.docId,
          docType: a.docType,
          releasedAmount: a.amount,
        })),
        notes,
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAtIso: nowIso,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(db.collection("dues_batches").doc(batchId), batchDoc);

      writeAuditLogInTx(tx, db, {
        action: isDirectBankDraft ? "dues_client_collection_draft_created" : "dues_client_collection_voucher_prepared",
        module: "finance",
        collectionName: "dues_batches",
        docId: batchId,
        actor,
        summary: isDirectBankDraft
          ? `Auto-placed Draft bank collection ${linkedBankTxId} (${batchId}) for ${clientName || clientId}: ${totalAmount} EGP`
          : `Prepared Client Collection Voucher ${batchId} for ${clientName || clientId}: ${totalAmount} EGP across ${allocations.length} invoice(s)`,
        after: batchDoc,
      });

      return { batchId, linkedBankTxId, netReleaseAmount: totalAmount, allocations };
    });

    return { success: true, ...result };
  }
);

/**
 * Cancels an unexecuted Prepared Payment/Collection Voucher (`executionStatus === 'prepared_for_treasury'`).
 */
export const financeCancelPreparedDuesVoucher = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const batchId = String(data.batchId || "").trim();
    const reason = String(data.reason || "").trim() || "إلغاء إذن مُجهز قبل التنفيذ";

    if (!batchId) {
      throw new HttpsError("invalid-argument", "Batch ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preSnap = await db.collection("dues_batches").doc(batchId).get();
    if (!preSnap.exists) {
      throw new HttpsError("not-found", `Prepared voucher ${batchId} not found.`);
    }
    const preData = preSnap.data() || {};
    if (preData.executionStatus !== "prepared_for_treasury") {
      throw new HttpsError(
        "failed-precondition",
        `Cannot cancel ${batchId}: current status is ${preData.executionStatus}.`
      );
    }

    const isSupplier = preData.voucherKind !== "client_collection";
    const trancheIds = isSupplier
      ? Array.from(new Set((preData.allocatedItems || []).map((a) => a?.trancheId).filter(Boolean)))
      : [];

    await db.runTransaction(async (tx) => {
      const batchRef = db.collection("dues_batches").doc(batchId);
      const [batchSnap, duesSnaps] = await Promise.all([
        tx.get(batchRef),
        Promise.all(trancheIds.map((id) => tx.get(db.collection("dues_settlements").doc(id)))),
      ]);

      if (!batchSnap.exists || batchSnap.data()?.executionStatus !== "prepared_for_treasury") {
        throw new HttpsError("failed-precondition", `Voucher ${batchId} is no longer in prepared_for_treasury state.`);
      }

      if (isSupplier) {
        restoreDuesBatchTranchesInTx(tx, db, {
          batchSnap,
          duesSnaps,
          targetStatus: "cancelled",
          reason,
          actor,
          nowIso,
        });
      } else {
        tx.update(batchRef, {
          executionStatus: "cancelled",
          reversalReason: reason,
          reversedBy: actor.effectiveUserName || "System",
          reversedAt: nowIso,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      writeAuditLogInTx(tx, db, {
        action: "dues_prepared_voucher_cancelled",
        module: "finance",
        collectionName: "dues_batches",
        docId: batchId,
        actor,
        summary: `Cancelled prepared voucher ${batchId}: ${reason}`,
        before: batchSnap.data(),
      });
    });

    return { success: true, batchId };
  }
);
