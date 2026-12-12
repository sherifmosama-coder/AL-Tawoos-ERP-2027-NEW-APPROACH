/**
 * Server-Side Banking Ordering, Loans/Overdrafts Amortization & GL Splitting,
 * and Investment Fund Daily NAV Lookup + Single-Per-Day Ledger Engine (`me-central1`).
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { isIP } from "node:net";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer } from "./financeValidators.js";
import {
  round2,
  normalizeBankTxStatus,
  resolveServerBankGlCode,
  assertFinanceOrBankPermission,
} from "./bankTransactionHelpers.js";

/**
 * Validates that a user-configured external endpoint URL uses public HTTPS
 * and does not target localhost, internal hostnames, or raw/private IP literals (SSRF guard).
 */
export function assertSafeHttpsUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new HttpsError(
      "invalid-argument",
      "Custom AI Base URL must be a valid public HTTPS endpoint."
    );
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new HttpsError(
      "invalid-argument",
      "Custom AI Base URL must use HTTPS without embedded credentials."
    );
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isIP(host) !== 0
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Custom AI Base URL cannot target localhost, internal hosts, or IP literals."
    );
  }
  return parsed.toString();
}

const FUNCTION_REGION = "me-central1";

function round4(val) {
  return Math.round((Number(val) || 0) * 10000) / 10000;
}

function getCairoTodayIso() {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

async function assertFinanceOrBankAdmin(caller, db) {
  return assertFinanceOrBankPermission(caller, db);
}

function applyBankBalanceMutationInTx(tx, bankRef, bankData, delta, nowIso, extraFields = {}) {
  if (!bankRef || !bankData) return 0;
  const currency = bankData.currency || "EGP";
  const prevBal =
    Number(
      bankData.currentBalance ?? bankData.openingBalance ?? bankData.balance ?? 0
    ) || 0;
  const nextBal = round2(prevBal + Number(delta || 0));
  const updatePayload = {
    currentBalance: nextBal,
    balance: nextBal,
    updatedAt: nowIso,
    ...extraFields,
  };
  if (bankData.balances && typeof bankData.balances === "object") {
    const prevCurr = Number(bankData.balances?.[currency]?.currentBalance ?? prevBal) || 0;
    updatePayload[`balances.${currency}.currentBalance`] = round2(
      prevCurr + Number(delta || 0)
    );
  }
  tx.set(bankRef, updatePayload, { merge: true });
  return nextBal;
}

// ─── 1. Global Bank Account Priority Ordering ────────────────────────────────
export const financeSaveGlobalBankOrdering = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const orderedIds = Array.isArray(payload.orderedIds)
      ? payload.orderedIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [];
    if (orderedIds.length === 0) {
      throw new HttpsError("invalid-argument", "orderedIds array is required.");
    }

    const actor = resolveActorIdentity(caller, payload.currentUser);
    const nowIso = new Date().toISOString();
    const banksSnap = await db.collection("corporate_banks").get();
    const existingDocs = new Map();
    banksSnap.forEach((d) => existingDocs.set(d.id, d.data() || {}));

    const seen = new Set();
    const finalSequence = [];
    for (const id of orderedIds) {
      if (!seen.has(id) && existingDocs.has(id)) {
        seen.add(id);
        finalSequence.push(id);
      }
    }
    for (const id of existingDocs.keys()) {
      if (!seen.has(id)) {
        seen.add(id);
        finalSequence.push(id);
      }
    }

    const batch = db.batch();
    finalSequence.forEach((id, idx) => {
      const displayOrder = idx + 1;
      batch.set(
        db.collection("corporate_banks").doc(id),
        {
          displayOrder,
          isMainAccount: displayOrder === 1,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    });

    const mainId = finalSequence[0] || "";
    const auditRef = db.collection("audit_logs").doc();
    batch.set(auditRef, {
      id: auditRef.id,
      action: "update_bank_ordering",
      module: "finance",
      collection: "corporate_banks",
      docId: mainId || "corporate_banks",
      summary: `Updated global bank priority ordering (#1 Main Account: ${mainId})`,
      actorUid: actor.authUid,
      actorErpUserId: actor.realErpUserId,
      actorEmail: actor.authEmail,
      effectiveUserId: actor.effectiveUserId,
      effectiveUserName: actor.effectiveUserName,
      actedAsPersona: actor.actedAsPersona || null,
      after: { orderedIds: finalSequence, mainAccountId: mainId },
      timestamp: nowIso,
      createdAt: FieldValue.serverTimestamp(),
    });

    await batch.commit();
    return { ok: true, mainAccountId: mainId, count: finalSequence.length };
  }
);

// ─── 2. Loan Installment Posting (Principal + Interest + Fees GL Split) ─────
export const financePostLoanInstallment = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const actor = resolveActorIdentity(caller, payload.currentUser);
    const loanAccountId = String(payload.loanAccountId || "").trim();
    const fundingAccountId = String(payload.fundingAccountId || "").trim();
    const valueDate = String(payload.valueDate || getCairoTodayIso()).trim().slice(0, 10);
    const principalAmount = round2(Math.max(0, Number(payload.principalAmount) || 0));
    const interestAmount = round2(Math.max(0, Number(payload.interestAmount) || 0));
    const feeAmount = round2(Math.max(0, Number(payload.feeAmount) || 0));
    const totalCashOut = round2(principalAmount + interestAmount + feeAmount);
    const installmentNo = payload.installmentNo != null ? Number(payload.installmentNo) : null;
    const scheduleKey = String(payload.scheduleKey || "").trim();
    const refNumber = String(payload.refNumber || "").trim();
    const descriptionInput = String(payload.description || "").trim();
    const targetStatus = normalizeBankTxStatus(payload.status || "not_yet");
    const isCleared = targetStatus === "done";

    if (!loanAccountId) {
      throw new HttpsError("invalid-argument", "loanAccountId is required.");
    }
    if (fundingAccountId && fundingAccountId === loanAccountId) {
      throw new HttpsError(
        "invalid-argument",
        "Funding current account cannot be the same as the loan account."
      );
    }
    if (totalCashOut <= 0) {
      throw new HttpsError(
        "invalid-argument",
        "Total installment payment (Principal + Interest + Fees) must be > 0."
      );
    }

    const nowIso = new Date().toISOString();
    const dateCompact = valueDate.replace(/-/g, "") || nowIso.slice(0, 10).replace(/-/g, "");
    const counterId = `bank_tx_${dateCompact}`;

    const linksSnap = await db.collection("system_config").doc("accounting_links").get();
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

    const result = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_counters").doc(counterId);
      const loanRef = db.collection("corporate_banks").doc(loanAccountId);
      const fundingRef = fundingAccountId
        ? db.collection("corporate_banks").doc(fundingAccountId)
        : null;

      const [counterSnap, loanSnap, fundingSnap] = await Promise.all([
        tx.get(counterRef),
        tx.get(loanRef),
        fundingRef ? tx.get(fundingRef) : Promise.resolve(null),
      ]);

      if (!loanSnap.exists) {
        throw new HttpsError("not-found", `Loan account ${loanAccountId} not found.`);
      }
      const loanData = loanSnap.data() || {};
      if (fundingRef && !fundingSnap?.exists) {
        throw new HttpsError("not-found", `Funding account ${fundingAccountId} not found.`);
      }
      const fundingData = fundingSnap?.exists ? fundingSnap.data() : null;

      const seq = prepareSequentialCounterFromSnap(counterSnap, counterRef, `BNK-${dateCompact}-`, 4);
      const primaryTxId = seq.formattedId || seq.id;
      const loanGlCode = resolveServerBankGlCode(loanData, accountingLinks) || "20204";
      const fundingGlCode = fundingData
        ? resolveServerBankGlCode(fundingData, accountingLinks) || "1020102"
        : accountingLinks?.corporateBanksAccount?.primaryCode || "1020102";

      const loanLabel = loanData.bankNameAr || loanData.accountLabel || loanAccountId;
      const fundingLabel = fundingData
        ? fundingData.bankNameAr || fundingData.accountLabel || fundingAccountId
        : "السداد النقدي / البنكي";
      const desc =
        descriptionInput ||
        `سداد قسط قرض${installmentNo ? ` #${installmentNo}` : ""} — ${loanLabel}`;

      // Primary row goes on Funding Account (totalCashOut outflow) when selected,
      // and a linked loan-principal reduction row reduces the Loan account balance so BOTH ledgers balance.
      if (fundingData) {
        const primaryDoc = {
          id: primaryTxId,
          bankAccountId: fundingAccountId,
          bankGroup: fundingData.bankGroup || "",
          bankAccountNameAr: fundingLabel,
          bankAccountNameEn: fundingData.accountLabel || fundingData.bankNameEn || fundingAccountId,
          currency: fundingData.currency || loanData.currency || "EGP",
          tranxType: "installment",
          tranxTypeLabelAr: "قسط قرض / تمويل",
          tranxTypeLabelEn: "Loan Installment",
          postingDate: isCleared ? valueDate : getCairoTodayIso(),
          expectedValueDate: valueDate,
          valueDate: isCleared ? valueDate : "",
          status: targetStatus,
          debit: 0,
          credit: totalCashOut,
          feeAmount: 0,
          toOwnAccountId: loanAccountId,
          toOwnAccountNameAr: loanLabel,
          facilityAccountId: loanAccountId,
          scheduleKey,
          facilityPrincipalAmount: principalAmount,
          facilityInterestAmount: interestAmount,
          facilityFeeAmount: feeAmount,
          installmentNo,
          counterAccountCode: loanGlCode,
          counterAccountNameAr: "القروض قصيرة الأجل وتكلفة التمويل",
          refNumber,
          description: desc,
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tx.set(db.collection("bank_transactions").doc(primaryTxId), primaryDoc);
        if (isCleared) {
          applyBankBalanceMutationInTx(tx, fundingRef, fundingData, -totalCashOut, nowIso);
        }

        if (isCleared && principalAmount > 0) {
          const loanPrincipalChildId = `${primaryTxId}.4`;
          tx.set(db.collection("bank_transactions").doc(loanPrincipalChildId), {
            id: loanPrincipalChildId,
            parentTxId: primaryTxId,
            linkKind: "facility_principal",
            bankAccountId: loanAccountId,
            bankGroup: loanData.bankGroup || "",
            bankAccountNameAr: loanLabel,
            bankAccountNameEn: loanData.accountLabel || loanData.bankNameEn || loanAccountId,
            currency: loanData.currency || "EGP",
            tranxType: "installment",
            tranxTypeLabelAr: "سداد أصل قرض",
            tranxTypeLabelEn: "Loan Principal Settlement",
            postingDate: valueDate,
            expectedValueDate: valueDate,
            valueDate,
            status: "done",
            debit: principalAmount,
            credit: 0,
            feeAmount: 0,
            toOwnAccountId: fundingAccountId,
            toOwnAccountNameAr: fundingLabel,
            facilityAccountId: loanAccountId,
            installmentNo,
            counterAccountCode: fundingGlCode,
            refNumber,
            description: `تخفيض أصل القرض (${desc})`,
            isTaxOfficial: true,
            isRevised: false,
            isDeleted: false,
            attachments: [],
            createdBy: actor.effectiveUserName,
            createdByUserId: actor.effectiveUserId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      } else {
        tx.set(db.collection("bank_transactions").doc(primaryTxId), {
          id: primaryTxId,
          bankAccountId: loanAccountId,
          bankGroup: loanData.bankGroup || "",
          bankAccountNameAr: loanLabel,
          bankAccountNameEn: loanData.accountLabel || loanData.bankNameEn || loanAccountId,
          currency: loanData.currency || "EGP",
          tranxType: "installment",
          tranxTypeLabelAr: "قسط قرض / تمويل",
          tranxTypeLabelEn: "Loan Installment",
          postingDate: isCleared ? valueDate : getCairoTodayIso(),
          expectedValueDate: valueDate,
          valueDate: isCleared ? valueDate : "",
          status: targetStatus,
          debit: isCleared ? principalAmount : 0,
          credit: isCleared ? 0 : totalCashOut,
          feeAmount: 0,
          facilityAccountId: loanAccountId,
          scheduleKey,
          facilityPrincipalAmount: principalAmount,
          facilityInterestAmount: interestAmount,
          facilityFeeAmount: feeAmount,
          installmentNo,
          counterAccountCode: fundingGlCode,
          refNumber,
          description: desc,
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      let jeId = null;
      if (isCleared) {
        const prevPaidList = Array.isArray(loanData.paidInstallmentNos)
          ? loanData.paidInstallmentNos.map((n) => Number(n))
          : [];
        const nextPaidList =
          installmentNo && !prevPaidList.includes(installmentNo)
            ? [...prevPaidList, installmentNo].sort((a, b) => a - b)
            : prevPaidList;

        applyBankBalanceMutationInTx(tx, loanRef, loanData, principalAmount, nowIso, {
          paidInstallmentNos: nextPaidList,
        });

        // Split Journal Entry: 20204 Principal + 3020302 Interest + 3020301 Fees vs Funding Bank GL
        const jeLines = [];
        if (principalAmount > 0) {
          jeLines.push({
            accountCode: loanGlCode,
            accountNameAr: "القروض قصيرة الأجل والتسهيلات",
            nature: "debit",
            debit: principalAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: loanAccountId,
            subledgerName: loanLabel,
            notes: `${desc} — أصل القرض`,
          });
        }
        if (interestAmount > 0) {
          jeLines.push({
            accountCode: "3020302",
            accountNameAr: "مصروف فوائد قروض",
            nature: "debit",
            debit: interestAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: loanAccountId,
            subledgerName: loanLabel,
            notes: `${desc} — الفائدة`,
          });
        }
        if (feeAmount > 0) {
          jeLines.push({
            accountCode: "3020301",
            accountNameAr: "مصروف ورسوم بنكية",
            nature: "debit",
            debit: feeAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: loanAccountId,
            subledgerName: loanLabel,
            notes: `${desc} — مصاريف إدارية / دمغة`,
          });
        }
        jeLines.push({
          accountCode: fundingGlCode,
          accountNameAr: fundingLabel,
          nature: "credit",
          debit: 0,
          credit: totalCashOut,
          subledgerType: "bank",
          subledgerId: fundingAccountId || loanAccountId,
          subledgerName: fundingLabel,
          notes: desc,
        });

        const { totalDebit, totalCredit } = assertBalancedJournalEntryServer({ lines: jeLines });
        jeId = `JE-BNK-${primaryTxId}`;
        tx.set(db.collection("journal_entries").doc(jeId), {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "bank_transaction",
          sourceCollection: "bank_transactions",
          originType: "loan_installment",
          sourceDocId: primaryTxId,
          bankAccountId: fundingAccountId || loanAccountId,
          bankId: loanAccountId,
          docLabelAr: "سداد قسط قرض (أصل + فائدة + رسوم)",
          docLabelEn: "Loan Installment Settlement (Split GL)",
          entryDate: valueDate,
          referenceNumber: refNumber || primaryTxId,
          descriptionAr: desc,
          descriptionEn: `Loan installment split — ${loanAccountId}`,
          status: "posted",
          streamType: "accrual",
          lines: jeLines,
          totalDebit,
          totalCredit,
          isBalanced: true,
          isTaxOfficial: true,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      seq.commitCounter(tx, { updatedAt: nowIso });
      writeAuditLogInTx(tx, db, {
        action: isCleared ? "post_loan_installment" : "schedule_loan_installment",
        module: "finance",
        collectionName: "bank_transactions",
        docId: primaryTxId,
        actor,
        summary: `${isCleared ? "Posted" : "Scheduled"} (${targetStatus}) loan installment ${primaryTxId} on ${loanAccountId} (Principal=${principalAmount}, Interest=${interestAmount}, Fees=${feeAmount})`,
        after: { loanAccountId, fundingAccountId, installmentNo, status: targetStatus, principalAmount, interestAmount, feeAmount },
      });

      return { id: primaryTxId, jeId, status: targetStatus, totalCashOut };
    });

    return { ok: true, ...result };
  }
);

// ─── 3. Overdraft Monthly/Quarterly Interest & Commissions Posting ───────────
export const financePostOverdraftCharges = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const actor = resolveActorIdentity(caller, payload.currentUser);
    const overdraftAccountId = String(payload.overdraftAccountId || "").trim();
    const valueDate = String(payload.valueDate || getCairoTodayIso()).trim().slice(0, 10);
    const interestAmount = round2(Math.max(0, Number(payload.interestAmount) || 0));
    const feeAmount = round2(Math.max(0, Number(payload.feeAmount) || 0));
    const totalCharges = round2(interestAmount + feeAmount);
    const descriptionInput = String(payload.description || "").trim();
    const scheduleKey = String(payload.scheduleKey || "").trim();
    const targetStatus = normalizeBankTxStatus(payload.status || "expected");
    const isCleared = targetStatus === "done";

    if (!overdraftAccountId) {
      throw new HttpsError("invalid-argument", "overdraftAccountId is required.");
    }
    if (totalCharges <= 0) {
      throw new HttpsError("invalid-argument", "Interest + Fees total must be > 0.");
    }

    const nowIso = new Date().toISOString();
    const dateCompact = valueDate.replace(/-/g, "");
    const counterId = `bank_tx_${dateCompact}`;
    const linksSnap = await db.collection("system_config").doc("accounting_links").get();
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

    const result = await db.runTransaction(async (tx) => {
      const counterRef = db.collection("system_counters").doc(counterId);
      const odRef = db.collection("corporate_banks").doc(overdraftAccountId);
      const [counterSnap, odSnap] = await Promise.all([tx.get(counterRef), tx.get(odRef)]);
      if (!odSnap.exists) {
        throw new HttpsError("not-found", `Overdraft account ${overdraftAccountId} not found.`);
      }
      const odData = odSnap.data() || {};
      const odGl = resolveServerBankGlCode(odData, accountingLinks) || "20204";
      const odLabel = odData.bankNameAr || odData.accountLabel || overdraftAccountId;
      const desc = descriptionInput || `فوائد وعمولات تسهيل جاري مدين — ${odLabel}`;

      const seq = prepareSequentialCounterFromSnap(counterSnap, counterRef, `BNK-${dateCompact}-`, 4);
      const txId = seq.formattedId || seq.id;

      tx.set(db.collection("bank_transactions").doc(txId), {
        id: txId,
        bankAccountId: overdraftAccountId,
        bankGroup: odData.bankGroup || "",
        bankAccountNameAr: odLabel,
        bankAccountNameEn: odData.accountLabel || odData.bankNameEn || overdraftAccountId,
        currency: odData.currency || "EGP",
        tranxType: interestAmount > 0 ? "interest" : "fees",
        tranxTypeLabelAr: interestAmount > 0 ? "فائدة مدينة / تسهيل" : "عمولات ومصاريف تسهيل",
        tranxTypeLabelEn: interestAmount > 0 ? "Overdraft Debit Interest" : "Overdraft Commissions",
        postingDate: isCleared ? valueDate : getCairoTodayIso(),
        expectedValueDate: valueDate,
        valueDate: isCleared ? valueDate : "",
        status: targetStatus,
        debit: 0,
        credit: interestAmount > 0 ? interestAmount : feeAmount,
        feeAmount: interestAmount > 0 ? feeAmount : 0,
        facilityAccountId: overdraftAccountId,
        scheduleKey,
        counterAccountCode: interestAmount > 0 ? "3020302" : "3020301",
        refNumber: String(payload.refNumber || "").trim(),
        description: desc,
        isTaxOfficial: true,
        isRevised: false,
        isDeleted: false,
        attachments: [],
        createdBy: actor.effectiveUserName,
        createdByUserId: actor.effectiveUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      if (isCleared && interestAmount > 0 && feeAmount > 0) {
        tx.set(db.collection("bank_transactions").doc(`${txId}.2`), {
          id: `${txId}.2`,
          parentTxId: txId,
          linkKind: "fee",
          bankAccountId: overdraftAccountId,
          bankGroup: odData.bankGroup || "",
          bankAccountNameAr: odLabel,
          bankAccountNameEn: odData.accountLabel || odData.bankNameEn || overdraftAccountId,
          currency: odData.currency || "EGP",
          tranxType: "fees",
          tranxTypeLabelAr: "عمولات جاري مدين ودمغة نسبية",
          tranxTypeLabelEn: "Overdraft Peak Commission & Stamp Duty",
          postingDate: valueDate,
          expectedValueDate: valueDate,
          valueDate,
          status: "done",
          debit: 0,
          credit: feeAmount,
          feeAmount: 0,
          counterAccountCode: "3020301",
          description: `عمولة أعلى رصيد مدين / دمغة نسبية (${txId})`,
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      let jeId = null;
      if (isCleared) {
        applyBankBalanceMutationInTx(tx, odRef, odData, -totalCharges, nowIso);

        const jeLines = [];
        if (interestAmount > 0) {
          jeLines.push({
            accountCode: "3020302",
            accountNameAr: "مصروف فوائد قروض وتسهيلات",
            nature: "debit",
            debit: interestAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: overdraftAccountId,
            subledgerName: odLabel,
            notes: desc,
          });
        }
        if (feeAmount > 0) {
          jeLines.push({
            accountCode: "3020301",
            accountNameAr: "عمولات ومصاريف بنكية",
            nature: "debit",
            debit: feeAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: overdraftAccountId,
            subledgerName: odLabel,
            notes: "عمولة أعلى رصيد مدين / دمغة نسبية",
          });
        }
        jeLines.push({
          accountCode: odGl,
          accountNameAr: odLabel,
          nature: "credit",
          debit: 0,
          credit: totalCharges,
          subledgerType: "bank",
          subledgerId: overdraftAccountId,
          subledgerName: odLabel,
          notes: desc,
        });

        const { totalDebit, totalCredit } = assertBalancedJournalEntryServer({ lines: jeLines });
        jeId = `JE-BNK-${txId}`;
        tx.set(db.collection("journal_entries").doc(jeId), {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "bank_transaction",
          sourceCollection: "bank_transactions",
          originType: "overdraft_charges",
          sourceDocId: txId,
          bankAccountId: overdraftAccountId,
          bankId: overdraftAccountId,
          docLabelAr: "فوائد وعمولات تسهيل جاري مدين",
          docLabelEn: "Overdraft Interest & Commissions",
          entryDate: valueDate,
          referenceNumber: txId,
          descriptionAr: desc,
          descriptionEn: `Overdraft charges — ${overdraftAccountId}`,
          status: "posted",
          streamType: "accrual",
          lines: jeLines,
          totalDebit,
          totalCredit,
          isBalanced: true,
          isTaxOfficial: true,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      seq.commitCounter(tx, { updatedAt: nowIso });
      writeAuditLogInTx(tx, db, {
        action: isCleared ? "post_overdraft_charges" : "schedule_overdraft_charges",
        module: "finance",
        collectionName: "bank_transactions",
        docId: txId,
        actor,
        summary: `${isCleared ? "Posted" : "Scheduled"} (${targetStatus}) overdraft charges ${txId} on ${overdraftAccountId} (Interest=${interestAmount}, Fees=${feeAmount})`,
        after: { overdraftAccountId, status: targetStatus, interestAmount, feeAmount },
      });

      return { id: txId, jeId, status: targetStatus, totalCharges };
    });

    return { ok: true, ...result };
  }
);

export const financePushFacilityScheduleToLedger = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const actor = resolveActorIdentity(caller, payload.currentUser);
    const accountId = String(payload.accountId || "").trim();
    const facilityType = String(payload.facilityType || "loan").trim().toLowerCase();
    const entries = Array.isArray(payload.entries) ? payload.entries : [];

    if (!accountId) {
      throw new HttpsError("invalid-argument", "accountId is required.");
    }
    if (!["loan", "overdraft"].includes(facilityType)) {
      throw new HttpsError("invalid-argument", "facilityType must be 'loan' or 'overdraft'.");
    }
    if (entries.length === 0) {
      return { ok: true, createdCount: 0, skippedCount: 0, createdIds: [] };
    }

    const defaultStatus = facilityType === "overdraft" ? "expected" : "not_yet";
    const nowIso = new Date().toISOString();
    const todayIso = getCairoTodayIso();
    const dateCompact = todayIso.replace(/-/g, "");
    const counterRef = db.collection("system_counters").doc(`bank_tx_${dateCompact}`);

    const [facilitySnap, existingSnap, linksSnap] = await Promise.all([
      db.collection("corporate_banks").doc(accountId).get(),
      db.collection("bank_transactions").where("facilityAccountId", "==", accountId).get(),
      db.collection("system_config").doc("accounting_links").get(),
    ]);

    if (!facilitySnap.exists) {
      throw new HttpsError("not-found", `Facility account ${accountId} not found.`);
    }
    const facilityData = facilitySnap.data() || {};
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};
    const facilityLabel = facilityData.bankNameAr || facilityData.accountLabel || accountId;
    const facilityGlCode = resolveServerBankGlCode(facilityData, accountingLinks) || "20204";

    const existingScheduleKeys = new Set();
    existingSnap.forEach((d) => {
      const data = d.data() || {};
      if (!data.isDeleted && data.scheduleKey) {
        existingScheduleKeys.add(String(data.scheduleKey));
      }
    });

    const uniqueFundingIds = Array.from(
      new Set(entries.map((e) => String(e.fundingAccountId || "").trim()).filter((id) => id && id !== accountId))
    );
    const fundingSnaps = await Promise.all(
      uniqueFundingIds.map((fid) => db.collection("corporate_banks").doc(fid).get())
    );
    const fundingMap = new Map();
    fundingSnaps.forEach((s) => {
      if (s.exists) fundingMap.set(s.id, { id: s.id, ...s.data() });
    });

    const pendingEntries = entries.filter((ent) => {
      const sk = String(ent.scheduleKey || "").trim();
      const amt = round2(Number(ent.amount) || 0);
      return sk && !existingScheduleKeys.has(sk) && amt > 0;
    });

    const skippedCount = entries.length - pendingEntries.length;
    if (pendingEntries.length === 0) {
      return { ok: true, createdCount: 0, skippedCount, createdIds: [] };
    }

    const createdIds = await db.runTransaction(async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const currSeq = counterSnap.exists ? Number(counterSnap.data()?.lastSeq || counterSnap.data()?.seq || 0) : 0;
      const ids = [];

      pendingEntries.forEach((ent, idx) => {
        const nextNum = currSeq + idx + 1;
        const txId = `BNK-${dateCompact}-${String(nextNum).padStart(4, "0")}`;
        const fId = String(ent.fundingAccountId || "").trim();
        const fundingAcc = fId && fId !== accountId ? fundingMap.get(fId) : null;
        const targetBankId = fundingAcc ? fundingAcc.id : accountId;
        const targetBankData = fundingAcc || facilityData;
        const dueDate = String(ent.dueDate || todayIso).trim().slice(0, 10);
        const amt = round2(Number(ent.amount) || 0);
        const principalAmount = round2(Number(ent.principalAmount) || 0);
        const interestAmount = round2(Number(ent.interestAmount) || 0);
        const feeAmount = round2(Number(ent.feeAmount) || 0);
        const rowStatus = normalizeBankTxStatus(ent.status || defaultStatus);
        const safeStatus = rowStatus === "done" ? defaultStatus : rowStatus;

        tx.set(db.collection("bank_transactions").doc(txId), {
          id: txId,
          bankAccountId: targetBankId,
          bankGroup: targetBankData.bankGroup || "",
          bankAccountNameAr: targetBankData.bankNameAr || targetBankData.accountLabel || targetBankId,
          bankAccountNameEn: targetBankData.accountLabel || targetBankData.bankNameEn || targetBankId,
          currency: targetBankData.currency || facilityData.currency || "EGP",
          tranxType: facilityType === "overdraft" ? "interest" : "installment",
          tranxTypeLabelAr: facilityType === "overdraft" ? "فائدة مدينة مجدولة" : "قسط قرض / تمويل",
          tranxTypeLabelEn: facilityType === "overdraft" ? "Scheduled Overdraft Interest" : "Loan Installment",
          postingDate: todayIso,
          expectedValueDate: dueDate,
          valueDate: "",
          status: safeStatus,
          debit: 0,
          credit: amt,
          feeAmount: 0,
          toOwnAccountId: fundingAcc ? accountId : "",
          toOwnAccountNameAr: fundingAcc ? facilityLabel : "",
          facilityAccountId: accountId,
          scheduleKey: String(ent.scheduleKey),
          installmentNo: ent.installmentNo != null ? Number(ent.installmentNo) : null,
          facilityPrincipalAmount: principalAmount,
          facilityInterestAmount: interestAmount,
          facilityFeeAmount: feeAmount,
          counterAccountCode: facilityType === "overdraft" ? "3020302" : facilityGlCode,
          counterAccountNameAr: facilityType === "overdraft" ? "مصروف فوائد قروض وتسهيلات" : facilityLabel,
          refNumber: String(ent.scheduleKey),
          description: String(ent.description || "").trim(),
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        ids.push(txId);
      });

      const finalSeq = currSeq + pendingEntries.length;
      tx.set(
        counterRef,
        {
          lastSeq: finalSeq,
          seq: finalSeq,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "push_facility_schedule_to_ledger",
        module: "finance",
        collectionName: "bank_transactions",
        docId: accountId,
        actor,
        summary: `Pushed ${ids.length} ${facilityType} schedule items (${defaultStatus}) for ${accountId}`,
        after: { accountId, facilityType, createdCount: ids.length, skippedCount },
      });

      return ids;
    });

    return {
      ok: true,
      createdCount: createdIds.length,
      skippedCount,
      createdIds,
      defaultStatus,
    };
  }
);

// ─── 4. Vendor-Agnostic Free AI NAV Lookup & Provider Configuration ───────────

async function fetchPublicSearchRssSnippets(query) {
  try {
    const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; TawoosERP/1.0)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = itemRegex.exec(xml)) !== null && items.length < 8) {
      const block = m[1];
      const title = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
      const link = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "";
      const desc = (block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || "";
      const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || "";
      items.push({
        title: title.replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
        link: link.trim(),
        description: desc.replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
        pubDate: pubDate.trim(),
      });
    }
    return items;
  } catch {
    return [];
  }
}

function parseStrictJsonFromModelText(text) {
  const cleaned = String(text || "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function resolveActiveAiConfig(db) {
  const secretSnap = await db.collection("system_secrets").doc("ai_nav_provider").get();
  if (secretSnap.exists) {
    const d = secretSnap.data() || {};
    if (d.apiKey) {
      return {
        provider: d.provider || "gemini",
        apiKey: String(d.apiKey),
        model: String(d.model || ""),
        baseUrl: String(d.baseUrl || ""),
      };
    }
  }
  const envGemini = process.env.GEMINI_API_KEY || "";
  if (envGemini) {
    return { provider: "gemini", apiKey: envGemini, model: "gemini-2.5-flash", baseUrl: "" };
  }
  const envGeneric = process.env.AI_NAV_API_KEY || "";
  if (envGeneric) {
    return {
      provider: process.env.AI_NAV_PROVIDER || "groq",
      apiKey: envGeneric,
      model: process.env.AI_NAV_MODEL || "",
      baseUrl: process.env.AI_NAV_BASE_URL || "",
    };
  }
  return { provider: "none", apiKey: "", model: "", baseUrl: "" };
}

function resolveFundPortalHint(fundName = "", bankGroup = "", bankAccountId = "") {
  const hay = `${fundName} ${bankGroup} ${bankAccountId}`.toLowerCase();
  if (hay.includes("osoul") || hay.includes("أصول") || bankAccountId === "BANK-12" || String(bankGroup).toUpperCase() === "CIB") {
    return "https://www.cibeg.com/en/personal/fund-prices";
  }
  if (hay.includes("themar") || hay.includes("ثمار") || bankAccountId === "BANK-02" || String(bankGroup).toUpperCase() === "QNB") {
    return "https://www.qnb.com.eg/sites/qnb/qnbegypt/page/en/enmutualfunds.html";
  }
  return "";
}

function normalizeProviderModel(provider, rawModel) {
  const m = String(rawModel || "").trim();
  if (provider === "groq") {
    if (!m || m === "groq/compound" || m === "groq/compound-mini" || m === "llama-3.3-70b-versatile") {
      return "openai/gpt-oss-120b";
    }
    return m;
  }
  if (provider === "openrouter") {
    return m || "openrouter/free";
  }
  if (provider === "gemini") {
    return m || "gemini-2.5-flash";
  }
  return m || "gpt-4o-mini";
}

async function lookupFundNavViaConfiguredProvider({ fundName, bankGroup, bankAccountId = "", config }) {
  const todayIso = getCairoTodayIso();
  const portalHint = resolveFundPortalHint(fundName, bankGroup, bankAccountId);
  const query = `${fundName} ${bankGroup || ""} Egypt mutual fund EGP NAV unit price`;
  const prompt = `Find the most recent published Net Asset Value (NAV / unit price) in EGP for the Egyptian mutual fund "${fundName}" (${bankGroup || "Egypt"}).
${portalHint ? `Official bank page reference: ${portalHint}\n` : ""}Today in Cairo is ${todayIso}.
Return ONLY valid JSON with these exact keys (no extra prose outside JSON):
{
  "price": <number or null>,
  "asOfDate": "<YYYY-MM-DD exact date the price is published for, or empty string>",
  "sourceUrl": "<source URL if known>",
  "sourceLabel": "<short publisher name>",
  "confidence": "high" | "medium" | "low",
  "notes": "<short caveat if any>"
}`;

  if (config.provider === "gemini" && config.apiKey) {
    const model = config.model || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.1 },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const json = await res.json();
    const candidate = json?.candidates?.[0];
    const text = (candidate?.content?.parts || []).map((p) => p.text || "").join("\n");
    const parsed = parseStrictJsonFromModelText(text) || {};
    const groundingUri =
      candidate?.groundingMetadata?.groundingChunks?.[0]?.web?.uri || "";
    const priceNum = Number(parsed.price);
    return {
      providerUsed: `gemini (${model})`,
      price: Number.isFinite(priceNum) && priceNum > 0 ? round4(priceNum) : null,
      asOfDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.asOfDate || ""))
        ? parsed.asOfDate
        : "",
      sourceUrl: parsed.sourceUrl || groundingUri,
      sourceLabel: parsed.sourceLabel || "Gemini Search Grounding",
      confidence: parsed.confidence || "medium",
      notes: parsed.notes || "",
    };
  }

  if (
    ["groq", "openrouter", "custom_openai"].includes(config.provider) &&
    config.apiKey
  ) {
    const resolvedModel = normalizeProviderModel(config.provider, config.model);
    const useGroqBrowserSearch =
      config.provider === "groq" && resolvedModel.includes("gpt-oss");
    const snippets = useGroqBrowserSearch ? [] : await fetchPublicSearchRssSnippets(query);
    const defaultUrl =
      config.provider === "groq"
        ? "https://api.groq.com/openai/v1/chat/completions"
        : config.provider === "openrouter"
          ? "https://openrouter.ai/api/v1/chat/completions"
          : assertSafeHttpsUrl(config.baseUrl);

    const snippetBlock = useGroqBrowserSearch
      ? "\n\nUse the browser_search tool to look up the latest published EGP NAV/unit price and its exact date (e.g., on the official bank portal or Mubasher) before answering."
      : snippets.length
        ? `\n\nPublic web search snippets:\n${snippets
            .map((s, idx) => `${idx + 1}. ${s.title} (${s.link})\n   ${s.description}`)
            .join("\n")}`
        : "\n\n(No RSS snippets matched; use verified built-in web tools if supported, otherwise return price: null.)";

    const requestBody = {
      model: resolvedModel,
      messages: [
        {
          role: "system",
          content:
            "You extract latest Egyptian mutual fund EGP unit prices strictly as JSON. Never invent numbers.",
        },
        { role: "user", content: `${prompt}${snippetBlock}` },
      ],
    };

    if (useGroqBrowserSearch) {
      requestBody.temperature = 1;
      requestBody.max_completion_tokens = 2048;
      requestBody.top_p = 1;
      requestBody.stream = false;
      requestBody.tool_choice = "required";
      requestBody.tools = [{ type: "browser_search" }];
    } else {
      requestBody.temperature = 0.1;
    }

    const res = await fetch(defaultUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(useGroqBrowserSearch ? 35000 : 20000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`${config.provider} HTTP ${res.status}: ${errText.slice(0, 220)}`);
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || "";
    const parsed = parseStrictJsonFromModelText(text) || {};
    const priceNum = Number(parsed.price);
    return {
      providerUsed: `${config.provider} (${resolvedModel}${useGroqBrowserSearch ? " + browser_search" : ""})`,
      price: Number.isFinite(priceNum) && priceNum > 0 ? round4(priceNum) : null,
      asOfDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.asOfDate || ""))
        ? parsed.asOfDate
        : "",
      sourceUrl: parsed.sourceUrl || portalHint || snippets[0]?.link || "",
      sourceLabel: parsed.sourceLabel || config.provider,
      confidence: parsed.confidence || "medium",
      notes: parsed.notes || "",
    };
  }

  return {
    providerUsed: "none",
    price: null,
    asOfDate: "",
    sourceUrl: "",
    sourceLabel: "",
    confidence: "low",
    notes: "No AI API provider key is configured yet. Enter price manually or add any free AI key in Settings.",
  };
}

export const financeGetAiNavConfigStatus = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can inspect AI NAV provider config.");
    }
    const db = getFirestore();
    const snap = await db.collection("system_secrets").doc("ai_nav_provider").get();
    const data = snap.exists ? snap.data() || {} : {};
    const hasEnvFallback = Boolean(process.env.GEMINI_API_KEY || process.env.AI_NAV_API_KEY);
    return {
      configured: Boolean(data.apiKey) || hasEnvFallback,
      source: data.apiKey ? "system_secrets" : hasEnvFallback ? "env" : "none",
      provider: data.provider || (process.env.GEMINI_API_KEY ? "gemini" : "gemini"),
      model: normalizeProviderModel(
        data.provider || (process.env.GEMINI_API_KEY ? "gemini" : "gemini"),
        data.model
      ),
      baseUrl: data.baseUrl || "",
      updatedAt: data.updatedAt || null,
    };
  }
);

export const financeSaveAiNavConfig = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can configure AI NAV provider keys.");
    }
    const payload = request.data || {};
    const provider = String(payload.provider || "gemini").trim().toLowerCase();
    const apiKey = String(payload.apiKey || "").trim();
    const model = String(payload.model || "").trim();
    const baseUrl = String(payload.baseUrl || "").trim();
    const clearKey = Boolean(payload.clearKey);

    if (!["gemini", "groq", "openrouter", "custom_openai"].includes(provider)) {
      throw new HttpsError("invalid-argument", "Unsupported AI provider.");
    }
    const validatedBaseUrl =
      provider === "custom_openai" && !clearKey ? assertSafeHttpsUrl(baseUrl) : baseUrl;

    const db = getFirestore();
    const ref = db.collection("system_secrets").doc("ai_nav_provider");
    const nowIso = new Date().toISOString();

    if (clearKey) {
      await ref.delete();
      return { ok: true, configured: false };
    }

    const existing = await ref.get();
    const resolvedKey = apiKey || (existing.exists ? existing.data()?.apiKey : "");
    if (!resolvedKey) {
      throw new HttpsError("invalid-argument", "API Key is required.");
    }

    await ref.set(
      {
        provider,
        apiKey: resolvedKey,
        model,
        baseUrl: validatedBaseUrl,
        updatedBy: caller.erpUserId,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    return { ok: true, configured: true, provider, model };
  }
);

async function runFundCandidateFetch({ db, bankAccountId = null, actor = null }) {
  const config = await resolveActiveAiConfig(db);
  const banksSnap = bankAccountId
    ? await Promise.all([db.collection("corporate_banks").doc(bankAccountId).get()])
    : await db
        .collection("corporate_banks")
        .where("accountType", "==", "investment")
        .get()
        .then((snap) => snap.docs);

  const docs = Array.isArray(banksSnap) ? banksSnap : [];
  const nowIso = new Date().toISOString();
  const results = [];

  for (const snap of docs) {
    if (!snap.exists) continue;
    const acc = snap.data() || {};
    if (acc.accountType !== "investment" || acc.unitBased === false) continue;

    const fundName = acc.fundName || acc.accountLabel || acc.bankNameEn || snap.id;
    let candidate;
    try {
      const lookup = await lookupFundNavViaConfiguredProvider({
        fundName,
        bankGroup: acc.bankGroup,
        bankAccountId: snap.id,
        config,
      });
      candidate = {
        price: lookup.price,
        asOfDate: lookup.asOfDate || "",
        sourceUrl: lookup.sourceUrl || "",
        sourceLabel: lookup.sourceLabel || "",
        providerUsed: lookup.providerUsed,
        confidence: lookup.confidence || "medium",
        notes: lookup.notes || "",
        fetchedAtIso: nowIso,
        status: lookup.price ? "pending_confirm" : "manual_required",
        requestedBy: actor?.effectiveUserName || "11:00 AM Scheduler",
      };
    } catch (err) {
      candidate = {
        price: null,
        asOfDate: "",
        sourceUrl: "",
        sourceLabel: config.provider,
        providerUsed: config.provider,
        confidence: "low",
        notes: err?.message || "Lookup failed",
        fetchedAtIso: nowIso,
        status: "error",
      };
    }

    await snap.ref.set(
      {
        pendingNavCandidate: candidate,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    results.push({ bankAccountId: snap.id, fundName, candidate });
  }

  return results;
}

export const financeFetchInvestmentFundNav = onCall(
  { region: FUNCTION_REGION, timeoutSeconds: 60 },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const actor = resolveActorIdentity(caller, payload.currentUser);
    const bankAccountId = String(payload.bankAccountId || "").trim() || null;

    const results = await runFundCandidateFetch({ db, bankAccountId, actor });
    return { ok: true, results };
  }
);

export const scheduledFetchInvestmentNavs = onSchedule(
  {
    region: FUNCTION_REGION,
    schedule: "0 11 * * 0-4",
    timeZone: "Africa/Cairo",
    timeoutSeconds: 120,
  },
  async () => {
    const db = getFirestore();
    const config = await resolveActiveAiConfig(db);
    if (config.provider === "none" || !config.apiKey) {
      return;
    }
    await runFundCandidateFetch({ db, bankAccountId: null, actor: null });
  }
);

// ─── 5. Investment Fund Daily NAV Confirmation & Single-Per-Day Ledger Upsert
export const financeApplyInvestmentNavUpdate = onCall(
  { region: FUNCTION_REGION },
  async (request) => {
    const caller = assertErpCaller(request);
    const db = getFirestore();
    await assertFinanceOrBankAdmin(caller, db);

    const payload = request.data || {};
    const actor = resolveActorIdentity(caller, payload.currentUser);
    const bankAccountId = String(payload.bankAccountId || "").trim();
    const asOfDate = String(payload.asOfDate || getCairoTodayIso()).trim().slice(0, 10);
    const unitPrice = round4(Number(payload.unitPrice) || 0);
    const heldUnitsOverride =
      payload.heldUnitsOverride !== undefined && payload.heldUnitsOverride !== null
        ? round4(Number(payload.heldUnitsOverride) || 0)
        : null;
    const actionType = String(payload.actionType || "nav_revaluation").trim();
    const unitDelta = round4(Number(payload.unitDelta) || 0);
    const fundingAccountId = String(payload.fundingAccountId || "").trim();
    const sourceUrl = String(payload.sourceUrl || "").trim();
    const notes = String(payload.notes || "").trim();

    if (!bankAccountId) {
      throw new HttpsError("invalid-argument", "bankAccountId is required.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
      throw new HttpsError("invalid-argument", "Valid YYYY-MM-DD asOfDate is required.");
    }
    if (unitPrice <= 0) {
      throw new HttpsError("invalid-argument", "unitPrice must be > 0.");
    }
    if (
      ["buy_units", "sell_units"].includes(actionType) &&
      (!fundingAccountId || unitDelta <= 0)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Buy/Redeem requires fundingAccountId and unitDelta > 0."
      );
    }

    const nowIso = new Date().toISOString();
    const dateCompact = asOfDate.replace(/-/g, "");
    const navTxId = `BNK-NAV-${bankAccountId}-${dateCompact}`;
    const navJeId = `JE-BNK-NAV-${bankAccountId}-${dateCompact}`;

    const linksSnap = await db.collection("system_config").doc("accounting_links").get();
    const accountingLinks = linksSnap.exists ? linksSnap.data() : {};

    const result = await db.runTransaction(async (tx) => {
      const bankRef = db.collection("corporate_banks").doc(bankAccountId);
      const navTxRef = db.collection("bank_transactions").doc(navTxId);
      const navJeRef = db.collection("journal_entries").doc(navJeId);
      const fundingRef = fundingAccountId
        ? db.collection("corporate_banks").doc(fundingAccountId)
        : null;
      const tradeCounterRef = ["buy_units", "sell_units"].includes(actionType)
        ? db.collection("system_counters").doc(`bank_tx_${dateCompact}`)
        : null;

      const [bankSnap, navTxSnap, navJeSnap, fundingSnap, tradeCounterSnap] =
        await Promise.all([
          tx.get(bankRef),
          tx.get(navTxRef),
          tx.get(navJeRef),
          fundingRef ? tx.get(fundingRef) : Promise.resolve(null),
          tradeCounterRef ? tx.get(tradeCounterRef) : Promise.resolve(null),
        ]);

      if (!bankSnap.exists) {
        throw new HttpsError("not-found", `Investment fund ${bankAccountId} not found.`);
      }
      const bankData = bankSnap.data() || {};
      if (fundingRef && !fundingSnap?.exists) {
        throw new HttpsError("not-found", `Funding account ${fundingAccountId} not found.`);
      }
      const fundingData = fundingSnap?.exists ? fundingSnap.data() : null;

      const bankGlCode = resolveServerBankGlCode(bankData, accountingLinks) || "1020102";
      const bankLabel = bankData.bankNameAr || bankData.accountLabel || bankAccountId;
      let workingUnits = round4(
        heldUnitsOverride !== null ? heldUnitsOverride : Number(bankData.heldUnits || 0)
      );
      let workingBalance = round2(
        Number(bankData.currentBalance ?? bankData.openingBalance ?? 0) || 0
      );

      // Step A: Optional Buy/Redeem Units transfer (atomic own-account transfer)
      let tradeTxId = null;
      if ((actionType === "buy_units" || actionType === "sell_units") && fundingData && unitDelta > 0) {
        const isBuy = actionType === "buy_units";
        const tradeAmount = round2(unitDelta * unitPrice);
        const seq = prepareSequentialCounterFromSnap(
          tradeCounterSnap,
          tradeCounterRef,
          `BNK-${dateCompact}-`,
          4
        );
        tradeTxId = seq.id;
        const fundingGlCode = resolveServerBankGlCode(fundingData, accountingLinks) || "1020102";
        const fundingLabel = fundingData.bankNameAr || fundingData.accountLabel || fundingAccountId;
        const tradeDesc = isBuy
          ? `شراء ${unitDelta} وثيقة في ${bankLabel} بسعر ${unitPrice}`
          : `استرداد ${unitDelta} وثيقة من ${bankLabel} بسعر ${unitPrice}`;

        tx.set(db.collection("bank_transactions").doc(tradeTxId), {
          id: tradeTxId,
          bankAccountId,
          bankGroup: bankData.bankGroup || "",
          bankAccountNameAr: bankLabel,
          bankAccountNameEn: bankData.accountLabel || bankData.bankNameEn || bankAccountId,
          currency: bankData.currency || "EGP",
          tranxType: isBuy ? "transfer_in" : "transfer_out",
          tranxTypeLabelAr: isBuy ? "اكتتاب / شراء وثائق" : "استرداد / بيع وثائق",
          tranxTypeLabelEn: isBuy ? "Fund Unit Subscription" : "Fund Unit Redemption",
          postingDate: asOfDate,
          expectedValueDate: asOfDate,
          valueDate: asOfDate,
          status: "done",
          debit: isBuy ? tradeAmount : 0,
          credit: isBuy ? 0 : tradeAmount,
          feeAmount: 0,
          toOwnAccountId: fundingAccountId,
          toOwnAccountNameAr: fundingLabel,
          counterAccountCode: fundingGlCode,
          description: tradeDesc,
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        tx.set(db.collection("bank_transactions").doc(`${tradeTxId}.3`), {
          id: `${tradeTxId}.3`,
          parentTxId: tradeTxId,
          linkKind: "own_mirror",
          bankAccountId: fundingAccountId,
          bankGroup: fundingData.bankGroup || "",
          bankAccountNameAr: fundingLabel,
          bankAccountNameEn: fundingData.accountLabel || fundingData.bankNameEn || fundingAccountId,
          currency: fundingData.currency || "EGP",
          tranxType: isBuy ? "transfer_out" : "transfer_in",
          tranxTypeLabelAr: isBuy ? "تحويل شراء وثائق" : "إيداع استرداد وثائق",
          tranxTypeLabelEn: isBuy ? "Fund Purchase Outflow" : "Fund Redemption Inflow",
          postingDate: asOfDate,
          expectedValueDate: asOfDate,
          valueDate: asOfDate,
          status: "done",
          debit: isBuy ? 0 : tradeAmount,
          credit: isBuy ? tradeAmount : 0,
          feeAmount: 0,
          toOwnAccountId: bankAccountId,
          toOwnAccountNameAr: bankLabel,
          description: tradeDesc,
          isTaxOfficial: true,
          isRevised: false,
          isDeleted: false,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdByUserId: actor.effectiveUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        applyBankBalanceMutationInTx(
          tx,
          fundingRef,
          fundingData,
          isBuy ? -tradeAmount : tradeAmount,
          nowIso
        );

        const jeTradeId = `JE-BNK-${tradeTxId}`;
        const tradeLines = [
          {
            accountCode: isBuy ? bankGlCode : fundingGlCode,
            accountNameAr: isBuy ? bankLabel : fundingLabel,
            nature: "debit",
            debit: tradeAmount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: isBuy ? bankAccountId : fundingAccountId,
            subledgerName: isBuy ? bankLabel : fundingLabel,
            notes: tradeDesc,
          },
          {
            accountCode: isBuy ? fundingGlCode : bankGlCode,
            accountNameAr: isBuy ? fundingLabel : bankLabel,
            nature: "credit",
            debit: 0,
            credit: tradeAmount,
            subledgerType: "bank",
            subledgerId: isBuy ? fundingAccountId : bankAccountId,
            subledgerName: isBuy ? fundingLabel : bankLabel,
            notes: tradeDesc,
          },
        ];
        assertBalancedJournalEntryServer({ lines: tradeLines });
        tx.set(db.collection("journal_entries").doc(jeTradeId), {
          id: jeTradeId,
          entryNumber: jeTradeId,
          sourceDocType: "bank_transaction",
          sourceCollection: "bank_transactions",
          originType: "fund_trade",
          sourceDocId: tradeTxId,
          bankAccountId,
          bankId: bankAccountId,
          docLabelAr: isBuy ? "اكتتاب وثائق صندوق استثمار" : "استرداد وثائق صندوق استثمار",
          docLabelEn: isBuy ? "Investment Fund Subscription" : "Investment Fund Redemption",
          entryDate: asOfDate,
          referenceNumber: tradeTxId,
          descriptionAr: tradeDesc,
          descriptionEn: tradeDesc,
          status: "posted",
          streamType: "accrual",
          lines: tradeLines,
          totalDebit: tradeAmount,
          totalCredit: tradeAmount,
          isBalanced: true,
          isTaxOfficial: true,
          attachments: [],
          createdBy: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        seq.commitCounter(tx, { updatedAt: nowIso });
        workingUnits = Math.max(0, round4(workingUnits + (isBuy ? unitDelta : -unitDelta)));
        workingBalance = round2(workingBalance + (isBuy ? tradeAmount : -tradeAmount));
      }

      // Step B: Strict 1-Per-Day NAV Revaluation Record (`BNK-NAV-${bankAccountId}-${YYYYMMDD}`)
      const existingNavTx = navTxSnap.exists && !navTxSnap.data()?.isDeleted ? navTxSnap.data() : null;
      const newMarketValue = round2(workingUnits * unitPrice);

      const prevDailyDelta = existingNavTx
        ? round2((Number(existingNavTx.debit) || 0) - (Number(existingNavTx.credit) || 0))
        : 0;
      const lockedBaseline = existingNavTx
        ? round2(
            Number(
              existingNavTx.navBaselineValue ??
                round2(workingBalance - prevDailyDelta)
            )
          )
        : workingBalance;

      // If trade occurred on top of an already-revalued same day, shift lockedBaseline proportionally
      const adjustedBaseline =
        existingNavTx && tradeTxId
          ? round2(lockedBaseline + (workingBalance - Number(bankData.currentBalance ?? 0)))
          : lockedBaseline;

      const cumulativeDailyDelta = round2(newMarketValue - adjustedBaseline);
      const incrementalBalanceChange = round2(
        (workingBalance - Number(bankData.currentBalance ?? bankData.openingBalance ?? 0)) +
          (cumulativeDailyDelta - prevDailyDelta)
      );

      const navDesc = `${
        existingNavTx ? "تحديث" : "تقييم"
      } عائد صندوق ${bankData.fundName || bankLabel} بتاريخ ${asOfDate} (${workingUnits} وثيقة × ${unitPrice} ج.م)${
        notes ? ` — ${notes}` : ""
      }`;

      if (cumulativeDailyDelta !== 0 || existingNavTx) {
        const counterGl = cumulativeDailyDelta >= 0 ? "4010203" : "3020302";
        const counterName =
          cumulativeDailyDelta >= 0 ? "إيرادات استثمارات بنكية" : "تغيرات تقييم استثمارات";
        const prevTrail = Array.isArray(existingNavTx?.auditTrail)
          ? existingNavTx.auditTrail
          : [];
        const newAuditEntry = {
          id: `AUD-${Date.now()}`,
          action: existingNavTx ? "same_day_nav_upsert" : "daily_nav_created",
          actorId: actor.effectiveUserId,
          actorName: actor.effectiveUserName,
          summaryAr: `${existingNavTx ? "تحديث السعر لنفس اليوم" : "اعتماد السعر اليومي"}: ${unitPrice} ج.م (${asOfDate})`,
          summaryEn: `${existingNavTx ? "Updated same-day NAV" : "Confirmed daily NAV"}: ${unitPrice} EGP as of ${asOfDate}`,
          timestamp: nowIso,
        };

        tx.set(
          navTxRef,
          {
            id: navTxId,
            bankAccountId,
            bankGroup: bankData.bankGroup || "",
            bankAccountNameAr: bankLabel,
            bankAccountNameEn: bankData.accountLabel || bankData.bankNameEn || bankAccountId,
            currency: bankData.currency || "EGP",
            tranxType: "interest",
            tranxTypeLabelAr: "عائد وتقييم صندوق استثمار يومي",
            tranxTypeLabelEn: "Daily Fund NAV Revaluation",
            postingDate: asOfDate,
            expectedValueDate: asOfDate,
            valueDate: asOfDate,
            status: "done",
            debit: cumulativeDailyDelta > 0 ? cumulativeDailyDelta : 0,
            credit: cumulativeDailyDelta < 0 ? Math.abs(cumulativeDailyDelta) : 0,
            feeAmount: 0,
            navBaselineValue: adjustedBaseline,
            navUnitPrice: unitPrice,
            navHeldUnits: workingUnits,
            navMarketValue: newMarketValue,
            navAsOfDate: asOfDate,
            navSourceUrl: sourceUrl,
            counterAccountCode: counterGl,
            counterAccountNameAr: counterName,
            description: navDesc,
            isTaxOfficial: true,
            isRevised: false,
            isDeleted: false,
            attachments: [],
            createdBy: existingNavTx?.createdBy || actor.effectiveUserName,
            createdByUserId: existingNavTx?.createdByUserId || actor.effectiveUserId,
            createdAt: existingNavTx?.createdAt || nowIso,
            updatedAt: nowIso,
            auditTrail: [...prevTrail.slice(-24), newAuditEntry],
          },
          { merge: true }
        );

        if (Math.abs(cumulativeDailyDelta) >= 0.01) {
          const absDelta = round2(Math.abs(cumulativeDailyDelta));
          const jeLines =
            cumulativeDailyDelta > 0
              ? [
                  {
                    accountCode: bankGlCode,
                    accountNameAr: bankLabel,
                    nature: "debit",
                    debit: absDelta,
                    credit: 0,
                    subledgerType: "bank",
                    subledgerId: bankAccountId,
                    subledgerName: bankLabel,
                    notes: navDesc,
                  },
                  {
                    accountCode: "4010203",
                    accountNameAr: "إيرادات استثمارات بنكية",
                    nature: "credit",
                    debit: 0,
                    credit: absDelta,
                    subledgerType: "bank",
                    subledgerId: bankAccountId,
                    subledgerName: bankLabel,
                    notes: navDesc,
                  },
                ]
              : [
                  {
                    accountCode: "3020302",
                    accountNameAr: "مصروف / خسائر تقييم استثمارات",
                    nature: "debit",
                    debit: absDelta,
                    credit: 0,
                    subledgerType: "bank",
                    subledgerId: bankAccountId,
                    subledgerName: bankLabel,
                    notes: navDesc,
                  },
                  {
                    accountCode: bankGlCode,
                    accountNameAr: bankLabel,
                    nature: "credit",
                    debit: 0,
                    credit: absDelta,
                    subledgerType: "bank",
                    subledgerId: bankAccountId,
                    subledgerName: bankLabel,
                    notes: navDesc,
                  },
                ];
          assertBalancedJournalEntryServer({ lines: jeLines });
          tx.set(navJeRef, {
            id: navJeId,
            entryNumber: navJeId,
            sourceDocType: "bank_transaction",
            sourceCollection: "bank_transactions",
            originType: "fund_daily_nav",
            sourceDocId: navTxId,
            bankAccountId,
            bankId: bankAccountId,
            docLabelAr: "إثبات عائد صندوق الاستثمار اليومي",
            docLabelEn: "Investment Fund Daily NAV Revaluation",
            entryDate: asOfDate,
            referenceNumber: navTxId,
            descriptionAr: navDesc,
            descriptionEn: `NAV ${unitPrice} EGP as of ${asOfDate}`,
            status: "posted",
            streamType: "accrual",
            lines: jeLines,
            totalDebit: absDelta,
            totalCredit: absDelta,
            isBalanced: true,
            isTaxOfficial: true,
            attachments: [],
            createdBy: navJeSnap.exists ? navJeSnap.data()?.createdBy || actor.effectiveUserName : actor.effectiveUserName,
            createdAt: navJeSnap.exists ? navJeSnap.data()?.createdAt || nowIso : nowIso,
            updatedAt: nowIso,
          });
        } else if (navJeSnap.exists) {
          tx.delete(navJeRef);
        }
      }

      const prevHistory = Array.isArray(bankData.unitPriceHistory)
        ? bankData.unitPriceHistory.filter((h) => h && h.date !== asOfDate)
        : [];
      const nextHistory = [
        {
          date: asOfDate,
          unitPrice,
          heldUnits: workingUnits,
          marketValue: newMarketValue,
          dailyGain: cumulativeDailyDelta,
          sourceUrl: sourceUrl || "",
          updatedBy: actor.effectiveUserName,
          updatedAt: nowIso,
        },
        ...prevHistory,
      ]
        .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
        .slice(0, 90);

      applyBankBalanceMutationInTx(
        tx,
        bankRef,
        bankData,
        incrementalBalanceChange,
        nowIso,
        {
          currentUnitPrice: unitPrice,
          heldUnits: workingUnits,
          lastVerifiedNavDate: asOfDate,
          pendingNavCandidate: null,
          unitPriceHistory: nextHistory,
        }
      );

      writeAuditLogInTx(tx, db, {
        action: "apply_investment_nav",
        module: "finance",
        collectionName: "corporate_banks",
        docId: bankAccountId,
        actor,
        summary: `Applied daily NAV on ${bankAccountId} for ${asOfDate}: price=${unitPrice}, units=${workingUnits}, cumulativeDailyDelta=${cumulativeDailyDelta}`,
        after: { bankAccountId, asOfDate, unitPrice, workingUnits, newMarketValue, cumulativeDailyDelta },
      });

      return {
        navTxId,
        asOfDate,
        unitPrice,
        heldUnits: workingUnits,
        marketValue: newMarketValue,
        cumulativeDailyDelta,
        updatedSameDayRecord: Boolean(existingNavTx),
        tradeTxId,
      };
    });

    return { ok: true, ...result };
  }
);
