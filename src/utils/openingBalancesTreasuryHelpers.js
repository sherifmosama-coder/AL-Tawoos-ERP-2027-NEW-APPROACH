/**
 * Pure Treasury Opening Balances helpers (Safes, Banks/Funds/Overdrafts/Loans, & PDCs).
 * Shared by Phase 2 UI tabs, Excel import/export, and Node unit tests.
 */

export const EGP_SAFE_DENOMS = [200, 100, 50, 20, 10, 5, 1, 0.5];
export const OPENING_SUSPENSE_CODE = '20105';

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function sanitizeDenominationsMap(raw = {}) {
  const out = {};
  for (const denom of EGP_SAFE_DENOMS) {
    const rawVal = raw?.[denom] ?? raw?.[String(denom)];
    const parsed = Math.floor(Number(rawVal) || 0);
    out[String(denom)] = parsed > 0 ? parsed : 0;
  }
  return out;
}

export function computeSafeDenominationTotal(denominations = {}) {
  let total = 0;
  for (const denom of EGP_SAFE_DENOMS) {
    const count = Number(denominations?.[denom] ?? denominations?.[String(denom)]) || 0;
    if (count > 0) total += denom * count;
  }
  return round2(total);
}

export function classifyBankNature(bank = {}) {
  const type = String(bank?.accountType || 'current').toLowerCase();
  const cat = String(bank?.accountCategory || '').toLowerCase();
  if (type === 'investment_fund' || type === 'investment' || cat === 'fund' || Boolean(bank?.isInvestmentFund)) {
    return 'investment_fund';
  }
  if (type === 'loan' || cat === 'loan') {
    return 'loan';
  }
  if (type === 'overdraft' || cat === 'overdraft') {
    return 'overdraft';
  }
  return 'bank';
}

export function computeBankOpeningBreakdown(bank = {}, record = null) {
  const nature = classifyBankNature(bank);
  const currency = String(bank?.currency || record?.currency || 'EGP').toUpperCase();
  const isEgp = currency === 'EGP';
  const fxRate = isEgp
    ? 1
    : Math.max(0.0001, Number(record?.fxRate ?? bank?.openingExchangeRate ?? bank?.exchangeRate) || 1);

  const rec = record || {};

  if (nature === 'investment_fund') {
    const units = Number(rec.openingUnits ?? bank?.openingUnits ?? 0) || 0;
    const nav = Number(rec.openingNav ?? bank?.openingNav ?? bank?.navPerUnit ?? 0) || 0;
    const explicitBal = Number(rec.openingBalance ?? 0) || 0;
    const rawAmount =
      units > 0 && nav > 0 ? round2(units * nav) : round2(explicitBal || Number(bank?.openingBalance || 0));
    const totalEgp = round2(rawAmount * fxRate);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: units,
      openingNav: nav,
      rawAmount,
      totalEgp,
      debitEgp: totalEgp >= 0 ? totalEgp : 0,
      creditEgp: totalEgp < 0 ? Math.abs(totalEgp) : 0,
      shortTermLoanEgp: 0,
      longTermLoanEgp: 0,
    };
  }

  if (nature === 'loan') {
    const hasSplit =
      rec.shortTermLoanEgp !== undefined ||
      rec.longTermLoanEgp !== undefined;
    const rawShort = Number(rec.shortTermLoanEgp ?? bank?.openingLoanShortTermEgp ?? 0) || 0;
    const rawLong = Number(rec.longTermLoanEgp ?? bank?.openingLoanLongTermEgp ?? 0) || 0;
    let shortTermLoanEgp = round2(Math.max(0, rawShort) * fxRate);
    let longTermLoanEgp = round2(Math.max(0, rawLong) * fxRate);
    if (!hasSplit && shortTermLoanEgp === 0 && longTermLoanEgp === 0) {
      const fallbackRaw = Math.abs(Number(rec.openingBalance ?? bank?.openingBalance ?? 0) || 0);
      shortTermLoanEgp = round2(fallbackRaw * fxRate);
    }
    const totalEgp = round2(shortTermLoanEgp + longTermLoanEgp);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: 0,
      openingNav: 0,
      rawAmount: fxRate > 0 ? round2(totalEgp / fxRate) : 0,
      totalEgp,
      debitEgp: 0,
      creditEgp: totalEgp,
      shortTermLoanEgp,
      longTermLoanEgp,
    };
  }

  if (nature === 'overdraft') {
    const rawInput =
      rec.openingBalance !== undefined && rec.openingBalance !== ''
        ? Number(rec.openingBalance) || 0
        : Number(bank?.openingBalance ?? 0) || 0;
    // Allow users to enter drawn overdraft as a positive liability number OR negative balance
    const drawnAmount = Math.abs(rawInput);
    const totalEgp = round2(drawnAmount * fxRate);
    return {
      nature,
      currency,
      fxRate,
      openingUnits: 0,
      openingNav: 0,
      rawAmount: round2(-drawnAmount),
      totalEgp,
      debitEgp: 0,
      creditEgp: totalEgp,
      shortTermLoanEgp: 0,
      longTermLoanEgp: 0,
    };
  }

  // Current / Saving bank account
  const rawBalance =
    rec.openingBalance !== undefined && rec.openingBalance !== ''
      ? Number(rec.openingBalance) || 0
      : Number(bank?.openingBalance ?? 0) || 0;
  const totalEgp = round2(rawBalance * fxRate);
  return {
    nature: 'bank',
    currency,
    fxRate,
    openingUnits: 0,
    openingNav: 0,
    rawAmount: round2(rawBalance),
    totalEgp,
    debitEgp: totalEgp >= 0 ? totalEgp : 0,
    creditEgp: totalEgp < 0 ? Math.abs(totalEgp) : 0,
    shortTermLoanEgp: 0,
    longTermLoanEgp: 0,
  };
}

export function summarizeSafesRecords(safesList = [], recordsByEntityId = {}) {
  const active = (safesList || []).filter((s) => s && !s.isDeleted);
  let completedItems = 0;
  let totalDebitEgp = 0;
  let totalCreditEgp = 0;

  for (const s of active) {
    const rec = recordsByEntityId[s.id];
    const hasRec = Boolean(rec);
    const denoms = hasRec
      ? sanitizeDenominationsMap(rec.denominations)
      : sanitizeDenominationsMap(s.openingDenominations || s.balances?.EGP?.openingDenominations || {});
    const total = computeSafeDenominationTotal(denoms);
    if (hasRec || total > 0) completedItems += 1;
    if (total >= 0) totalDebitEgp += total;
    else totalCreditEgp += Math.abs(total);
  }

  totalDebitEgp = round2(totalDebitEgp);
  totalCreditEgp = round2(totalCreditEgp);
  return {
    totalItems: active.length,
    completedItems,
    totalDebitEgp,
    totalCreditEgp,
    netSuspenseDeltaEgp: round2(totalDebitEgp - totalCreditEgp),
  };
}

export function summarizeBanksRecords(banksList = [], recordsByEntityId = {}) {
  const active = (banksList || []).filter((b) => b && !b.isDeleted);
  let completedItems = 0;
  let totalDebitEgp = 0;
  let totalCreditEgp = 0;

  for (const b of active) {
    const rec = recordsByEntityId[b.id];
    const br = computeBankOpeningBreakdown(b, rec);
    if (rec || br.totalEgp > 0 || br.debitEgp > 0 || br.creditEgp > 0) {
      completedItems += 1;
    }
    totalDebitEgp += br.debitEgp;
    totalCreditEgp += br.creditEgp;
  }

  totalDebitEgp = round2(totalDebitEgp);
  totalCreditEgp = round2(totalCreditEgp);
  return {
    totalItems: active.length,
    completedItems,
    totalDebitEgp,
    totalCreditEgp,
    netSuspenseDeltaEgp: round2(totalDebitEgp - totalCreditEgp),
  };
}

export function summarizeChequesRecords(chequeRecords = []) {
  const active = (chequeRecords || []).filter((r) => r && !r.isDeleted);
  let completedItems = 0;
  let clientTotal = 0;
  let supplierTotal = 0;

  for (const r of active) {
    const amt = round2(Math.max(0, Number(r.amount) || 0));
    const hasCore =
      amt > 0 &&
      String(r.chequeSerial || '').trim() &&
      String(r.bankAccountId || '').trim() &&
      String(r.chequeDueDate || '').trim();
    if (hasCore) completedItems += 1;
    if (r.direction === 'out') supplierTotal += amt;
    else clientTotal += amt;
  }

  clientTotal = round2(clientTotal);
  supplierTotal = round2(supplierTotal);
  return {
    totalItems: active.length,
    completedItems,
    totalDebitEgp: clientTotal,
    totalCreditEgp: supplierTotal,
    netSuspenseDeltaEgp: round2(clientTotal - supplierTotal),
    clientTotal,
    supplierTotal,
  };
}

/**
 * Pure balanced JE builder for Safes, Banks, or Cheques opening tabs.
 * Always offsets net difference against Suspense `20105` so every JE satisfies DR === CR.
 */
export function buildTreasuryOpeningJeLines({
  tabId,
  records = [],
  safes = [],
  banks = [],
  accountingLinks = {},
}) {
  const safeGl = String(accountingLinks?.cashSafeGlCode || '1020101');
  const bankGl = String(accountingLinks?.bankAccountGlCode || '1020103');
  const fundGl = String(accountingLinks?.investmentFundGlCode || '1020104');
  const overdraftGl = String(accountingLinks?.overdraftGlCode || '2020401');
  const shortLoanGl = String(accountingLinks?.shortTermLoanGlCode || '2020402');
  const longLoanGl = String(accountingLinks?.longTermLoanGlCode || '20301');
  const notesRecGl = String(accountingLinks?.notesReceivableGlCode || '1020302');
  const notesPayGl = String(accountingLinks?.notesPayableGlCode || '2020103');

  const lines = [];
  const byEntity = {};
  (records || []).forEach((r) => {
    if (r?.entityId) byEntity[r.entityId] = r;
  });

  if (tabId === 'safes') {
    for (const s of (safes || []).filter((x) => x && !x.isDeleted)) {
      const rec = byEntity[s.id];
      if (!rec) continue;
      const amt = computeSafeDenominationTotal(sanitizeDenominationsMap(rec.denominations));
      if (Math.abs(amt) < 0.01) continue;
      lines.push({
        accountCode: s.glAccountCode || safeGl,
        accountNameAr: s.nameAr || s.nameEn || s.id,
        nature: 'debit',
        debit: amt,
        credit: 0,
        subledgerType: 'safe',
        subledgerId: s.id,
        subledgerName: s.nameAr || s.nameEn || s.id,
        notes: rec.notes || `رصيد افتتاحي خزينة (${s.nameAr || s.id})`,
      });
    }
  } else if (tabId === 'banks') {
    for (const b of (banks || []).filter((x) => x && !x.isDeleted)) {
      const rec = byEntity[b.id];
      if (!rec) continue;
      const br = computeBankOpeningBreakdown(b, rec);
      const bLabel = b.bankNameAr || b.accountLabel || b.bankNameEn || b.id;
      if (br.nature === 'loan') {
        if (br.shortTermLoanEgp >= 0.01) {
          lines.push({
            accountCode: shortLoanGl,
            accountNameAr: `${bLabel} (≤12ش)`,
            nature: 'credit',
            debit: 0,
            credit: br.shortTermLoanEgp,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي قرض قصير الأجل (${bLabel})`,
          });
        }
        if (br.longTermLoanEgp >= 0.01) {
          lines.push({
            accountCode: longLoanGl,
            accountNameAr: `${bLabel} (>12ش)`,
            nature: 'credit',
            debit: 0,
            credit: br.longTermLoanEgp,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي قرض طويل الأجل (${bLabel})`,
          });
        }
      } else if (br.nature === 'overdraft') {
        if (br.creditEgp >= 0.01) {
          lines.push({
            accountCode: overdraftGl,
            accountNameAr: bLabel,
            nature: 'credit',
            debit: 0,
            credit: br.creditEgp,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي جاري مدين (${bLabel})`,
          });
        }
      } else if (br.nature === 'investment_fund') {
        if (br.debitEgp >= 0.01) {
          lines.push({
            accountCode: fundGl,
            accountNameAr: bLabel,
            nature: 'debit',
            debit: br.debitEgp,
            credit: 0,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي صندوق استثمار (${bLabel})`,
          });
        }
      } else {
        if (br.debitEgp >= 0.01) {
          lines.push({
            accountCode: bankGl,
            accountNameAr: bLabel,
            nature: 'debit',
            debit: br.debitEgp,
            credit: 0,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي بنكي (${bLabel})`,
          });
        } else if (br.creditEgp >= 0.01) {
          lines.push({
            accountCode: bankGl,
            accountNameAr: bLabel,
            nature: 'credit',
            debit: 0,
            credit: br.creditEgp,
            subledgerType: 'bank',
            subledgerId: b.id,
            subledgerName: bLabel,
            notes: rec.notes || `رصيد افتتاحي بنكي دائن (${bLabel})`,
          });
        }
      }
    }
  } else if (tabId === 'cheques') {
    for (const r of (records || []).filter((x) => x && !x.isDeleted)) {
      const amt = round2(Math.max(0, Number(r.amount) || 0));
      if (amt < 0.01) continue;
      const isOut = r.direction === 'out';
      lines.push({
        accountCode: isOut ? notesPayGl : notesRecGl,
        accountNameAr: isOut ? 'أوراق الدفع (شيكات موردين)' : 'أوراق القبض (شيكات عملاء)',
        nature: isOut ? 'credit' : 'debit',
        debit: isOut ? 0 : amt,
        credit: isOut ? amt : 0,
        subledgerType: isOut ? 'supplier' : 'client',
        subledgerId: r.partnerId || '',
        subledgerName: r.partnerName || '',
        notes: r.notes || `شيك افتتاحي #${r.chequeSerial || ''} — استحقاق ${r.chequeDueDate || ''}`,
      });
    }
  }

  let totalDebit = 0;
  let totalCredit = 0;
  for (const l of lines) {
    totalDebit += Number(l.debit) || 0;
    totalCredit += Number(l.credit) || 0;
  }
  totalDebit = round2(totalDebit);
  totalCredit = round2(totalCredit);
  const diff = round2(totalDebit - totalCredit);

  if (Math.abs(diff) >= 0.01) {
    lines.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: 'تسوية الأرصدة الافتتاحية',
      nature: diff >= 0 ? 'credit' : 'debit',
      debit: diff < 0 ? Math.abs(diff) : 0,
      credit: diff >= 0 ? diff : 0,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `مقابل ترحيل الأرصدة الافتتاحية (${tabId})`,
    });
    if (diff >= 0) totalCredit = round2(totalCredit + diff);
    else totalDebit = round2(totalDebit + Math.abs(diff));
  }

  return { lines, totalDebit, totalCredit, suspenseDelta: diff };
}
