/**
 * Pure Server-Side Helpers for Bank Transactions Journal, 3-Date Lifecycle,
 * Field-Level Audit Diffs & Double-Entry GL Payload Generation.
 */

import { assertBalancedJournalEntryServer } from "./financeValidators.js";

export const VALID_BANK_TX_STATUSES = new Set([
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

export function normalizeBankTxStatus(status = "not_yet") {
  const s = String(status || "not_yet").trim().toLowerCase();
  if (VALID_BANK_TX_STATUSES.has(s)) return s;
  if (s === "not yet") return "not_yet";
  return "not_yet";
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

export function resolveServerBankGlCode(accountDoc = {}, accountingLinks = {}) {
  const explicit = String(accountDoc?.glAccountCode || "").trim();
  if (explicit) return explicit;
  const nature = String(accountDoc?.accountType || "current");
  if (nature === "overdraft" || nature === "loan") {
    return "20204";
  }
  return (
    accountingLinks?.corporateBanksAccount?.primaryCode ||
    accountingLinks?.corporateBanksAccount?.code ||
    "1020102"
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
    return "20204";
  }
  if (txDoc?.linkedSafeId) {
    return accountingLinks?.cashSafesAccount?.primaryCode || "1020101";
  }
  if (txDoc?.toOwnAccountId) {
    return accountingLinks?.corporateBanksAccount?.primaryCode || "1020102";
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
    if (!["not_yet", "expected"].includes(txDoc.status)) return null;

    entryId = `JE-BNK-${txDoc.id}-TRANSIT`;
    entryDate = txDoc.postingDate || nowIso.slice(0, 10);
    const notesGl = txDoc.tranxType === "cheque_in" ? "1020302" : "2020103";
    const notesName =
      txDoc.tranxType === "cheque_in" ? "أوراق القبض" : "أوراق الدفع";
    const counterGl = resolveDefaultCounterGlCode(txDoc, accountingLinks);
    const counterName = txDoc.counterAccountNameAr || txDoc.partnerName || counterGl;
    docLabelAr =
      txDoc.tranxType === "cheque_in"
        ? "استلام شيك تحت التحصيل (أوراق قبض)"
        : "إصدار شيك آجل (أوراق دفع)";
    docLabelEn =
      txDoc.tranxType === "cheque_in"
        ? "Post-Dated Cheque Received (Notes Receivable)"
        : "Post-Dated Cheque Issued (Notes Payable)";

    if (txDoc.tranxType === "cheque_in") {
      lines = [
        {
          accountCode: notesGl,
          accountNameAr: notesName,
          nature: "debit",
          debit: amount,
          credit: 0,
          subledgerType: txDoc.partnerType || "bank",
          subledgerId: txDoc.partnerId || txDoc.bankAccountId || "",
          subledgerName: txDoc.partnerName || bankLabel,
          notes: txDoc.description || docLabelAr,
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
          subledgerType: txDoc.partnerType || "bank",
          subledgerId: txDoc.partnerId || txDoc.bankAccountId || "",
          subledgerName: txDoc.partnerName || bankLabel,
          notes: txDoc.description || docLabelAr,
        },
      ];
    }
  } else {
    if (txDoc.status !== "done") return null;

    if (txDoc.linkKind === "fee" || txDoc.tranxType === "fees") {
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
            subledgerType: usingTransitClear ? "bank" : txDoc.partnerType || "",
            subledgerId: usingTransitClear
              ? txDoc.bankAccountId
              : txDoc.partnerId || "",
            subledgerName: usingTransitClear
              ? bankLabel
              : txDoc.partnerName || "",
            costCenterId: txDoc.costCenterId || "",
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
            subledgerType: usingTransitClear ? "bank" : txDoc.partnerType || "",
            subledgerId: usingTransitClear
              ? txDoc.bankAccountId
              : txDoc.partnerId || "",
            subledgerName: usingTransitClear
              ? bankLabel
              : txDoc.partnerName || "",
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
      }
    }
  }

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
