/**
 * Pure Helpers for HR Module Deep-URL Linking & Deep Recent Tabs
 * --------------------------------------------------------------
 * Pure ES module — zero Firebase / browser dependencies.
 */

import { parseHashLocation, buildCanonicalHash } from './urlRouting.js';
import {
  PRODUCTION_SUBTAB_LABELS,
  PRODUCTION_VIEW_LABELS,
} from './productionDeepLinkHelpers.js';

export const HR_SUBTAB_LABELS = {
  hr_org: {
    org_chart: { ar: 'الهيكل التنظيمي', en: 'Org Chart' },
    app_users: { ar: 'مستخدمو النظام', en: 'App Users' },
  },
  hr_insurance: {
    social: { ar: 'التأمينات الاجتماعية', en: 'Social Insurance' },
    medical: { ar: 'التأمين الطبي', en: 'Medical Insurance' },
    salary_tax: { ar: 'ضريبة المرتبات', en: 'Salary Tax' },
  },
  hr_attendance: {
    attendance: { ar: 'الحضور اليومي', en: 'Daily Attendance' },
    calendar: { ar: 'التقويم الشهري', en: 'Monthly Calendar' },
    leaves: { ar: 'الإجازات', en: 'Leaves' },
    kpis: { ar: 'مؤشرات الأداء', en: 'KPIs' },
    adjustments: { ar: 'المكافآت والخصومات', en: 'Adjustments' },
  },
  hr_payroll: {
    structures: { ar: 'هياكل الرواتب', en: 'Salary Structures' },
    run: { ar: 'مسير الرواتب', en: 'Payroll Run' },
    installments: { ar: 'أقساط السلف', en: 'Loan Installments' },
    bank_accounts: { ar: 'حسابات البنوك', en: 'Bank Accounts' },
    bank_prep: { ar: 'تجهيز كشف البنك', en: 'Bank Sheet Prep' },
  },
  hr_commissions: {
    delivery: { ar: 'عمولات التوصيل', en: 'Delivery Commissions' },
    sales: { ar: 'عمولات المبيعات', en: 'Sales Commissions' },
    loading: { ar: 'عمولات التحميل', en: 'Loading Commissions' },
    quality: { ar: 'عمولات جودة الإنتاج', en: 'Quality Commissions' },
  },
  hr_config: {
    policies: { ar: 'السياسات', en: 'Policies' },
    leave_entitlements: { ar: 'أرصدة الإجازات', en: 'Leave Entitlements' },
    insurance_rates: { ar: 'شرائح التأمينات', en: 'Insurance Rates' },
    salary_tax: { ar: 'ضريبة المرتبات', en: 'Salary Tax' },
    gl_links: { ar: 'ربط الحسابات', en: 'GL Links' },
  },
};

export const HR_VIEW_LABELS = {
  hr_org: {
    chart: { ar: 'مخطط الهيكل', en: 'Tree View' },
  },
  hr_attendance: {
    pending: { ar: 'قيد الانتظار', en: 'Pending' },
    awaiting_signature: { ar: 'بانتظار التوقيع', en: 'Awaiting Signature' },
    all: { ar: 'الكل', en: 'All Requests' },
    balances: { ar: 'الأرصدة', en: 'Balances' },
    encashments: { ar: 'صرف الرصيد', en: 'Encashments' },
  },
  hr_commissions: {
    overview: { ar: 'نظرة عامة', en: 'Overview' },
    settings: { ar: 'الإعدادات', en: 'Settings' },
  },
};

/**
 * Builds a canonical Recent Tab entry capturing tab + subTab + view deep link.
 */
export function buildRecentTabEntry({ tabId = '', moduleId = '', hash = '' } = {}) {
  const cleanTab = String(tabId || '').trim();
  const cleanMod = String(moduleId || '').trim();
  if (!cleanTab) return null;

  const parsed = parseHashLocation(hash || '');
  const sameTab = !parsed.tab || parsed.tab === cleanTab;
  const sourceParams = sameTab ? parsed.params : null;
  const subTab = String(sourceParams?.get('subTab') || sourceParams?.get('subtab') || '').trim();
  const subSubTab = String(sourceParams?.get('subSubTab') || '').trim();
  const rawView = String(sourceParams?.get('view') || '').trim();
  const view =
    rawView ||
    (cleanTab === 'production_reports' ? String(sourceParams?.get('preset') || '').trim() : '') ||
    (cleanTab === 'liquid_tanks' || cleanTab === 'faulty_fg'
      ? String(sourceParams?.get('status') || '').trim()
      : '') ||
    (cleanTab === 'fg_balances' && subTab === 'stocktake'
      ? String(sourceParams?.get('status') || '').trim()
      : '') ||
    (cleanTab === 'work_orders' && subTab === 'quality_log'
      ? String(sourceParams?.get('dayFilter') || '').trim()
      : '') ||
    (cleanTab === 'fg_inward' && sourceParams?.get('mobileGate') === '1' ? 'mobile' : '');
  const canonicalHash = buildCanonicalHash(cleanTab, cleanMod, sourceParams);
  const key = [cleanTab, subTab, subSubTab, view].filter(Boolean).join('::');

  return {
    key,
    id: cleanTab,
    module: cleanMod,
    subTab,
    ...(subSubTab ? { subSubTab } : {}),
    view,
    hash: canonicalHash,
  };
}

/**
 * Resolves AR/EN breadcrumb sub-labels for a deep Recent Tab entry.
 */
export function resolveRecentTabDeepLabels(entry = {}) {
  const tabId = String(entry?.id || '').trim();
  const subTab = String(entry?.subTab || '').trim();
  const subSubTab = String(entry?.subSubTab || '').trim();
  const view = String(entry?.view || '').trim();

  const subMeta = subTab
    ? HR_SUBTAB_LABELS[tabId]?.[subTab] || PRODUCTION_SUBTAB_LABELS[tabId]?.[subTab] || null
    : null;
  const viewMeta = view
    ? HR_VIEW_LABELS[tabId]?.[view] || PRODUCTION_VIEW_LABELS[tabId]?.[view] || null
    : null;

  const arParts = [];
  const enParts = [];
  if (subMeta) {
    arParts.push(subMeta.ar);
    enParts.push(subMeta.en);
  } else if (subTab) {
    arParts.push(subTab);
    enParts.push(subTab);
  }
  if (subSubTab) {
    arParts.push(subSubTab);
    enParts.push(subSubTab);
  }
  if (viewMeta) {
    arParts.push(viewMeta.ar);
    enParts.push(viewMeta.en);
  } else if (view) {
    arParts.push(view);
    enParts.push(view);
  }

  return {
    subLabelAr: arParts.join(' · '),
    subLabelEn: enParts.join(' · '),
  };
}

/**
 * Returns true if the Recent Tab entry matches the currently active tab and deep-link subTab/view.
 */
export function isRecentTabEntryActive(entry = {}, activeTab = '', currentHash = '') {
  if (!entry?.id || entry.id !== activeTab) return false;
  const entrySub = String(entry.subTab || '').trim();
  const entrySubSub = String(entry.subSubTab || '').trim();
  const entryView = String(entry.view || '').trim();
  if (!entrySub && !entrySubSub && !entryView) return true;

  const parsed = parseHashLocation(currentHash || '');
  const curSub = String(parsed.params.get('subTab') || parsed.params.get('subtab') || '').trim();
  const curSubSub = String(parsed.params.get('subSubTab') || '').trim();
  const curView =
    String(parsed.params.get('view') || '').trim() ||
    (activeTab === 'production_reports' ? String(parsed.params.get('preset') || '').trim() : '') ||
    (activeTab === 'liquid_tanks' || activeTab === 'faulty_fg'
      ? String(parsed.params.get('status') || '').trim()
      : '') ||
    (activeTab === 'fg_balances' && curSub === 'stocktake'
      ? String(parsed.params.get('status') || '').trim()
      : '') ||
    (activeTab === 'work_orders' && curSub === 'quality_log'
      ? String(parsed.params.get('dayFilter') || '').trim()
      : '') ||
    (activeTab === 'fg_inward' && parsed.params.get('mobileGate') === '1' ? 'mobile' : '');
  if (entrySub && curSub !== entrySub) return false;
  if (entrySubSub && curSubSub !== entrySubSub) return false;
  if (entryView && curView !== entryView) return false;
  return true;
}
