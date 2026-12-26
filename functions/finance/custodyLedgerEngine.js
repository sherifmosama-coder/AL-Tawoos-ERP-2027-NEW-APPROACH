/**
 * Server-Side Atomic Custodies, Advances, WHT Delivery & Safe Balance Reconciler Engine (Phase 1A)
 * - Moves all remaining direct client writes to `custody_ledger`, `custodies_and_advances`,
 *   `wht_notes`, and `cash_safes` auto-repair into authenticated `me-central1` Cloud Functions.
 * - Appends immutable `audit_logs` inside Firestore transactions.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import {
  SUSPENSE_GL_CODE,
  EMPLOYEE_REIMBURSEMENT_GL_CODE,
  ensureSuspenseGlExists,
  ensureEmployeeReimbursementGlExists,
  resolveEffectiveAccountingDateServer,
  isEligibleCustodyBankAccountServer,
} from "./glRoutingEngine.js";
import { prepareSequentialCounterFromSnap } from "../shared/serverAuthAndAudit.js";
import { EGP_DENOMINATIONS, round2 } from "./financeValidators.js";

const VALID_CUSTODY_TYPES = new Set([
  "custody_issue",
  "custody_settle",
  "settlement_expense",
  "salary_advance",
  "advance_settle",
  "salary_deduction_month",
  "advance_installments_plan",
]);

/**
 * Pure state-transition helper for custody/advance mutations (exported for unit tests).
 * Mirrors the exact data model previously written client-side in `src/utils/cashLedgerEngine.js`.
 */
export function applyCustodyMutationPure(
  existingLedger = null,
  existingSsot = null,
  params = {},
  nowIso = new Date().toISOString()
) {
  const {
    workerId,
    workerName = "",
    voucherId = "",
    ssotId = null,
    targetCustodyId = null,
    targetAdvanceId = null,
    type,
    amount,
    description = "",
    safeId = "",
    items = [],
    payrollMonth = null,
    installments = [],
    attachments = [],
  } = params;

  const cleanWorkerId = String(workerId || "").trim();
  if (!cleanWorkerId) {
    throw new HttpsError("invalid-argument", "workerId is required.");
  }
  if (!VALID_CUSTODY_TYPES.has(type)) {
    throw new HttpsError("invalid-argument", `Unsupported custody mutation type: ${String(type)}`);
  }
  const numAmount = round2(Number(amount) || 0);
  if (!(numAmount > 0)) {
    throw new HttpsError("invalid-argument", "Amount must be greater than zero.");
  }

  const finalId = String(ssotId || voucherId || `${type}-${Date.now()}`).trim();
  const base = existingLedger && typeof existingLedger === "object" ? existingLedger : {};

  let currentCustody = round2(Number(base.currentCustodyBalance) || 0);
  let currentAdvance = round2(Number(base.currentAdvanceBalance) || 0);
  let currentReimbursementDue = round2(Number(base.currentReimbursementDueBalance) || 0);
  const activeCustodies = { ...(base.activeCustodies || {}) };
  const activeAdvances = { ...(base.activeAdvances || {}) };
  let history = Array.isArray(base.history) ? [...base.history] : [];

  let ssotUpdate = null;

  // 1. Custody Issue
  if (type === "custody_issue") {
    currentCustody = round2(currentCustody + numAmount);
    const itemData = {
      id: finalId,
      type: "custody_issue",
      workerId: cleanWorkerId,
      workerName: workerName || cleanWorkerId,
      originalAmount: numAmount,
      settledAmount: 0,
      remainingAmount: numAmount,
      status: "active",
      sourceSafeId: safeId || "",
      issuedAt: nowIso,
      notes: description || "",
      attachments: Array.isArray(attachments) ? attachments : [],
      settlements: [],
    };
    activeCustodies[finalId] = itemData;
    ssotUpdate = { id: finalId, data: itemData };
  }

  // 2. Custody Settle (Cash return or Expense bills, including overspent reimbursements)
  if (type === "custody_settle" || type === "settlement_expense") {
    const reimbursementMode = String(params.reimbursementMode || "none").trim();
    const priorForCalc = targetCustodyId ? (activeCustodies[targetCustodyId] || existingSsot || null) : null;
    const priorRem = priorForCalc
      ? Math.max(0, round2(Number(priorForCalc.remainingAmount ?? (Number(priorForCalc.originalAmount) || 0) - (Number(priorForCalc.settledAmount) || 0))))
      : currentCustody;
    const custodyApplied =
      type === "settlement_expense" && numAmount > priorRem + 0.005
        ? Math.max(0, round2(priorRem))
        : numAmount;
    const computedOverSpent =
      type === "settlement_expense" ? Math.max(0, round2(numAmount - custodyApplied)) : 0;

    currentCustody = Math.max(0, round2(currentCustody - custodyApplied));

    if (computedOverSpent > 0.005 && reimbursementMode === "pay_later") {
      currentReimbursementDue = round2(currentReimbursementDue + computedOverSpent);
    }

    if (targetCustodyId) {
      const prior = activeCustodies[targetCustodyId] || existingSsot || null;
      const c = prior
        ? { ...prior, settlements: Array.isArray(prior.settlements) ? [...prior.settlements] : [] }
        : {
            id: targetCustodyId,
            type: "custody_issue",
            workerId: cleanWorkerId,
            workerName: workerName || cleanWorkerId,
            originalAmount: round2(currentCustody + custodyApplied),
            settledAmount: 0,
            remainingAmount: round2(currentCustody + custodyApplied),
            status: "active",
            sourceSafeId: safeId || "",
            issuedAt: nowIso,
            notes: "Legacy open custody",
            attachments: [],
            settlements: [],
          };
      c.settledAmount = round2((Number(c.settledAmount) || 0) + custodyApplied);
      c.remainingAmount = Math.max(0, round2((Number(c.originalAmount) || 0) - c.settledAmount));
      c.status = c.remainingAmount <= 0.01 ? "settled" : "partially_settled";
      if (computedOverSpent > 0.005 && reimbursementMode === "pay_later") {
        c.reimbursementDueAmount = round2((Number(c.reimbursementDueAmount) || 0) + computedOverSpent);
        c.reimbursementStatus = "pending";
      } else if (computedOverSpent > 0.005 && reimbursementMode === "pay_now") {
        c.reimbursementPaidAmount = round2((Number(c.reimbursementPaidAmount) || 0) + computedOverSpent);
        c.reimbursementStatus = "paid";
      }
      const normalizedItems = Array.isArray(items)
        ? items.map((it) => {
            const code = String(it?.accountCode || "").trim() || SUSPENSE_GL_CODE;
            return {
              ...it,
              accountCode: code,
              accountNameAr: String(it?.accountNameAr || (code === SUSPENSE_GL_CODE ? "حساب معلق — بانتظار التوجيه المحاسبي" : code)).trim(),
              subAccountId: it?.subAccountId ? String(it.subAccountId).trim() : null,
              subAccountName: String(it?.subAccountName || "").trim(),
              costCenterId: String(it?.costCenterId || "").trim(),
              costCenterName: String(it?.costCenterName || "").trim(),
              glRoutingStatus: code === SUSPENSE_GL_CODE ? "unclassified" : "routed",
            };
          })
        : [];
      const anyUnclassified = normalizedItems.some((it) => it.accountCode === SUSPENSE_GL_CODE);
      const settlementMonth = String(params.accountingMonth || nowIso.slice(0, 7)).trim().slice(0, 7);
      const physicalDate = nowIso.slice(0, 10);
      const effectiveAccountingDate = resolveEffectiveAccountingDateServer(physicalDate, settlementMonth);

      c.settlements.push({
        settlementId: finalId,
        date: nowIso,
        amount: numAmount,
        custodyApplied,
        overSpentAmount: computedOverSpent,
        reimbursementMode: computedOverSpent > 0.005 ? reimbursementMode : "none",
        reimbursementSourceId: computedOverSpent > 0.005 && reimbursementMode === "pay_now" ? String(params.reimbursementSourceId || "").trim() : "",
        type,
        notes: description || "",
        items: normalizedItems,
        accountingMonth: settlementMonth,
        effectiveAccountingDate,
        glRoutingStatus: normalizedItems.length > 0 ? (anyUnclassified ? "unclassified" : "routed") : "routed",
        attachments: Array.isArray(attachments) ? attachments : [],
      });
      activeCustodies[targetCustodyId] = c;
      ssotUpdate = { id: targetCustodyId, data: c };
    }
  }

  // 3. Salary Advance Issue
  if (type === "salary_advance") {
    currentAdvance = round2(currentAdvance + numAmount);
    const itemData = {
      id: finalId,
      type: "salary_advance",
      workerId: cleanWorkerId,
      workerName: workerName || cleanWorkerId,
      originalAmount: numAmount,
      settledAmount: 0,
      remainingAmount: numAmount,
      status: "active",
      sourceSafeId: safeId || "",
      issuedAt: nowIso,
      notes: description || "",
      settlementMethod: null,
      payrollMonth: null,
      installments: [],
      attachments: Array.isArray(attachments) ? attachments : [],
      settlements: [],
    };
    activeAdvances[finalId] = itemData;
    ssotUpdate = { id: finalId, data: itemData };
  }

  // 4. Advance Settle (Cash, Single Month Deduction, or Installments Plan)
  if (
    type === "advance_settle" ||
    type === "salary_deduction_month" ||
    type === "advance_installments_plan"
  ) {
    currentAdvance = Math.max(0, round2(currentAdvance - numAmount));

    if (targetAdvanceId) {
      const prior = activeAdvances[targetAdvanceId] || existingSsot || null;
      const a = prior
        ? { ...prior, settlements: Array.isArray(prior.settlements) ? [...prior.settlements] : [] }
        : {
            id: targetAdvanceId,
            type: "salary_advance",
            workerId: cleanWorkerId,
            workerName: workerName || cleanWorkerId,
            originalAmount: round2(currentAdvance + numAmount),
            settledAmount: 0,
            remainingAmount: round2(currentAdvance + numAmount),
            status: "active",
            sourceSafeId: safeId || "",
            issuedAt: nowIso,
            notes: "Legacy open advance",
            settlementMethod: null,
            payrollMonth: null,
            installments: [],
            attachments: [],
            settlements: [],
          };
      a.settledAmount = round2((Number(a.settledAmount) || 0) + numAmount);
      a.remainingAmount = Math.max(0, round2((Number(a.originalAmount) || 0) - a.settledAmount));
      a.status = a.remainingAmount <= 0.01 ? "settled" : "partially_settled";

      if (type === "salary_deduction_month") {
        a.settlementMethod = "payroll_deduction";
        a.payrollMonth = payrollMonth;
        a.deductionId = finalId;
      } else if (type === "advance_installments_plan") {
        a.settlementMethod = "installments";
        a.installments = Array.isArray(installments) ? installments : [];
      }

      a.settlements.push({
        settlementId: finalId,
        date: nowIso,
        amount: numAmount,
        type,
        payrollMonth: payrollMonth || null,
        notes: description || "",
        attachments: Array.isArray(attachments) ? attachments : [],
      });
      activeAdvances[targetAdvanceId] = a;
      ssotUpdate = { id: targetAdvanceId, data: a };
    }
  }

  history.unshift({
    voucherId: finalId,
    ssotId: finalId,
    targetCustodyId: targetCustodyId || null,
    targetAdvanceId: targetAdvanceId || null,
    date: nowIso,
    type,
    amount: numAmount,
    payrollMonth: payrollMonth || null,
    installmentCount: Array.isArray(installments) ? installments.length : 0,
    items: Array.isArray(items) ? items : [],
    attachments: Array.isArray(attachments) ? attachments : [],
    custodyBalanceAfter: currentCustody,
    advanceBalanceAfter: currentAdvance,
    notes: description || "",
  });

  if (history.length > 60) {
    history = history.slice(0, 60);
  }

  return {
    finalId,
    ledger: {
      workerId: cleanWorkerId,
      workerName: workerName || base.workerName || cleanWorkerId,
      currentCustodyBalance: currentCustody,
      currentAdvanceBalance: currentAdvance,
      currentReimbursementDueBalance: currentReimbursementDue,
      activeCustodies,
      activeAdvances,
      history,
      updatedAt: nowIso,
    },
    ssotUpdate,
  };
}

/**
 * Transactional Cloud Function: applies custody/advance issues, expense settlements,
 * payroll deductions, and installment plans to `custody_ledger` & `custodies_and_advances`.
 */
export const financeApplyCustodySettlementOrDeduction = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const workerId = String(data.workerId || "").trim();
    if (!workerId) {
      throw new HttpsError("invalid-argument", "workerId is required.");
    }
    const reimbursementMode = String(data.reimbursementMode || "none").trim();
    const reimbursementSourceId = String(data.reimbursementSourceId || "").trim();
    const reimbursementBankReleaseMethod = String(data.reimbursementBankReleaseMethod || "cash_withdrawal").trim();
    const reimbursementChequeNumber = String(data.reimbursementChequeNumber || "").trim();
    const reimbursementChequeDueDate = String(data.reimbursementChequeDueDate || "").trim();
    const reimbursementDenoms = data.reimbursementDenominations && typeof data.reimbursementDenominations === "object"
      ? data.reimbursementDenominations
      : {};

    if (data.type === "settlement_expense") {
      const hasDesc = String(data.description || "").trim().length >= 3;
      const hasItemDesc = Array.isArray(data.items) && data.items.some((it) => String(it?.description || "").trim().length >= 2);
      if (!hasDesc && !hasItemDesc) {
        throw new HttpsError(
          "invalid-argument",
          "يرجى إدخال بيان ووصف مصروفات تسوية العهدة (3 أحرف على الأقل)."
        );
      }
      const needsSuspense =
        !Array.isArray(data.items) ||
        data.items.length === 0 ||
        data.items.some((it) => !String(it?.accountCode || "").trim() || String(it.accountCode).trim() === SUSPENSE_GL_CODE);
      if (needsSuspense) {
        await ensureSuspenseGlExists(db);
      }
      if (reimbursementMode === "pay_later") {
        await ensureEmployeeReimbursementGlExists(db);
      }
    }

    const nowIso = new Date().toISOString();
    const dateCompact = nowIso.slice(0, 10).replace(/-/g, "");
    const custodyRef = db.collection("custody_ledger").doc(`CUST-${workerId}`);
    const targetSsotId =
      data.type === "custody_settle" || data.type === "settlement_expense"
        ? String(data.targetCustodyId || "").trim()
        : data.type === "advance_settle" ||
            data.type === "salary_deduction_month" ||
            data.type === "advance_installments_plan"
          ? String(data.targetAdvanceId || "").trim()
          : "";
    const targetSsotRef = targetSsotId
      ? db.collection("custodies_and_advances").doc(targetSsotId)
      : null;

    const isPayNow = data.type === "settlement_expense" && reimbursementMode === "pay_now" && Boolean(reimbursementSourceId);
    const isReimbBank = isPayNow && (reimbursementSourceId.startsWith("BANK-") || Boolean(data.reimbursementIsBank));
    const reimbSourceRef = isPayNow
      ? db.collection(isReimbBank ? "corporate_banks" : "cash_safes").doc(reimbursementSourceId)
      : null;
    const reimbBankCounterRef = isReimbBank
      ? db.collection("system_counters").doc(`bank_tx_${dateCompact}`)
      : null;

    const result = await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const [custodySnap, ssotSnap, reimbSourceSnap, reimbBankCounterSnap] = await Promise.all([
        tx.get(custodyRef),
        targetSsotRef ? tx.get(targetSsotRef) : Promise.resolve(null),
        reimbSourceRef ? tx.get(reimbSourceRef) : Promise.resolve(null),
        reimbBankCounterRef ? tx.get(reimbBankCounterRef) : Promise.resolve(null),
      ]);

      const existingLedger = custodySnap.exists ? custodySnap.data() : null;
      const existingSsot = ssotSnap && ssotSnap.exists ? ssotSnap.data() : null;

      const computed = applyCustodyMutationPure(existingLedger, existingSsot, data, nowIso);
      const ssotData = computed.ssotUpdate?.data || {};
      const lastSettlement = Array.isArray(ssotData.settlements)
        ? ssotData.settlements[ssotData.settlements.length - 1]
        : null;
      const overSpent = round2(Number(lastSettlement?.overSpentAmount) || 0);
      const custodyApplied = round2(Number(lastSettlement?.custodyApplied ?? data.amount) || 0);

      if (overSpent > 0.005 && data.type === "settlement_expense") {
        if (!["pay_now", "pay_later"].includes(reimbursementMode)) {
          throw new HttpsError(
            "invalid-argument",
            "Total expenses exceed the outstanding custody balance. Choose 'pay_now' or 'pay_later'."
          );
        }
        if (reimbursementMode === "pay_now") {
          if (!reimbursementSourceId || !reimbSourceSnap?.exists) {
            throw new HttpsError("invalid-argument", "Select a valid Cash Safe or Current Bank account to reimburse the employee.");
          }
          const srcData = reimbSourceSnap.data() || {};
          if (isReimbBank) {
            if (!isEligibleCustodyBankAccountServer(srcData)) {
              throw new HttpsError("failed-precondition", "Only active Current bank accounts can reimburse employee custodies.");
            }
            if (reimbursementBankReleaseMethod === "cheque" && !reimbursementChequeNumber) {
              throw new HttpsError("invalid-argument", "Cheque number is required for cheque reimbursement.");
            }
          } else {
            const safeBal = round2(Number(srcData?.balances?.EGP?.currentBalance ?? srcData?.currentBalance ?? 0) || 0);
            if (safeBal + 0.005 < overSpent) {
              throw new HttpsError("failed-precondition", `Insufficient safe balance (${safeBal} EGP) for reimbursement (${overSpent} EGP).`);
            }
            const denomSum = round2(
              EGP_DENOMINATIONS.reduce((s, d) => s + d * (Number(reimbursementDenoms[d]) || 0), 0)
            );
            if (Math.abs(denomSum - overSpent) > 0.02) {
              throw new HttpsError("invalid-argument", `Banknote breakdown (${denomSum} EGP) does not match reimbursement amount (${overSpent} EGP).`);
            }
          }
        }
      }

      tx.set(custodyRef, computed.ledger, { merge: true });

      if (computed.ssotUpdate) {
        const ssotWriteRef = db
          .collection("custodies_and_advances")
          .doc(computed.ssotUpdate.id);
        tx.set(ssotWriteRef, computed.ssotUpdate.data, { merge: true });
      }

      // Handle immediate reimbursement payout (Safe or Current Bank)
      let reimbDocId = "";
      let reimbCreditLine = null;
      if (overSpent > 0.005 && data.type === "settlement_expense" && reimbursementMode === "pay_later") {
        reimbCreditLine = {
          accountCode: EMPLOYEE_REIMBURSEMENT_GL_CODE,
          accountNameAr: "مستحقات رد عهد للعاملين",
          nature: "credit",
          debit: 0,
          credit: overSpent,
          subledgerType: "worker",
          subledgerId: workerId,
          subledgerName: data.workerName || workerId,
          notes: `فارق مصروفات عهدة مستحق للموظف (${computed.ssotUpdate?.id || ""})`,
        };
      } else if (overSpent > 0.005 && data.type === "settlement_expense" && reimbursementMode === "pay_now") {
        const srcData = reimbSourceSnap.data() || {};
        const physicalDate = nowIso.slice(0, 10);
        const settlementMonth = String(lastSettlement?.accountingMonth || physicalDate.slice(0, 7)).slice(0, 7);
        const effectiveAccountingDate =
          lastSettlement?.effectiveAccountingDate || resolveEffectiveAccountingDateServer(physicalDate, settlementMonth);

        if (isReimbBank) {
          const seqPlan = prepareSequentialCounterFromSnap(
            reimbBankCounterSnap,
            reimbBankCounterRef,
            `BNK-${dateCompact}-`,
            3
          );
          seqPlan.commitCounter(tx);
          reimbDocId = seqPlan.formattedId;
          const isCheque = reimbursementBankReleaseMethod === "cheque";
          const bankTxDoc = {
            id: reimbDocId,
            bankAccountId: reimbursementSourceId,
            bankGroup: srcData.bankGroup || "",
            bankAccountNameAr: srcData.bankNameAr || srcData.accountLabel || reimbursementSourceId,
            bankAccountNameEn: srcData.accountLabel || srcData.bankNameEn || reimbursementSourceId,
            currency: srcData.currency || "EGP",
            tranxType: isCheque ? "cheque_out" : "cash_withdrawal",
            tranxTypeLabelAr: isCheque ? "شيك تعويض فارق عهدة" : "سحب نقدي تعويض فارق عهدة",
            tranxTypeLabelEn: isCheque ? "Cheque (Custody Reimbursement)" : "Cash Withdrawal (Custody Reimbursement)",
            postingDate: physicalDate,
            documentDate: physicalDate,
            chequeDueDate: isCheque ? (reimbursementChequeDueDate || physicalDate) : "",
            expectedValueDate: isCheque ? (reimbursementChequeDueDate || physicalDate) : physicalDate,
            valueDate: isCheque ? "" : physicalDate,
            accountingMonth: settlementMonth,
            effectiveAccountingDate,
            status: isCheque ? "not_yet" : "done",
            debit: 0,
            credit: overSpent,
            feeAmount: 0,
            chequeSerial: isCheque ? reimbursementChequeNumber : "",
            payeeDisplayName: data.workerName || workerId,
            refNumber: isCheque ? reimbursementChequeNumber : computed.finalId,
            description: `تعويض فارق مصروفات عهدة ${computed.ssotUpdate?.id || ""} — ${data.description || ""}`.trim(),
            counterAccountCode: isCheque ? "2020103" : "1020401",
            counterAccountNameAr: isCheque ? "أوراق الدفع" : "رد مصروفات عهدة",
            partnerType: "worker",
            partnerId: workerId,
            partnerName: data.workerName || workerId,
            isDeleted: false,
            isReversed: false,
            linkedCustodySsotId: computed.ssotUpdate?.id || "",
            glHandledByCustodyJe: true,
            glRoutingStatus: "routed",
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: actor.effectiveUserName,
          };
          tx.set(db.collection("bank_transactions").doc(reimbDocId), bankTxDoc);

          if (!isCheque) {
            const bCurr = srcData.currency || "EGP";
            const prevBal = Number(srcData.currentBalance ?? srcData.openingBalance ?? srcData.balance ?? 0) || 0;
            const nextBal = round2(prevBal - overSpent);
            const bPatch = { currentBalance: nextBal, balance: nextBal, updatedAt: nowIso };
            if (srcData.balances && typeof srcData.balances === "object") {
              const prevCurr = Number(srcData.balances?.[bCurr]?.currentBalance ?? prevBal) || 0;
              bPatch[`balances.${bCurr}.currentBalance`] = round2(prevCurr - overSpent);
            }
            tx.set(reimbSourceRef, bPatch, { merge: true });
          }

          reimbCreditLine = {
            accountCode: isCheque ? "2020103" : "1020102",
            accountNameAr: isCheque ? "أوراق الدفع" : "النقدية بالبنوك",
            nature: "credit",
            debit: 0,
            credit: overSpent,
            subledgerType: "bank",
            subledgerId: reimbursementSourceId,
            subledgerName: bankTxDoc.bankAccountNameAr,
            notes: `${bankTxDoc.description} (${reimbDocId})`,
          };
        } else {
          // Physical Cash Safe reimbursement
          reimbDocId = `VCH-REIMB-${computed.finalId}`;
          const prevBal = Number(srcData?.balances?.EGP?.currentBalance ?? srcData?.currentBalance ?? 0) || 0;
          const nextBal = round2(prevBal - overSpent);
          const prevDenoms = srcData?.balances?.EGP?.denominations || {};
          const nextDenoms = { ...prevDenoms };
          for (const d of EGP_DENOMINATIONS) {
            const delta = Number(reimbursementDenoms[d]) || 0;
            if (delta !== 0) {
              nextDenoms[d] = (Number(nextDenoms[d]) || 0) - delta;
            }
          }
          tx.set(
            reimbSourceRef,
            {
              currentBalance: nextBal,
              balance: nextBal,
              "balances.EGP.currentBalance": nextBal,
              "balances.EGP.denominations": nextDenoms,
              updatedAt: nowIso,
            },
            { merge: true }
          );
          tx.set(db.collection("cash_transactions").doc(reimbDocId), {
            id: reimbDocId,
            safeId: reimbursementSourceId,
            safeNameAr: srcData.nameAr || reimbursementSourceId,
            type: "custody_reimbursement",
            typeAr: "تعويض فارق مصروفات عهدة",
            typeEn: "Custody Overage Reimbursement",
            direction: "out",
            amount: overSpent,
            amountInEGP: overSpent,
            currency: "EGP",
            exchangeRate: 1,
            denominations: reimbursementDenoms,
            mainAccount: "1020401",
            mainAccountAr: "العهد",
            subAccountId: workerId,
            subAccountName: data.workerName || workerId,
            description: `تعويض فارق مصروفات عهدة ${computed.ssotUpdate?.id || ""} — ${data.description || ""}`.trim(),
            linkedCustodySsotId: computed.ssotUpdate?.id || "",
            glHandledByCustodyJe: true,
            glRoutingStatus: "routed",
            isTaxOfficial: false,
            status: "posted",
            date: physicalDate,
            accountingMonth: settlementMonth,
            effectiveAccountingDate,
            createdBy: actor.effectiveUserName,
            createdByUserId: actor.effectiveUserId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          reimbCreditLine = {
            accountCode: "1020101",
            accountNameAr: "النقدية بالصندوق",
            nature: "credit",
            debit: 0,
            credit: overSpent,
            subledgerType: "safe",
            subledgerId: reimbursementSourceId,
            subledgerName: srcData.nameAr || reimbursementSourceId,
            notes: `تعويض فارق مصروفات عهدة (${reimbDocId})`,
          };
        }
      }

      // Auto-post balanced JE for Custody Expense Settlements (parks unclassified lines in 1020499)
      if (data.type === "settlement_expense" && computed.ssotUpdate) {
        if (lastSettlement && Array.isArray(lastSettlement.items) && lastSettlement.items.length > 0) {
          const debitLines = lastSettlement.items
            .filter((it) => Number(it.amount) > 0)
            .map((it) => ({
              accountCode: String(it.accountCode || SUSPENSE_GL_CODE).trim(),
              accountNameAr: it.accountNameAr || it.accountCode || SUSPENSE_GL_CODE,
              nature: "debit",
              debit: round2(Number(it.amount) || 0),
              credit: 0,
              subledgerType: it.subAccountId ? "coa_sub_account" : "other",
              subledgerId: it.subAccountId || "",
              subledgerName: it.subAccountName || "",
              costCenterId: it.costCenterId || "",
              costCenterName: it.costCenterName || "",
              notes: it.description || data.description || "",
            }));
          const sumDebits = round2(debitLines.reduce((s, l) => s + l.debit, 0));
          if (sumDebits > 0) {
            const jeId = `JE-CSET-${computed.finalId}`;
            const physicalDate = nowIso.slice(0, 10);
            const settlementMonth = String(lastSettlement.accountingMonth || physicalDate.slice(0, 7)).slice(0, 7);
            const effectiveAccountingDate = lastSettlement.effectiveAccountingDate || resolveEffectiveAccountingDateServer(physicalDate, settlementMonth);
            const creditLines = [];
            if (custodyApplied > 0) {
              creditLines.push({
                accountCode: "1020401",
                accountNameAr: "العهد",
                nature: "credit",
                debit: 0,
                credit: custodyApplied,
                subledgerType: "worker",
                subledgerId: workerId,
                subledgerName: data.workerName || workerId,
                notes: data.description || "",
              });
            }
            if (reimbCreditLine) {
              creditLines.push(reimbCreditLine);
            }
            const sumCredits = round2(creditLines.reduce((s, l) => s + l.credit, 0));
            tx.set(db.collection("journal_entries").doc(jeId), {
              id: jeId,
              entryNumber: jeId,
              sourceDocType: "custody_settlement",
              sourceDocId: computed.ssotUpdate.id,
              settlementId: computed.finalId,
              reimbursementDocId: reimbDocId || null,
              entryDate: effectiveAccountingDate,
              physicalDate,
              accountingMonth: settlementMonth,
              descriptionAr: `تسوية عهدة ${computed.ssotUpdate.id} — ${data.workerName || workerId}`,
              descriptionEn: `Custody settlement ${computed.ssotUpdate.id} — ${data.workerName || workerId}`,
              status: "posted",
              isTaxOfficial: false,
              glRoutingStatus: lastSettlement.glRoutingStatus || "routed",
              totalDebit: sumDebits,
              totalCredit: sumCredits,
              isBalanced: Math.abs(sumDebits - sumCredits) < 0.02,
              lines: [...debitLines, ...creditLines],
              createdAt: nowIso,
              updatedAt: nowIso,
              createdBy: actor.effectiveUserName,
            });
          }
        }
      }

      writeAuditLogInTx(tx, db, {
        action: `custody_${data.type}`,
        module: "finance",
        collectionName: "custody_ledger",
        docId: custodyRef.id,
        actor,
        summary: `Custody/advance mutation (${data.type}) for ${workerId} amount=${data.amount}`,
        before: existingLedger
          ? {
              currentCustodyBalance: existingLedger.currentCustodyBalance || 0,
              currentAdvanceBalance: existingLedger.currentAdvanceBalance || 0,
            }
          : null,
        after: {
          currentCustodyBalance: computed.ledger.currentCustodyBalance,
          currentAdvanceBalance: computed.ledger.currentAdvanceBalance,
          ssotId: computed.ssotUpdate?.id || null,
          finalId: computed.finalId,
        },
      });

      return {
        success: true,
        custodyBalance: computed.ledger.currentCustodyBalance,
        advanceBalance: computed.ledger.currentAdvanceBalance,
        finalId: computed.finalId,
      };
    });

    return result;
  }
);

/**
 * Transactional Cloud Function: updates an active custody or advance record across
 * `custodies_and_advances`, `custody_ledger` (including optional transfer between workers),
 * and `cash_transactions` audit metadata.
 */
export const financeUpdateCustodyOrAdvanceRecord = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const recordId = String(data.recordId || "").trim();
    if (!recordId) {
      throw new HttpsError("invalid-argument", "recordId is required.");
    }

    const {
      workerId = "",
      newWorkerId = null,
      newWorkerName = null,
      notes,
      attachments = null,
      signedDocument = null,
      reason = "",
    } = data;

    const nowIso = new Date().toISOString();
    const ssotRef = db.collection("custodies_and_advances").doc(recordId);
    const voucherRef = db.collection("cash_transactions").doc(recordId);

    const result = await db.runTransaction(async (tx) => {
      const ssotSnap = await tx.get(ssotRef);
      const voucherSnap = await tx.get(voucherRef);

      let targetType = "custody_issue";
      let targetWorkerId = String(workerId || "").trim();
      const ssotBefore = ssotSnap.exists ? ssotSnap.data() : null;

      if (ssotBefore) {
        targetType = ssotBefore.type || targetType;
        targetWorkerId = String(ssotBefore.workerId || targetWorkerId).trim();
      }

      const cleanNewWorkerId = newWorkerId ? String(newWorkerId).trim() : "";
      const isWorkerTransfer = Boolean(
        cleanNewWorkerId && targetWorkerId && cleanNewWorkerId !== targetWorkerId
      );

      const oldCustodyRef = targetWorkerId
        ? db.collection("custody_ledger").doc(`CUST-${targetWorkerId}`)
        : null;
      const newCustodyRef = isWorkerTransfer
        ? db.collection("custody_ledger").doc(`CUST-${cleanNewWorkerId}`)
        : null;

      const oldCustodySnap = oldCustodyRef ? await tx.get(oldCustodyRef) : null;
      const newCustodySnap = newCustodyRef ? await tx.get(newCustodyRef) : null;

      // 1. Update global SSOT doc
      if (ssotBefore) {
        const updatedData = {
          notes: notes !== undefined ? notes : ssotBefore.notes || "",
          attachments: Array.isArray(attachments)
            ? attachments
            : ssotBefore.attachments || [],
          updatedAt: nowIso,
          lastEditedByName: actor.effectiveUserName,
        };
        if (signedDocument) {
          updatedData.signedDocument = signedDocument;
        }
        if (isWorkerTransfer) {
          updatedData.workerId = cleanNewWorkerId;
          updatedData.workerName = newWorkerName || cleanNewWorkerId;
        }
        tx.update(ssotRef, updatedData);
      }

      // 2. Update custody_ledger (and transfer balance cleanly if worker changed)
      if (oldCustodyRef && oldCustodySnap && oldCustodySnap.exists) {
        const cData = oldCustodySnap.data();
        const isAdvance = String(targetType).includes("advance");
        const mapKey = isAdvance ? "activeAdvances" : "activeCustodies";
        const balKey = isAdvance ? "currentAdvanceBalance" : "currentCustodyBalance";
        const activeMap = { ...(cData[mapKey] || {}) };

        if (activeMap[recordId]) {
          const item = { ...activeMap[recordId] };
          item.notes = notes !== undefined ? notes : item.notes;
          item.attachments = Array.isArray(attachments)
            ? attachments
            : item.attachments || [];
          if (signedDocument) item.signedDocument = signedDocument;

          if (isWorkerTransfer && newCustodyRef) {
            const transferAmt = Math.max(0, round2(Number(item.remainingAmount) || 0));
            delete activeMap[recordId];
            const oldBal = Math.max(0, round2((Number(cData[balKey]) || 0) - transferAmt));
            tx.update(oldCustodyRef, {
              [mapKey]: activeMap,
              [balKey]: oldBal,
              updatedAt: nowIso,
            });

            const newData = newCustodySnap && newCustodySnap.exists ? newCustodySnap.data() : {};
            const newActiveMap = { ...(newData[mapKey] || {}) };
            const newBal = round2((Number(newData[balKey]) || 0) + transferAmt);
            item.workerId = cleanNewWorkerId;
            item.workerName = newWorkerName || cleanNewWorkerId;
            newActiveMap[recordId] = item;
            tx.set(
              newCustodyRef,
              {
                workerId: cleanNewWorkerId,
                workerName: newWorkerName || newData.workerName || cleanNewWorkerId,
                [mapKey]: newActiveMap,
                [balKey]: newBal,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          } else {
            activeMap[recordId] = item;
            tx.update(oldCustodyRef, {
              [mapKey]: activeMap,
              updatedAt: nowIso,
            });
          }
        }
      }

      // 3. Mirror audit metadata on linked cash_transactions voucher if present
      if (voucherSnap.exists) {
        const vData = voucherSnap.data();
        const nextAttachments = Array.isArray(attachments)
          ? attachments
          : vData.attachments || [];
        const auditEntry = {
          action: "custody_edited",
          timestamp: nowIso,
          userId: actor.effectiveUserId,
          userName: actor.effectiveUserName,
          reason: reason || "تعديل بيانات العهدة / السلفة",
          diff: {
            notes: { before: vData.description, after: notes },
            attachmentsCount: {
              before: (vData.attachments || []).length,
              after: nextAttachments.length,
            },
          },
        };
        const currentAuditLog = Array.isArray(vData.auditLog) ? vData.auditLog : [];
        tx.update(voucherRef, {
          description: notes !== undefined ? notes : vData.description,
          attachments: nextAttachments,
          auditLog: [...currentAuditLog, auditEntry],
          updatedAt: nowIso,
        });
      }

      writeAuditLogInTx(tx, db, {
        action: isWorkerTransfer ? "custody_record_transferred" : "custody_record_updated",
        module: "finance",
        collectionName: "custodies_and_advances",
        docId: recordId,
        actor,
        summary: isWorkerTransfer
          ? `Transferred ${recordId} from ${targetWorkerId} to ${cleanNewWorkerId}`
          : `Updated custody/advance record ${recordId}`,
        before: ssotBefore
          ? { workerId: ssotBefore.workerId, notes: ssotBefore.notes }
          : null,
        after: {
          workerId: isWorkerTransfer ? cleanNewWorkerId : targetWorkerId,
          notes: notes !== undefined ? notes : ssotBefore?.notes || "",
        },
      });

      return { success: true, recordId };
    });

    return result;
  }
);

/**
 * Transactional Cloud Function: marks a WHT certificate as delivered/undelivered to supplier.
 */
export const financeToggleWhtNoteDelivered = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const whtNoteId = String(data.whtNoteId || "").trim();
    if (!whtNoteId) {
      throw new HttpsError("invalid-argument", "whtNoteId is required.");
    }

    const whtRef = db.collection("wht_notes").doc(whtNoteId);
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(whtRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `WHT note ${whtNoteId} not found.`);
      }
      const prev = snap.data() || {};
      const nextState =
        typeof data.isDeliveredToSupplier === "boolean"
          ? data.isDeliveredToSupplier
          : !Boolean(prev.isDeliveredToSupplier);

      const patch = {
        isDeliveredToSupplier: nextState,
        deliveredAt: nextState ? nowIso : null,
        deliveredBy: nextState ? actor.effectiveUserName : null,
        updatedAt: nowIso,
      };
      tx.update(whtRef, patch);

      writeAuditLogInTx(tx, db, {
        action: "wht_delivery_toggled",
        module: "finance",
        collectionName: "wht_notes",
        docId: whtNoteId,
        actor,
        summary: `WHT note ${whtNoteId} delivered=${nextState}`,
        before: { isDeliveredToSupplier: Boolean(prev.isDeliveredToSupplier) },
        after: { isDeliveredToSupplier: nextState },
      });

      return { success: true, whtNoteId, isDeliveredToSupplier: nextState };
    });

    return result;
  }
);

/**
 * Pure replay helper for safe balance & EGP banknote denominations (exported for unit tests).
 */
export function replaySafeLedgerPure(safeData = {}, transactions = [], safeId = "") {
  const zeroDenoms = { "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0, "1": 0, "0.5": 0 };
  const chronological = [...transactions].sort(
    (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
  );

  const openingBalEgp =
    Number(safeData.openingBalance ?? safeData.balances?.EGP?.openingBalance ?? 0) || 0;
  const rawOpeningDenoms =
    safeData.openingDenominations || safeData.balances?.EGP?.openingDenominations || {};
  let runningBal = round2(openingBalEgp);
  let runningDenoms = { ...zeroDenoms };
  EGP_DENOMINATIONS.forEach((d) => {
    runningDenoms[d] = Math.max(
      0,
      Number(rawOpeningDenoms[d] ?? rawOpeningDenoms[String(d)] ?? 0) || 0
    );
  });

  const txPatches = [];

  chronological.forEach((tx) => {
    if (["cancelled", "reversed", "rejected", "draft", "pending_approval"].includes(tx.status)) {
      return;
    }
    const amt = Math.abs(Number(tx.amountInEGP ?? tx.amount ?? 0));
    const txDenoms = tx.denominations || {};

    if (tx.type === "safe_transfer") {
      const isSource = tx.safeId === safeId || tx.sourceSafeId === safeId;
      const isTarget = tx.targetSafeId === safeId;

      if (isSource && (tx.status === "posted" || tx.status === "pending_receiver_approval")) {
        runningBal = Math.max(0, round2(runningBal - amt));
        EGP_DENOMINATIONS.forEach((d) => {
          const c = Number(txDenoms[d]) || 0;
          runningDenoms[d] = Math.max(0, (Number(runningDenoms[d]) || 0) - c);
        });
        if (Math.abs((Number(tx.balanceAfter) || 0) - runningBal) > 0.005) {
          txPatches.push({ id: tx.id, patch: { balanceAfter: runningBal } });
        }
      } else if (isTarget && tx.status === "posted") {
        runningBal = round2(runningBal + amt);
        EGP_DENOMINATIONS.forEach((d) => {
          const c = Number(txDenoms[d]) || 0;
          runningDenoms[d] = Math.max(0, (Number(runningDenoms[d]) || 0) + c);
        });
        if (Math.abs((Number(tx.targetBalanceAfter) || 0) - runningBal) > 0.005) {
          txPatches.push({ id: tx.id, patch: { targetBalanceAfter: runningBal } });
        }
      }
      return;
    }

    if (tx.status !== "posted" && tx.status !== "draft_pending_banknotes") return;

    if (tx.type === "change_exchange") {
      const outNotes = tx.changeExchangeDetails?.notesGivenOut || {};
      const inNotes = tx.changeExchangeDetails?.notesTakenIn || txDenoms || {};
      EGP_DENOMINATIONS.forEach((d) => {
        const outC = Number(outNotes[d]) || 0;
        const inC = Number(inNotes[d]) || 0;
        runningDenoms[d] = Math.max(0, (Number(runningDenoms[d]) || 0) - outC + inC);
      });
      return;
    }

    if (tx.type === "balance_adjustment") {
      const signed = tx.direction === "in" ? amt : -amt;
      runningBal = Math.max(0, round2(runningBal + signed));
      if (txDenoms && Object.keys(txDenoms).length > 0) {
        runningDenoms = { ...zeroDenoms };
        EGP_DENOMINATIONS.forEach((d) => {
          runningDenoms[d] = Math.max(0, Number(txDenoms[d]) || 0);
        });
      }
      return;
    }

    const isOut = tx.direction === "out";
    const isIn = tx.direction === "in";
    runningBal = Math.max(0, round2(isOut ? runningBal - amt : isIn ? runningBal + amt : runningBal));
    if (tx.status !== "draft_pending_banknotes" && !tx.banknotesPending) {
      EGP_DENOMINATIONS.forEach((d) => {
        const c = Number(txDenoms[d]) || 0;
        if (isOut) {
          runningDenoms[d] = Math.max(0, (Number(runningDenoms[d]) || 0) - c);
        } else if (isIn) {
          runningDenoms[d] = Math.max(0, (Number(runningDenoms[d]) || 0) + c);
        }
      });
    }

    if (Math.abs((Number(tx.balanceAfter) || 0) - runningBal) > 0.005) {
      txPatches.push({ id: tx.id, patch: { balanceAfter: runningBal } });
    }
  });

  return { balance: runningBal, denominations: runningDenoms, txPatches };
}

/**
 * Explicit server-side reconciler replacing the client `useEffect` auto-repair loop
 * previously running in `CashSafesMaster.jsx`.
 */
export const financeRecalculateSafeBalance = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const safeId = String(data.safeId || "").trim();
    if (!safeId) {
      throw new HttpsError("invalid-argument", "safeId is required.");
    }

    const safeRef = db.collection("cash_safes").doc(safeId);
    const safeSnap = await safeRef.get();
    if (!safeSnap.exists) {
      throw new HttpsError("not-found", `Cash safe ${safeId} not found.`);
    }
    const safeData = safeSnap.data() || {};

    const [sourceSnap, targetSnap] = await Promise.all([
      db.collection("cash_transactions").where("safeId", "==", safeId).get(),
      db.collection("cash_transactions").where("targetSafeId", "==", safeId).get(),
    ]);

    const txById = new Map();
    sourceSnap.docs.forEach((d) => txById.set(d.id, { id: d.id, ...d.data() }));
    targetSnap.docs.forEach((d) => txById.set(d.id, { id: d.id, ...d.data() }));

    const replayed = replaySafeLedgerPure(safeData, Array.from(txById.values()), safeId);
    const nowIso = new Date().toISOString();

    // Update drifted transaction balanceAfter/targetBalanceAfter in chunks of 400
    for (let i = 0; i < replayed.txPatches.length; i += 400) {
      const batch = db.batch();
      replayed.txPatches.slice(i, i + 400).forEach(({ id, patch }) => {
        batch.update(db.collection("cash_transactions").doc(id), patch);
      });
      await batch.commit();
    }

    await db.runTransaction(async (tx) => {
      tx.update(safeRef, {
        "balances.EGP.currentBalance": replayed.balance,
        "balances.EGP.denominations": replayed.denominations,
        currentBalance: replayed.balance,
        balance: replayed.balance,
        denominations: replayed.denominations,
        updatedAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "safe_balance_recalculated",
        module: "finance",
        collectionName: "cash_safes",
        docId: safeId,
        actor,
        summary: `Recalculated safe ${safeId} balance=${replayed.balance} (patched ${replayed.txPatches.length} tx)`,
        before: {
          currentBalance: safeData.balances?.EGP?.currentBalance ?? safeData.currentBalance ?? 0,
        },
        after: {
          currentBalance: replayed.balance,
          updatedTxCount: replayed.txPatches.length,
        },
      });
    });

    return {
      success: true,
      safeId,
      balance: replayed.balance,
      denominations: replayed.denominations,
      updatedTxCount: replayed.txPatches.length,
    };
  }
);
