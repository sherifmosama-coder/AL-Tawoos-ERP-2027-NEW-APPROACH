/**
 * Shared GL Routing, Suspense Account (1020499), Current-Only Custody Bank
 * Filter, Dual-Date Accounting Month Cutoff & Custody Settle QR Helpers.
 */

export const SUSPENSE_GL_CODE = '1020499';

export const EMPLOYEE_REIMBURSEMENT_GL_CODE = '2020305';

export const EMPLOYEE_REIMBURSEMENT_GL_ACCOUNT = {
  code: EMPLOYEE_REIMBURSEMENT_GL_CODE,
  nameAr: 'مستحقات رد عهد للعاملين',
  nameEn: 'Due to Employees — Custody Reimbursements',
  level: '4',
  accountType: 'sub',
  parentCode: '20203',
  statement: 'balance_sheet',
  reportCategory: 'current_liability',
  effect: 'add',
  nature: 'credit',
  cashFlowCategory: 'operating',
  subledgerType: 'worker',
  isActive: true,
};

export const DEFAULT_COST_CENTERS = [
  { id: 'CC-PROD-01', nameAr: 'خط الإنتاج والتصنيع 1', nameEn: 'Line 1' },
  { id: 'CC-PROD-02', nameAr: 'خط الإنتاج والتصنيع 2', nameEn: 'Line 2' },
  { id: 'CC-FLEET', nameAr: 'أسطول النقل والسيارات', nameEn: 'Fleet' },
  { id: 'CC-MAINT', nameAr: 'ورشة الصيانة العامة', nameEn: 'Workshop' },
  { id: 'CC-ADMIN', nameAr: 'إدارة المصنع والمقر', nameEn: 'Admin' },
  { id: 'CC-GENERAL', nameAr: 'عام / غير مخصص', nameEn: 'General' },
];

export const SUSPENSE_GL_ACCOUNT = {
  code: SUSPENSE_GL_CODE,
  nameAr: 'حساب معلق — بانتظار التوجيه المحاسبي',
  nameEn: 'Suspense — Pending GL Classification',
  level: '4',
  accountType: 'sub',
  parentCode: '10204',
  statement: 'balance_sheet',
  reportCategory: 'current_asset',
  effect: 'add',
  nature: 'debit',
  cashFlowCategory: 'operating',
  subledgerType: 'asset',
  isActive: true,
};

/**
 * Cash voucher types that are auto-assigned to their canonical GL account
 * without requiring manual GL picking or pending GL routing.
 */
export const AUTO_ROUTED_CASH_TYPES = new Set([
  'supplier_payment',
  'client_collection',
  'collection',
  'custody_issue',
  'custody_settle',
  'salary_advance',
  'advance_settle',
  'safe_transfer',
  'bank_transfer',
  'change_exchange',
  'balance_adjustment',
]);

/**
 * Returns true strictly when a bank account is an active, non-deleted
 * CURRENT account (explicitly excludes Overdraft, Investment Funds, and Loans).
 */
export function isEligibleCustodyBankAccount(bankDoc) {
  if (!bankDoc || typeof bankDoc !== 'object') return false;
  if (bankDoc.isDeleted === true || bankDoc.isActive === false) return false;
  if (Boolean(bankDoc.isInvestmentFund)) return false;

  const type = String(bankDoc.accountType || 'current').trim().toLowerCase();
  const cat = String(bankDoc.accountCategory || '').trim().toLowerCase();
  if (cat === 'fund' || cat === 'overdraft' || cat === 'loan') return false;
  return type === 'current';
}

/**
 * Dual-date cutoff calculation:
 * - If `accountingMonth` (YYYY-MM) is empty or matches `physicalDateIso`'s month,
 *   returns `physicalDateIso`.
 * - If shifted EARLIER (e.g. paid 2026-12-25, assigned 2026-11), returns the
 *   last calendar day of `accountingMonth` (`2026-11-30`).
 * - If shifted LATER (e.g. paid 2026-12-25, assigned 2027-01), returns the
 *   first calendar day of `accountingMonth` (`2027-01-01`).
 */
export function resolveEffectiveAccountingDate(physicalDateIso = '', accountingMonth = '') {
  const phys = String(physicalDateIso || '').trim().slice(0, 10);
  const targetMonth = String(accountingMonth || '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return phys;

  const physMonth = /^\d{4}-\d{2}-\d{2}$/.test(phys) ? phys.slice(0, 7) : '';
  if (!physMonth || physMonth === targetMonth) {
    return phys || `${targetMonth}-01`;
  }

  if (targetMonth < physMonth) {
    const [y, m] = targetMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${targetMonth}-${String(lastDay).padStart(2, '0')}`;
  }

  return `${targetMonth}-01`;
}

/**
 * Returns true if the accounting month differs from the physical transaction month.
 */
export function hasPeriodOverride(physicalDateIso = '', accountingMonth = '') {
  const physMonth = String(physicalDateIso || '').trim().slice(0, 7);
  const acctMonth = String(accountingMonth || '').trim().slice(0, 7);
  return Boolean(/^\d{4}-\d{2}$/.test(physMonth) && /^\d{4}-\d{2}$/.test(acctMonth) && physMonth !== acctMonth);
}

/**
 * Detects whether a Cash Voucher, Bank Transaction, or Custody Settlement line
 * is unclassified (pending GL routing in `#gl_routing`).
 */
export function isTransactionUnclassified(doc = {}) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.glRoutingStatus === 'unclassified') return true;
  if (String(doc.mainAccount || '').trim() === SUSPENSE_GL_CODE) return true;
  if (String(doc.counterAccountCode || '').trim() === SUSPENSE_GL_CODE) return true;
  if (Array.isArray(doc.items) && doc.items.some((it) => String(it?.accountCode || '').trim() === SUSPENSE_GL_CODE)) {
    return true;
  }
  return false;
}

/**
 * Canonical QR deep-link URL on Beneficiary Acknowledgment slips so scanning
 * opens the exact pre-filled Settle Custody / Settle Advance modal.
 */
export function buildCustodySettleQrUrl({
  origin = 'https://al-tawoos-erp.web.app',
  recordId = '',
  workerId = '',
  kind = 'custody',
} = {}) {
  const base = String(origin || 'https://al-tawoos-erp.web.app').replace(/\/+$/, '');
  const safeKind = kind === 'advance' ? 'advance' : 'custody';
  const params = new URLSearchParams();
  params.set('module', 'finance');
  params.set('subTab', 'custodies');
  params.set('action', 'settle');
  if (recordId) params.set('recordId', String(recordId));
  if (workerId) params.set('workerId', String(workerId));
  params.set('kind', safeKind);
  return `${base}/#cash_safes?${params.toString()}`;
}

/**
 * Formats YYYY-MM as short human-readable label (e.g. "2026-11").
 */
export function formatShortMonthBadge(dateOrMonth = '', isAr = true) {
  const ym = String(dateOrMonth || '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
      month: 'short',
      year: 'numeric',
    }).format(new Date(Date.UTC(y, m - 1, 15)));
  } catch {
    return ym;
  }
}
