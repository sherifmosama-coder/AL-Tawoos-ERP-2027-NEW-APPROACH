/**
 * Pure Server-Side Helpers for Bank Transactions Journal, 3-Date Lifecycle,
 * Field-Level Audit Diffs & Double-Entry GL Payload Generation.
 */

import { HttpsError } from "firebase-functions/v2/https";
import { hasServerModuleAction } from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer } from "./financeValidators.js";

const DEFAULT_BANK_ACTIONS = [
  "canConfigureBanks",
  "canCreateBankTx",
  "canEditBankTx",
  "canManageFacilityPrograms",
  "canPostFacilityTransactions",
  "canManageFundNav",
  "canSignOffBankStatements",
  "canUploadBankStatements",
];

/**
 * Verifies Finance/Banking authorization using token claims, `users/{erpUserId}` profile,
 * and `system_config/permissions` (`departmentOverrides` + `userOverrides`) under tabId `"banks"`.
 */
export async function assertFinanceOrBankPermission(
  caller,
  db,
  requiredActions = DEFAULT_BANK_ACTIONS
) {
  if (caller?.isGeneralAdmin) return true;
  if (
    caller?.role === "financial_manager" ||
    (Array.isArray(caller?.departmentIds) && caller.departmentIds.includes("finance"))
  ) {
    return true;
  }

  const actionsToCheck =
    Array.isArray(requiredActions) && requiredActions.length > 0
      ? requiredActions
      : DEFAULT_BANK_ACTIONS;

  const [userSnap, permsSnap] = await Promise.all([
    db.collection("users").doc(caller.erpUserId).get(),
    db.collection("system_config").doc("permissions").get(),
  ]);

  let resolvedDeptIds = Array.isArray(caller?.departmentIds) ? caller.departmentIds : [];
  if (userSnap.exists) {
    const data = userSnap.data() || {};
    if (data.isGeneralAdmin) return true;
    const deps = Array.isArray(data.departmentIds) ? data.departmentIds : [];
    if (deps.includes("finance")) return true;
    if (deps.length > 0) {
      resolvedDeptIds = Array.from(new Set([...resolvedDeptIds, ...deps]));
    }
    const legacyOverrides = data.actionOverrides?.["finance.banks"] || {};
    if (actionsToCheck.some((ak) => legacyOverrides[ak] === true)) {
      return true;
    }
  }

  if (permsSnap.exists) {
    const permsData = permsSnap.data() || {};
    const callerWithDepts = { ...caller, departmentIds: resolvedDeptIds };
    if (hasServerModuleAction(permsData, callerWithDepts, "banks", actionsToCheck)) {
      return true;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "Finance or Banking permissions are required for this operation."
  );
}

export const VALID_BANK_TX_STATUSES = new Set([
  "draft",
  "not_yet",
  "expected",
  "done",
  "cancelled",
  "rejected",
]);

export const VALID_BANK_TRANX_TYPES = new Set([
  "cheque_in",
  "cheque_out",
  "transfer_in",
  "transfer_out",
  "cash_deposit",
  "cash_withdrawal",
  "fees",
  "installment",
  "interest",
  "hold",
]);

export function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function getCairoTodayIso() {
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

export function normalizeBankTxStatus(status = "draft") {
  const s = String(status || "draft").trim().toLowerCase();
  if (VALID_BANK_TX_STATUSES.has(s)) return s;
  if (s === "not yet") return "not_yet";
  return "draft";
}

/**
 * Automatically determines whether a bank transaction should route through
 * Notes Receivable (1020302) / Notes Payable (2020103) transit accounting.
 *
 * Rules:
 * - Applies strictly to external cheques (`cheque_in` / `cheque_out`) that are not
 *   internal own-account transfers and not cash-safe linked.
 * - `not_yet`: ALWAYS true (records `JE-BNK-{id}-TRANSIT` on Notes Receivable/Payable).
 * - `done`: true ONLY when clearing a cheque that was previously committed in `not_yet`
 *   (or already flagged `useNotesTransit` while `done`), so clearing offsets Notes against Bank GL.
 *   Direct `draft -> done` or `expected -> done` bypasses Notes and settles Bank GL <-> Counter GL.
 * - `draft` / `expected` / `cancelled` / `rejected`: ALWAYS false (0 GL impact on Draft & Expected).
 */
export function resolveAutoUseNotesTransit({
  tranxType = "",
  status = "draft",
  toOwnAccountId = "",
  linkedSafeId = "",
  prevStatus = "",
  prevUseNotesTransit = false,
} = {}) {
  const cleanType = String(tranxType || "").trim();
  const isExternalCheque =
    (cleanType === "cheque_in" || cleanType === "cheque_out") &&
    !String(toOwnAccountId || "").trim() &&
    !String(linkedSafeId || "").trim();
  if (!isExternalCheque) return false;

  const next = normalizeBankTxStatus(status);
  if (next === "not_yet") return true;
  if (next === "done") {
    const prev = prevStatus ? normalizeBankTxStatus(prevStatus) : "";
    return prev === "not_yet" || (prev === "done" && Boolean(prevUseNotesTransit));
  }
  return false;
}

/**
 * Validates 'draft' -> finalized ('not_yet' | 'expected' | 'done') review rules & prevents
 * reverting finalized rows back into 'draft'.
 * Requires Reference / Cheque Serial # when committing to 'not_yet' or 'done'
 * (non-binding 'expected' forecasts are exempt from needing a Ref/Cheque # yet).
 */
export function assertValidBankTxDraftLifecycleServer({
  prevStatus = "",
  nextStatus = "draft",
  bankAccountId = "",
  partnerType = "",
  partnerId = "",
  refNumber = "",
  chequeSerial = "",
} = {}) {
  const prev = prevStatus ? normalizeBankTxStatus(prevStatus) : "";
  const next = normalizeBankTxStatus(nextStatus);

  if (prev && prev !== "draft" && next === "draft") {
    throw new HttpsError(
      "failed-precondition",
      "Cannot move a finalized bank transaction back into 'Draft'."
    );
  }

  if ((prev === "draft" || prev === "expected") && ["not_yet", "expected", "done"].includes(next)) {
    if (!String(bankAccountId || "").trim()) {
      throw new HttpsError(
        "invalid-argument",
        "Bank account is required before promoting a Draft transaction."
      );
    }
    if ((partnerType === "supplier" || partnerType === "client") && !String(partnerId || "").trim()) {
      throw new HttpsError(
        "invalid-argument",
        "Assigned partner is required before promoting a Draft transaction."
      );
    }
    if (
      (next === "not_yet" || next === "done") &&
      !String(refNumber || "").trim() &&
      !String(chequeSerial || "").trim()
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Reference # or Cheque Serial # is required before committing to 'Not Yet' or 'Done'."
      );
    }
  }
}

/**
 * Ensures any transaction saved in 'done' (cleared) state has a valid, non-future Value Date.
 */
export function assertValidDoneValueDate(status, valueDate, referenceTodayIso = null) {
  if (normalizeBankTxStatus(status) !== "done") return;
  const cleanDate = String(valueDate || "").trim().slice(0, 10);
  if (!cleanDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new HttpsError(
      "invalid-argument",
      "A valid YYYY-MM-DD Value Date is required when transaction status is 'Done'."
    );
  }
  const todayIso = String(referenceTodayIso || getCairoTodayIso()).trim().slice(0, 10);
  if (cleanDate > todayIso) {
    throw new HttpsError(
      "invalid-argument",
      `Value Date (${cleanDate}) cannot be in the future for a 'Done' transaction (today is ${todayIso}).`
    );
  }
}

export function resolveSignedDelta(txDoc = {}) {
  const debit = Math.max(0, Number(txDoc.debit) || 0);
  const credit = Math.max(0, Number(txDoc.credit) || 0);
  return round2(debit - credit);
}

export function computeBankTxClearedEffect(txDoc = {}) {
  if (!txDoc || txDoc.isDeleted) return 0;
  if (txDoc.status !== "done") return 0;
  return resolveSignedDelta(txDoc);
}

export function addClearingDaysServer(startDateStr, days = 0, dayMode = "working_days") {
  const cleanDays = Math.max(0, Math.floor(Number(days) || 0));
  const baseDate =
    startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(startDateStr)
      ? new Date(`${startDateStr}T12:00:00Z`)
      : new Date();
  if (Number.isNaN(baseDate.getTime())) return "";
  if (cleanDays === 0) return baseDate.toISOString().slice(0, 10);

  const cursor = new Date(baseDate.getTime());
  if (dayMode === "calendar_days") {
    cursor.setUTCDate(cursor.getUTCDate() + cleanDays);
    return cursor.toISOString().slice(0, 10);
  }
  let remaining = cleanDays;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 5 && dow !== 6) remaining -= 1;
  }
  return cursor.toISOString().slice(0, 10);
}

export function computeFeeFromRuleServer(rule = {}, amount = 0) {
  const feeMode = rule?.feeMode || "none";
  const absAmount = Math.max(0, Number(amount) || 0);
  const fixed = Math.max(0, Number(rule?.fixedAmount) || 0);
  const pct = Math.max(0, Number(rule?.percentRate) || 0);
  const minFee = Math.max(0, Number(rule?.minFee) || 0);
  const maxFee = Math.max(0, Number(rule?.maxFee) || 0);
  if (feeMode === "none") return 0;
  if (feeMode === "fixed") return round2(fixed);
  let rawPct = (absAmount * pct) / 100;
  if (minFee > 0) rawPct = Math.max(minFee, rawPct);
  if (maxFee > 0) rawPct = Math.min(maxFee, rawPct);
  if (feeMode === "percent") return round2(rawPct);
  if (feeMode === "fixed_plus_percent") return round2(fixed + rawPct);
  return 0;
}

export function resolveBankRuleDefaultsServer({
  account = {},
  bankConfig = {},
  tranxType = "transfer_out",
  amount = 0,
  counterpartyBankCode = "",
  postingDate = "",
  chequeDueDate = "",
}) {
  const bankGroup = String(account.bankGroup || "OTHER").trim().toUpperCase();
  const cpCode = String(counterpartyBankCode || "").trim().toUpperCase();
  const isSameBank = !cpCode || cpCode === bankGroup;
  const accountRuleGroup = bankConfig?.accountRuleOverrides?.[account.id]?.[tranxType] || null;
  const bankRuleGroup = bankConfig?.bankRules?.[bankGroup]?.[tranxType] || null;

  let chosenRule = null;
  let ruleSource = "fallback";
  if (accountRuleGroup) {
    if (!isSameBank && accountRuleGroup.counterpartyOverrides?.[cpCode]) {
      chosenRule = accountRuleGroup.counterpartyOverrides[cpCode];
      ruleSource = "account_counterparty_override";
    } else {
      const cand = isSameBank ? accountRuleGroup.sameBank : accountRuleGroup.otherBank;
      if (cand && (cand.feeMode !== "none" || Number(cand.clearingDays) > 0)) {
        chosenRule = cand;
        ruleSource = "account_override";
      }
    }
  }
  if (!chosenRule && bankRuleGroup) {
    if (!isSameBank && bankRuleGroup.counterpartyOverrides?.[cpCode]) {
      chosenRule = bankRuleGroup.counterpartyOverrides[cpCode];
      ruleSource = "bank_counterparty_override";
    } else {
      chosenRule = isSameBank ? bankRuleGroup.sameBank : bankRuleGroup.otherBank;
      ruleSource = "bank_default";
    }
  }
  const safeRule = chosenRule || { feeMode: "none", clearingDays: 0, dayMode: "working_days" };
  const anchor = chequeDueDate || postingDate || new Date().toISOString().slice(0, 10);
  return {
    ruleSource,
    feeAmount: computeFeeFromRuleServer(safeRule, amount),
    expectedValueDate: addClearingDaysServer(anchor, safeRule.clearingDays || 0, safeRule.dayMode || "working_days"),
  };
}

function parseMonthsBetween(startIso, endIso) {
  const s = String(startIso || "").slice(0, 10);
  const e = String(endIso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return null;
  const [sy, sm, sd] = s.split("-").map(Number);
  const [ey, em, ed] = e.split("-").map(Number);
  return (ey - sy) * 12 + (em - sm) + (ed > sd ? 0.5 : 0);
}

/**
 * Classifies a bank loan facility as 'short_term' (<= 12 months) or 'long_term' (> 12 months)
 * using its maturity/endDate, latest unpaid schedule installment date, or program tenor.
 */
export function classifyLoanMaturityTerm(accountDoc = {}, referenceDateIso = "") {
  const refDate = String(referenceDateIso || getCairoTodayIso()).slice(0, 10);
  const schedule = Array.isArray(accountDoc?.installmentSchedule)
    ? accountDoc.installmentSchedule
    : Array.isArray(accountDoc?.loanSchedule)
      ? accountDoc.loanSchedule
      : [];

  let targetEndDate = String(
    accountDoc?.loanProgram?.endDate || accountDoc?.maturityDate || accountDoc?.endDate || ""
  ).slice(0, 10);

  if (!targetEndDate && schedule.length > 0) {
    const unpaidDates = schedule
      .filter((row) => !row?.isPaid && row?.status !== "paid" && (row?.dueDate || row?.date))
      .map((row) => String(row.dueDate || row.date).slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (unpaidDates.length > 0) {
      targetEndDate = unpaidDates[unpaidDates.length - 1];
    }
  }

  if (targetEndDate) {
    const remMonths = parseMonthsBetween(refDate, targetEndDate);
    if (remMonths !== null) {
      return remMonths > 12 ? "long_term" : "short_term";
    }
  }

  const tenor = Number(
    accountDoc?.loanProgram?.tenorMonths ?? accountDoc?.tenorMonths ?? accountDoc?.defaultTenorMonths ?? 0
  );
  if (tenor > 12) return "long_term";
  return "short_term";
}

export function resolveServerBankGlCode(accountDoc = {}, accountingLinks = {}, referenceDateIso = "") {
  const explicit = String(accountDoc?.glAccountCode || "").trim();
  if (explicit) return explicit;
  const nature = String(accountDoc?.accountType || "current");
  const cat = String(accountDoc?.accountCategory || "").toLowerCase();
  if (nature === "investment_fund" || cat === "fund" || Boolean(accountDoc?.isInvestmentFund)) {
    return (
      accountingLinks?.investmentFundsAccount?.primaryCode ||
      accountingLinks?.investmentFundsAccount?.code ||
      "1020104"
    );
  }
  if (nature === "overdraft" || cat === "overdraft") {
    return (
      accountingLinks?.bankOverdraftsAccount?.primaryCode ||
      accountingLinks?.bankOverdraftsAccount?.code ||
      "2020401"
    );
  }
  if (nature === "loan" || cat === "loan") {
    const term = classifyLoanMaturityTerm(accountDoc, referenceDateIso);
    if (term === "long_term") {
      return (
        accountingLinks?.longTermLoansAccount?.primaryCode ||
        accountingLinks?.longTermLoansAccount?.code ||
        "20301"
      );
    }
    return (
      accountingLinks?.shortTermLoansAccount?.primaryCode ||
      accountingLinks?.shortTermLoansAccount?.code ||
      "2020402"
    );
  }
  return (
    accountingLinks?.corporateBanksAccount?.primaryCode ||
    accountingLinks?.corporateBanksAccount?.code ||
    "1020103"
  );
}

export function resolveDefaultCounterGlCode(txDoc = {}, accountingLinks = {}) {
  const explicit = String(txDoc?.counterAccountCode || "").trim();
  if (explicit) return explicit;
  if (txDoc?.partnerType === "client") {
    return accountingLinks?.clientsAccount?.primaryCode || "1020301";
  }
  if (txDoc?.partnerType === "supplier") {
    return accountingLinks?.suppliersAccount?.primaryCode || "2020101";
  }
  if (txDoc?.tranxType === "fees" || txDoc?.linkKind === "fee") {
    return "3020301";
  }
  if (txDoc?.tranxType === "interest") {
    return Number(txDoc?.debit) > 0 ? "4010202" : "3020302";
  }
  if (txDoc?.tranxType === "installment") {
    return accountingLinks?.shortTermLoansAccount?.primaryCode || accountingLinks?.shortTermLoansAccount?.code || "2020402";
  }
  if (txDoc?.linkedSafeId) {
    return accountingLinks?.cashSafesAccount?.primaryCode || "1020101";
  }
  if (txDoc?.toOwnAccountId) {
    return accountingLinks?.corporateBanksAccount?.primaryCode || accountingLinks?.corporateBanksAccount?.code || "1020103";
  }
  return Number(txDoc?.debit) > 0 ? "4010204" : "3020209";
}

const TRACKED_AUDIT_FIELDS = [
  { key: "bankAccountId", labelAr: "الحساب البنكي", labelEn: "Bank Account" },
  { key: "tranxType", labelAr: "نوع الحركة", labelEn: "Type" },
  { key: "status", labelAr: "الحالة", labelEn: "Status" },
  { key: "postingDate", labelAr: "تاريخ التسجيل", labelEn: "Posting Date" },
  { key: "documentDate", labelAr: "تاريخ المستند", labelEn: "Document Date" },
  { key: "chequeDueDate", labelAr: "تاريخ استحقاق الشيك", labelEn: "Cheque Due Date" },
  { key: "expectedValueDate", labelAr: "تاريخ القيمة المتوقع", labelEn: "Expected Value Date" },
  { key: "valueDate", labelAr: "تاريخ القيمة الفعلي", labelEn: "Value Date" },
  { key: "debit", labelAr: "مدين (وارد)", labelEn: "Debit (In)" },
  { key: "credit", labelAr: "دائن (صادر)", labelEn: "Credit (Out)" },
  { key: "feeAmount", labelAr: "العمولة البنكية", labelEn: "Bank Fee" },
  { key: "counterpartyBankCode", labelAr: "البنك المقابل", labelEn: "Counterparty Bank" },
  { key: "toOwnAccountId", labelAr: "حسابنا المحول إليه/منه", labelEn: "Own Mirror Account" },
  { key: "linkedSafeId", labelAr: "الخزينة المرتبطة", labelEn: "Linked Safe" },
  { key: "counterAccountCode", labelAr: "الحساب المحاسبي المقابل", labelEn: "Counter GL Account" },
  { key: "partnerName", labelAr: "العميل / المورد", labelEn: "Partner" },
  { key: "refNumber", labelAr: "رقم المرجع / الشيك", labelEn: "Reference / Cheque #" },
  { key: "description", labelAr: "البيان", labelEn: "Description" },
  { key: "isRevised", labelAr: "مراجعة واعتماد", labelEn: "Revised Lock" },
  { key: "isTaxOfficial", labelAr: "قيد ضريبي رسمي", labelEn: "Tax Official" },
  { key: "useNotesTransit", labelAr: "توسيط أوراق قبض/دفع", labelEn: "Notes Transit" },
];

export function computeBankTxFieldDiffs(beforeDoc = {}, afterDoc = {}) {
  const diffs = [];
  for (const fieldDef of TRACKED_AUDIT_FIELDS) {
    const prevVal = beforeDoc?.[fieldDef.key] ?? null;
    const nextVal = afterDoc?.[fieldDef.key] ?? null;
    const prevNorm = prevVal === undefined || prevVal === "" ? null : prevVal;
    const nextNorm = nextVal === undefined || nextVal === "" ? null : nextVal;
    if (prevNorm !== nextNorm) {
      diffs.push({
        field: fieldDef.key,
        labelAr: fieldDef.labelAr,
        labelEn: fieldDef.labelEn,
        before: prevNorm,
        after: nextNorm,
      });
    }
  }
  return diffs;
}

/**
 * Builds a balanced Journal Entry payload for a bank transaction.
 * Returns null if no JE should be posted (e.g. .3 mirror row, or Safe-linked cash transfer where Cash Engine already posts).
 */
export function buildBankJournalEntryPayload({
  txDoc = {},
  accountDoc = {},
  targetAccountDoc = null,
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
  mode = "cleared", // 'cleared' | 'notes_transit'
}) {
  if (!txDoc || txDoc.isDeleted) return null;
  if (txDoc.linkKind === "own_mirror") return null;
  if (txDoc.linkedSafeId && txDoc.linkKind !== "fee" && mode === "cleared") {
    return null;
  }

  const amount = round2(Math.max(Number(txDoc.debit) || 0, Number(txDoc.credit) || 0));
  if (amount <= 0) return null;

  const isInflow = (Number(txDoc.debit) || 0) > 0;
  const bankGlCode = resolveServerBankGlCode(accountDoc, accountingLinks);
  const bankLabel =
    accountDoc?.bankNameAr ||
    accountDoc?.accountLabel ||
    txDoc.bankAccountNameAr ||
    txDoc.bankAccountId;

  let lines = [];
  let entryId = `JE-BNK-${txDoc.id}`;
  let entryDate = txDoc.valueDate || txDoc.postingDate || nowIso.slice(0, 10);
  let docLabelAr = "حركة بنكية";
  let docLabelEn = "Bank Transaction";

  if (mode === "notes_transit") {
    if (!txDoc.useNotesTransit) return null;
    if (txDoc.tranxType !== "cheque_in" && txDoc.tranxType !== "cheque_out") return null;
    if (txDoc.status !== "not_yet") return null;

    entryId = `JE-BNK-${txDoc.id}-TRANSIT`;
    entryDate = txDoc.postingDate || nowIso.slice(0, 10);
    const notesGl = txDoc.tranxType === "cheque_in" ? "1020302" : "2020103";
    const notesName =
      txDoc.tranxType === "cheque_in" ? "أوراق القبض" : "أوراق الدفع";
    const counterGl = resolveDefaultCounterGlCode(txDoc, accountingLinks);
    const counterName = txDoc.counterAccountNameAr || txDoc.partnerName || counterGl;
    const dueDateStr = String(
      txDoc.chequeDueDate || txDoc.expectedValueDate || txDoc.valueDate || ""
    ).trim();
    docLabelAr =
      txDoc.tranxType === "cheque_in"
        ? (dueDateStr ? `استلام شيك تحت التحصيل (استحقاق ${dueDateStr})` : "استلام شيك تحت التحصيل")
        : (dueDateStr ? `إصدار شيك آجل (استحقاق ${dueDateStr})` : "إصدار شيك آجل");
    docLabelEn =
      txDoc.tranxType === "cheque_in"
        ? (dueDateStr ? `Post-Dated Cheque Received (Due ${dueDateStr})` : "Post-Dated Cheque Received")
        : (dueDateStr ? `Post-Dated Cheque Issued (Due ${dueDateStr})` : "Post-Dated Cheque Issued");

    const transitRefId = String(txDoc.chequeSerial || txDoc.refNumber || txDoc.id || "").trim();
    const transitSubType = txDoc.tranxType === "cheque_in" ? "notes_receivable" : "notes_payable";
    const transitMemo = `${txDoc.description || docLabelAr}${txDoc.partnerName ? ` — ${txDoc.partnerName}` : ""}`;

    if (txDoc.tranxType === "cheque_in") {
      lines = [
        {
          accountCode: notesGl,
          accountNameAr: notesName,
          nature: "debit",
          debit: amount,
          credit: 0,
          subledgerType: transitSubType,
          subledgerId: transitRefId,
          subledgerName: transitRefId || notesName,
          notes: transitMemo,
        },
        {
          accountCode: counterGl,
          accountNameAr: counterName,
          nature: "credit",
          debit: 0,
          credit: amount,
          subledgerType: txDoc.partnerType || "",
          subledgerId: txDoc.partnerId || "",
          subledgerName: txDoc.partnerName || "",
          notes: txDoc.description || docLabelAr,
        },
      ];
    } else {
      lines = [
        {
          accountCode: counterGl,
          accountNameAr: counterName,
          nature: "debit",
          debit: amount,
          credit: 0,
          subledgerType: txDoc.partnerType || "",
          subledgerId: txDoc.partnerId || "",
          subledgerName: txDoc.partnerName || "",
          notes: txDoc.description || docLabelAr,
        },
        {
          accountCode: notesGl,
          accountNameAr: notesName,
          nature: "credit",
          debit: 0,
          credit: amount,
          subledgerType: transitSubType,
          subledgerId: transitRefId,
          subledgerName: transitRefId || notesName,
          notes: transitMemo,
        },
      ];
    }
  } else {
    if (txDoc.status !== "done") return null;

    const isFacilityInstallmentSplit =
      txDoc.tranxType === "installment" &&
      Boolean(txDoc.facilityAccountId) &&
      (Number(txDoc.facilityPrincipalAmount) > 0 ||
        Number(txDoc.facilityInterestAmount) > 0 ||
        Number(txDoc.facilityFeeAmount) > 0);

    if (isFacilityInstallmentSplit) {
      let principalAmt = round2(Math.max(0, Number(txDoc.facilityPrincipalAmount) || 0));
      const interestAmt = round2(Math.max(0, Number(txDoc.facilityInterestAmount) || 0));
      const feeAmt = round2(Math.max(0, Number(txDoc.facilityFeeAmount) || 0));
      const sumSplit = round2(principalAmt + interestAmt + feeAmt);
      if (Math.abs(sumSplit - amount) >= 0.01) {
        const residual = round2(amount - interestAmt - feeAmt);
        if (residual >= 0) {
          principalAmt = residual;
        }
      }

      const loanGlCode =
        String(txDoc.counterAccountCode || "").trim() ||
        (targetAccountDoc ? resolveServerBankGlCode(targetAccountDoc, accountingLinks, entryDate) : "") ||
        accountingLinks?.shortTermLoansAccount?.primaryCode ||
        accountingLinks?.shortTermLoansAccount?.code ||
        "2020402";
      const loanLabel =
        targetAccountDoc?.bankNameAr ||
        targetAccountDoc?.accountLabel ||
        txDoc.toOwnAccountNameAr ||
        txDoc.facilityAccountId ||
        "القروض قصيرة الأجل والتسهيلات";
      const desc = txDoc.description || txDoc.tranxTypeLabelAr || "سداد قسط قرض";

      docLabelAr = "سداد قسط قرض (أصل + فائدة + رسوم)";
      docLabelEn = "Loan Installment Settlement (Split GL)";
      lines = [];
      if (principalAmt > 0) {
        lines.push({
          accountCode: loanGlCode,
          accountNameAr: "القروض قصيرة الأجل والتسهيلات",
          nature: "debit",
          debit: principalAmt,
          credit: 0,
          subledgerType: "bank",
          subledgerId: txDoc.facilityAccountId,
          subledgerName: loanLabel,
          notes: `${desc} — أصل القرض`,
        });
      }
      if (interestAmt > 0) {
        lines.push({
          accountCode: "3020302",
          accountNameAr: "مصروف فوائد قروض",
          nature: "debit",
          debit: interestAmt,
          credit: 0,
          subledgerType: "bank",
          subledgerId: txDoc.facilityAccountId,
          subledgerName: loanLabel,
          notes: `${desc} — الفائدة`,
        });
      }
      if (feeAmt > 0) {
        lines.push({
          accountCode: "3020301",
          accountNameAr: "مصروف ورسوم بنكية",
          nature: "debit",
          debit: feeAmt,
          credit: 0,
          subledgerType: "bank",
          subledgerId: txDoc.facilityAccountId,
          subledgerName: loanLabel,
          notes: `${desc} — مصاريف إدارية / دمغة`,
        });
      }
      lines.push({
        accountCode: bankGlCode,
        accountNameAr: bankLabel,
        nature: "credit",
        debit: 0,
        credit: amount,
        subledgerType: "bank",
        subledgerId: txDoc.bankAccountId,
        subledgerName: bankLabel,
        notes: desc,
      });
    } else if (txDoc.linkKind === "fee" || txDoc.tranxType === "fees") {
      const feeGl = resolveDefaultCounterGlCode(
        { ...txDoc, tranxType: "fees", counterAccountCode: txDoc.counterAccountCode || "3020301" },
        accountingLinks
      );
      docLabelAr = "مصاريف وعمولات بنكية";
      docLabelEn = "Bank Charges & Fees";
      lines = [
        {
          accountCode: feeGl,
          accountNameAr: txDoc.counterAccountNameAr || "مصروف ورسوم بنكية",
          nature: "debit",
          debit: amount,
          credit: 0,
          subledgerType: "bank",
          subledgerId: txDoc.bankAccountId,
          subledgerName: bankLabel,
          costCenterId: txDoc.costCenterId || "",
          notes: txDoc.description || docLabelAr,
        },
        {
          accountCode: bankGlCode,
          accountNameAr: bankLabel,
          nature: "credit",
          debit: 0,
          credit: amount,
          subledgerType: "bank",
          subledgerId: txDoc.bankAccountId,
          subledgerName: bankLabel,
          notes: txDoc.description || docLabelAr,
        },
      ];
    } else if (txDoc.toOwnAccountId && targetAccountDoc) {
      const targetGl = resolveServerBankGlCode(targetAccountDoc, accountingLinks);
      const targetLabel =
        targetAccountDoc.bankNameAr ||
        targetAccountDoc.accountLabel ||
        txDoc.toOwnAccountNameAr ||
        txDoc.toOwnAccountId;
      docLabelAr = "تحويل بين حسابات الشركة البنكية";
      docLabelEn = "Internal Bank-to-Bank Transfer";

      if (isInflow) {
        lines = [
          {
            accountCode: bankGlCode,
            accountNameAr: bankLabel,
            nature: "debit",
            debit: amount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: txDoc.bankAccountId,
            subledgerName: bankLabel,
            notes: txDoc.description || docLabelAr,
          },
          {
            accountCode: targetGl,
            accountNameAr: targetLabel,
            nature: "credit",
            debit: 0,
            credit: amount,
            subledgerType: "bank",
            subledgerId: txDoc.toOwnAccountId,
            subledgerName: targetLabel,
            notes: txDoc.description || docLabelAr,
          },
        ];
      } else {
        lines = [
          {
            accountCode: targetGl,
            accountNameAr: targetLabel,
            nature: "debit",
            debit: amount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: txDoc.toOwnAccountId,
            subledgerName: targetLabel,
            notes: txDoc.description || docLabelAr,
          },
          {
            accountCode: bankGlCode,
            accountNameAr: bankLabel,
            nature: "credit",
            debit: 0,
            credit: amount,
            subledgerType: "bank",
            subledgerId: txDoc.bankAccountId,
            subledgerName: bankLabel,
            notes: txDoc.description || docLabelAr,
          },
        ];
      }
    } else {
      const usingTransitClear =
        Boolean(txDoc.useNotesTransit) &&
        (txDoc.tranxType === "cheque_in" || txDoc.tranxType === "cheque_out");
      const counterGl = usingTransitClear
        ? txDoc.tranxType === "cheque_in"
          ? "1020302"
          : "2020103"
        : resolveDefaultCounterGlCode(txDoc, accountingLinks);
      const counterName = usingTransitClear
        ? txDoc.tranxType === "cheque_in"
          ? "أوراق القبض"
          : "أوراق الدفع"
        : txDoc.counterAccountNameAr || txDoc.partnerName || counterGl;

      docLabelAr =
        txDoc.tranxTypeLabelAr ||
        (isInflow ? "تحصيل / إيداع بنكي" : "صرف / تحويل بنكي");
      docLabelEn =
        txDoc.tranxTypeLabelEn ||
        (isInflow ? "Bank Inflow" : "Bank Outflow");

      const transitRefId = String(txDoc.chequeSerial || txDoc.refNumber || txDoc.id || "").trim();
      const transitSubType = txDoc.tranxType === "cheque_in" ? "notes_receivable" : "notes_payable";
      const transitClearedMemo = `${txDoc.description || docLabelAr} — ${bankLabel}`;

      if (isInflow) {
        lines = [
          {
            accountCode: bankGlCode,
            accountNameAr: bankLabel,
            nature: "debit",
            debit: amount,
            credit: 0,
            subledgerType: "bank",
            subledgerId: txDoc.bankAccountId,
            subledgerName: bankLabel,
            notes: txDoc.description || docLabelAr,
          },
          {
            accountCode: counterGl,
            accountNameAr: counterName,
            nature: "credit",
            debit: 0,
            credit: amount,
            subledgerType: usingTransitClear ? transitSubType : txDoc.partnerType || "",
            subledgerId: usingTransitClear
              ? transitRefId
              : txDoc.partnerId || "",
            subledgerName: usingTransitClear
              ? transitRefId || counterName
              : txDoc.partnerName || "",
            costCenterId: txDoc.costCenterId || "",
            notes: usingTransitClear ? transitClearedMemo : txDoc.description || docLabelAr,
          },
        ];
      } else {
        lines = [
          {
            accountCode: counterGl,
            accountNameAr: counterName,
            nature: "debit",
            debit: amount,
            credit: 0,
            subledgerType: usingTransitClear ? transitSubType : txDoc.partnerType || "",
            subledgerId: usingTransitClear
              ? transitRefId
              : txDoc.partnerId || "",
            subledgerName: usingTransitClear
              ? transitRefId || counterName
              : txDoc.partnerName || "",
            costCenterId: txDoc.costCenterId || "",
            notes: usingTransitClear ? transitClearedMemo : txDoc.description || docLabelAr,
          },
          {
            accountCode: bankGlCode,
            accountNameAr: bankLabel,
            nature: "credit",
            debit: 0,
            credit: amount,
            subledgerType: "bank",
            subledgerId: txDoc.bankAccountId,
            subledgerName: bankLabel,
            notes: txDoc.description || docLabelAr,
          },
        ];
      }
    }
  }

  const resolvedSubAccountName = String(
    txDoc.partnerName ||
      txDoc.payeeDisplayName ||
      txDoc.toOwnAccountNameAr ||
      targetAccountDoc?.bankNameAr ||
      targetAccountDoc?.accountLabel ||
      txDoc.counterAccountNameAr ||
      bankLabel ||
      ""
  ).trim();
  const resolvedSubAccountId = String(
    txDoc.partnerId ||
      txDoc.toOwnAccountId ||
      txDoc.facilityAccountId ||
      txDoc.bankAccountId ||
      ""
  ).trim();
  const resolvedSubAccountType = String(
    txDoc.partnerType ||
      (txDoc.toOwnAccountId || txDoc.facilityAccountId ? "bank" : "") ||
      ""
  ).trim();

  const { totalDebit, totalCredit } = assertBalancedJournalEntryServer({ lines });
  return {
    id: entryId,
    entryNumber: entryId,
    sourceDocType: "bank_transaction",
    sourceCollection: "bank_transactions",
    originType: "bank_transaction",
    sourceDocId: txDoc.id,
    bankAccountId: txDoc.bankAccountId,
    bankId: txDoc.bankAccountId,
    subAccountName: resolvedSubAccountName,
    subAccountId: resolvedSubAccountId,
    subAccountType: resolvedSubAccountType,
    partnerName: String(txDoc.partnerName || txDoc.payeeDisplayName || "").trim(),
    partnerId: String(txDoc.partnerId || "").trim(),
    partnerType: String(txDoc.partnerType || "").trim(),
    docLabelAr,
    docLabelEn,
    entryDate,
    referenceNumber: txDoc.refNumber || txDoc.chequeSerial || txDoc.id,
    descriptionAr:
      txDoc.description || `${docLabelAr} — ${bankLabel} (${txDoc.id})`,
    descriptionEn:
      txDoc.description || `${docLabelEn} — ${bankLabel} (${txDoc.id})`,
    status: "posted",
    streamType: "accrual",
    lines,
    totalDebit,
    totalCredit,
    isBalanced: true,
    isTaxOfficial: txDoc.isTaxOfficial !== false,
    attachments: Array.isArray(txDoc.attachments) ? txDoc.attachments : [],
    createdBy: actorName,
    createdAt: txDoc.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Builds the idempotent Opening Treasury Balances GL entry (`JE-OB-TREASURY-INIT`)
 * capitalizing Cash Safes (`1020101`), Current/Saving Banks (`1020103`),
 * Investment Funds (`1020104`), Bank Overdrafts (`2020401`), Short-Term Loans (`2020402`),
 * and Long-Term Loans (`20301`) against Retained Earnings / Opening Equity (`20102`).
 */
export function buildOpeningTreasuryJournalEntry({
  safes = [],
  banks = [],
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  const safeGlCode =
    accountingLinks?.cashSafesAccount?.primaryCode ||
    accountingLinks?.cashSafesAccount?.code ||
    accountingLinks?.cashSafeAccount?.primaryCode ||
    accountingLinks?.cashSafeAccount?.code ||
    "1020101";
  const safeGlName =
    accountingLinks?.cashSafesAccount?.nameAr ||
    accountingLinks?.cashSafeAccount?.nameAr ||
    "خزائن ونقدية بالصندوق";

  const shortLoanGlCode =
    accountingLinks?.shortTermLoansAccount?.primaryCode ||
    accountingLinks?.shortTermLoansAccount?.code ||
    "2020402";
  const longLoanGlCode =
    accountingLinks?.longTermLoansAccount?.primaryCode ||
    accountingLinks?.longTermLoansAccount?.code ||
    "20301";

  const equityCode =
    accountingLinks?.retainedEarningsAccount?.primaryCode ||
    accountingLinks?.retainedEarningsAccount?.code ||
    "20102";
  const equityName =
    accountingLinks?.retainedEarningsAccount?.nameAr ||
    "الأرباح المحتجزة / الأرصدة الافتتاحية";

  const refDate = String(nowIso || getCairoTodayIso()).slice(0, 10);
  const lines = [];
  let safesTotal = 0;
  let banksNetTotal = 0;
  let fundsTotal = 0;
  let facilitiesNetTotal = 0;

  (Array.isArray(safes) ? safes : []).forEach((s) => {
    if (!s || s.isDeleted) return;
    const ob = round2(
      Number(s.openingBalance ?? s.balances?.EGP?.openingBalance ?? 0) || 0
    );
    if (Math.abs(ob) < 0.01) return;
    safesTotal = round2(safesTotal + ob);
    lines.push({
      accountCode: s.glAccountCode || safeGlCode,
      accountNameAr: s.nameAr || safeGlName,
      nature: ob >= 0 ? "debit" : "credit",
      debit: ob >= 0 ? ob : 0,
      credit: ob < 0 ? Math.abs(ob) : 0,
      subledgerType: "safe",
      subledgerId: s.id || "",
      subledgerName: s.nameAr || s.id || "",
      notes: `رصيد افتتاحي للخزينة (${s.nameAr || s.id})`,
    });
  });

  const pushBankLeg = ({ b, bGl, amtEgp, labelSuffix = "" }) => {
    const bLabel = b.bankNameAr || b.accountLabel || b.bankNameEn || b.id;
    lines.push({
      accountCode: bGl,
      accountNameAr: labelSuffix ? `${bLabel} ${labelSuffix}` : bLabel,
      nature: amtEgp >= 0 ? "debit" : "credit",
      debit: amtEgp >= 0 ? amtEgp : 0,
      credit: amtEgp < 0 ? Math.abs(amtEgp) : 0,
      subledgerType: "bank",
      subledgerId: b.id || "",
      subledgerName: bLabel,
      notes: `رصيد افتتاحي ${labelSuffix ? `${labelSuffix} ` : ""}(${bLabel})`,
    });
  };

  (Array.isArray(banks) ? banks : []).forEach((b) => {
    if (!b || b.isDeleted) return;
    const fxRate = String(b.currency || "EGP").toUpperCase() === "EGP"
      ? 1
      : Math.max(0.0001, Number(b.exchangeRate || b.openingExchangeRate) || 1);
    const nature = String(b.accountType || "current");
    const cat = String(b.accountCategory || "").toLowerCase();
    const isFund = nature === "investment_fund" || cat === "fund" || Boolean(b.isInvestmentFund);
    const isLoan = nature === "loan" || cat === "loan";
    const isOd = nature === "overdraft" || cat === "overdraft";

    let rawOb = Number(b.openingBalance ?? b.balances?.EGP?.openingBalance ?? 0) || 0;
    if (isFund && Math.abs(rawOb) < 0.01) {
      const units = Number(b.openingUnits ?? b.heldUnits ?? 0) || 0;
      const nav = Number(b.openingNav ?? b.navPerUnit ?? 0) || 0;
      rawOb = units * nav;
    }
    const obEgp = round2(rawOb * fxRate);
    if (Math.abs(obEgp) < 0.01) return;

    if (isFund) {
      fundsTotal = round2(fundsTotal + obEgp);
    } else if (isLoan || isOd) {
      facilitiesNetTotal = round2(facilitiesNetTotal + obEgp);
    } else {
      banksNetTotal = round2(banksNetTotal + obEgp);
    }

    // If a loan carries an explicit unpaid schedule with due dates, split <=12m vs >12m portions
    const schedule = isLoan
      ? (Array.isArray(b.installmentSchedule) ? b.installmentSchedule : Array.isArray(b.loanSchedule) ? b.loanSchedule : [])
      : [];
    const unpaidRows = schedule.filter((row) => row && !row.isPaid && row.status !== "paid" && Number(row.principalAmount ?? row.principal ?? 0) > 0);

    if (isLoan && unpaidRows.length > 0 && !b.glAccountCode) {
      let shortSum = 0;
      let longSum = 0;
      unpaidRows.forEach((row) => {
        const pAmt = Number(row.principalAmount ?? row.principal ?? 0) || 0;
        const mDiff = parseMonthsBetween(refDate, row.dueDate || row.date);
        if (mDiff !== null && mDiff > 12) longSum += pAmt;
        else shortSum += pAmt;
      });
      const totalSched = shortSum + longSum;
      if (totalSched > 0) {
        const shortAmt = round2(obEgp * (shortSum / totalSched));
        const longAmt = round2(obEgp - shortAmt);
        if (Math.abs(shortAmt) >= 0.01) {
          pushBankLeg({ b, bGl: shortLoanGlCode, amtEgp: shortAmt, labelSuffix: "(قصير الأجل ≤ ١٢ش)" });
        }
        if (Math.abs(longAmt) >= 0.01) {
          pushBankLeg({ b, bGl: longLoanGlCode, amtEgp: longAmt, labelSuffix: "(طويل الأجل > ١٢ش)" });
        }
        return;
      }
    }

    const bGl = resolveServerBankGlCode(b, accountingLinks, refDate);
    pushBankLeg({ b, bGl, amtEgp: obEgp });
  });

  if (lines.length === 0) return null;

  const netTreasury = round2(safesTotal + banksNetTotal + fundsTotal + facilitiesNetTotal);
  if (Math.abs(netTreasury) >= 0.01) {
    lines.push({
      accountCode: equityCode,
      accountNameAr: equityName,
      nature: netTreasury >= 0 ? "credit" : "debit",
      debit: netTreasury < 0 ? Math.abs(netTreasury) : 0,
      credit: netTreasury >= 0 ? netTreasury : 0,
      subledgerId: null,
      subledgerName: null,
      subledgerType: null,
      notes: "مقابل الأرصدة الافتتاحية للخزائن والبنوك وصناديق الاستثمار والتسهيلات",
    });
  }

  const { totalDebit, totalCredit } = assertBalancedJournalEntryServer({ lines });
  const jeId = "JE-OB-TREASURY-INIT";
  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "treasury_opening_balance_sync",
    sourceDocId: "OB-TREASURY-INIT",
    docLabelAr: "قيد الأرصدة الافتتاحية للخزائن والبنوك والتسهيلات",
    docLabelEn: "Opening Treasury (Safes, Banks, Funds & Facilities) GL Sync",
    entryDate: nowIso.slice(0, 10),
    descriptionAr: `قيد مزامنة الأرصدة الافتتاحية (خزائن: ${safesTotal} | بنوك: ${banksNetTotal} | صناديق: ${fundsTotal} | تسهيلات وقروض: ${facilitiesNetTotal} ج.م)`,
    descriptionEn: `Opening Treasury GL Sync (Safes: ${safesTotal}, Banks: ${banksNetTotal}, Funds: ${fundsTotal}, Facilities: ${facilitiesNetTotal} EGP)`,
    referenceNumber: "OB-TREASURY-INIT",
    status: "posted",
    isTaxOfficial: true,
    financials: {
      safesTotal,
      banksNetTotal,
      fundsTotal,
      facilitiesNetTotal,
      netTreasury,
    },
    lines,
    totalDebit,
    totalCredit,
    isBalanced: true,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}
