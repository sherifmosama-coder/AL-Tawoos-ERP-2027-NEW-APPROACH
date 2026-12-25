/**
 * Server-Side Atomic Bank Transactions Journal & 3-Date Clearing Engine
 * - Runs all Creates, Inline/Full Edits, 3-Date Clearing Transitions, Revised Locks,
 *   Linked .2 Bank Fees, Mirrored .3 Own-Account Transfers, Cash Safe Syncs,
 *   and Reversals inside Firestore `runTransaction` (READ PHASE before WRITE PHASE).
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  ALLOWED_CORS_ORIGINS,
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import { assertValidDuesReleaseServer } from "./financeValidators.js";
import {
  prefetchClientAllocationContext,
  readClientAllocationSnapsInTx,
  applyClientAllocationWritesInTx,
  prefetchClientReversalContext,
  readClientReversalSnapsInTx,
  applyClientReversalWritesInTx,
} from "./clientReceivablesEngine.js";
import { buildServerReversalJournalEntry } from "./journalEngine.js";
import { restoreDuesBatchTranchesInTx, ensureSupplierAdvancesCoaExists } from "./duesSettlementEngine.js";
import { ensureCustomerAdvancesCoaExists } from "../sales/salesAccountingEngine.js";
import {
  SUSPENSE_GL_CODE,
  ensureSuspenseGlExists,
  resolveEffectiveAccountingDateServer,
} from "./glRoutingEngine.js";
import {
  round2,
  normalizeBankTxStatus,
  resolveAutoUseNotesTransit,
  assertValidDoneValueDate,
  assertValidBankTxDraftLifecycleServer,
  computeBankTxClearedEffect,
  resolveServerBankGlCode,
  computeBankTxFieldDiffs,
  buildBankJournalEntryPayload,
  buildOpeningTreasuryJournalEntry,
  VALID_BANK_TRANX_TYPES,
  assertFinanceOrBankPermission,
} from "./bankTransactionHelpers.js";

function applyDuesItemsSettlementInTx({
  tx,
  duesSnaps = [],
  duesItems = [],
  bankTxId,
  bankAccountId,
  bankAccountNameAr,
  tranxType,
  chequeSerial,
  refNumber,
  valueDate,
  postingDate,
  actorName,
  nowIso,
}) {
  duesSnaps.forEach((dSnap, idx) => {
    const reqItem = duesItems[idx];
    if (!reqItem) return;
    const existingDue = dSnap.exists ? dSnap.data() : {};
    const origDue = Number(existingDue.originalDueAmount ?? reqItem.originalDueAmount) || 0;
    const prevPaid = round2(Number(existingDue.paidAmount) || 0);
    const remaining = Math.max(0, round2(origDue - prevPaid));
    const releaseAmt = assertValidDuesReleaseServer({
      remainingAmount: remaining,
      releaseAmount: reqItem.releaseAmount,
      docType: existingDue.docType || reqItem.docType || "invoice",
    });
    const nextPaid = round2(prevPaid + releaseAmt);
    const nextRemaining = Math.max(0, round2(origDue - nextPaid));
    tx.set(
      dSnap.ref,
      {
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextRemaining <= 0.009 ? "closed" : "partially_closed",
        lastPaymentDate: valueDate || postingDate,
        lastPaymentMethod: tranxType === "cheque_out" ? "cheque" : "transfer",
        lastPaymentSource: bankAccountNameAr,
        bankTxId,
        bankAccountId,
        paymentsHistory: [
          ...(Array.isArray(existingDue.paymentsHistory) ? existingDue.paymentsHistory : []),
          {
            bankTxId,
            amount: releaseAmt,
            paymentDate: valueDate || postingDate,
            paymentMethod: tranxType === "cheque_out" ? "cheque" : "transfer",
            sourceBankId: bankAccountId,
            chequeNumber: chequeSerial || null,
            transferRefNumber: refNumber || null,
            recordedBy: actorName,
            recordedAt: nowIso,
          },
        ],
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

function computeAppliedAllocTotal(appliedClientAlloc, settledDuesItems = [], grossAmount = 0) {
  const clientSum = appliedClientAlloc
    ? round2((Number(appliedClientAlloc.totalAllocated) || 0) + (Number(appliedClientAlloc.advanceAmount) || 0))
    : 0;
  const duesSum =
    Array.isArray(settledDuesItems) && settledDuesItems.length > 0
      ? round2(Math.max(0, settledDuesItems.reduce((s, it) => s + (Number(it?.releaseAmount) || 0), 0)))
      : 0;
  return round2(Math.min(Math.max(0, grossAmount), clientSum + duesSum));
}

function applyBankBalanceMutationInTx(tx, bankRef, bankData, delta, nowIso) {
  if (!bankRef || !bankData || !delta) return;
  const currency = bankData.currency || "EGP";
  const prevBal = Number(
    bankData.currentBalance ?? bankData.openingBalance ?? bankData.balance ?? 0
  ) || 0;
  const nextBal = round2(prevBal + delta);
  const updatePayload = {
    currentBalance: nextBal,
    balance: nextBal,
    updatedAt: nowIso,
  };
  if (bankData.balances && typeof bankData.balances === "object") {
    const prevCurr = Number(bankData.balances?.[currency]?.currentBalance ?? prevBal) || 0;
    updatePayload[`balances.${currency}.currentBalance`] = round2(prevCurr + delta);
  }
  tx.set(bankRef, updatePayload, { merge: true });
  return nextBal;
}

function buildAuditEntry({ action, actor, summaryAr, summaryEn, fieldDiffs = [], reason = "", nowIso }) {
  return {
    id: `AUD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    action,
    actorId: actor.effectiveUserId,
    actorName: actor.effectiveUserName,
    actedAsPersona: actor.actedAsPersona || null,
    summaryAr,
    summaryEn,
    reason: reason || "",
    fieldDiffs,
    timestamp: nowIso,
  };
}

function buildFeeChildDoc({ parentDoc, bankData, feeAmount, nowIso, actor }) {
  return {
    id: `${parentDoc.id}.2`,
    parentTxId: parentDoc.id,
    linkKind: "fee",
    bankAccountId: parentDoc.bankAccountId,
    bankGroup: parentDoc.bankGroup || bankData?.bankGroup || "",
    bankAccountNameAr: parentDoc.bankAccountNameAr || bankData?.bankNameAr || "",
    bankAccountNameEn: parentDoc.bankAccountNameEn || bankData?.accountLabel || bankData?.bankNameEn || "",
    currency: parentDoc.currency || bankData?.currency || "EGP",
    tranxType: "fees",
    tranxTypeLabelAr: "مصاريف وعمولات بنكية",
    tranxTypeLabelEn: "Bank Charges & Fees",
    postingDate: parentDoc.postingDate,
    chequeDueDate: "",
    expectedValueDate: parentDoc.expectedValueDate || parentDoc.postingDate,
    valueDate: parentDoc.status === "done" ? (parentDoc.valueDate || parentDoc.postingDate) : "",
    status: parentDoc.status,
    debit: 0,
    credit: round2(feeAmount),
    feeAmount: 0,
    counterpartyBankCode: parentDoc.counterpartyBankCode || "",
    refNumber: parentDoc.refNumber || "",
    description: `عمولة بنكية (${parentDoc.id}): ${parentDoc.description || parentDoc.tranxType}`,
    counterAccountCode: "3020301",
    counterAccountNameAr: "مصروف ورسوم بنكية",
    costCenterId: parentDoc.costCenterId || "",
    isTaxOfficial: parentDoc.isTaxOfficial !== false,
    isRevised: false,
    isDeleted: false,
    attachments: [],
    createdBy: actor.effectiveUserName,
    createdByUserId: actor.effectiveUserId,
    createdAt: parentDoc.createdAt || nowIso,
    updatedAt: nowIso,
    auditTrail: [
      buildAuditEntry({
        action: "fee_synced",
        actor,
        summaryAr: `توليد قيد عمولة بنكية مرتبط بالحركة ${parentDoc.id}`,
        summaryEn: `Auto-generated bank fee linked to ${parentDoc.id}`,
        nowIso,
      }),
    ],
  };
}

function buildMirrorChildDoc({ parentDoc, targetBankData, nowIso, actor }) {
  const isFacilityInstallment =
    parentDoc.tranxType === "installment" && Boolean(parentDoc.facilityAccountId);
  const parentDebit = round2(parentDoc.debit);
  const parentCredit = isFacilityInstallment
    ? round2(Math.max(0, Number(parentDoc.facilityPrincipalAmount) || 0))
    : round2(parentDoc.credit);
  return {
    id: `${parentDoc.id}.3`,
    parentTxId: parentDoc.id,
    linkKind: "own_mirror",
    bankAccountId: targetBankData.id,
    bankGroup: targetBankData.bankGroup || "",
    bankAccountNameAr: targetBankData.bankNameAr || targetBankData.accountLabel || targetBankData.id,
    bankAccountNameEn: targetBankData.accountLabel || targetBankData.bankNameEn || targetBankData.id,
    currency: targetBankData.currency || parentDoc.currency || "EGP",
    tranxType: parentCredit > 0 ? "transfer_in" : "transfer_out",
    tranxTypeLabelAr: parentCredit > 0 ? "تحويل وارد (حسابنا)" : "تحويل صادر (حسابنا)",
    tranxTypeLabelEn: parentCredit > 0 ? "Internal Transfer In" : "Internal Transfer Out",
    postingDate: parentDoc.postingDate,
    chequeDueDate: parentDoc.chequeDueDate || "",
    expectedValueDate: parentDoc.expectedValueDate || parentDoc.postingDate,
    valueDate: parentDoc.status === "done" ? (parentDoc.valueDate || parentDoc.postingDate) : "",
    status: parentDoc.status,
    debit: parentCredit,
    credit: parentDebit,
    feeAmount: 0,
    toOwnAccountId: parentDoc.bankAccountId,
    toOwnAccountNameAr: parentDoc.bankAccountNameAr || parentDoc.bankAccountId,
    counterpartyBankCode: parentDoc.bankGroup || "",
    refNumber: parentDoc.refNumber || "",
    description: `طرف مقابل تحويل داخلي (${parentDoc.id}): ${parentDoc.description || ""}`.trim(),
    counterAccountCode: "",
    isTaxOfficial: parentDoc.isTaxOfficial !== false,
    isRevised: false,
    isDeleted: false,
    attachments: [],
    createdBy: actor.effectiveUserName,
    createdByUserId: actor.effectiveUserId,
    createdAt: parentDoc.createdAt || nowIso,
    updatedAt: nowIso,
    auditTrail: [
      buildAuditEntry({
        action: "mirror_synced",
        actor,
        summaryAr: `توليد طرف مقابل تلقائي من الحركة ${parentDoc.id}`,
        summaryEn: `Auto-generated own-account mirror from ${parentDoc.id}`,
        nowIso,
      }),
    ],
  };
}

export const financePostBankTransaction = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const payload = data.transaction || {};

    const bankAccountId = String(payload.bankAccountId || "").trim();
    const tranxType = String(payload.tranxType || "cheque_in").trim();
    const status = normalizeBankTxStatus(payload.status || "draft");
    const debit = round2(Math.max(0, Number(payload.debit) || 0));
    const credit = round2(Math.max(0, Number(payload.credit) || 0));
    const feeAmount = round2(Math.max(0, Number(payload.feeAmount) || 0));
    const postingDate = String(payload.postingDate || new Date().toISOString().slice(0, 10)).trim();
    const documentDate = String(payload.documentDate || payload.chequeDueDate || "").trim();
    const chequeDueDate = String(payload.chequeDueDate || (tranxType.startsWith("cheque") ? documentDate : "")).trim();
    const expectedValueDate = String(payload.expectedValueDate || postingDate).trim();
    const valueDate = status === "done" ? String(payload.valueDate || expectedValueDate || postingDate).trim().slice(0, 10) : "";
    const toOwnAccountId = String(payload.toOwnAccountId || "").trim();
    const linkedSafeId = String(payload.linkedSafeId || "").trim();

    if (!bankAccountId) {
      throw new HttpsError("invalid-argument", "Bank account ID is required.");
    }
    if (!VALID_BANK_TRANX_TYPES.has(tranxType)) {
      throw new HttpsError("invalid-argument", `Unsupported transaction type: ${tranxType}`);
    }
    assertValidDoneValueDate(status, valueDate);
    if ((debit <= 0 && credit <= 0) || (debit > 0 && credit > 0)) {
      throw new HttpsError("invalid-argument", "Exactly one of Debit or Credit must be > 0.");
    }
    if (toOwnAccountId && toOwnAccountId === bankAccountId) {
      throw new HttpsError("invalid-argument", "Own-account mirror target must differ from source bank account.");
    }
    if (toOwnAccountId && linkedSafeId) {
      throw new HttpsError("invalid-argument", "Cannot link both an Own Bank Account and a Cash Safe on the same row.");
    }
    const txDescription = String(payload.description || "").trim();
    if (tranxType !== "fees" && txDescription.length < 3) {
      throw new HttpsError(
        "invalid-argument",
        "يرجى إدخال بيان ووصف واضح للحركة البنكية (3 أحرف على الأقل)."
      );
    }
    const physicalDateForMonth = valueDate || postingDate;
    const requestedAcctMonth = String(payload.accountingMonth || "").trim().slice(0, 7);
    const accountingMonth = /^\d{4}-\d{2}$/.test(requestedAcctMonth)
      ? requestedAcctMonth
      : physicalDateForMonth.slice(0, 7);
    const effectiveAccountingDate = resolveEffectiveAccountingDateServer(
      physicalDateForMonth,
      accountingMonth
    );
    const isPartnerOrTransfer = Boolean(
      payload.partnerType === "client" ||
      payload.partnerType === "supplier" ||
      toOwnAccountId ||
      linkedSafeId ||
      tranxType === "fees" ||
      tranxType === "interest" ||
      tranxType === "installment"
    );
    const resolvedCounterCode =
      String(payload.counterAccountCode || "").trim() ||
      (!isPartnerOrTransfer ? SUSPENSE_GL_CODE : "");
    const glRoutingStatus =
      resolvedCounterCode === SUSPENSE_GL_CODE ? "unclassified" : "routed";

    const db = getFirestore();
    if (resolvedCounterCode === SUSPENSE_GL_CODE) {
      await ensureSuspenseGlExists(db);
    }
    const nowIso = new Date().toISOString();
    const dateCompact = postingDate.replace(/-/g, "") || nowIso.slice(0, 10).replace(/-/g, "");
    const counterId = `bank_tx_${dateCompact}`;
    const preparedDuesBatchId = String(payload.preparedDuesBatchId || "").trim();

    const prePreparedSnap = preparedDuesBatchId
      ? await db.collection("dues_batches").doc(preparedDuesBatchId).get()
      : null;
    const prePreparedData = prePreparedSnap?.exists ? prePreparedSnap.data() || null : null;

    let effectiveClientAlloc = payload.clientAllocation || null;
    if (
      !effectiveClientAlloc &&
      prePreparedData?.voucherKind === "client_collection" &&
      Array.isArray(prePreparedData.allocations) &&
      prePreparedData.allocations.length > 0
    ) {
      effectiveClientAlloc = {
        mode: "invoices",
        clientId: prePreparedData.clientId || payload.partnerId,
        allocations: prePreparedData.allocations.map((a) => ({
          docId: a.docId,
          amount: Number(a.amount) || 0,
        })),
      };
    }

    if (String(payload.counterAccountCode || "").trim() === "1020407") {
      await ensureSupplierAdvancesCoaExists(db);
    }
    if (
      String(payload.counterAccountCode || "").trim() === "2020205" ||
      (status === "done" && payload.partnerType === "client" && effectiveClientAlloc)
    ) {
      await ensureCustomerAdvancesCoaExists(db);
    }

    const [linksSnap, clientPrefetch] = await Promise.all([
      db.collection("system_config").doc("accounting_links").get(),
      status === "done" && payload.partnerType === "client" && effectiveClientAlloc
        ? prefetchClientAllocationContext(db, effectiveClientAlloc)
        : Promise.resolve(null),
    ]);
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

    const duesItems =
      payload.partnerType === "supplier" && Array.isArray(payload.duesItems)
        ? payload.duesItems
        : [];
    const activeDuesToSettle = status === "done" ? duesItems : [];

    const result = await db.runTransaction(async (tx) => {
      // ─── READ PHASE ───
      const counterRef = db.collection("system_counters").doc(counterId);
      const bankRef = db.collection("corporate_banks").doc(bankAccountId);
      const targetBankRef = toOwnAccountId ? db.collection("corporate_banks").doc(toOwnAccountId) : null;
      const safeRef = linkedSafeId ? db.collection("cash_safes").doc(linkedSafeId) : null;
      const preparedBatchRef = preparedDuesBatchId
        ? db.collection("dues_batches").doc(preparedDuesBatchId)
        : null;

      const [counterSnap, bankSnap, targetBankSnap, safeSnap, preparedBatchSnap, duesSnaps] = await Promise.all([
        tx.get(counterRef),
        tx.get(bankRef),
        targetBankRef ? tx.get(targetBankRef) : Promise.resolve(null),
        safeRef ? tx.get(safeRef) : Promise.resolve(null),
        preparedBatchRef ? tx.get(preparedBatchRef) : Promise.resolve(null),
        Promise.all(
          activeDuesToSettle.map((it) => tx.get(db.collection("dues_settlements").doc(String(it.id || "").trim())))
        ),
      ]);

      let preparedBatchData = null;
      if (preparedBatchRef) {
        if (!preparedBatchSnap?.exists) {
          throw new HttpsError("not-found", `Prepared voucher ${preparedDuesBatchId} not found.`);
        }
        preparedBatchData = preparedBatchSnap.data() || {};
        if (preparedBatchData.executionStatus !== "prepared_for_treasury") {
          throw new HttpsError(
            "failed-precondition",
            `Prepared voucher ${preparedDuesBatchId} is already ${preparedBatchData.executionStatus}.`
          );
        }
        const expectedPartner =
          preparedBatchData.voucherKind === "client_collection"
            ? preparedBatchData.clientId
            : preparedBatchData.supplierId;
        if (expectedPartner && payload.partnerId && String(expectedPartner) !== String(payload.partnerId)) {
          throw new HttpsError(
            "failed-precondition",
            `Prepared voucher ${preparedDuesBatchId} belongs to another partner.`
          );
        }
        const bankGross = round2(debit > 0 ? debit : credit);
        if (Math.abs(bankGross - round2(Number(preparedBatchData.netReleaseAmount) || 0)) > 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Transaction amount (${bankGross}) must match Prepared Voucher net amount (${preparedBatchData.netReleaseAmount}).`
          );
        }
      }

      if (!bankSnap.exists) {
        throw new HttpsError("not-found", `Bank account ${bankAccountId} not found.`);
      }
      if (targetBankRef && !targetBankSnap?.exists) {
        throw new HttpsError("not-found", `Target own bank account ${toOwnAccountId} not found.`);
      }
      if (safeRef && !safeSnap?.exists) {
        throw new HttpsError("not-found", `Linked cash safe ${linkedSafeId} not found.`);
      }

      const seqPlan = prepareSequentialCounterFromSnap(counterSnap, counterRef, `BNK-${dateCompact}-`, 3);
      const txId = seqPlan.formattedId;
      const clientPreRead =
        clientPrefetch && status === "done"
          ? await readClientAllocationSnapsInTx(tx, db, { voucherId: txId, prefetch: clientPrefetch })
          : null;

      const bankData = { id: bankSnap.id, ...bankSnap.data() };
      const targetBankData = targetBankSnap ? { id: targetBankSnap.id, ...targetBankSnap.data() } : null;
      const safeData = safeSnap ? { id: safeSnap.id, ...safeSnap.data() } : null;

      const mainTxRef = db.collection("bank_transactions").doc(txId);
      const mainDoc = {
        id: txId,
        parentTxId: null,
        linkKind: "primary",
        bankAccountId,
        bankGroup: String(payload.bankGroup || bankData.bankGroup || "").trim(),
        bankAccountNameAr: bankData.bankNameAr || bankData.accountLabel || bankAccountId,
        bankAccountNameEn: bankData.accountLabel || bankData.bankNameEn || bankAccountId,
        currency: bankData.currency || "EGP",
        tranxType,
        tranxTypeLabelAr: String(payload.tranxTypeLabelAr || ""),
        tranxTypeLabelEn: String(payload.tranxTypeLabelEn || ""),
        postingDate,
        documentDate,
        chequeDueDate,
        expectedValueDate,
        valueDate,
        status,
        debit,
        credit,
        feeAmount,
        feeRuleSource: String(payload.feeRuleSource || "manual"),
        counterpartyBankCode: String(payload.counterpartyBankCode || "").trim().toUpperCase(),
        toOwnAccountId,
        toOwnAccountNameAr: targetBankData ? (targetBankData.bankNameAr || targetBankData.accountLabel || toOwnAccountId) : "",
        linkedSafeId,
        linkedSafeNameAr: safeData ? (safeData.nameAr || linkedSafeId) : "",
        linkedCashTxId: linkedSafeId ? `VCH-BNK-${txId}` : "",
        chequeBookId: String(payload.chequeBookId || "").trim(),
        chequeSerial: String(payload.chequeSerial || "").trim(),
        payeeDisplayName: String(payload.payeeDisplayName || payload.partnerName || "").trim(),
        isCrossed: payload.isCrossed !== false,
        firstBeneficiaryOnly: payload.firstBeneficiaryOnly !== false,
        isUndated: Boolean(payload.isUndated),
        tafqeetOverride: String(payload.tafqeetOverride || "").trim(),
        printedAt: String(payload.printedAt || "").trim(),
        printCount: Number(payload.printCount) || 0,
        refNumber: String(payload.refNumber || payload.chequeSerial || "").trim(),
        description: txDescription,
        counterAccountCode: resolvedCounterCode,
        counterAccountNameAr:
          String(payload.counterAccountNameAr || "").trim() ||
          (resolvedCounterCode === SUSPENSE_GL_CODE ? "حساب معلق — بانتظار التوجيه المحاسبي" : ""),
        accountingMonth,
        effectiveAccountingDate,
        glRoutingStatus,
        partnerType: String(payload.partnerType || "").trim(),
        partnerId: String(payload.partnerId || "").trim(),
        partnerName: String(payload.partnerName || "").trim(),
        costCenterId: String(payload.costCenterId || "").trim(),
        useNotesTransit: resolveAutoUseNotesTransit({
          tranxType,
          status,
          toOwnAccountId,
          linkedSafeId,
        }),
        isTaxOfficial: payload.isTaxOfficial !== false,
        isRevised: false,
        isDeleted: false,
        hasFeeChild: feeAmount > 0 && tranxType !== "fees",
        hasMirrorChild: Boolean(targetBankData),
        feeChildId: feeAmount > 0 && tranxType !== "fees" ? `${txId}.2` : "",
        mirrorChildId: targetBankData ? `${txId}.3` : "",
        attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
        clientAllocation: effectiveClientAlloc || null,
        duesBatchId: preparedDuesBatchId || "",
        originModule: preparedDuesBatchId ? "dues_tracking" : String(payload.originModule || ""),
        duesItems: duesItems || [],
        clientAllocationApplied: status === "done" && Boolean(effectiveClientAlloc && payload.partnerType === "client" && debit > 0),
        duesSettled: status === "done" && activeDuesToSettle.length > 0 && credit > 0,
        allocatedAmount: 0,
        unallocatedAmount: round2(debit > 0 ? debit : credit),
        settlementRefs: [],
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
        auditTrail: [
          buildAuditEntry({
            action: "created",
            actor,
            summaryAr: `إنشاء حركة بنكية ${txId} (${status})`,
            summaryEn: `Created bank transaction ${txId} (${status})`,
            fieldDiffs: computeBankTxFieldDiffs({}, {
              bankAccountId,
              tranxType,
              status,
              postingDate,
              expectedValueDate,
              valueDate,
              debit,
              credit,
              feeAmount,
              refNumber: String(payload.refNumber || payload.chequeSerial || "").trim(),
            }),
            nowIso,
          }),
        ],
      };

      // ─── WRITE PHASE ───
      seqPlan.commitCounter(tx);

      let appliedClientAlloc = null;
      if (status === "done" && clientPrefetch && clientPreRead) {
        appliedClientAlloc = applyClientAllocationWritesInTx(tx, db, {
          voucherId: txId,
          voucherDate: valueDate || postingDate,
          safeId: bankAccountId,
          safeName: mainDoc.bankAccountNameAr,
          amountInEGP: debit,
          clientId: mainDoc.partnerId,
          clientName: mainDoc.partnerName,
          prefetch: clientPrefetch,
          preRead: clientPreRead,
          actor,
          nowIso,
        });
      }

      if (status === "done" && activeDuesToSettle.length > 0 && credit > 0) {
        applyDuesItemsSettlementInTx({
          tx,
          duesSnaps,
          duesItems: activeDuesToSettle,
          bankTxId: txId,
          bankAccountId,
          bankAccountNameAr: mainDoc.bankAccountNameAr,
          tranxType,
          chequeSerial: mainDoc.chequeSerial,
          refNumber: mainDoc.refNumber,
          valueDate,
          postingDate,
          actorName: actor.effectiveUserName,
          nowIso,
        });
      }

      const postGrossAmt = round2(debit > 0 ? debit : credit);
      const isPreparedSupplierVoucher = Boolean(
        preparedBatchData && preparedBatchData.voucherKind !== "client_collection"
      );
      const inlineAllocated = isPreparedSupplierVoucher
        ? postGrossAmt
        : computeAppliedAllocTotal(
            appliedClientAlloc,
            status === "done" && credit > 0 ? activeDuesToSettle : [],
            postGrossAmt
          );
      if (appliedClientAlloc) {
        mainDoc.clientAllocation = appliedClientAlloc;
      }
      mainDoc.allocatedAmount = inlineAllocated;
      mainDoc.unallocatedAmount = round2(Math.max(0, postGrossAmt - inlineAllocated));
      if (isPreparedSupplierVoucher) {
        mainDoc.settlementRefs = [preparedDuesBatchId];
      }

      tx.set(mainTxRef, mainDoc);

      if (preparedBatchRef && preparedBatchData) {
        tx.set(
          preparedBatchRef,
          {
            executionStatus:
              status === "done"
                ? "completed"
                : status === "draft"
                  ? "draft_in_bank"
                  : "pending_execution",
            linkedBankTxId: txId,
            sourceBankId: bankAccountId,
            paymentMethod: tranxType.startsWith("cheque") ? "cheque" : "transfer",
            sourceLabel: mainDoc.bankAccountNameAr,
            executedValueDate: status === "done" ? valueDate : "",
            executedAt: status === "done" ? nowIso : "",
            executedBy: status === "done" ? actor.effectiveUserName : "",
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      const bankDeltas = new Map();
      const addBankDelta = (bId, delta) => {
        if (!bId || !delta) return;
        bankDeltas.set(bId, round2((bankDeltas.get(bId) || 0) + delta));
      };

      addBankDelta(bankAccountId, computeBankTxClearedEffect(mainDoc));

      if (mainDoc.hasFeeChild) {
        const feeDoc = buildFeeChildDoc({ parentDoc: mainDoc, bankData, feeAmount, nowIso, actor });
        tx.set(db.collection("bank_transactions").doc(feeDoc.id), feeDoc);
        addBankDelta(bankAccountId, computeBankTxClearedEffect(feeDoc));
        const feeJe = buildBankJournalEntryPayload({
          txDoc: feeDoc,
          accountDoc: bankData,
          accountingLinks,
          actorName: actor.effectiveUserName,
          nowIso,
          mode: "cleared",
        });
        if (feeJe) {
          tx.set(db.collection("journal_entries").doc(feeJe.id), feeJe);
        }
      }

      if (targetBankData) {
        const mirrorDoc = buildMirrorChildDoc({ parentDoc: mainDoc, targetBankData, nowIso, actor });
        tx.set(db.collection("bank_transactions").doc(mirrorDoc.id), mirrorDoc);
        addBankDelta(targetBankData.id, computeBankTxClearedEffect(mirrorDoc));
      }

      if (linkedSafeId && safeData && status === "done") {
        const cashTxId = mainDoc.linkedCashTxId;
        const cashAmt = round2(Math.max(debit, credit));
        const isSafeOutflow = debit > 0; // Cash deposited INTO bank => cash leaves safe
        const prevSafeBal = Number(safeData.balances?.EGP?.currentBalance ?? safeData.currentBalance ?? 0) || 0;
        const nextSafeBal = round2(isSafeOutflow ? prevSafeBal - cashAmt : prevSafeBal + cashAmt);
        const bankGlCode = resolveServerBankGlCode(bankData, accountingLinks);
        tx.set(db.collection("cash_transactions").doc(cashTxId), {
          id: cashTxId,
          safeId: linkedSafeId,
          safeNameAr: safeData.nameAr || linkedSafeId,
          type: isSafeOutflow ? "disbursement" : "collection",
          typeAr: isSafeOutflow ? "إيداع نقدي بالبنك" : "سحب نقدي من البنك",
          typeEn: isSafeOutflow ? "Cash Deposit to Bank" : "Cash Withdrawal from Bank",
          direction: isSafeOutflow ? "out" : "in",
          amount: cashAmt,
          amountInEGP: cashAmt,
          currency: bankData.currency || "EGP",
          exchangeRate: 1,
          mainAccount: bankGlCode,
          mainAccountAr: bankData.bankNameAr || bankGlCode,
          subAccountId: bankAccountId,
          subAccountName: bankData.bankNameAr || bankAccountId,
          description: mainDoc.description || `حركة بنكية مرتبطة بالخزينة (${txId})`,
          referenceNumber: mainDoc.refNumber || txId,
          linkedBankTxId: txId,
          bankId: bankAccountId,
          bankAccountId,
          isTaxOfficial: mainDoc.isTaxOfficial,
          status: "posted",
          date: valueDate || postingDate,
          createdBy: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        tx.set(
          safeRef,
          {
            currentBalance: nextSafeBal,
            balance: nextSafeBal,
            "balances.EGP.currentBalance": nextSafeBal,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      const primaryJe = buildBankJournalEntryPayload({
        txDoc: mainDoc,
        accountDoc: bankData,
        targetAccountDoc: targetBankData,
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
        mode: status === "done" ? "cleared" : "notes_transit",
      });
      if (primaryJe) {
        primaryJe.entryDate = effectiveAccountingDate;
        primaryJe.physicalDate = valueDate || postingDate;
        primaryJe.accountingMonth = accountingMonth;
        primaryJe.glRoutingStatus = glRoutingStatus;
        tx.set(db.collection("journal_entries").doc(primaryJe.id), primaryJe);
      }

      if (bankDeltas.has(bankAccountId)) {
        applyBankBalanceMutationInTx(tx, bankRef, bankData, bankDeltas.get(bankAccountId), nowIso);
      }
      if (targetBankData && bankDeltas.has(targetBankData.id)) {
        applyBankBalanceMutationInTx(tx, targetBankRef, targetBankData, bankDeltas.get(targetBankData.id), nowIso);
      }

      writeAuditLogInTx(tx, db, {
        action: "bank_transaction_posted",
        module: "finance",
        collectionName: "bank_transactions",
        docId: txId,
        actor,
        summary: `Bank tx ${txId} (${tranxType}, ${status}): Dr ${debit} / Cr ${credit} / Fee ${feeAmount}`,
        after: mainDoc,
      });

      return { txId, mainDoc };
    });

    return { success: true, ...result };
  }
);

export const financeUpdateBankTransaction = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const txId = String(data.txId || "").trim();
    const patch = data.patch || {};

    if (!txId) {
      throw new HttpsError("invalid-argument", "Transaction ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const [linksSnap, preTxSnap] = await Promise.all([
      db.collection("system_config").doc("accounting_links").get(),
      db.collection("bank_transactions").doc(txId).get(),
    ]);
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
    const preTx = preTxSnap.exists ? preTxSnap.data() : {};
    const targetNextStatus = normalizeBankTxStatus(patch.status ?? preTx.status);
    const targetPartnerType = String(patch.partnerType ?? preTx.partnerType ?? "").trim();
    const effClientAllocation =
      patch.clientAllocation !== undefined ? patch.clientAllocation : preTx.clientAllocation || null;
    const effDuesItems = Array.isArray(patch.duesItems)
      ? patch.duesItems
      : Array.isArray(preTx.duesItems)
        ? preTx.duesItems
        : [];
    const clientPrefetch =
      targetNextStatus === "done" &&
      targetPartnerType === "client" &&
      !preTx.clientAllocationApplied &&
      effClientAllocation
        ? await prefetchClientAllocationContext(db, effClientAllocation)
        : null;

    const updatedResult = await db.runTransaction(async (tx) => {
      // ─── READ PHASE ───
      const txRef = db.collection("bank_transactions").doc(txId);
      const feeRef = db.collection("bank_transactions").doc(`${txId}.2`);
      const mirrorRef = db.collection("bank_transactions").doc(`${txId}.3`);
      const jeClearedRef = db.collection("journal_entries").doc(`JE-BNK-${txId}`);
      const jeTransitRef = db.collection("journal_entries").doc(`JE-BNK-${txId}-TRANSIT`);
      const jeFeeRef = db.collection("journal_entries").doc(`JE-BNK-${txId}.2`);

      const [txSnap, feeSnap, mirrorSnap, jeClearedSnap, jeTransitSnap, jeFeeSnap] = await Promise.all([
        tx.get(txRef),
        tx.get(feeRef),
        tx.get(mirrorRef),
        tx.get(jeClearedRef),
        tx.get(jeTransitRef),
        tx.get(jeFeeRef),
      ]);

      if (!txSnap.exists) {
        throw new HttpsError("not-found", `Bank transaction ${txId} not found.`);
      }
      const existing = { id: txSnap.id, ...txSnap.data() };

      if (existing.linkKind === "own_mirror") {
        throw new HttpsError(
          "failed-precondition",
          `Mirrored row ${txId} cannot be edited directly. Edit parent transaction ${existing.parentTxId}.`
        );
      }
      if (existing.isRevised && !actor.isGeneralAdmin) {
        throw new HttpsError(
          "failed-precondition",
          `Transaction ${txId} is marked Revised and locked. Un-revise it before editing.`
        );
      }

      const nextBankId = String(patch.bankAccountId || existing.bankAccountId).trim();
      const nextOwnId = patch.toOwnAccountId !== undefined ? String(patch.toOwnAccountId || "").trim() : existing.toOwnAccountId || "";
      const prevOwnId = existing.toOwnAccountId || "";
      const nextSafeId = patch.linkedSafeId !== undefined ? String(patch.linkedSafeId || "").trim() : existing.linkedSafeId || "";
      const prevSafeId = existing.linkedSafeId || "";
      const safeIdsToRead = Array.from(new Set([prevSafeId, nextSafeId].filter(Boolean)));
      const cashTxId = existing.linkedCashTxId || (nextSafeId ? `VCH-BNK-${txId}` : "");
      const cashTxRef = cashTxId ? db.collection("cash_transactions").doc(cashTxId) : null;
      const duesBatchRef = existing.duesBatchId ? db.collection("dues_batches").doc(existing.duesBatchId) : null;
      const duesQueueRef = existing.duesBatchId
        ? db.collection("user_actions_queue").doc(`dues_bank_payment_finalize_${txId}`)
        : null;

      const bankIdsToRead = Array.from(
        new Set(
          [
            existing.bankAccountId,
            nextBankId,
            prevOwnId,
            nextOwnId,
            existing.facilityAccountId,
          ].filter(Boolean)
        )
      );
      const [bankSnaps, safeSnaps, cashTxSnap, duesBatchSnap, duesQueueSnap] = await Promise.all([
        Promise.all(bankIdsToRead.map((id) => tx.get(db.collection("corporate_banks").doc(id)))),
        Promise.all(safeIdsToRead.map((id) => tx.get(db.collection("cash_safes").doc(id)))),
        cashTxRef ? tx.get(cashTxRef) : Promise.resolve(null),
        duesBatchRef ? tx.get(duesBatchRef) : Promise.resolve(null),
        duesQueueRef ? tx.get(duesQueueRef) : Promise.resolve(null),
      ]);
      const bankMap = new Map();
      bankSnaps.forEach((s) => {
        if (s.exists) bankMap.set(s.id, { id: s.id, ref: s.ref, ...s.data() });
      });
      const safeMap = new Map();
      safeSnaps.forEach((s) => {
        if (s.exists) safeMap.set(s.id, { id: s.id, ref: s.ref, ...s.data() });
      });

      const nextBankData = bankMap.get(nextBankId);
      if (!nextBankData) {
        throw new HttpsError("not-found", `Bank account ${nextBankId} not found.`);
      }
      const nextOwnData = nextOwnId ? bankMap.get(nextOwnId) : null;
      if (nextOwnId && !nextOwnData) {
        throw new HttpsError("not-found", `Target own account ${nextOwnId} not found.`);
      }

      const nextStatus = normalizeBankTxStatus(patch.status ?? existing.status);
      const nextDebit = round2(Math.max(0, Number(patch.debit ?? existing.debit) || 0));
      const nextCredit = round2(Math.max(0, Number(patch.credit ?? existing.credit) || 0));
      const nextPartnerType = String(patch.partnerType ?? existing.partnerType ?? "").trim();
      const nextClientAlloc =
        patch.clientAllocation !== undefined ? patch.clientAllocation : existing.clientAllocation || null;
      const nextDuesItems = Array.isArray(patch.duesItems)
        ? patch.duesItems
        : Array.isArray(existing.duesItems)
          ? existing.duesItems
          : [];
      const shouldApplyDeferredClientAlloc =
        nextStatus === "done" &&
        !existing.clientAllocationApplied &&
        nextPartnerType === "client" &&
        nextDebit > 0 &&
        Boolean(clientPrefetch && nextClientAlloc);
      const shouldSettleDeferredDues =
        nextStatus === "done" &&
        !existing.duesSettled &&
        nextPartnerType === "supplier" &&
        nextCredit > 0 &&
        nextDuesItems.length > 0;

      const [clientPreRead, deferredDuesSnaps] = await Promise.all([
        shouldApplyDeferredClientAlloc
          ? readClientAllocationSnapsInTx(tx, db, { voucherId: txId, prefetch: clientPrefetch })
          : Promise.resolve(null),
        shouldSettleDeferredDues
          ? Promise.all(
              nextDuesItems.map((it) =>
                tx.get(db.collection("dues_settlements").doc(String(it.id || "").trim()))
              )
            )
          : Promise.resolve([]),
      ]);
      const nextFeeAmount = round2(Math.max(0, Number(patch.feeAmount ?? existing.feeAmount) || 0));
      const nextPostingDate = String(patch.postingDate ?? existing.postingDate ?? nowIso.slice(0, 10)).trim();
      const nextExpectedDate = String(patch.expectedValueDate ?? existing.expectedValueDate ?? nextPostingDate).trim();
      const nextValueDate =
        nextStatus === "done"
          ? String(patch.valueDate || existing.valueDate || nextExpectedDate || nextPostingDate).trim().slice(0, 10)
          : "";

      const nextPartnerId = String(patch.partnerId ?? existing.partnerId ?? "").trim();
      const nextRefNumber = String(patch.refNumber ?? existing.refNumber ?? "").trim();
      const nextChequeSerial = String(patch.chequeSerial ?? existing.chequeSerial ?? "").trim();

      assertValidDoneValueDate(nextStatus, nextValueDate);
      assertValidBankTxDraftLifecycleServer({
        prevStatus: existing.status,
        nextStatus,
        bankAccountId: nextBankId,
        partnerType: nextPartnerType,
        partnerId: nextPartnerId,
        refNumber: nextRefNumber,
        chequeSerial: nextChequeSerial,
      });
      if ((nextDebit <= 0 && nextCredit <= 0) || (nextDebit > 0 && nextCredit > 0)) {
        throw new HttpsError("invalid-argument", "Exactly one of Debit or Credit must be > 0.");
      }

      const prevAllocated = round2(Number(existing.allocatedAmount) || 0);
      const nextGrossAmt = round2(Math.max(nextDebit, nextCredit));
      if (prevAllocated > 0.01) {
        if (nextGrossAmt + 0.01 < prevAllocated) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot reduce amount below ${prevAllocated.toFixed(2)} EGP because this transaction is already allocated in Dues Tracking.`
          );
        }
        if (nextPartnerId !== String(existing.partnerId ?? "").trim()) {
          throw new HttpsError(
            "failed-precondition",
            "Cannot change the assigned partner after receipts/payments are allocated in Dues Tracking. Reverse the settlement first."
          );
        }
        if (existing.status === "done" && nextStatus !== "done") {
          throw new HttpsError(
            "failed-precondition",
            "Cannot move a settled bank transaction out of 'Done' while it has active Dues Tracking allocations."
          );
        }
      }

      const nextCounterCode = String(patch.counterAccountCode ?? existing.counterAccountCode ?? "").trim();
      const nextPhysicalDate = nextValueDate || nextPostingDate;
      const nextAcctMonthRaw = String(patch.accountingMonth ?? existing.accountingMonth ?? "").trim().slice(0, 7);
      const nextAccountingMonth = /^\d{4}-\d{2}$/.test(nextAcctMonthRaw)
        ? nextAcctMonthRaw
        : nextPhysicalDate.slice(0, 7);
      const nextEffectiveAccountingDate = resolveEffectiveAccountingDateServer(
        nextPhysicalDate,
        nextAccountingMonth
      );
      const nextGlRoutingStatus =
        nextCounterCode === SUSPENSE_GL_CODE
          ? "unclassified"
          : String(patch.glRoutingStatus ?? existing.glRoutingStatus ?? (nextCounterCode ? "routed" : "routed"));

      const updatedDoc = {
        ...existing,
        bankAccountId: nextBankId,
        bankGroup: String(patch.bankGroup ?? nextBankData.bankGroup ?? existing.bankGroup ?? "").trim(),
        bankAccountNameAr: nextBankData.bankNameAr || nextBankData.accountLabel || nextBankId,
        bankAccountNameEn: nextBankData.accountLabel || nextBankData.bankNameEn || nextBankId,
        currency: nextBankData.currency || existing.currency || "EGP",
        tranxType: String(patch.tranxType ?? existing.tranxType),
        tranxTypeLabelAr: String(patch.tranxTypeLabelAr ?? existing.tranxTypeLabelAr ?? ""),
        tranxTypeLabelEn: String(patch.tranxTypeLabelEn ?? existing.tranxTypeLabelEn ?? ""),
        postingDate: nextPostingDate,
        documentDate: String(patch.documentDate ?? existing.documentDate ?? existing.chequeDueDate ?? "").trim(),
        chequeDueDate: String(patch.chequeDueDate ?? existing.chequeDueDate ?? "").trim(),
        expectedValueDate: nextExpectedDate,
        valueDate: nextValueDate,
        accountingMonth: nextAccountingMonth,
        effectiveAccountingDate: nextEffectiveAccountingDate,
        glRoutingStatus: nextGlRoutingStatus,
        status: nextStatus,
        debit: nextDebit,
        credit: nextCredit,
        feeAmount: nextFeeAmount,
        feeRuleSource: String(patch.feeRuleSource ?? existing.feeRuleSource ?? "manual"),
        counterpartyBankCode: String(patch.counterpartyBankCode ?? existing.counterpartyBankCode ?? "").trim().toUpperCase(),
        toOwnAccountId: nextOwnId,
        toOwnAccountNameAr: nextOwnData ? (nextOwnData.bankNameAr || nextOwnData.accountLabel || nextOwnId) : "",
        linkedSafeId: nextSafeId,
        linkedSafeNameAr: nextSafeId && safeMap.get(nextSafeId) ? (safeMap.get(nextSafeId).nameAr || nextSafeId) : "",
        linkedCashTxId: nextSafeId ? cashTxId : "",
        refNumber: String(patch.refNumber ?? existing.refNumber ?? "").trim(),
        chequeSerial: String(patch.chequeSerial ?? existing.chequeSerial ?? "").trim(),
        chequeBookId: String(patch.chequeBookId ?? existing.chequeBookId ?? "").trim(),
        payeeDisplayName: String(patch.payeeDisplayName ?? existing.payeeDisplayName ?? existing.partnerName ?? "").trim(),
        isCrossed: patch.isCrossed !== undefined ? Boolean(patch.isCrossed) : existing.isCrossed !== false,
        firstBeneficiaryOnly:
          patch.firstBeneficiaryOnly !== undefined
            ? Boolean(patch.firstBeneficiaryOnly)
            : existing.firstBeneficiaryOnly !== false,
        isUndated: patch.isUndated !== undefined ? Boolean(patch.isUndated) : Boolean(existing.isUndated),
        tafqeetOverride: String(patch.tafqeetOverride ?? existing.tafqeetOverride ?? "").trim(),
        printedAt: String(patch.printedAt ?? existing.printedAt ?? "").trim(),
        printCount: patch.printCount !== undefined ? Number(patch.printCount) || 0 : Number(existing.printCount) || 0,
        description: String(patch.description ?? existing.description ?? "").trim(),
        counterAccountCode: String(patch.counterAccountCode ?? existing.counterAccountCode ?? "").trim(),
        counterAccountNameAr: String(patch.counterAccountNameAr ?? existing.counterAccountNameAr ?? "").trim(),
        partnerType: String(patch.partnerType ?? existing.partnerType ?? "").trim(),
        partnerId: String(patch.partnerId ?? existing.partnerId ?? "").trim(),
        partnerName: String(patch.partnerName ?? existing.partnerName ?? "").trim(),
        costCenterId: String(patch.costCenterId ?? existing.costCenterId ?? "").trim(),
        useNotesTransit: resolveAutoUseNotesTransit({
          tranxType: String(patch.tranxType ?? existing.tranxType ?? ""),
          status: nextStatus,
          toOwnAccountId: nextOwnId,
          linkedSafeId: nextSafeId,
          prevStatus: existing.status,
          prevUseNotesTransit: Boolean(existing.useNotesTransit),
        }),
        isTaxOfficial: patch.isTaxOfficial !== undefined ? Boolean(patch.isTaxOfficial) : existing.isTaxOfficial !== false,
        attachments: Array.isArray(patch.attachments) ? patch.attachments : existing.attachments || [],
        hasFeeChild: nextFeeAmount > 0 && String(patch.tranxType ?? existing.tranxType) !== "fees",
        hasMirrorChild: Boolean(nextOwnData),
        allocatedAmount: prevAllocated,
        unallocatedAmount: round2(Math.max(0, nextGrossAmt - prevAllocated)),
        settlementRefs: Array.isArray(existing.settlementRefs) ? existing.settlementRefs : [],
        clientAllocation: nextClientAlloc,
        duesItems: nextDuesItems,
        clientAllocationApplied: Boolean(existing.clientAllocationApplied || (shouldApplyDeferredClientAlloc && clientPreRead)),
        duesSettled: Boolean(existing.duesSettled || shouldSettleDeferredDues),
        updatedAt: nowIso,
      };

      const fieldDiffs = computeBankTxFieldDiffs(existing, updatedDoc);
      const actionName =
        existing.status !== nextStatus
          ? nextStatus === "done" && !existing.valueDate
            ? "value_date_confirmed"
            : "status_changed"
          : "edited";

      const auditEntry = buildAuditEntry({
        action: actionName,
        actor,
        summaryAr:
          actionName === "value_date_confirmed"
            ? `تأكيد تنفيذ الحركة بتاريخ قيمة فعلي ${nextValueDate}`
            : actionName === "status_changed"
            ? `تغيير حالة الحركة من ${existing.status} إلى ${nextStatus}`
            : `تعديل بيانات الحركة البنكية ${txId}`,
        summaryEn:
          actionName === "value_date_confirmed"
            ? `Confirmed Done with Value Date ${nextValueDate}`
            : actionName === "status_changed"
            ? `Status changed from ${existing.status} to ${nextStatus}`
            : `Updated bank transaction ${txId}`,
        fieldDiffs,
        reason: String(data.reason || "").trim(),
        nowIso,
      });

      updatedDoc.auditTrail = [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry];

      // Balance deltas: subtract old cleared effects, add new cleared effects
      const bankDeltas = new Map();
      const addBankDelta = (bId, delta) => {
        if (!bId || !delta) return;
        bankDeltas.set(bId, round2((bankDeltas.get(bId) || 0) + delta));
      };

      addBankDelta(existing.bankAccountId, -computeBankTxClearedEffect(existing));
      addBankDelta(nextBankId, computeBankTxClearedEffect(updatedDoc));

      const oldFeeDoc = feeSnap.exists ? { id: feeSnap.id, ...feeSnap.data() } : null;
      if (oldFeeDoc) {
        addBankDelta(oldFeeDoc.bankAccountId, -computeBankTxClearedEffect(oldFeeDoc));
      }

      const oldMirrorDoc = mirrorSnap.exists ? { id: mirrorSnap.id, ...mirrorSnap.data() } : null;
      if (oldMirrorDoc) {
        addBankDelta(oldMirrorDoc.bankAccountId, -computeBankTxClearedEffect(oldMirrorDoc));
      }

      // ─── WRITE PHASE ───
      let deferredClientAlloc = null;
      if (shouldApplyDeferredClientAlloc && clientPrefetch && clientPreRead) {
        deferredClientAlloc = applyClientAllocationWritesInTx(tx, db, {
          voucherId: txId,
          voucherDate: nextValueDate || nextPostingDate,
          safeId: nextBankId,
          safeName: updatedDoc.bankAccountNameAr,
          amountInEGP: nextDebit,
          clientId: updatedDoc.partnerId,
          clientName: updatedDoc.partnerName,
          prefetch: clientPrefetch,
          preRead: clientPreRead,
          actor,
          nowIso,
        });
      }

      if (shouldSettleDeferredDues && deferredDuesSnaps.length > 0) {
        applyDuesItemsSettlementInTx({
          tx,
          duesSnaps: deferredDuesSnaps,
          duesItems: nextDuesItems,
          bankTxId: txId,
          bankAccountId: nextBankId,
          bankAccountNameAr: updatedDoc.bankAccountNameAr,
          tranxType: updatedDoc.tranxType,
          chequeSerial: updatedDoc.chequeSerial,
          refNumber: updatedDoc.refNumber,
          valueDate: nextValueDate,
          postingDate: nextPostingDate,
          actorName: actor.effectiveUserName,
          nowIso,
        });
      }

      const deferredAllocSum = computeAppliedAllocTotal(
        deferredClientAlloc,
        shouldSettleDeferredDues ? nextDuesItems : [],
        nextGrossAmt
      );
      if (deferredClientAlloc) {
        updatedDoc.clientAllocation = deferredClientAlloc;
      }
      const nextTotalAllocated = round2(Math.min(nextGrossAmt, prevAllocated + deferredAllocSum));
      updatedDoc.allocatedAmount = nextTotalAllocated;
      updatedDoc.unallocatedAmount = round2(Math.max(0, nextGrossAmt - nextTotalAllocated));

      tx.set(txRef, updatedDoc);

      if (updatedDoc.hasFeeChild) {
        const nextFeeDoc = buildFeeChildDoc({
          parentDoc: updatedDoc,
          bankData: nextBankData,
          feeAmount: nextFeeAmount,
          nowIso,
          actor,
        });
        tx.set(feeRef, nextFeeDoc);
        addBankDelta(nextBankId, computeBankTxClearedEffect(nextFeeDoc));
        const feeJe = buildBankJournalEntryPayload({
          txDoc: nextFeeDoc,
          accountDoc: nextBankData,
          accountingLinks,
          actorName: actor.effectiveUserName,
          nowIso,
          mode: "cleared",
        });
        if (feeJe) {
          tx.set(jeFeeRef, feeJe);
        } else if (jeFeeSnap.exists) {
          tx.set(jeFeeRef, { status: "reversed", isReversed: true, updatedAt: nowIso }, { merge: true });
        }
      } else {
        if (feeSnap.exists) {
          tx.set(feeRef, { status: "cancelled", isDeleted: true, updatedAt: nowIso }, { merge: true });
        }
        if (jeFeeSnap.exists) {
          tx.set(jeFeeRef, { status: "reversed", isReversed: true, updatedAt: nowIso }, { merge: true });
        }
      }

      const isFacilityInstallment =
        updatedDoc.tranxType === "installment" && Boolean(updatedDoc.facilityAccountId);
      const facilityPrincipalAmt = round2(
        Math.max(0, Number(updatedDoc.facilityPrincipalAmount) || 0)
      );
      const shouldWriteMirror =
        Boolean(nextOwnData) && (!isFacilityInstallment || facilityPrincipalAmt > 0);

      if (shouldWriteMirror) {
        const nextMirrorDoc = buildMirrorChildDoc({
          parentDoc: updatedDoc,
          targetBankData: nextOwnData,
          nowIso,
          actor,
        });
        tx.set(mirrorRef, nextMirrorDoc);
        addBankDelta(nextOwnData.id, computeBankTxClearedEffect(nextMirrorDoc));
      } else if (mirrorSnap.exists) {
        tx.set(mirrorRef, { status: "cancelled", isDeleted: true, updatedAt: nowIso }, { merge: true });
      }

      if (
        isFacilityInstallment &&
        updatedDoc.facilityAccountId !== nextBankId &&
        (!nextOwnData || nextOwnData.id !== updatedDoc.facilityAccountId) &&
        facilityPrincipalAmt > 0
      ) {
        const wasDone = existing.status === "done";
        const nowDone = updatedDoc.status === "done";
        const prevPrincipal = round2(Math.max(0, Number(existing.facilityPrincipalAmount) || 0));
        if (!wasDone && nowDone) {
          addBankDelta(updatedDoc.facilityAccountId, facilityPrincipalAmt);
        } else if (wasDone && !nowDone) {
          addBankDelta(updatedDoc.facilityAccountId, -prevPrincipal);
        } else if (wasDone && nowDone && prevPrincipal !== facilityPrincipalAmt) {
          addBankDelta(updatedDoc.facilityAccountId, round2(facilityPrincipalAmt - prevPrincipal));
        }
      }

      // Sync Cleared & Transit JEs
      const nextClearedJe = buildBankJournalEntryPayload({
        txDoc: updatedDoc,
        accountDoc: nextBankData,
        targetAccountDoc: nextOwnData || (updatedDoc.facilityAccountId ? bankMap.get(updatedDoc.facilityAccountId) : null),
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
        mode: "cleared",
      });
      if (nextClearedJe) {
        nextClearedJe.entryDate = nextEffectiveAccountingDate;
        nextClearedJe.physicalDate = nextPhysicalDate;
        nextClearedJe.accountingMonth = nextAccountingMonth;
        nextClearedJe.glRoutingStatus = nextGlRoutingStatus;
        tx.set(jeClearedRef, nextClearedJe);
      } else if (jeClearedSnap.exists) {
        tx.set(jeClearedRef, { status: "reversed", isReversed: true, updatedAt: nowIso }, { merge: true });
      }

      const nextTransitJe = buildBankJournalEntryPayload({
        txDoc: updatedDoc,
        accountDoc: nextBankData,
        targetAccountDoc: nextOwnData,
        accountingLinks,
        actorName: actor.effectiveUserName,
        nowIso,
        mode: "notes_transit",
      });
      if (nextTransitJe) {
        nextTransitJe.entryDate = nextEffectiveAccountingDate;
        nextTransitJe.physicalDate = nextPhysicalDate;
        nextTransitJe.accountingMonth = nextAccountingMonth;
        nextTransitJe.glRoutingStatus = nextGlRoutingStatus;
        tx.set(jeTransitRef, nextTransitJe);
      } else if (jeTransitSnap.exists && updatedDoc.status !== "done") {
        tx.set(jeTransitRef, { status: "reversed", isReversed: true, updatedAt: nowIso }, { merge: true });
      }

      for (const [bId, delta] of bankDeltas.entries()) {
        const bObj = bankMap.get(bId);
        if (bObj && delta !== 0) {
          applyBankBalanceMutationInTx(tx, bObj.ref, bObj, delta, nowIso);
        }
      }

      // Sync Cash Safe voucher if linkedSafeId changed or status crossed 'done'
      const safeDeltas = new Map();
      const addSafeDelta = (sId, delta) => {
        if (!sId || !delta) return;
        safeDeltas.set(sId, round2((safeDeltas.get(sId) || 0) + delta));
      };
      if (cashTxSnap?.exists && cashTxSnap.data()?.status === "posted") {
        const prevCash = cashTxSnap.data();
        const prevCashAmt = Number(prevCash.amount) || 0;
        addSafeDelta(prevCash.safeId, prevCash.direction === "out" ? prevCashAmt : -prevCashAmt);
      }
      if (nextSafeId && safeMap.get(nextSafeId) && nextStatus === "done") {
        const nextSafeData = safeMap.get(nextSafeId);
        const cashAmt = round2(Math.max(nextDebit, nextCredit));
        const isSafeOutflow = nextDebit > 0;
        const bankGlCode = resolveServerBankGlCode(nextBankData, accountingLinks);
        addSafeDelta(nextSafeId, isSafeOutflow ? -cashAmt : cashAmt);
        tx.set(cashTxRef, {
          id: cashTxId,
          safeId: nextSafeId,
          safeNameAr: nextSafeData.nameAr || nextSafeId,
          type: isSafeOutflow ? "disbursement" : "collection",
          typeAr: isSafeOutflow ? "إيداع نقدي بالبنك" : "سحب نقدي من البنك",
          typeEn: isSafeOutflow ? "Cash Deposit to Bank" : "Cash Withdrawal from Bank",
          direction: isSafeOutflow ? "out" : "in",
          amount: cashAmt,
          amountInEGP: cashAmt,
          currency: nextBankData.currency || "EGP",
          exchangeRate: 1,
          mainAccount: bankGlCode,
          mainAccountAr: nextBankData.bankNameAr || bankGlCode,
          subAccountId: nextBankId,
          subAccountName: nextBankData.bankNameAr || nextBankId,
          description: updatedDoc.description || `حركة بنكية مرتبطة بالخزينة (${txId})`,
          referenceNumber: updatedDoc.refNumber || txId,
          linkedBankTxId: txId,
          bankId: nextBankId,
          bankAccountId: nextBankId,
          isTaxOfficial: updatedDoc.isTaxOfficial,
          status: "posted",
          date: nextValueDate || nextPostingDate,
          createdBy: existing.createdBy || actor.effectiveUserName,
          createdAt: existing.createdAt || nowIso,
          updatedAt: nowIso,
        });
      } else if (cashTxSnap?.exists && cashTxSnap.data()?.status === "posted") {
        tx.update(cashTxRef, { status: "reversed", updatedAt: nowIso });
      }
      for (const [sId, delta] of safeDeltas.entries()) {
        const sObj = safeMap.get(sId);
        if (sObj && delta !== 0) {
          const prevBal = Number(sObj.balances?.EGP?.currentBalance ?? sObj.currentBalance ?? 0) || 0;
          const nextBal = round2(prevBal + delta);
          tx.set(
            sObj.ref,
            {
              currentBalance: nextBal,
              balance: nextBal,
              "balances.EGP.currentBalance": nextBal,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      if (existing.duesBatchId && duesBatchSnap?.exists) {
        if (nextStatus === "done" && existing.status !== "done") {
          tx.set(
            duesBatchRef,
            {
              executionStatus: "completed",
              executedValueDate: nextValueDate,
              executedAt: nowIso,
              executedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
          if (duesQueueSnap?.exists) {
            tx.set(
              duesQueueRef,
              {
                status: "resolved",
                resolvedAt: nowIso,
                resolvedBy: actor.effectiveUserName,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        } else if (existing.status === "done" && nextStatus !== "done") {
          tx.set(
            duesBatchRef,
            {
              executionStatus: "pending_execution",
              executedValueDate: "",
              updatedAt: nowIso,
            },
            { merge: true }
          );
          if (duesQueueSnap?.exists) {
            tx.set(
              duesQueueRef,
              {
                status: "pending",
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        } else if (
          existing.status === "draft" &&
          (nextStatus === "not_yet" || nextStatus === "expected")
        ) {
          tx.set(
            duesBatchRef,
            {
              executionStatus: "pending_execution",
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: `bank_transaction_${actionName}`,
        module: "finance",
        collectionName: "bank_transactions",
        docId: txId,
        actor,
        summary: auditEntry.summaryEn,
        before: existing,
        after: updatedDoc,
      });

      return updatedDoc;
    });

    return { success: true, txId, updatedDoc: updatedResult };
  }
);

export const financeToggleBankTxRevised = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const txId = String(data.txId || "").trim();

    if (!txId) {
      throw new HttpsError("invalid-argument", "Transaction ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const nextRevised = await db.runTransaction(async (tx) => {
      const txRef = db.collection("bank_transactions").doc(txId);
      const snap = await tx.get(txRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Bank transaction ${txId} not found.`);
      }
      const existing = { id: snap.id, ...snap.data() };
      const targetVal = data.isRevised !== undefined ? Boolean(data.isRevised) : !Boolean(existing.isRevised);
      const diffs = computeBankTxFieldDiffs(existing, { ...existing, isRevised: targetVal });
      const auditEntry = buildAuditEntry({
        action: "revised_toggled",
        actor,
        summaryAr: targetVal ? "اعتماد مراجعة الحركة وقفل التعديل السريع" : "إلغاء اعتماد المراجعة وفتح التعديل",
        summaryEn: targetVal ? "Marked Revised (edit-locked)" : "Unmarked Revised (unlocked)",
        fieldDiffs: diffs,
        nowIso,
      });

      tx.update(txRef, {
        isRevised: targetVal,
        revisedBy: targetVal ? actor.effectiveUserName : "",
        revisedAt: targetVal ? nowIso : "",
        updatedAt: nowIso,
        auditTrail: [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry],
      });

      writeAuditLogInTx(tx, db, {
        action: "bank_transaction_revised_toggled",
        module: "finance",
        collectionName: "bank_transactions",
        docId: txId,
        actor,
        summary: auditEntry.summaryEn,
        before: { isRevised: Boolean(existing.isRevised) },
        after: { isRevised: targetVal },
      });

      return targetVal;
    });

    return { success: true, txId, isRevised: nextRevised };
  }
);

export const financeReverseBankTransaction = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const txId = String(data.txId || "").trim();
    const reason = String(data.reason || "").trim();
    const targetStatus = data.targetStatus === "rejected" ? "rejected" : "cancelled";

    if (!txId) {
      throw new HttpsError("invalid-argument", "Transaction ID is required.");
    }
    if (!reason) {
      throw new HttpsError("invalid-argument", "A written reason is required to cancel or reverse a bank transaction.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const mainSnap = await db.collection("bank_transactions").doc(txId).get();
    if (!mainSnap.exists) {
      throw new HttpsError("not-found", `Bank transaction ${txId} not found.`);
    }
    const mainPreview = mainSnap.data() || {};
    const hasExternalM2mRefs =
      Array.isArray(mainPreview.settlementRefs) &&
      mainPreview.settlementRefs.some((r) => r && typeof r === "object" && (r.settlementId || r.supplierAllocId));
    if ((hasExternalM2mRefs || mainPreview.duesSettled) && (Number(mainPreview.allocatedAmount) || 0) > 0.01) {
      throw new HttpsError(
        "failed-precondition",
        `Transaction ${txId} has ${(Number(mainPreview.allocatedAmount) || 0).toFixed(2)} EGP allocated in Dues Tracking. Reverse its settlement(s) first.`
      );
    }
    const clientRevPrefetch =
      mainPreview.clientAllocation && mainPreview.clientAllocationApplied
        ? await prefetchClientReversalContext(db, txId, {
            clientAllocation: mainPreview.clientAllocation,
            amountInEGP: mainPreview.debit,
          })
        : null;

    await db.runTransaction(async (tx) => {
      // ─── READ PHASE ───
      const txRef = db.collection("bank_transactions").doc(txId);
      const feeRef = db.collection("bank_transactions").doc(`${txId}.2`);
      const mirrorRef = db.collection("bank_transactions").doc(`${txId}.3`);
      const jeClearedRef = db.collection("journal_entries").doc(`JE-BNK-${txId}`);
      const jeFeeRef = db.collection("journal_entries").doc(`JE-BNK-${txId}.2`);
      const jeTransitRef = db.collection("journal_entries").doc(`JE-BNK-${txId}-TRANSIT`);

      const [txSnap, feeSnap, mirrorSnap, jeClearedSnap, jeFeeSnap, jeTransitSnap] = await Promise.all([
        tx.get(txRef),
        tx.get(feeRef),
        tx.get(mirrorRef),
        tx.get(jeClearedRef),
        tx.get(jeFeeRef),
        tx.get(jeTransitRef),
      ]);

      const existing = { id: txSnap.id, ...txSnap.data() };
      const bankIds = Array.from(
        new Set([existing.bankAccountId, existing.toOwnAccountId].filter(Boolean))
      );
      const bankSnaps = await Promise.all(
        bankIds.map((id) => tx.get(db.collection("corporate_banks").doc(id)))
      );
      const bankMap = new Map();
      bankSnaps.forEach((s) => {
        if (s.exists) bankMap.set(s.id, { id: s.id, ref: s.ref, ...s.data() });
      });

      const safeRef = existing.linkedSafeId ? db.collection("cash_safes").doc(existing.linkedSafeId) : null;
      const cashTxRef = existing.linkedCashTxId ? db.collection("cash_transactions").doc(existing.linkedCashTxId) : null;
      const duesBatchRef = existing.duesBatchId ? db.collection("dues_batches").doc(existing.duesBatchId) : null;
      const duesQueueRef = existing.duesBatchId
        ? db.collection("user_actions_queue").doc(`dues_bank_payment_finalize_${txId}`)
        : null;
      const [safeSnap, cashTxSnap, clientRevPreRead, duesBatchSnap, duesQueueSnap] = await Promise.all([
        safeRef ? tx.get(safeRef) : Promise.resolve(null),
        cashTxRef ? tx.get(cashTxRef) : Promise.resolve(null),
        clientRevPrefetch ? readClientReversalSnapsInTx(tx, db, clientRevPrefetch) : Promise.resolve(null),
        duesBatchRef ? tx.get(duesBatchRef) : Promise.resolve(null),
        duesQueueRef ? tx.get(duesQueueRef) : Promise.resolve(null),
      ]);
      const duesTrancheIds = duesBatchSnap?.exists
        ? Array.from(
            new Set(
              (duesBatchSnap.data()?.allocatedItems || [])
                .map((it) => it?.trancheId)
                .filter(Boolean)
            )
          )
        : [];
      const duesSnaps = duesTrancheIds.length
        ? await Promise.all(duesTrancheIds.map((id) => tx.get(db.collection("dues_settlements").doc(id))))
        : [];

      // ─── WRITE PHASE ───
      const bankDeltas = new Map();
      const addBankDelta = (bId, delta) => {
        if (!bId || !delta) return;
        bankDeltas.set(bId, round2((bankDeltas.get(bId) || 0) + delta));
      };

      addBankDelta(existing.bankAccountId, -computeBankTxClearedEffect(existing));
      if (feeSnap.exists) {
        const feeData = { id: feeSnap.id, ...feeSnap.data() };
        addBankDelta(feeData.bankAccountId, -computeBankTxClearedEffect(feeData));
        tx.update(feeRef, {
          status: targetStatus,
          valueDate: "",
          reversalReason: reason,
          updatedAt: nowIso,
        });
      }
      if (mirrorSnap.exists) {
        const mirrorData = { id: mirrorSnap.id, ...mirrorSnap.data() };
        addBankDelta(mirrorData.bankAccountId, -computeBankTxClearedEffect(mirrorData));
        tx.update(mirrorRef, {
          status: targetStatus,
          valueDate: "",
          reversalReason: reason,
          updatedAt: nowIso,
        });
      }

      const diffs = computeBankTxFieldDiffs(existing, {
        ...existing,
        status: targetStatus,
        valueDate: "",
      });
      const auditEntry = buildAuditEntry({
        action: "reversed",
        actor,
        summaryAr: `إلغاء / عكس الحركة البنكية (${targetStatus}) — السبب: ${reason}`,
        summaryEn: `Reversed/Cancelled bank transaction (${targetStatus}): ${reason}`,
        fieldDiffs: diffs,
        reason,
        nowIso,
      });

      tx.update(txRef, {
        status: targetStatus,
        valueDate: "",
        reversalReason: reason,
        reversedBy: actor.effectiveUserName,
        reversedAt: nowIso,
        updatedAt: nowIso,
        auditTrail: [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry],
      });

      const reverseJeIfPosted = (snap, ref) => {
        if (!snap?.exists) return;
        const je = { id: snap.id, ...snap.data() };
        if (je.status === "reversed" || je.isReversed) return;
        const revPayload = buildServerReversalJournalEntry(je, reason, actor.effectiveUserName);
        tx.update(ref, {
          status: "reversed",
          isReversed: true,
          reversalReason: reason,
          reversedBy: actor.effectiveUserName,
          reversedAt: nowIso,
          updatedAt: nowIso,
        });
        if (revPayload) {
          tx.set(db.collection("journal_entries").doc(revPayload.id), revPayload);
        }
      };

      reverseJeIfPosted(jeClearedSnap, jeClearedRef);
      reverseJeIfPosted(jeFeeSnap, jeFeeRef);
      reverseJeIfPosted(jeTransitSnap, jeTransitRef);

      if (cashTxSnap?.exists && safeSnap?.exists) {
        const cData = cashTxSnap.data() || {};
        if (cData.status === "posted") {
          const sData = safeSnap.data() || {};
          const amt = Number(cData.amount) || 0;
          const prevBal = Number(sData.balances?.EGP?.currentBalance ?? sData.currentBalance ?? 0) || 0;
          const nextBal = round2(cData.direction === "out" ? prevBal + amt : prevBal - amt);
          tx.update(cashTxRef, {
            status: "reversed",
            reversalReason: reason,
            reversedBy: actor.effectiveUserName,
            reversedAt: nowIso,
            updatedAt: nowIso,
          });
          tx.set(
            safeRef,
            {
              currentBalance: nextBal,
              balance: nextBal,
              "balances.EGP.currentBalance": nextBal,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      if (clientRevPrefetch && clientRevPreRead) {
        applyClientReversalWritesInTx(tx, db, {
          voucherId: txId,
          voucherData: {
            clientAllocation: existing.clientAllocation,
            amountInEGP: existing.debit,
          },
          prefetch: clientRevPrefetch,
          preRead: clientRevPreRead,
          actor,
          reason,
          nowIso,
        });
      }

      for (const [bId, delta] of bankDeltas.entries()) {
        const bObj = bankMap.get(bId);
        if (bObj && delta !== 0) {
          applyBankBalanceMutationInTx(tx, bObj.ref, bObj, delta, nowIso);
        }
      }

      if (existing.duesBatchId && duesBatchSnap?.exists) {
        restoreDuesBatchTranchesInTx(tx, db, {
          batchSnap: duesBatchSnap,
          duesSnaps,
          targetStatus,
          reason,
          actor,
          nowIso,
        });
        if (duesQueueSnap?.exists) {
          tx.set(
            duesQueueRef,
            {
              status: "resolved",
              resolutionOutcome: targetStatus,
              resolvedAt: nowIso,
              resolvedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: "bank_transaction_reversed",
        module: "finance",
        collectionName: "bank_transactions",
        docId: txId,
        actor,
        summary: `Reversed bank tx ${txId} (${targetStatus}): ${reason}`,
        before: existing,
        after: { ...existing, status: targetStatus, reversalReason: reason },
      });
    });

    return { success: true, txId, status: targetStatus };
  }
);

export const financeRecordChequePrint = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const txId = String(data.txId || "").trim();
    if (!txId) {
      throw new HttpsError("invalid-argument", "Transaction ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const txRef = db.collection("bank_transactions").doc(txId);

    const res = await db.runTransaction(async (tx) => {
      const snap = await tx.get(txRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Bank transaction ${txId} not found.`);
      }
      const existing = snap.data() || {};
      const nextCount = (Number(existing.printCount) || 0) + 1;
      const patch = {
        printedAt: nowIso,
        printCount: nextCount,
        lastPrintedBy: actor.effectiveUserName,
        updatedAt: nowIso,
      };
      if (data.isCrossed !== undefined) patch.isCrossed = Boolean(data.isCrossed);
      if (data.firstBeneficiaryOnly !== undefined) patch.firstBeneficiaryOnly = Boolean(data.firstBeneficiaryOnly);
      if (data.isUndated !== undefined) patch.isUndated = Boolean(data.isUndated);
      if (data.payeeDisplayName !== undefined) patch.payeeDisplayName = String(data.payeeDisplayName || "").trim();
      if (data.tafqeetOverride !== undefined) patch.tafqeetOverride = String(data.tafqeetOverride || "").trim();

      tx.set(txRef, patch, { merge: true });
      return { printCount: nextCount, printedAt: nowIso };
    });

    return { success: true, txId, ...res };
  }
);

export const financeAttachChequeCopy = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const ALLOWED_COLLECTIONS = new Set(["bank_transactions", "cash_transactions", "dues_batches"]);
    const rawCollection = String(data.targetCollection || "bank_transactions").trim();
    const targetCollection = ALLOWED_COLLECTIONS.has(rawCollection) ? rawCollection : "";
    const targetDocId = String(data.targetDocId || data.txId || "").trim();
    const ALLOWED_MEDIA_KINDS = new Set([
      "cheque_copy",
      "recipient_id",
      "recipient_id_front",
      "recipient_id_back",
    ]);
    const rawMediaKind = String(data.mediaKind || "cheque_copy").trim();
    const mediaKind = ALLOWED_MEDIA_KINDS.has(rawMediaKind) ? rawMediaKind : "cheque_copy";
    const att = data.attachment || {};

    if (!targetCollection) {
      throw new HttpsError("invalid-argument", "Invalid targetCollection.");
    }
    if (!targetDocId) {
      throw new HttpsError("invalid-argument", "Transaction/Voucher ID is required.");
    }
    const dataUrl = String(att.dataUrl || "");
    if (!dataUrl || !dataUrl.startsWith("data:")) {
      throw new HttpsError("invalid-argument", "Valid file dataUrl is required.");
    }
    if (dataUrl.length > 2_200_000) {
      throw new HttpsError("invalid-argument", "Attachment file exceeds 2.2 MB encoded limit.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const txRef = db.collection(targetCollection).doc(targetDocId);
    const isRecipientId = mediaKind.startsWith("recipient_id");
    const isRecipientBack = mediaKind === "recipient_id_back";
    const idPrefix = isRecipientBack ? "RECIDB" : isRecipientId ? "RECIDF" : "CHQCPY";

    const newAtt = {
      id: `${idPrefix}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      name: String(
        att.name ||
          (isRecipientBack
            ? "recipient-id-back"
            : isRecipientId
            ? "recipient-id-front"
            : "cheque-copy")
      ).slice(0, 140),
      mimeType: String(att.mimeType || "application/octet-stream"),
      dataUrl,
      size: Number(att.size) || dataUrl.length,
      kind: mediaKind,
      uploadedAt: nowIso,
      uploadedBy: actor.effectiveUserName,
    };

    const res = await db.runTransaction(async (tx) => {
      const snap = await tx.get(txRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Record ${targetCollection}/${targetDocId} not found.`);
      }
      const existing = snap.data() || {};
      const prevAtts = Array.isArray(existing.attachments) ? existing.attachments : [];
      const nextAtts = [...prevAtts, newAtt];
      const auditEntry = buildAuditEntry({
        action: isRecipientId ? "recipient_id_attached" : "cheque_copy_attached",
        actor,
        summaryAr: isRecipientBack
          ? `إرفاق صورة ظهر بطاقة المستلم (${newAtt.name})`
          : isRecipientId
          ? `إرفاق صورة وجه بطاقة المستلم (${newAtt.name})`
          : `إرفاق صورة الشيك المطبوع/الموقع (${newAtt.name})`,
        summaryEn: isRecipientBack
          ? `Attached recipient ID back photo (${newAtt.name})`
          : isRecipientId
          ? `Attached recipient ID front photo (${newAtt.name})`
          : `Attached signed cheque copy (${newAtt.name})`,
        nowIso,
      });
      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];

      tx.set(
        txRef,
        {
          attachments: nextAtts,
          ...(isRecipientId ? { hasRecipientIdCopy: true } : { hasSignedChequeCopy: true }),
          updatedAt: nowIso,
          auditTrail: [...prevAudit, auditEntry],
        },
        { merge: true }
      );
      return { attachmentsCount: nextAtts.length, attachmentId: newAtt.id };
    });

    return {
      success: true,
      txId: targetDocId,
      targetCollection,
      mediaKind,
      attachment: newAtt,
      ...res,
    };
  }
);

function sanitizeArchivedHtmlServer(rawHtml = "") {
  let html = String(rawHtml || "");
  html = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  html = html.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
  html = html.replace(/<(object|embed|meta|link)\b[^>]*>/gi, "");
  html = html.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  html = html.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=$2#$2");
  return html;
}

export const financeArchivePrintedVoucher = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const ALLOWED_COLLECTIONS = new Set(["bank_transactions", "cash_transactions", "dues_batches"]);
    const rawCollection = String(data.targetCollection || "").trim();
    const targetCollection = ALLOWED_COLLECTIONS.has(rawCollection) ? rawCollection : "";
    const targetDocId = String(data.targetDocId || data.txId || "").trim();

    if (!targetCollection) {
      throw new HttpsError("invalid-argument", "Invalid targetCollection.");
    }
    if (!targetDocId) {
      throw new HttpsError("invalid-argument", "targetDocId is required.");
    }

    const cleanHtml = sanitizeArchivedHtmlServer(data.htmlTemplate || "");
    if (!cleanHtml || cleanHtml.length < 30) {
      throw new HttpsError("invalid-argument", "Valid printed voucher HTML snapshot is required.");
    }
    if (cleanHtml.length > 600_000) {
      throw new HttpsError("invalid-argument", "Printed snapshot exceeds 600 KB safety limit.");
    }

    const slipType = data.slipType === "cash_voucher" ? "cash_voucher" : "supplier_payment";
    const language = data.language === "en" ? "en" : "ar";
    const splitRatio = data.splitRatio === "2:1" ? "2:1" : "1:1";
    const inputRefs = data.mediaRefs && typeof data.mediaRefs === "object" ? data.mediaRefs : {};
    const fallbackMedia = data.fallbackMedia && typeof data.fallbackMedia === "object" ? data.fallbackMedia : {};

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const docRef = db.collection(targetCollection).doc(targetDocId);

    const res = await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Record ${targetCollection}/${targetDocId} not found.`);
      }
      const existing = snap.data() || {};
      const prevAtts = Array.isArray(existing.attachments) ? [...existing.attachments] : [];

      const slotSpecs = [
        { key: "cheque", kind: "cheque_copy", idPrefix: "CHQCPY", name: "cheque-copy.jpg" },
        { key: "idFront", kind: "recipient_id_front", idPrefix: "RECIDF", name: "recipient-id-front.jpg" },
        { key: "idBack", kind: "recipient_id_back", idPrefix: "RECIDB", name: "recipient-id-back.jpg" },
      ];

      const resolvedMediaRefs = {};
      const safeFallbacks = {};

      for (const spec of slotSpecs) {
        const refId = String(inputRefs[spec.key] || "").trim();
        if (refId && prevAtts.some((a) => a && a.id === refId)) {
          resolvedMediaRefs[spec.key] = refId;
          continue;
        }
        const fbDataUrl = String(fallbackMedia[spec.key] || "").trim();
        if (fbDataUrl && fbDataUrl.startsWith("data:image/")) {
          const existingMatch = prevAtts.find(
            (a) => a && String(a.dataUrl || a.url || "").trim() === fbDataUrl
          );
          if (existingMatch?.id) {
            resolvedMediaRefs[spec.key] = existingMatch.id;
          } else if (fbDataUrl.length <= 1_800_000) {
            const standaloneAtt = {
              id: `${spec.idPrefix}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
              name: spec.name,
              mimeType: fbDataUrl.slice(5, fbDataUrl.indexOf(";")) || "image/jpeg",
              dataUrl: fbDataUrl,
              size: fbDataUrl.length,
              kind: spec.kind,
              uploadedAt: nowIso,
              uploadedBy: actor.effectiveUserName,
            };
            prevAtts.push(standaloneAtt);
            resolvedMediaRefs[spec.key] = standaloneAtt.id;
          } else {
            safeFallbacks[spec.key] = fbDataUrl;
          }
        }
      }

      const prevPrintedCount = Math.max(
        Number(existing.printedReceiptCount) || 0,
        prevAtts.filter((a) => a && a.kind === "printed_receipt").length
      );
      const nextVersion = prevPrintedCount + 1;

      const printedEntry = {
        id: `PRN-V${nextVersion}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        name: `${targetDocId}-Printed-v${nextVersion} (${language.toUpperCase()})`,
        kind: "printed_receipt",
        mimeType: "application/vnd.tawoos-printed-receipt+html",
        previewOnly: true,
        version: nextVersion,
        slipType,
        language,
        splitRatio,
        htmlTemplate: cleanHtml,
        mediaRefs: resolvedMediaRefs,
        ...(Object.keys(safeFallbacks).length > 0 ? { fallbackMedia: safeFallbacks } : {}),
        hasChequeImage: Boolean(resolvedMediaRefs.cheque || safeFallbacks.cheque),
        hasIdFrontImage: Boolean(resolvedMediaRefs.idFront || safeFallbacks.idFront),
        hasIdBackImage: Boolean(resolvedMediaRefs.idBack || safeFallbacks.idBack),
        size: cleanHtml.length,
        printedAt: nowIso,
        printedBy: actor.effectiveUserName,
        uploadedAt: nowIso,
        uploadedBy: actor.effectiveUserName,
      };

      const nextAtts = [...prevAtts, printedEntry];
      const auditEntry = buildAuditEntry({
        action: "printed_receipt_archived",
        actor,
        summaryAr: `طباعة وحفظ نسخة السند رقم v${nextVersion} (${language.toUpperCase()}) للمعاينة فقط`,
        summaryEn: `Printed & archived receipt copy v${nextVersion} (${language.toUpperCase()}) for preview only`,
        nowIso,
      });
      const prevAudit = Array.isArray(existing.auditTrail) ? existing.auditTrail : [];

      tx.set(
        docRef,
        {
          attachments: nextAtts,
          printedReceiptCount: nextVersion,
          lastPrintedAt: nowIso,
          lastPrintedBy: actor.effectiveUserName,
          ...(resolvedMediaRefs.cheque ? { hasSignedChequeCopy: true } : {}),
          ...(resolvedMediaRefs.idFront || resolvedMediaRefs.idBack ? { hasRecipientIdCopy: true } : {}),
          updatedAt: nowIso,
          auditTrail: [...prevAudit, auditEntry],
        },
        { merge: true }
      );

      return { version: nextVersion, attachment: printedEntry, attachmentsCount: nextAtts.length };
    });

    return {
      success: true,
      targetCollection,
      targetDocId,
      ...res,
    };
  }
);

export const financeSignOffBankStatement = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const statementId = String(data.statementId || "").trim();
    const erpClearedBalance = round2(Number(data.erpClearedBalance) || 0);

    if (!statementId) {
      throw new HttpsError("invalid-argument", "statementId is required.");
    }

    const db = getFirestore();
    await assertFinanceOrBankPermission(caller, db, [
      "canSignOffBankStatements",
      "canUploadBankStatements",
      "canConfigureBanks",
    ]);
    const nowIso = new Date().toISOString();
    const stmtRef = db.collection("bank_statements").doc(statementId);
    const stmtSnap = await stmtRef.get();
    if (!stmtSnap.exists) {
      throw new HttpsError("not-found", `Bank statement ${statementId} not found.`);
    }

    const stmt = stmtSnap.data() || {};
    const closingBal = round2(Number(stmt.statementClosingBalance ?? stmt.closingBalance ?? 0) || 0);
    const variance = round2(closingBal - erpClearedBalance);
    if (Math.abs(variance) >= 0.01) {
      throw new HttpsError(
        "failed-precondition",
        `Cannot sign off statement while variance is ${variance.toFixed(2)}. Variance must be 0.00.`
      );
    }

    const periodStart = String(stmt.periodStart || "").slice(0, 10);
    const periodEnd = String(stmt.periodEnd || "").slice(0, 10);
    const bankAccountId = String(stmt.bankAccountId || "").trim();

    const txSnap = await db
      .collection("bank_transactions")
      .where("bankAccountId", "==", bankAccountId)
      .where("status", "==", "done")
      .get();

    const inPeriodRefs = [];
    txSnap.forEach((docSnap) => {
      const txDoc = docSnap.data() || {};
      if (txDoc.isDeleted || txDoc.isRevised) return;
      const effDate = String(txDoc.valueDate || txDoc.postingDate || txDoc.expectedValueDate || "").slice(0, 10);
      if (periodStart && effDate < periodStart) return;
      if (periodEnd && effDate > periodEnd) return;
      inPeriodRefs.push({ ref: docSnap.ref, prev: txDoc });
    });

    const batch = db.batch();
    batch.set(
      stmtRef,
      {
        reconciliationStatus: "reconciled_locked",
        reconciledAt: nowIso,
        reconciledBy: actor.effectiveUserName,
        reconciledByUserId: actor.effectiveUserId,
        reconciledErpBalance: erpClearedBalance,
        lockedTxCount: inPeriodRefs.length,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    inPeriodRefs.slice(0, 450).forEach(({ ref, prev }) => {
      const prevAudit = Array.isArray(prev.auditTrail) ? prev.auditTrail : [];
      const auditEntry = buildAuditEntry({
        action: "reconciliation_signoff_locked",
        actor,
        summaryAr: `اعتماد وإغلاق مطابقة كشف الحساب (${periodStart} → ${periodEnd})`,
        summaryEn: `Locked via statement reconciliation sign-off (${periodStart} → ${periodEnd})`,
        nowIso,
      });
      batch.set(
        ref,
        {
          isRevised: true,
          revisedAt: nowIso,
          revisedBy: actor.effectiveUserName,
          reconciledStatementId: statementId,
          updatedAt: nowIso,
          auditTrail: [...prevAudit, auditEntry],
        },
        { merge: true }
      );
    });

    await batch.commit();

    return {
      success: true,
      statementId,
      reconciliationStatus: "reconciled_locked",
      reconciledAt: nowIso,
      reconciledBy: actor.effectiveUserName,
      lockedTxCount: inPeriodRefs.length,
    };
  }
);

export const financeSyncOpeningTreasuryGl = onCall(
  { region: "me-central1", cors: true, maxInstances: 5 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can sync Opening Treasury (Safes & Banks) GL entries."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const [safesSnap, banksSnap, linksSnap] = await Promise.all([
      db.collection("cash_safes").get(),
      db.collection("corporate_banks").get(),
      db.collection("system_config").doc("accounting_links").get(),
    ]);

    const safes = safesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const banks = banksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

    const jeDoc = buildOpeningTreasuryJournalEntry({
      safes,
      banks,
      accountingLinks,
      actorName: actor.effectiveUserName,
      nowIso,
    });

    if (!jeDoc) {
      return {
        success: true,
        jeId: null,
        safesTotal: 0,
        banksNetTotal: 0,
        netTreasury: 0,
        message: "No non-zero opening safe or bank balances found.",
      };
    }

    await db.runTransaction(async (tx) => {
      const jeRef = db.collection("journal_entries").doc(jeDoc.id);
      const jeSnap = await tx.get(jeRef);
      const prevCreatedAt = jeSnap.exists ? jeSnap.data()?.createdAt || nowIso : nowIso;
      tx.set(jeRef, { ...jeDoc, createdAt: prevCreatedAt });
      writeAuditLogInTx(tx, db, {
        action: "FINANCE_SYNC_OPENING_TREASURY_GL",
        module: "finance",
        collectionName: "journal_entries",
        docId: jeDoc.id,
        actor,
        summary: `Synced Opening Treasury GL ${jeDoc.id} (Safes: ${jeDoc.financials.safesTotal} EGP, Banks: ${jeDoc.financials.banksNetTotal} EGP)`,
      });
    });

    return {
      success: true,
      jeId: jeDoc.id,
      safesTotal: jeDoc.financials.safesTotal,
      banksNetTotal: jeDoc.financials.banksNetTotal,
      netTreasury: jeDoc.financials.netTreasury,
    };
  }
);
