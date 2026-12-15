import { getCairoTodayDateKey } from './cairoTime.js';

export const BANK_ACCOUNT_NATURES = [
  {
    id: 'current',
    labelAr: 'حساب جاري',
    labelEn: 'Current Account',
    descAr: 'حساب تشغيلي يدعم إصدار وتحصيل الشيكات والتحويلات (مع إمكانية تفعيل علامة CPS الحكومي).',
    descEn: 'Operating checking account supporting cheque books, collections, and transfers (optional CPS tax tag).',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    allowChequeBooksByDefault: true,
    isLiabilityByDefault: false,
  },
  {
    id: 'saving',
    labelAr: 'حساب توفير',
    labelEn: 'Saving Account',
    descAr: 'حساب ادخاري بعائد دوري بدون دفاتر شيكات عادةً.',
    descEn: 'Interest-bearing savings account for treasury reserves.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    allowChequeBooksByDefault: false,
    isLiabilityByDefault: false,
  },
  {
    id: 'overdraft',
    labelAr: 'جاري مدين / سحب على المكشوف',
    labelEn: 'Overdraft Facility',
    descAr: 'تسهيل ائتماني بسقف سحب محدد؛ يوضح الرصيد المتاح وفق الحد الائتماني المعتمد.',
    descEn: 'Credit-line current account with an approved borrowing limit and available headroom tracking.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    allowChequeBooksByDefault: false,
    isLiabilityByDefault: true,
  },
  {
    id: 'investment',
    labelAr: 'صندوق استثمار / وديعة',
    labelEn: 'Investment / Fund',
    descAr: 'صناديق النقد والودائع الاستثمارية (مثل أصول وتكامل وثمار) مع تتبع الوحدات أو العائد.',
    descEn: 'Money-market or mutual fund account (e.g., Osoul, Takamol, Themar) tracking units or yield.',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
    allowChequeBooksByDefault: false,
    isLiabilityByDefault: false,
  },
  {
    id: 'loan',
    labelAr: 'حساب قرض / تمويل',
    labelEn: 'Loan / Finance Facility',
    descAr: 'تسهيل تمويلي أو قرض أصول/سيارات يتابع المتبقي والأقساط والفوائد.',
    descEn: 'Term loan / asset financing facility tracking outstanding debt, installments, and interest.',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    allowChequeBooksByDefault: false,
    isLiabilityByDefault: true,
  },
];

export const BANK_NATURE_MAP = Object.fromEntries(
  BANK_ACCOUNT_NATURES.map((n) => [n.id, n])
);

export const BANK_INSTITUTION_OPTIONS = [
  { code: 'QNB', labelAr: 'QNB الأهلي', labelEn: 'QNB Alahli' },
  { code: 'CIB', labelAr: 'البنك التجاري الدولي CIB', labelEn: 'CIB Egypt' },
  { code: 'NBE', labelAr: 'البنك الأهلي المصري NBE', labelEn: 'National Bank of Egypt (NBE)' },
  { code: 'UNB', labelAr: 'المصرف المتحد UNB', labelEn: 'United Bank (UNB)' },
  { code: 'AAIB', labelAr: 'العربي الأفريقي AAIB', labelEn: 'Arab African International Bank (AAIB)' },
  { code: 'HSBC', labelAr: 'HSBC مصر', labelEn: 'HSBC Egypt' },
  { code: 'BANQUE_MISR', labelAr: 'بنك مصر', labelEn: 'Banque Misr' },
  { code: 'OTHER', labelAr: 'بنك آخر', labelEn: 'Other Bank' },
];

export const BANK_TRANX_TYPES = [
  {
    id: 'cheque_in',
    labelAr: 'شيك وارد (تحصيل)',
    labelEn: 'Incoming Cheque Collection',
    sheetType: 'شيك',
    direction: 'in',
    supportsCounterparty: true,
  },
  {
    id: 'cheque_out',
    labelAr: 'شيك صادر (صرف)',
    labelEn: 'Outgoing Cheque Payment',
    sheetType: 'شيك',
    direction: 'out',
    supportsCounterparty: true,
  },
  {
    id: 'transfer_in',
    labelAr: 'تحويل بنكي وارد',
    labelEn: 'Incoming Transfer',
    sheetType: 'تحويل',
    direction: 'in',
    supportsCounterparty: true,
  },
  {
    id: 'transfer_out',
    labelAr: 'تحويل بنكي صادر',
    labelEn: 'Outgoing Transfer',
    sheetType: 'تحويل',
    direction: 'out',
    supportsCounterparty: true,
  },
  {
    id: 'cash_deposit',
    labelAr: 'إيداع نقدي',
    labelEn: 'Cash Deposit',
    sheetType: 'نقدي',
    direction: 'in',
    supportsCounterparty: false,
  },
  {
    id: 'cash_withdrawal',
    labelAr: 'سحب نقدي',
    labelEn: 'Cash Withdrawal',
    sheetType: 'نقدي',
    direction: 'out',
    supportsCounterparty: false,
  },
];

export const BANK_JOURNAL_TRANX_TYPES = [
  ...BANK_TRANX_TYPES,
  {
    id: 'fees',
    labelAr: 'مصاريف وعمولات بنكية',
    labelEn: 'Bank Charges & Fees',
    sheetType: 'مصاريف بنكية',
    direction: 'out',
    supportsCounterparty: false,
    defaultCounterGl: '3020301',
  },
  {
    id: 'installment',
    labelAr: 'سداد قسط قرض / تمويل',
    labelEn: 'Loan Installment',
    sheetType: 'قسط',
    direction: 'out',
    supportsCounterparty: false,
    defaultCounterGl: '2020402',
  },
  {
    id: 'interest',
    labelAr: 'فائدة / عائد بنكي',
    labelEn: 'Bank Interest / Yield',
    sheetType: 'فايدة',
    direction: 'variable',
    supportsCounterparty: false,
    defaultCounterGl: '4010202',
  },
  {
    id: 'hold',
    labelAr: 'حجز / تعليق رصيد (Hold)',
    labelEn: 'Balance Hold / Block',
    sheetType: 'HOLD',
    direction: 'out',
    supportsCounterparty: false,
    defaultCounterGl: '1020103',
  },
];

export const BANK_TRANX_TYPE_MAP = Object.fromEntries(
  BANK_JOURNAL_TRANX_TYPES.map((t) => [t.id, t])
);

export const BANK_BASE_TRANX_CATEGORIES = [
  {
    id: 'cheque',
    labelAr: 'شيك',
    labelEn: 'Cheque',
    allowDirectionToggle: true,
    inType: 'cheque_in',
    outType: 'cheque_out',
    defaultDirection: 'in',
  },
  {
    id: 'transfer',
    labelAr: 'تحويل بنكي',
    labelEn: 'Bank Transfer',
    allowDirectionToggle: true,
    inType: 'transfer_in',
    outType: 'transfer_out',
    defaultDirection: 'out',
  },
  {
    id: 'cash',
    labelAr: 'نقدية (إيداع / سحب)',
    labelEn: 'Cash (Deposit / Withdrawal)',
    allowDirectionToggle: true,
    inType: 'cash_deposit',
    outType: 'cash_withdrawal',
    defaultDirection: 'in',
  },
  {
    id: 'fees',
    labelAr: 'مصاريف وعمولات بنكية',
    labelEn: 'Bank Fees & Charges',
    allowDirectionToggle: false,
    inType: 'fees',
    outType: 'fees',
    defaultDirection: 'out',
  },
  {
    id: 'installment',
    labelAr: 'قسط قرض / تمويل',
    labelEn: 'Loan Installment',
    allowDirectionToggle: false,
    inType: 'installment',
    outType: 'installment',
    defaultDirection: 'out',
  },
  {
    id: 'interest',
    labelAr: 'فائدة / عائد بنكي',
    labelEn: 'Interest / Yield',
    allowDirectionToggle: true,
    inType: 'interest',
    outType: 'interest',
    defaultDirection: 'in',
  },
  {
    id: 'hold',
    labelAr: 'حجز / تعليق رصيد',
    labelEn: 'Hold / Block',
    allowDirectionToggle: false,
    inType: 'hold',
    outType: 'hold',
    defaultDirection: 'out',
  },
];

export const BANK_BASE_CATEGORY_MAP = Object.fromEntries(
  BANK_BASE_TRANX_CATEGORIES.map((c) => [c.id, c])
);

export function resolveTranxTypeFromBaseAndDirection(baseType = 'cheque', direction = 'in') {
  const cat = BANK_BASE_CATEGORY_MAP[baseType];
  if (!cat) return 'cheque_in';
  if (!cat.allowDirectionToggle) return cat.defaultDirection === 'in' ? cat.inType : cat.outType;
  return direction === 'in' ? cat.inType : cat.outType;
}

export function splitTranxTypeToBaseAndDirection(tranxType = 'cheque_in', debit = 0, credit = 0) {
  switch (tranxType) {
    case 'cheque_in':
      return { baseType: 'cheque', direction: 'in' };
    case 'cheque_out':
      return { baseType: 'cheque', direction: 'out' };
    case 'transfer_in':
      return { baseType: 'transfer', direction: 'in' };
    case 'transfer_out':
      return { baseType: 'transfer', direction: 'out' };
    case 'cash_deposit':
      return { baseType: 'cash', direction: 'in' };
    case 'cash_withdrawal':
      return { baseType: 'cash', direction: 'out' };
    case 'fees':
      return { baseType: 'fees', direction: 'out' };
    case 'installment':
      return { baseType: 'installment', direction: 'out' };
    case 'hold':
      return { baseType: 'hold', direction: 'out' };
    case 'interest':
      return { baseType: 'interest', direction: Number(credit) > 0 && !(Number(debit) > 0) ? 'out' : 'in' };
    default:
      return { baseType: 'cheque', direction: Number(credit) > 0 && !(Number(debit) > 0) ? 'out' : 'in' };
  }
}

/**
 * Pure global priority comparator honoring manual `displayOrder` (1, 2, 3...) first,
 * falling back to standard nature ranking for unordered accounts without changing selections.
 */
export function sortBankAccountsGlobal(accounts = []) {
  const rank = (acc) => {
    const nature = acc.accountType || 'current';
    if (nature === 'current' && !acc.isCps) return 0;
    if (nature === 'current' && acc.isCps) return 1;
    if (nature === 'saving') return 2;
    if (nature === 'overdraft') return 3;
    if (nature === 'investment') return 4;
    if (nature === 'loan') return 5;
    return 6;
  };
  return [...(accounts || [])].sort((a, b) => {
    const orderA = Number(a?.displayOrder);
    const orderB = Number(b?.displayOrder);
    const hasA = Number.isFinite(orderA) && orderA > 0;
    const hasB = Number.isFinite(orderB) && orderB > 0;
    if (hasA && hasB && orderA !== orderB) return orderA - orderB;
    if (hasA !== hasB) return hasA ? -1 : 1;
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return String(a.accountLabel || a.bankNameEn || a.id || '').localeCompare(
      String(b.accountLabel || b.bankNameEn || b.id || '')
    );
  });
}

export function sortBankAccountsCurrentNonCpsFirst(accounts = []) {
  return sortBankAccountsGlobal(accounts);
}

export const BANK_TX_STATUSES = [
  {
    id: 'draft',
    labelAr: 'مسودة (بانتظار المراجعة)',
    labelEn: 'Draft (Needs Review)',
    shortAr: 'مسودة',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-300 border-dashed',
    dotClass: 'bg-violet-500',
    isPending: false,
    isCleared: false,
    isDraft: true,
  },
  {
    id: 'not_yet',
    labelAr: 'لم يتم التحصيل/الصرف',
    labelEn: 'Not Yet',
    shortAr: 'معلق',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    dotClass: 'bg-slate-400',
    isPending: true,
    isCleared: false,
  },
  {
    id: 'expected',
    labelAr: 'متوقع التنفيذ',
    labelEn: 'Expected',
    shortAr: 'متوقع',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
    dotClass: 'bg-amber-500',
    isPending: true,
    isCleared: false,
  },
  {
    id: 'done',
    labelAr: 'تم التنفيذ (Done)',
    labelEn: 'Done (Cleared)',
    shortAr: 'منفذ',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dotClass: 'bg-emerald-500',
    isPending: false,
    isCleared: true,
  },
  {
    id: 'cancelled',
    labelAr: 'ملغي',
    labelEn: 'Cancelled',
    shortAr: 'ملغي',
    badgeClass: 'bg-zinc-100 text-zinc-600 border-zinc-300 line-through',
    dotClass: 'bg-zinc-400',
    isPending: false,
    isCleared: false,
  },
  {
    id: 'rejected',
    labelAr: 'مرفوض / مرتد',
    labelEn: 'Rejected / Bounced',
    shortAr: 'مرتد',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-300',
    dotClass: 'bg-rose-500',
    isPending: false,
    isCleared: false,
  },
];

export const BANK_TX_STATUS_MAP = Object.fromEntries(
  BANK_TX_STATUSES.map((s) => [s.id, s])
);

export function classifyLoanMaturityTerm(account = {}, referenceDateIso = '') {
  const refDate = String(referenceDateIso || getCairoTodayDateKey()).slice(0, 10);
  const schedule = Array.isArray(account?.installmentSchedule)
    ? account.installmentSchedule
    : Array.isArray(account?.loanSchedule)
      ? account.loanSchedule
      : [];

  let targetEndDate = String(
    account?.loanProgram?.endDate || account?.maturityDate || account?.endDate || ''
  ).slice(0, 10);

  if (!targetEndDate && schedule.length > 0) {
    const unpaidDates = schedule
      .filter((row) => !row?.isPaid && row?.status !== 'paid' && (row?.dueDate || row?.date))
      .map((row) => String(row.dueDate || row.date).slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (unpaidDates.length > 0) {
      targetEndDate = unpaidDates[unpaidDates.length - 1];
    }
  }

  if (targetEndDate && /^\d{4}-\d{2}-\d{2}$/.test(targetEndDate) && /^\d{4}-\d{2}-\d{2}$/.test(refDate)) {
    const [sy, sm, sd] = refDate.split('-').map(Number);
    const [ey, em, ed] = targetEndDate.split('-').map(Number);
    const remMonths = (ey - sy) * 12 + (em - sm) + (ed > sd ? 0.5 : 0);
    return remMonths > 12 ? 'long_term' : 'short_term';
  }

  const tenor = Number(
    account?.loanProgram?.tenorMonths ?? account?.tenorMonths ?? account?.defaultTenorMonths ?? 0
  );
  return tenor > 12 ? 'long_term' : 'short_term';
}

export function resolveBankAccountGlCode(account = {}, accountingLinks = {}, accountsList = [], referenceDateIso = '') {
  const explicit = String(account?.glAccountCode || '').trim();
  if (explicit) return explicit;
  const nature = String(account?.accountType || 'current');
  const cat = String(account?.accountCategory || '').toLowerCase();
  if (nature === 'investment_fund' || cat === 'fund' || Boolean(account?.isInvestmentFund)) {
    return accountingLinks?.investmentFundsAccount?.primaryCode || accountingLinks?.investmentFundsAccount?.code || '1020104';
  }
  if (nature === 'overdraft' || cat === 'overdraft') {
    return accountingLinks?.bankOverdraftsAccount?.primaryCode || accountingLinks?.bankOverdraftsAccount?.code || '2020401';
  }
  if (nature === 'loan' || cat === 'loan') {
    const term = classifyLoanMaturityTerm(account, referenceDateIso);
    if (term === 'long_term') {
      return accountingLinks?.longTermLoansAccount?.primaryCode || accountingLinks?.longTermLoansAccount?.code || '20301';
    }
    return accountingLinks?.shortTermLoansAccount?.primaryCode || accountingLinks?.shortTermLoansAccount?.code || '2020402';
  }
  return accountingLinks?.corporateBanksAccount?.primaryCode || accountingLinks?.corporateBanksAccount?.code || '1020103';
}

export function computeAccountLiveAndProjectedMetrics(account = {}, bankTransactions = []) {
  const clearedBalance = getAccountBookBalance(account);
  let pendingInflows = 0;
  let pendingOutflows = 0;
  let pendingCount = 0;
  let clearedCount = 0;

  (bankTransactions || []).forEach((tx) => {
    if (!tx || tx.isDeleted) return;
    if ((tx.bankAccountId || tx.bankId) !== account.id) return;
    if (tx.status === 'done') {
      clearedCount += 1;
    } else if (tx.status === 'not_yet' || tx.status === 'expected') {
      pendingCount += 1;
      pendingInflows += Math.max(0, Number(tx.debit) || 0);
      pendingOutflows += Math.max(0, Number(tx.credit) || 0);
    }
  });

  const pendingNet = Number((pendingInflows - pendingOutflows).toFixed(2));
  const projectedBalance = Number((clearedBalance + pendingNet).toFixed(2));

  return {
    clearedBalance,
    pendingInflows: Number(pendingInflows.toFixed(2)),
    pendingOutflows: Number(pendingOutflows.toFixed(2)),
    pendingNet,
    projectedBalance,
    pendingCount,
    clearedCount,
  };
}

export const FEE_MODES = [
  { id: 'none', labelAr: 'بدون عمولة', labelEn: 'No Fee' },
  { id: 'fixed', labelAr: 'مبلغ ثابت', labelEn: 'Fixed Amount' },
  { id: 'percent', labelAr: 'نسبة % (بحد أدنى/أقصى)', labelEn: '% Rate (Min / Max)' },
  { id: 'fixed_plus_percent', labelAr: 'ثابت + نسبة %', labelEn: 'Fixed + % Rate' },
];

export const DAY_MODES = [
  { id: 'working_days', labelAr: 'أيام عمل (الأحد–الخميس)', labelEn: 'Working Days (Sun–Thu)' },
  { id: 'calendar_days', labelAr: 'أيام تقويمية', labelEn: 'Calendar Days' },
];

export function createEmptyRuleSpec(overrides = {}) {
  return {
    feeMode: 'none',
    fixedAmount: 0,
    percentRate: 0,
    minFee: 0,
    maxFee: 0,
    clearingDays: 0,
    dayMode: 'working_days',
    ...overrides,
  };
}

export function createEmptyTranxRuleGroup() {
  return {
    sameBank: createEmptyRuleSpec(),
    otherBank: createEmptyRuleSpec(),
    counterpartyOverrides: {},
  };
}

export function normalizeBankCode(value = '') {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

/**
 * Infers parent bank institution code (QNB, CIB, NBE, UNB, AAIB, etc.)
 * from explicit `bankGroup` or account naming fields.
 */
export function inferBankGroup(account = {}) {
  const explicit = String(account.bankGroup || '').trim();
  if (explicit) return explicit.toUpperCase();
  const hay = `${account.accountLabel || ''} ${account.bankNameEn || ''} ${account.bankNameAr || ''}`.toUpperCase();
  if (hay.includes('QNB')) return 'QNB';
  if (hay.includes('CIB')) return 'CIB';
  if (hay.includes('NBE') || hay.includes('الأهلي المصري') || hay.includes('NATIONAL BANK OF EGYPT')) return 'NBE';
  if (hay.includes('UNB') || hay.includes('المتحد') || hay.includes('UNITED BANK')) return 'UNB';
  if (hay.includes('AAIB') || hay.includes('العربي الأفريقي') || hay.includes('العربي الافريقي')) return 'AAIB';
  if (hay.includes('HSBC')) return 'HSBC';
  return 'OTHER';
}

export function getAccountDisplayName(account = {}, isAr = true) {
  if (isAr) {
    return account.bankNameAr || account.accountLabel || account.bankNameEn || account.id || '';
  }
  return account.bankNameEn || account.accountLabel || account.bankNameAr || account.id || '';
}

export function getAccountBookBalance(account = {}) {
  if (typeof account.currentBalance === 'number' && Number.isFinite(account.currentBalance)) {
    return account.currentBalance;
  }
  if (typeof account.openingBalance === 'number' && Number.isFinite(account.openingBalance)) {
    return account.openingBalance;
  }
  const parsedCurrent = Number(account.currentBalance);
  if (Number.isFinite(parsedCurrent) && account.currentBalance !== undefined && account.currentBalance !== '') {
    return parsedCurrent;
  }
  const parsedOpening = Number(account.openingBalance);
  return Number.isFinite(parsedOpening) ? parsedOpening : 0;
}

export function getAccountFacilityMetrics(account = {}) {
  const nature = account.accountType || 'current';
  const balance = getAccountBookBalance(account);
  const openingBalance = Number(account.openingBalance) || 0;
  const creditLimit = Math.max(0, Number(account.creditLimit) || 0);
  const loanPrincipal = Math.max(0, Number(account.loanPrincipal) || 0);
  const installmentAmount = Math.max(0, Number(account.installmentAmount) || 0);
  const totalInstallments = Math.max(0, Number(account.totalInstallments) || 0);
  const heldUnits = Math.max(0, Number(account.heldUnits) || 0);
  const currentUnitPrice = Math.max(0, Number(account.currentUnitPrice) || 0);

  if (nature === 'overdraft') {
    const drawnAmount = balance < 0 ? Math.abs(balance) : 0;
    const availableHeadroom = creditLimit > 0 ? Math.max(0, creditLimit + balance) : 0;
    return {
      nature,
      balance,
      openingBalance,
      creditLimit,
      drawnAmount,
      availableHeadroom,
      utilizationPct: creditLimit > 0 ? Math.min(100, Math.round((drawnAmount / creditLimit) * 100)) : 0,
    };
  }

  if (nature === 'loan') {
    const outstandingDebt = balance < 0 ? Math.abs(balance) : balance;
    return {
      nature,
      balance,
      openingBalance,
      loanPrincipal,
      outstandingDebt,
      installmentAmount,
      totalInstallments,
    };
  }

  if (nature === 'investment') {
    const unitValuation = account.unitBased && heldUnits > 0 && currentUnitPrice > 0
      ? Number((heldUnits * currentUnitPrice).toFixed(2))
      : balance;
    return {
      nature,
      balance,
      openingBalance,
      heldUnits,
      currentUnitPrice,
      unitValuation,
    };
  }

  return {
    nature,
    balance,
    openingBalance,
  };
}

/**
 * Computes transaction fee from a rule specification and gross amount.
 */
export function computeFeeFromRule(rule = {}, amount = 0) {
  const safeRule = createEmptyRuleSpec(rule || {});
  const absAmount = Math.max(0, Number(amount) || 0);
  const fixed = Math.max(0, Number(safeRule.fixedAmount) || 0);
  const pct = Math.max(0, Number(safeRule.percentRate) || 0);
  const minFee = Math.max(0, Number(safeRule.minFee) || 0);
  const maxFee = Math.max(0, Number(safeRule.maxFee) || 0);

  if (safeRule.feeMode === 'none') return 0;
  if (safeRule.feeMode === 'fixed') return Number(fixed.toFixed(2));

  let rawPercentFee = (absAmount * pct) / 100;
  if (minFee > 0) rawPercentFee = Math.max(minFee, rawPercentFee);
  if (maxFee > 0) rawPercentFee = Math.min(maxFee, rawPercentFee);

  if (safeRule.feeMode === 'percent') {
    return Number(rawPercentFee.toFixed(2));
  }
  if (safeRule.feeMode === 'fixed_plus_percent') {
    return Number((fixed + rawPercentFee).toFixed(2));
  }
  return 0;
}

/**
 * Advances a YYYY-MM-DD date string by `days` clearing days.
 * In `working_days` mode, Friday (5) and Saturday (6) are skipped (Egypt Sun-Thu banking week).
 */
export function addClearingDays(startDateStr, days = 0, dayMode = 'working_days') {
  const cleanDays = Math.max(0, Math.floor(Number(days) || 0));
  const baseDate = startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(startDateStr)
    ? new Date(`${startDateStr}T12:00:00Z`)
    : new Date();
  if (Number.isNaN(baseDate.getTime())) return '';

  if (cleanDays === 0) {
    return baseDate.toISOString().slice(0, 10);
  }

  const cursor = new Date(baseDate.getTime());
  if (dayMode === 'calendar_days') {
    cursor.setUTCDate(cursor.getUTCDate() + cleanDays);
    return cursor.toISOString().slice(0, 10);
  }

  let remaining = cleanDays;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 5 && dow !== 6) {
      remaining -= 1;
    }
  }
  return cursor.toISOString().slice(0, 10);
}

/**
 * Resolves standard fee & expected value date for a transaction following hierarchy:
 * Transaction Override > Account Counterparty Override > Account Rule > Bank Counterparty Override > Bank Rule > Fallback.
 */
export function resolveTransactionRuleDefaults({
  account = {},
  bankConfig = {},
  tranxType = 'cheque_in',
  amount = 0,
  counterpartyBankCode = '',
  postingDate = '',
  chequeDueDate = '',
}) {
  const bankGroup = inferBankGroup(account);
  const cpCode = normalizeBankCode(counterpartyBankCode);
  const ownCode = normalizeBankCode(bankGroup);
  const isSameBank = !cpCode || cpCode === ownCode;

  const accountRuleGroup = bankConfig?.accountRuleOverrides?.[account.id]?.[tranxType] || null;
  const bankRuleGroup = bankConfig?.bankRules?.[bankGroup]?.[tranxType] || null;

  let chosenRule = null;
  let ruleSource = 'fallback';

  if (accountRuleGroup) {
    if (!isSameBank && accountRuleGroup.counterpartyOverrides?.[cpCode]) {
      chosenRule = accountRuleGroup.counterpartyOverrides[cpCode];
      ruleSource = 'account_counterparty_override';
    } else {
      const candidate = isSameBank ? accountRuleGroup.sameBank : accountRuleGroup.otherBank;
      if (candidate && (candidate.feeMode !== 'none' || Number(candidate.clearingDays) > 0)) {
        chosenRule = candidate;
        ruleSource = 'account_override';
      }
    }
  }

  if (!chosenRule && bankRuleGroup) {
    if (!isSameBank && bankRuleGroup.counterpartyOverrides?.[cpCode]) {
      chosenRule = bankRuleGroup.counterpartyOverrides[cpCode];
      ruleSource = 'bank_counterparty_override';
    } else {
      chosenRule = isSameBank ? bankRuleGroup.sameBank : bankRuleGroup.otherBank;
      ruleSource = 'bank_default';
    }
  }

  const normalizedRule = createEmptyRuleSpec(chosenRule || {});
  const anchorDate = chequeDueDate || postingDate || new Date().toISOString().slice(0, 10);
  const expectedValueDate = addClearingDays(
    anchorDate,
    normalizedRule.clearingDays,
    normalizedRule.dayMode
  );
  const feeAmount = computeFeeFromRule(normalizedRule, amount);

  return {
    bankGroup,
    isSameBank,
    rule: normalizedRule,
    ruleSource,
    feeAmount,
    clearingDays: normalizedRule.clearingDays,
    dayMode: normalizedRule.dayMode,
    expectedValueDate,
  };
}

/**
 * Checks whether a candidate cheque book serial range overlaps an existing active range
 * on the same account (or same bankGroup if accountId is missing).
 */
export function checkChequeRangeOverlap(existingBooks = [], candidate = {}, ignoreId = null) {
  const fromA = Number(candidate.fromSerial);
  const toA = Number(candidate.toSerial);
  if (!Number.isInteger(fromA) || !Number.isInteger(toA) || fromA <= 0 || toA < fromA) {
    return { error: 'invalid_range' };
  }
  const conflict = (existingBooks || []).find((book) => {
    if (ignoreId && book.id === ignoreId) return false;
    const sameAccount = candidate.accountId && book.accountId
      ? book.accountId === candidate.accountId
      : book.bankGroup === candidate.bankGroup;
    if (!sameAccount) return false;
    const fromB = Number(book.fromSerial);
    const toB = Number(book.toSerial);
    return Math.max(fromA, fromB) <= Math.min(toA, toB);
  });
  return conflict ? { error: 'overlap', conflict } : { error: null };
}

export const DEFAULT_BANK_BRANDS = {
  QNB: {
    primaryColor: '#7A1C4C',
    secondaryColor: '#FDF2F8',
    textColor: '#7A1C4C',
    shortMark: 'QNB',
    logoDataUrl: '',
  },
  CIB: {
    primaryColor: '#004B9B',
    secondaryColor: '#EFF6FF',
    textColor: '#004B9B',
    shortMark: 'CIB',
    logoDataUrl: '',
  },
  NBE: {
    primaryColor: '#0F6B3A',
    secondaryColor: '#ECFDF5',
    textColor: '#065F46',
    shortMark: 'NBE',
    logoDataUrl: '',
  },
  UNB: {
    primaryColor: '#0D5C75',
    secondaryColor: '#F0FDFA',
    textColor: '#0F5257',
    shortMark: 'UNB',
    logoDataUrl: '',
  },
  AAIB: {
    primaryColor: '#A16207',
    secondaryColor: '#FEFCE8',
    textColor: '#854D0E',
    shortMark: 'AAIB',
    logoDataUrl: '',
  },
  HSBC: {
    primaryColor: '#DB0011',
    secondaryColor: '#FEF2F2',
    textColor: '#991B1B',
    shortMark: 'HSBC',
    logoDataUrl: '',
  },
  BANQUE_MISR: {
    primaryColor: '#881337',
    secondaryColor: '#FFF1F2',
    textColor: '#881337',
    shortMark: 'BM',
    logoDataUrl: '',
  },
};

export const BANK_BRAND_COLOR_PRESETS = [
  { id: 'qnb', labelAr: 'أرجواني QNB', labelEn: 'Burgundy', primaryColor: '#7A1C4C', secondaryColor: '#FDF2F8', textColor: '#7A1C4C' },
  { id: 'cib', labelAr: 'أزرق CIB', labelEn: 'Royal Blue', primaryColor: '#004B9B', secondaryColor: '#EFF6FF', textColor: '#004B9B' },
  { id: 'nbe', labelAr: 'أخضر الأهلي', labelEn: 'Emerald', primaryColor: '#0F6B3A', secondaryColor: '#ECFDF5', textColor: '#065F46' },
  { id: 'unb', labelAr: 'تركواز داكن', labelEn: 'Deep Teal', primaryColor: '#0D5C75', secondaryColor: '#F0FDFA', textColor: '#0F5257' },
  { id: 'aaib', labelAr: 'ذهبي برونزي', labelEn: 'Gold Bronze', primaryColor: '#A16207', secondaryColor: '#FEFCE8', textColor: '#854D0E' },
  { id: 'hsbc', labelAr: 'أحمر قرمزي', labelEn: 'Crimson', primaryColor: '#DB0011', secondaryColor: '#FEF2F2', textColor: '#991B1B' },
  { id: 'indigo', labelAr: 'نيلي عصري', labelEn: 'Indigo', primaryColor: '#4338CA', secondaryColor: '#EEF2FF', textColor: '#3730A3' },
  { id: 'slate', labelAr: 'رمادي معدني', labelEn: 'Slate', primaryColor: '#334155', secondaryColor: '#F8FAFC', textColor: '#1E293B' },
];

export function resolveBankGroupBrand(bankGroup = 'OTHER', bankConfig = {}) {
  const code = normalizeBankCode(bankGroup) || 'OTHER';
  const instOpt = BANK_INSTITUTION_OPTIONS.find((o) => o.code === code);
  const cpMatch = (Array.isArray(bankConfig?.counterpartyBanks) ? bankConfig.counterpartyBanks : []).find(
    (c) => normalizeBankCode(c?.code || c?.id) === code
  );
  const preset = DEFAULT_BANK_BRANDS[code] || {
    primaryColor: '#475569',
    secondaryColor: '#F8FAFC',
    textColor: '#334155',
    shortMark: code.slice(0, 4),
    logoDataUrl: '',
  };
  const stored = bankConfig?.bankBrands?.[code] || {};
  const shortMark = (stored.shortMark || preset.shortMark || code.slice(0, 4)).toUpperCase();
  const nameAr = String(stored.nameAr || cpMatch?.nameAr || instOpt?.labelAr || shortMark || code).trim();
  const nameEn = String(stored.nameEn || cpMatch?.nameEn || instOpt?.labelEn || shortMark || code).trim();
  return {
    code,
    nameAr,
    nameEn,
    primaryColor: stored.primaryColor || preset.primaryColor,
    secondaryColor: stored.secondaryColor || preset.secondaryColor,
    textColor: stored.textColor || stored.primaryColor || preset.textColor,
    shortMark,
    logoDataUrl: stored.logoDataUrl || '',
    hasCustomBrand: Boolean(bankConfig?.bankBrands?.[code]),
  };
}

export function resolveBankInstitutionLabel(bankGroup = 'OTHER', bankConfig = {}, isAr = true) {
  const brand = resolveBankGroupBrand(bankGroup, bankConfig);
  return isAr ? (brand.nameAr || brand.shortMark || brand.code) : (brand.nameEn || brand.shortMark || brand.code);
}

/**
 * Compresses an uploaded bank logo image cleanly (preserving PNG/SVG transparency)
 * to a compact Data URL suitable for Firestore `system_config/bank_configuration`.
 */
export function compressBankLogoFile(file, maxSize = 160) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = (err) => reject(err);
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result;
      if (!dataUrl || typeof dataUrl !== 'string') {
        reject(new Error('Invalid image file'));
        return;
      }
      if (file.type === 'image/svg+xml' && dataUrl.length < 35000) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onerror = (err) => reject(err);
      img.onload = () => {
        let w = img.width || maxSize;
        let h = img.height || maxSize;
        const scale = Math.min(1, maxSize / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Computes the ERP cleared book balance as of a specific YYYY-MM-DD date.
 * Reverses `done` transactions whose clearing effective date is strictly after `asOfDateStr`,
 * so live balances and historical statement end dates stay mathematically aligned.
 */
export function computeErpBalanceAsOfDate(account = {}, bankTransactions = [], asOfDateStr = '') {
  const liveBookBalance = Number(getAccountBookBalance(account).toFixed(2));
  const cleanAsOf = String(asOfDateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanAsOf)) {
    return {
      erpAsOfBalance: liveBookBalance,
      liveBookBalance,
      postPeriodDoneCount: 0,
      postPeriodNetDelta: 0,
      inPeriodDoneCount: 0,
    };
  }

  let postPeriodNetDelta = 0;
  let postPeriodDoneCount = 0;
  let inPeriodDoneCount = 0;

  (bankTransactions || []).forEach((tx) => {
    if (!tx || tx.isDeleted) return;
    if ((tx.bankAccountId || tx.bankId) !== account.id) return;
    if (tx.status !== 'done') return;

    const effDate = String(tx.valueDate || tx.postingDate || tx.expectedValueDate || '').slice(0, 10);
    const delta = (Number(tx.debit) || 0) - (Number(tx.credit) || 0);
    if (effDate && effDate > cleanAsOf) {
      postPeriodNetDelta += delta;
      postPeriodDoneCount += 1;
    } else {
      inPeriodDoneCount += 1;
    }
  });

  const roundedPostDelta = Number(postPeriodNetDelta.toFixed(2));
  return {
    erpAsOfBalance: Number((liveBookBalance - roundedPostDelta).toFixed(2)),
    liveBookBalance,
    postPeriodDoneCount,
    postPeriodNetDelta: roundedPostDelta,
    inPeriodDoneCount,
  };
}

export function getDaysInGregorianMonth(year, monthIndex0) {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * Builds day-by-day bank statement coverage metrics, overlap indicators, period-end pins,
 * and uncovered gap ranges for an account in a given Gregorian month (UTC date arithmetic).
 */
export function buildMonthCoverageMap(statements = [], bankAccountId = '', year, monthIndex0) {
  const pad = (n) => String(n).padStart(2, '0');
  const daysInMonth = getDaysInGregorianMonth(year, monthIndex0);
  const monthPrefix = `${year}-${pad(monthIndex0 + 1)}`;
  const monthStartStr = `${monthPrefix}-01`;
  const monthEndStr = `${monthPrefix}-${pad(daysInMonth)}`;
  const firstDayOfWeek = new Date(Date.UTC(year, monthIndex0, 1)).getUTCDay(); // 0=Sun..6=Sat

  const accountStatements = (statements || [])
    .filter((s) => s && !s.isDeleted && s.bankAccountId === bankAccountId && s.periodStart && s.periodEnd)
    .sort((a, b) => String(b.periodEnd).localeCompare(String(a.periodEnd)) || String(a.periodStart).localeCompare(String(b.periodStart)));

  const monthStatements = accountStatements.filter(
    (s) => s.periodStart <= monthEndStr && s.periodEnd >= monthStartStr
  );

  const dayMap = {};
  const gapRanges = [];
  let coveredDaysCount = 0;
  let overlapDaysCount = 0;
  let currentGapStart = null;
  let currentGapDays = 0;

  for (let d = 1; d <= daysInMonth; d += 1) {
    const dayStr = `${monthPrefix}-${pad(d)}`;
    const covering = monthStatements.filter((s) => s.periodStart <= dayStr && dayStr <= s.periodEnd);
    const endingHere = monthStatements.filter((s) => s.periodEnd === dayStr);
    const startingHere = monthStatements.filter((s) => s.periodStart === dayStr);

    if (covering.length > 0) {
      coveredDaysCount += 1;
      if (covering.length > 1) overlapDaysCount += 1;
      if (currentGapStart) {
        gapRanges.push({
          start: currentGapStart,
          end: `${monthPrefix}-${pad(d - 1)}`,
          days: currentGapDays,
        });
        currentGapStart = null;
        currentGapDays = 0;
      }
    } else {
      if (!currentGapStart) {
        currentGapStart = dayStr;
        currentGapDays = 1;
      } else {
        currentGapDays += 1;
      }
    }

    dayMap[dayStr] = {
      day: d,
      dateStr: dayStr,
      covering,
      endingHere,
      startingHere,
    };
  }

  if (currentGapStart) {
    gapRanges.push({
      start: currentGapStart,
      end: monthEndStr,
      days: currentGapDays,
    });
  }

  return {
    year,
    monthIndex0,
    monthPrefix,
    monthStartStr,
    monthEndStr,
    daysInMonth,
    firstDayOfWeek,
    accountStatements,
    monthStatements,
    dayMap,
    coveredDaysCount,
    overlapDaysCount,
    coveragePct: daysInMonth > 0 ? Math.round((coveredDaysCount / daysInMonth) * 100) : 0,
    gapRanges,
  };
}

/**
 * Returns true if a transaction with status `'done'` has a Value Date in the future
 * compared against Cairo today (`YYYY-MM-DD`).
 */
export function isFutureDoneValueDate(status, valueDate, todayIso = getCairoTodayDateKey()) {
  if (String(status || '').trim().toLowerCase() !== 'done') return false;
  const cleanDate = String(valueDate || '').trim().slice(0, 10);
  if (!cleanDate) return false;
  const today = String(todayIso || getCairoTodayDateKey()).trim().slice(0, 10);
  return cleanDate > today;
}

/**
 * Picks a safe non-future default Value Date when transitioning a bank transaction to `'done'`.
 */
export function resolveDefaultDoneValueDate(record = {}, todayIso = getCairoTodayDateKey()) {
  const today = String(todayIso || getCairoTodayDateKey()).trim().slice(0, 10);
  const candidates = [record?.valueDate, record?.expectedValueDate, record?.postingDate];
  for (const cand of candidates) {
    const clean = String(cand || '').trim().slice(0, 10);
    if (clean && /^\d{4}-\d{2}-\d{2}$/.test(clean) && clean <= today) {
      return clean;
    }
  }
  return today;
}
