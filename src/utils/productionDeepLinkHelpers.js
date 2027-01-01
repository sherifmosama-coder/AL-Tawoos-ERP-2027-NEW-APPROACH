/**
 * Pure Helpers for Production Module Very-Deep URL Linking & Recent Tabs
 * ----------------------------------------------------------------------
 * Zero React / Firebase dependencies — easily unit-tested via `node --test`.
 */

import { getScopedHashParams, parseHashLocation } from './urlRouting.js';

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ISO_MONTH_RE = /^\d{4}-\d{2}$/;

// --- Valid Enum Allowlists (Single Source of Truth) ---
export const WORK_ORDER_SUBTABS = ['plan', 'today_prod', 'live_tracking', 'shift_analytics', 'quality_log'];
export const WORK_ORDER_STATUSES = ['all', 'scheduled', 'in_progress', 'paused', 'completed'];
export const WORK_ORDER_PRIORITIES = ['all', 'urgent', 'important', 'prep_and_run', 'prep_only', 'today'];
export const WORK_ORDER_DAY_FILTERS = ['all', 'production'];
export const WORK_ORDER_MODALS = [
  'plan_new',
  'plan_edit',
  'audit',
  'feasibility',
  'floor_transfer',
  'fixes',
  'floor_receipts',
  'reconcile',
  'staged_scrap',
  'log_scrap',
  'end_shift',
  'quick_worker',
  'pallet_new',
  'pallet_edit',
  'inspect_pallet',
  'pallet_sticker',
  'pallet_setup',
  'break',
  'action',
  'admin_pallet_menu',
  'admin_reversal',
];

export const LIQUID_TANKS_STATUSES = ['all', 'pumping', 'paused', 'completed', 'pending_qa', 'qa_passed', 'reversed'];
export const LIQUID_TANKS_MODALS = ['register', 'edit', 'config', 'qa', 'audit', 'handover', 'r_stock'];

export const LIQUID_STORAGE_OUTFLOW_VIEWS = ['all', 'active', 'history'];
export const LIQUID_STORAGE_MODALS = ['details', 'config', 'cleanout', 'override'];

export const FAULTY_FG_STATUSES = ['all', 'pending_acceptance', 'received_on_floor', 'reworked', 'scrapped'];
export const FAULTY_FG_SOURCES = ['all', 'fg_warehouse', 'sales_return'];
export const FAULTY_FG_PRINT_FILTERS = ['all', 'unprinted', 'printed'];
export const FAULTY_FG_MODALS = ['create', 'edit', 'details', 'confirm', 'resolve', 'print', 'page_setup'];

export const FG_INWARD_MODALS = ['passport', 'scanner', 'respond', 'print'];

export const FG_BALANCES_SUBTABS = ['balances', 'stocktake'];
export const FG_BALANCES_BRANDS = ['all', 'own_brand', 'private_label'];
export const FG_BALANCES_HEALTH = ['all', 'in_stock', 'low', 'out_or_negative', 'has_preparing', 'has_pipeline'];
export const FG_STOCKTAKE_STATUSES = ['all', 'discrepant', 'uncounted'];
export const FG_BALANCES_MODALS = ['kardex', 'approve', 'reopen', 'print'];

export const PROD_REPORTS_PRESETS = ['today', 'week', 'month', 'all', 'custom'];

// --- Bilingual Breadcrumb Labels for Recent Tabs ---
export const PRODUCTION_SUBTAB_LABELS = {
  work_orders: {
    plan: { ar: 'خطة الإنتاج', en: 'Plan' },
    today_prod: { ar: 'التشغيل والبالتات', en: 'Execution' },
    live_tracking: { ar: 'العهدة والإغلاق', en: 'Staged & Close' },
    shift_analytics: { ar: 'الجدول والتقارير', en: 'Reports' },
    quality_log: { ar: 'جودة الإنتاج', en: 'Quality Log' },
  },
  fg_balances: {
    balances: { ar: 'الأرصدة', en: 'Balances' },
    stocktake: { ar: 'الجرد اليومي', en: 'Daily Stocktake' },
  },
};

export const PRODUCTION_VIEW_LABELS = {
  liquid_storage: {
    all: { ar: 'الكل', en: 'All' },
    active: { ar: 'نشطة', en: 'Active' },
    history: { ar: 'مستهلكة', en: 'Depleted' },
  },
  work_orders: {
    production: { ar: 'أيام الإنتاج', en: 'Prod Days' },
    all: { ar: 'كل الأيام', en: 'All Days' },
  },
  fg_balances: {
    discrepant: { ar: 'الفروقات', en: 'Discrepant' },
    uncounted: { ar: 'غير مجرود', en: 'Uncounted' },
    mobile: { ar: 'وضع الجوال', en: 'Mobile' },
  },
  fg_inward: {
    mobile: { ar: 'بوابة الجوال', en: 'Mobile Gate' },
  },
  production_reports: {
    today: { ar: 'اليوم', en: 'Today' },
    week: { ar: 'الأسبوع', en: 'This Week' },
    month: { ar: 'الشهر', en: 'This Month' },
    all: { ar: 'كل الفترات', en: 'All Time' },
    custom: { ar: 'فترة مخصصة', en: 'Custom' },
  },
  liquid_tanks: {
    pumping: { ar: 'جاري الرفع', en: 'Lifting' },
    paused: { ar: 'متوقف مؤقتاً', en: 'Paused' },
    completed: { ar: 'مكتمل', en: 'Completed' },
    pending_qa: { ar: 'بانتظار الجودة', en: 'Pending QA' },
    qa_passed: { ar: 'جودة مطابقة', en: 'QA Passed' },
    reversed: { ar: 'ملغاة', en: 'Reversed' },
  },
  faulty_fg: {
    pending_acceptance: { ar: 'قيد الاستلام', en: 'Pending' },
    received_on_floor: { ar: 'بعهدة الصالة', en: 'On Floor' },
    reworked: { ar: 'معاد تشغيله', en: 'Reworked' },
    scrapped: { ar: 'مخرّد', en: 'Scrapped' },
  },
};

// --- Safe Validators & Writers ---
export function sanitizeEnum(raw, allowed = [], fallback = '') {
  const val = String(raw || '').trim();
  return allowed.includes(val) ? val : fallback;
}

export function sanitizeIsoDate(raw, fallback = '') {
  const val = String(raw || '').trim();
  return ISO_DATE_RE.test(val) ? val : fallback;
}

export function sanitizeIsoMonth(raw, fallback = '') {
  const val = String(raw || '').trim();
  return ISO_MONTH_RE.test(val) ? val : fallback;
}

export function sanitizeBoolFlag(raw) {
  return raw === '1' || raw === 'true';
}

export function sanitizeNonNegInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Sets `key` in URLSearchParams when value differs from `defaultValue` and is non-empty;
 * otherwise deletes `key` to keep deep URLs crisp and readable.
 */
export function setOrDeleteParam(params, key, value, defaultValue = '') {
  if (!params || !key) return;
  if (value === null || value === undefined || value === false || value === '' || value === defaultValue) {
    params.delete(key);
    return;
  }
  const str = value === true ? '1' : String(value).trim();
  if (!str || str === String(defaultValue)) {
    params.delete(key);
    return;
  }
  params.set(key, str);
}

function resolveParams(tabId, hashOverride) {
  if (typeof hashOverride === 'string') {
    const parsed = parseHashLocation(hashOverride);
    if (parsed.tab && parsed.tab !== tabId) return new URLSearchParams();
    return parsed.params;
  }
  return getScopedHashParams([tabId]);
}

// --- Per-Tab Parsers (Single Source of Truth) ---

export function parseWorkOrdersHash(hashOverride) {
  const sp = resolveParams('work_orders', hashOverride);
  const subTab = sanitizeEnum(sp.get('subTab') || sp.get('subtab'), WORK_ORDER_SUBTABS, 'plan');
  const modal = sanitizeEnum(sp.get('modal'), WORK_ORDER_MODALS, '');
  const status = sanitizeEnum(sp.get('status'), WORK_ORDER_STATUSES, 'all');
  const priority = sanitizeEnum(sp.get('priority'), WORK_ORDER_PRIORITIES, 'all');
  const dayFilter = sanitizeEnum(sp.get('dayFilter'), WORK_ORDER_DAY_FILTERS, 'all');
  const date = sanitizeIsoDate(sp.get('date'), '');
  const month = sanitizeIsoMonth(sp.get('month'), '');
  const overrideDate = sanitizeIsoDate(sp.get('overrideDate'), '');
  const from = sanitizeIsoDate(sp.get('from'), '');
  const to = sanitizeIsoDate(sp.get('to'), '');
  const line = String(sp.get('line') || '').trim() || 'all';
  const product = String(sp.get('product') || '').trim() || 'all';
  const orderId = String(sp.get('orderId') || '').trim();
  const palletId = String(sp.get('palletId') || '').trim();
  const palletIdx = sanitizeNonNegInt(sp.get('palletIdx'));
  const actionType = String(sp.get('actionType') || '').trim();
  const filters = sanitizeBoolFlag(sp.get('filters'));
  const overview = sanitizeBoolFlag(sp.get('overview'));
  const timelineRaw = sp.get('timeline');
  const timeline = timelineRaw === '0' || timelineRaw === 'false' ? false : true;

  return {
    subTab,
    date,
    month,
    dayFilter,
    overrideDate,
    line,
    product,
    status,
    priority,
    from,
    to,
    filters,
    overview,
    timeline,
    orderId,
    palletId,
    palletIdx,
    actionType,
    modal,
  };
}

export function parseLiquidTanksHash(hashOverride) {
  const sp = resolveParams('liquid_tanks', hashOverride);
  return {
    status: sanitizeEnum(sp.get('status'), LIQUID_TANKS_STATUSES, 'all'),
    from: sanitizeIsoDate(sp.get('from'), ''),
    to: sanitizeIsoDate(sp.get('to'), ''),
    filters: sanitizeBoolFlag(sp.get('filters')),
    tankId: String(sp.get('tankId') || '').trim(),
    modal: sanitizeEnum(sp.get('modal'), LIQUID_TANKS_MODALS, ''),
  };
}

export function parseLiquidStorageHash(hashOverride) {
  const sp = resolveParams('liquid_storage', hashOverride);
  return {
    subTab: String(sp.get('subTab') || sp.get('subtab') || '').trim(),
    view: sanitizeEnum(sp.get('view'), LIQUID_STORAGE_OUTFLOW_VIEWS, 'all'),
    tankId: String(sp.get('tankId') || '').trim(),
    modal: sanitizeEnum(sp.get('modal'), LIQUID_STORAGE_MODALS, ''),
  };
}

export function parseFaultyFgHash(hashOverride) {
  const sp = resolveParams('faulty_fg', hashOverride);
  return {
    status: sanitizeEnum(sp.get('status'), FAULTY_FG_STATUSES, 'all'),
    source: sanitizeEnum(sp.get('source'), FAULTY_FG_SOURCES, 'all'),
    print: sanitizeEnum(sp.get('print'), FAULTY_FG_PRINT_FILTERS, 'all'),
    tag: String(sp.get('tag') || '').trim() || 'all',
    filters: sanitizeBoolFlag(sp.get('filters')),
    recordId: String(sp.get('recordId') || sp.get('id') || '').trim(),
    modal: sanitizeEnum(sp.get('modal'), FAULTY_FG_MODALS, ''),
  };
}

export function parseFgInwardHash(hashOverride) {
  const sp = resolveParams('fg_inward', hashOverride);
  return {
    mobileGate: sp.get('mobileGate') === null ? null : sanitizeBoolFlag(sp.get('mobileGate')),
    palletId: String(sp.get('palletId') || '').trim(),
    wh: String(sp.get('wh') || '').trim() || 'ALL',
    product: String(sp.get('product') || '').trim() || 'ALL',
    from: sanitizeIsoDate(sp.get('from'), ''),
    to: sanitizeIsoDate(sp.get('to'), ''),
    filters: sanitizeBoolFlag(sp.get('filters')),
    modal: sanitizeEnum(sp.get('modal'), FG_INWARD_MODALS, ''),
  };
}

export function parseFgBalancesHash(hashOverride) {
  const sp = resolveParams('fg_balances', hashOverride);
  const explicitSub = sanitizeEnum(sp.get('subTab') || sp.get('subtab'), FG_BALANCES_SUBTABS, '');
  const stocktakeDate = sanitizeIsoDate(sp.get('stocktakeDate') || sp.get('date'), '');
  const mobileStocktakeRaw = sp.get('mobileStocktake');
  const mobileStocktake = mobileStocktakeRaw === null ? null : sanitizeBoolFlag(mobileStocktakeRaw);
  const subTab = explicitSub || (stocktakeDate || mobileStocktake ? 'stocktake' : 'balances');
  const sku = String(sp.get('sku') || '').trim();
  const modal = sanitizeEnum(sp.get('modal'), FG_BALANCES_MODALS, sku ? 'kardex' : '');

  return {
    subTab,
    stocktakeDate,
    mobileStocktake,
    line: String(sp.get('line') || '').trim() || 'all',
    brand: sanitizeEnum(sp.get('brand'), FG_BALANCES_BRANDS, 'all'),
    health: sanitizeEnum(sp.get('health'), FG_BALANCES_HEALTH, 'all'),
    status: sanitizeEnum(sp.get('status'), FG_STOCKTAKE_STATUSES, 'all'),
    inactive: sanitizeBoolFlag(sp.get('inactive')),
    from: sanitizeIsoDate(sp.get('from'), ''),
    to: sanitizeIsoDate(sp.get('to'), ''),
    filters: sanitizeBoolFlag(sp.get('filters')),
    sku,
    kardexType: String(sp.get('kardexType') || '').trim() || 'all',
    kardexOption: String(sp.get('kardexOption') || '').trim() || 'all',
    kardexFrom: sanitizeIsoDate(sp.get('kardexFrom'), ''),
    kardexTo: sanitizeIsoDate(sp.get('kardexTo'), ''),
    kardexFilters: sanitizeBoolFlag(sp.get('kardexFilters')),
    modal,
  };
}

export function parseProductionReportsHash(hashOverride) {
  const sp = resolveParams('production_reports', hashOverride);
  return {
    preset: sanitizeEnum(sp.get('preset'), PROD_REPORTS_PRESETS, 'today'),
    from: sanitizeIsoDate(sp.get('from'), ''),
    to: sanitizeIsoDate(sp.get('to'), ''),
    product: String(sp.get('product') || '').trim() || 'all',
    filters: sanitizeBoolFlag(sp.get('filters')),
    tableFilters: sanitizeBoolFlag(sp.get('tableFilters')),
  };
}
