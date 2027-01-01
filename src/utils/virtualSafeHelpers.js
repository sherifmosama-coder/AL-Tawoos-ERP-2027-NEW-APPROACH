/**
 * Virtual Cash Safes (E-Wallets & InstaPay) shared helpers.
 * Standard Egypt provider fees & CBE limits are strictly exposed as placeholders/hints —
 * never pre-filled as saved rule values.
 */

export const SAFE_TYPES = [
  {
    id: 'physical',
    labelAr: 'خزينة نقدية فعلية (بنكنوت)',
    labelEn: 'Physical Cash Vault (Banknotes)',
  },
  {
    id: 'e_wallet',
    labelAr: 'محفظة إلكترونية (E-Wallet)',
    labelEn: 'Electronic Wallet (E-Wallet)',
  },
  {
    id: 'instapay',
    labelAr: 'حساب إنستاباي شخصي (InstaPay)',
    labelEn: 'InstaPay Personal Account',
  },
];

export const EWALLET_PROVIDERS = [
  { id: 'orange_cash', labelAr: 'أورنج كاش', labelEn: 'Orange Cash' },
  { id: 'vodafone_cash', labelAr: 'فودافون كاش', labelEn: 'Vodafone Cash' },
  { id: 'etisalat_cash', labelAr: 'اتصالات كاش (e& money)', labelEn: 'Etisalat Cash (e& money)' },
  { id: 'we_pay', labelAr: 'وي باي (WE Pay)', labelEn: 'WE Pay' },
  { id: 'other', labelAr: 'مزود آخر', labelEn: 'Other Provider' },
];

export const VIRTUAL_FEE_MODES = [
  { id: 'none', labelAr: 'بدون عمولة (0)', labelEn: 'No Fee (0)' },
  { id: 'fixed', labelAr: 'مبلغ ثابت (ج.م)', labelEn: 'Fixed Amount (EGP)' },
  { id: 'percent', labelAr: 'نسبة مئوية (%)', labelEn: 'Percentage (%)' },
  { id: 'fixed_plus_percent', labelAr: 'ثابت + نسبة (%)', labelEn: 'Fixed + Percent (%)' },
];

/**
 * Reference standard Egypt provider fees for input PLACEHOLDERS and helper hints ONLY.
 * Never assign these as default/pre-filled form values.
 */
export const PROVIDER_FEE_PLACEHOLDERS = {
  instapay: {
    outgoing: {
      fixedAmount: '0',
      percentRate: '0.1',
      minFee: '0.5',
      maxFee: '20',
      hintAr: 'إنستاباي القياسي: 0.1% (حد أدنى 0.5 ج / أقصى 20 ج)',
      hintEn: 'Standard InstaPay: 0.1% (min 0.5 / max 20 EGP)',
    },
    withdrawal: {
      fixedAmount: '0',
      percentRate: '0',
      minFee: '0',
      maxFee: '0',
      hintAr: 'غير مطبق / 0',
      hintEn: 'N/A / 0',
    },
    incoming: {
      fixedAmount: '0',
      percentRate: '0',
      minFee: '0',
      maxFee: '0',
      hintAr: 'مجاني (0 ج)',
      hintEn: 'Free (0 EGP)',
    },
  },
  e_wallet: {
    outgoing: {
      fixedAmount: '1',
      percentRate: '0.5',
      minFee: '1',
      maxFee: '15',
      hintAr: 'القياسي: 1 ج نفس الشبكة أو 0.5% (أقصى 15 ج) لشبكة أخرى',
      hintEn: 'Standard: 1 EGP same-network or 0.5% (max 15 EGP) cross-network',
    },
    withdrawal: {
      fixedAmount: '0',
      percentRate: '1',
      minFee: '3',
      maxFee: '0',
      hintAr: 'سحب ATM / فرع: 1% (حد أدنى 3 ج)',
      hintEn: 'ATM / Agent Withdrawal: 1% (min 3 EGP)',
    },
    incoming: {
      fixedAmount: '0',
      percentRate: '0',
      minFee: '0',
      maxFee: '0',
      hintAr: 'مجاني (0 ج)',
      hintEn: 'Free (0 EGP)',
    },
  },
};

/**
 * Reference standard CBE Egypt limits for input PLACEHOLDERS ONLY.
 * Never assign these as default/pre-filled form values.
 */
export const PROVIDER_LIMIT_PLACEHOLDERS = {
  instapay: {
    perTransaction: '70000',
    daily: '120000',
    monthly: '400000',
  },
  e_wallet: {
    perTransaction: '60000',
    daily: '60000',
    monthly: '200000',
  },
};

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function isVirtualSafe(safe) {
  if (!safe) return false;
  return (
    safe.safeType === 'e_wallet' ||
    safe.safeType === 'instapay' ||
    safe.isVirtual === true
  );
}

export function getSafeTypeLabel(safe, isAr = true) {
  const typeId = safe?.safeType || (safe?.isVirtual ? 'e_wallet' : 'physical');
  const match = SAFE_TYPES.find((t) => t.id === typeId) || SAFE_TYPES[0];
  return isAr ? match.labelAr : match.labelEn;
}

export function getWalletProviderLabel(safe, isAr = true) {
  if (!safe) return '';
  if (safe.safeType === 'instapay') {
    return isAr ? 'إنستاباي' : 'InstaPay';
  }
  if (safe.safeType !== 'e_wallet') return '';
  const providerId = safe.walletProvider || '';
  if (providerId === 'other' && String(safe.walletProviderCustomName || '').trim()) {
    return String(safe.walletProviderCustomName).trim();
  }
  const match = EWALLET_PROVIDERS.find((p) => p.id === providerId);
  if (match) return isAr ? match.labelAr : match.labelEn;
  return String(safe.walletProviderCustomName || providerId || '').trim();
}

export function getProviderPlaceholderSet(safeType) {
  if (safeType === 'instapay') return PROVIDER_FEE_PLACEHOLDERS.instapay;
  return PROVIDER_FEE_PLACEHOLDERS.e_wallet;
}

export function getLimitPlaceholderSet(safeType) {
  if (safeType === 'instapay') return PROVIDER_LIMIT_PLACEHOLDERS.instapay;
  return PROVIDER_LIMIT_PLACEHOLDERS.e_wallet;
}

/**
 * Returns an empty/unconfigured fee rule (NEVER pre-filled with placeholder values).
 */
export function createEmptyVirtualFeeRule(rule = null) {
  const src = rule && typeof rule === 'object' ? rule : {};
  return {
    feeMode: src.feeMode || 'none',
    fixedAmount: src.fixedAmount === 0 || src.fixedAmount ? String(src.fixedAmount) : '',
    percentRate: src.percentRate === 0 || src.percentRate ? String(src.percentRate) : '',
    minFee: src.minFee === 0 || src.minFee ? String(src.minFee) : '',
    maxFee: src.maxFee === 0 || src.maxFee ? String(src.maxFee) : '',
  };
}

export function createEmptyVirtualFeeRules(rules = null) {
  const src = rules && typeof rules === 'object' ? rules : {};
  return {
    outgoing: createEmptyVirtualFeeRule(src.outgoing),
    withdrawal: createEmptyVirtualFeeRule(src.withdrawal),
    incoming: createEmptyVirtualFeeRule(src.incoming),
  };
}

export function createEmptyTransactionLimits(limits = null) {
  const src = limits && typeof limits === 'object' ? limits : {};
  return {
    perTransaction: src.perTransaction === 0 || src.perTransaction ? String(src.perTransaction) : '',
    daily: src.daily === 0 || src.daily ? String(src.daily) : '',
    monthly: src.monthly === 0 || src.monthly ? String(src.monthly) : '',
  };
}

/**
 * Normalize a fee rule for Firestore persistence (preserves empty strings as null/omitted).
 */
export function serializeVirtualFeeRule(rule = {}) {
  const mode = rule?.feeMode || 'none';
  const toNumOrNull = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? round2(n) : null;
  };
  return {
    feeMode: mode,
    fixedAmount: toNumOrNull(rule?.fixedAmount),
    percentRate: toNumOrNull(rule?.percentRate),
    minFee: toNumOrNull(rule?.minFee),
    maxFee: toNumOrNull(rule?.maxFee),
  };
}

export function serializeVirtualFeeRules(rules = {}) {
  return {
    outgoing: serializeVirtualFeeRule(rules?.outgoing),
    withdrawal: serializeVirtualFeeRule(rules?.withdrawal),
    incoming: serializeVirtualFeeRule(rules?.incoming),
  };
}

export function serializeTransactionLimits(limits = {}) {
  const toPosOrNull = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? round2(n) : null;
  };
  return {
    perTransaction: toPosOrNull(limits?.perTransaction),
    daily: toPosOrNull(limits?.daily),
    monthly: toPosOrNull(limits?.monthly),
  };
}

/**
 * Computes the transaction fee (rounded to 2 decimal places) for a virtual safe fee rule.
 * Returns 0 when feeMode is 'none', amount <= 0, or rule is missing.
 */
export function computeVirtualSafeFee(rule, amount) {
  const numAmount = Number(amount);
  if (!rule || !Number.isFinite(numAmount) || numAmount <= 0) return 0;

  const mode = String(rule.feeMode || 'none');
  if (mode === 'none') return 0;

  const fixed = Math.max(0, Number(rule.fixedAmount) || 0);
  const percent = Math.max(0, Number(rule.percentRate) || 0);
  const minFee = Math.max(0, Number(rule.minFee) || 0);
  const maxFee = Math.max(0, Number(rule.maxFee) || 0);

  let fee = 0;
  if (mode === 'fixed') {
    fee = fixed;
  } else if (mode === 'percent') {
    fee = (numAmount * percent) / 100;
  } else if (mode === 'fixed_plus_percent') {
    fee = fixed + (numAmount * percent) / 100;
  } else {
    return 0;
  }

  if (minFee > 0 && fee < minFee) {
    fee = minFee;
  }
  if (maxFee > 0 && fee > maxFee) {
    fee = maxFee;
  }

  return round2(Math.max(0, fee));
}

/**
 * Computes today's and current month's outgoing usage for a virtual safe.
 * Excludes cancelled/rejected/draft/fee-child rows.
 */
export function computeVirtualSafeLimitUsage(transactionsList = [], safeId = '', todayDateKey = '') {
  const today = String(todayDateKey || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const monthPrefix = today.slice(0, 7);

  let dailyUsed = 0;
  let monthlyUsed = 0;

  const EXCLUDED_STATUSES = new Set(['cancelled', 'reversed', 'rejected', 'draft', 'draft_pending_banknotes']);

  for (const tx of transactionsList || []) {
    if (!tx) continue;
    if (safeId && tx.safeId !== safeId) continue;
    if (tx.direction !== 'out') continue;
    if (tx.isFeeChild === true) continue;
    if (EXCLUDED_STATUSES.has(tx.status)) continue;

    const amt = Math.abs(Number(tx.amountInEGP ?? tx.amount) || 0);
    if (amt <= 0) continue;

    const txDate = String(tx.date || tx.createdAt || '').slice(0, 10);
    if (!txDate) continue;

    if (txDate.slice(0, 7) === monthPrefix) {
      monthlyUsed = round2(monthlyUsed + amt);
    }
    if (txDate === today) {
      dailyUsed = round2(dailyUsed + amt);
    }
  }

  return { dailyUsed, monthlyUsed };
}

/**
 * Returns soft-warning messages when a proposed outgoing amount exceeds configured
 * per-transaction, daily, or monthly limits. Never hard-blocks submission.
 */
export function evaluateLimitWarnings({ amount = 0, limits = null, usage = {}, isAr = true }) {
  const warnings = [];
  const numAmount = Number(amount) || 0;
  if (!limits || numAmount <= 0) return warnings;

  const perTxLimit = Number(limits.perTransaction) || 0;
  const dailyLimit = Number(limits.daily) || 0;
  const monthlyLimit = Number(limits.monthly) || 0;
  const dailyUsed = Number(usage?.dailyUsed) || 0;
  const monthlyUsed = Number(usage?.monthlyUsed) || 0;

  if (perTxLimit > 0 && numAmount > perTxLimit) {
    warnings.push(
      isAr
        ? `المبلغ (${numAmount.toLocaleString()} ج.م) يتجاوز الحد الأقصى للمعاملة الواحدة (${perTxLimit.toLocaleString()} ج.م).`
        : `Amount (${numAmount.toLocaleString()} EGP) exceeds the per-transaction limit (${perTxLimit.toLocaleString()} EGP).`
    );
  }
  if (dailyLimit > 0 && round2(dailyUsed + numAmount) > dailyLimit) {
    warnings.push(
      isAr
        ? `إجمالي اليوم بعد العملية (${round2(dailyUsed + numAmount).toLocaleString()} ج.م) يتجاوز الحد اليومي (${dailyLimit.toLocaleString()} ج.م).`
        : `Daily total after this transaction (${round2(dailyUsed + numAmount).toLocaleString()} EGP) exceeds the daily limit (${dailyLimit.toLocaleString()} EGP).`
    );
  }
  if (monthlyLimit > 0 && round2(monthlyUsed + numAmount) > monthlyLimit) {
    warnings.push(
      isAr
        ? `إجمالي الشهر بعد العملية (${round2(monthlyUsed + numAmount).toLocaleString()} ج.م) يتجاوز الحد الشهري (${monthlyLimit.toLocaleString()} ج.م).`
        : `Monthly total after this transaction (${round2(monthlyUsed + numAmount).toLocaleString()} EGP) exceeds the monthly limit (${monthlyLimit.toLocaleString()} EGP).`
    );
  }

  return warnings;
}
