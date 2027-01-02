/**
 * Centralized URL hash routing & tab-scoped query parameter utilities.
 *
 * Canonical hash format:
 *   #landing
 *   #admin_panel?subTab=<subTab>
 *   #<tabId>?module=<moduleId>[&subTab=<subTab>][&<allowedTabParams>]
 */

export const TAB_ALLOWED_PARAMS = {
  cash_safes: ['subTab', 'subSubTab', 'view', 'safeId', 'voucherId', 'recordId', 'id', 'highlight', 'printVoucher', 'action', 'workerId', 'kind'],
  cash_safes_hub: ['subTab', 'subSubTab', 'view', 'safeId', 'voucherId', 'recordId', 'id', 'highlight', 'printVoucher', 'action', 'workerId', 'kind'],
  custodies_advances: ['subTab', 'subSubTab', 'view', 'safeId', 'voucherId', 'recordId', 'id', 'highlight', 'printVoucher', 'action', 'workerId', 'kind'],
  banks: ['subTab', 'subSubTab', 'view', 'recordId', 'id', 'highlight', 'printVoucher', 'mobileUpload'],
  dues_tracking: ['subTab', 'subSubTab', 'view', 'clientId', 'recordId', 'id', 'highlight', 'printVoucher', 'printSrc', 'printConsolidatedGrn', 'printConsolidatedDate'],
  accounts: ['subTab', 'subSubTab', 'view', 'highlight'],
  party_statements: ['subTab', 'subSubTab', 'view', 'partyId', 'id', 'highlight'],
  financial_statements: ['subTab', 'subSubTab', 'view', 'highlight'],
  gl_routing: ['subTab', 'sourceType', 'status', 'recordId', 'highlight'],
  stock: ['subTab', 'recordId', 'highlight', 'filterItem'],
  stock_count: ['subTab', 'recordId', 'highlight'],
  spare_parts: ['subTab', 'recordId', 'highlight'],
  orders: ['subTab', 'recordId', 'highlight', 'status', 'supplierId'],
  receipts: ['subTab', 'recordId', 'highlight', 'status', 'supplierId'],
  items: ['subTab', 'recordId', 'highlight', 'category'],
  clients: ['subTab', 'recordId', 'highlight', 'segment'],
  suppliers: ['subTab', 'recordId', 'highlight'],
  finished_products: ['subTab', 'recordId', 'highlight'],
  price_lists: ['subTab', 'recordId', 'highlight'],
  tolling: ['subTab', 'supplierId', 'dispatchId', 'modal', 'recordId', 'highlight'],
  transfers: ['prefillDestWh', 'prefillItem', 'prefillQty', 'recordId', 'highlight'],
  work_orders: [
    'subTab',
    'subSubTab',
    'view',
    'date',
    'month',
    'dayFilter',
    'overrideDate',
    'line',
    'product',
    'status',
    'priority',
    'from',
    'to',
    'filters',
    'overview',
    'timeline',
    'orderId',
    'palletId',
    'palletIdx',
    'actionType',
    'modal',
    'highlight',
  ],
  liquid_tanks: [
    'subTab',
    'view',
    'status',
    'from',
    'to',
    'filters',
    'tankId',
    'modal',
    'highlight',
  ],
  liquid_storage: [
    'subTab',
    'view',
    'tankId',
    'modal',
    'highlight',
  ],
  faulty_fg: [
    'subTab',
    'view',
    'status',
    'source',
    'print',
    'tag',
    'filters',
    'recordId',
    'modal',
    'highlight',
  ],
  fg_inward: [
    'subTab',
    'view',
    'palletId',
    'mobileGate',
    'wh',
    'product',
    'from',
    'to',
    'filters',
    'modal',
    'highlight',
  ],
  fg_balances: [
    'subTab',
    'subSubTab',
    'view',
    'stocktakeDate',
    'mobileStocktake',
    'line',
    'brand',
    'health',
    'status',
    'inactive',
    'from',
    'to',
    'filters',
    'sku',
    'kardexType',
    'kardexOption',
    'kardexFrom',
    'kardexTo',
    'kardexFilters',
    'modal',
    'highlight',
  ],
  production_reports: [
    'subTab',
    'view',
    'preset',
    'from',
    'to',
    'product',
    'filters',
    'tableFilters',
    'highlight',
  ],
  client_contracts: ['subTab', 'recordId', 'highlight'],
  admin_panel: ['subTab'],
  sales_orders: [
    'orderId',
    'focusOrder',
    'openAdjust',
    'openRetailSettle',
    'createForTrip',
    'orderType',
    'fromTripExtras',
    'settlementTripId',
    'recordId',
    'highlight',
  ],
  loading_plan: ['orderId', 'date', 'recordId', 'highlight'],
  truck_dispatch: ['tripId', 'docVersion', 'docNumber', 'openLatestDoc', 'openReturn', 'recordId', 'highlight'],
  sales_invoicing: ['subTab', 'subSubTab', 'recordId', 'highlight', 'orderId'],
  opening_balances: ['subTab', 'recordId', 'highlight', 'mobileCount'],
  employees: ['empId', 'view', 'filter', 'recordId', 'highlight'],
  hr_org: ['subTab', 'view', 'highlight'],
  hr_insurance: ['subTab', 'month', 'empId', 'highlight'],
  hr_attendance: ['subTab', 'view', 'month', 'year', 'emp', 'empId', 'highlight'],
  hr_payroll: ['subTab', 'view', 'month', 'empId', 'highlight'],
  hr_commissions: ['subTab', 'view', 'month', 'empId', 'highlight'],
  hr_config: ['subTab', 'highlight'],
  ob_safes: ['recordId', 'highlight', 'mobileCount'],
  ob_banks: ['recordId', 'highlight', 'mobileCount'],
  ob_cheques: ['recordId', 'highlight', 'mobileCount'],
  ob_raw_materials: ['recordId', 'highlight', 'mobileCount'],
  ob_wip_liquids: ['recordId', 'highlight', 'mobileCount'],
  ob_finished_goods: ['recordId', 'highlight', 'mobileCount'],
  ob_clients: ['recordId', 'highlight', 'mobileCount'],
  ob_suppliers: ['recordId', 'highlight', 'mobileCount'],
  ob_staff_custodies: ['recordId', 'highlight', 'mobileCount'],
  ob_staff_leaves: ['recordId', 'highlight', 'commentThread', 'mobileCount'],
  ob_balance_sheet: ['subTab', 'recordId', 'highlight', 'mobileCount'],
  mobile_upload: ['sessionId'],
};

const DEFAULT_ALLOWED_PARAMS = ['subTab', 'recordId', 'highlight', 'commentThread'];

/**
 * Parses `window.location.hash` cleanly, including legacy `#tab=<id>&...` strings.
 * @returns {{ raw: string, tab: string, params: URLSearchParams, hasQuery: boolean }}
 */
export function parseHashLocation(hashOverride) {
  const raw =
    typeof hashOverride === 'string'
      ? hashOverride
      : typeof window !== 'undefined'
        ? window.location.hash || ''
        : '';

  const clean = raw.replace(/^#/, '');
  if (!clean) {
    return { raw, tab: '', params: new URLSearchParams(), hasQuery: false };
  }

  // Handle legacy notification hash format `#tab=orders&highlight=123` (no `?`)
  if (clean.startsWith('tab=')) {
    const legacyParams = new URLSearchParams(clean);
    const extractedTab = legacyParams.get('tab') || '';
    legacyParams.delete('tab');
    return {
      raw,
      tab: extractedTab,
      params: legacyParams,
      hasQuery: Array.from(legacyParams.keys()).length > 0,
    };
  }

  const qIdx = clean.indexOf('?');
  if (qIdx === -1) {
    return { raw, tab: clean, params: new URLSearchParams(), hasQuery: false };
  }

  const tab = clean.slice(0, qIdx);
  const query = clean.slice(qIdx + 1);
  return {
    raw,
    tab,
    params: new URLSearchParams(query),
    hasQuery: true,
  };
}

/**
 * Builds a canonical `#tab?params` hash string, keeping ONLY parameters valid for `tabId`.
 */
export function buildCanonicalHash(tabId, moduleId, sourceParams = null) {
  if (!tabId) return '#landing';
  if (tabId === 'landing') return '#landing';

  const nextParams = new URLSearchParams();

  if (tabId !== 'admin_panel' && moduleId && moduleId !== 'landing') {
    nextParams.set('module', moduleId);
  }

  if (sourceParams) {
    const allowed = Array.from(
      new Set([...(TAB_ALLOWED_PARAMS[tabId] || DEFAULT_ALLOWED_PARAMS), 'subTab', 'recordId', 'highlight', 'commentThread'])
    );
    allowed.forEach((key) => {
      let val = sourceParams.get(key);
      if (!val && key === 'subTab') val = sourceParams.get('subtab');
      if (!val && key === 'safeId') val = sourceParams.get('safe');
      if (val) nextParams.set(key, val);
    });
  }

  const q = nextParams.toString();
  return q ? `#${tabId}?${q}` : `#${tabId}`;
}

/**
 * Reads hash query params ONLY if the current URL hash actually belongs to one of `expectedTabs`.
 * Prevents a newly mounted tab from reading stale query params left over from an outgoing tab.
 */
export function getScopedHashParams(expectedTabs = []) {
  if (typeof window === 'undefined') return new URLSearchParams();
  const { tab, params } = parseHashLocation();
  if (!tab || !expectedTabs.includes(tab)) {
    return new URLSearchParams();
  }
  return params;
}

/**
 * Safely updates tab-scoped query params via `history.replaceState` ONLY when the current
 * `window.location.hash` belongs to one of `expectedTabs`.
 */
export function syncTabHashParams(expectedTabs = [], expectedModule = '', updater) {
  if (typeof window === 'undefined') return;
  const { tab, params } = parseHashLocation();
  if (!tab || !expectedTabs.includes(tab)) return;

  const working = new URLSearchParams(params.toString());
  if (expectedModule && working.get('module') !== expectedModule) {
    working.set('module', expectedModule);
  }

  if (typeof updater === 'function') {
    updater(working);
  }

  const nextQuery = working.toString();
  const nextHash = nextQuery ? `#${tab}?${nextQuery}` : `#${tab}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, '', nextHash);
    if (typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('app_hash_params_updated', { detail: { tab, hash: nextHash } })
      );
    }
  }
}

/**
 * Builds a canonical deep-link URL for a specific ERP record (and optional comment thread / subTab).
 * Uses canonical `recordId` across all tabs (while `readRecordDeepLinkParams` continues accepting legacy `highlight` & tab IDs).
 */
export function buildRecordDeepUrl({
  tab,
  module = '',
  recordId = '',
  highlightId = '',
  commentThreadId = '',
  subTab = '',
  absolute = false,
} = {}) {
  const cleanTab = String(tab || '').trim();
  if (!cleanTab) return absolute && typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}#landing` : '#landing';

  const params = new URLSearchParams();
  const targetId = String(recordId || highlightId || '').trim();
  const isOpening = cleanTab === 'opening_balances' || cleanTab.startsWith('ob_');
  const effModule = module || (isOpening ? 'opening_balances' : '');

  if (subTab) params.set('subTab', String(subTab).trim());
  if (targetId) {
    params.set('recordId', targetId);
  }
  if (commentThreadId) {
    params.set('commentThread', String(commentThreadId).trim());
  }

  const hash = buildCanonicalHash(cleanTab, effModule, params);
  if (absolute && typeof window !== 'undefined') {
    return `${window.location.origin}${window.location.pathname}${hash}`;
  }
  return hash;
}

/**
 * Reads scoped deep-link parameters (`recordId` / `highlight` / extra legacy ID keys, `commentThread`, `subTab`)
 * ONLY when the current hash matches one of `expectedTabs`.
 */
export function readRecordDeepLinkParams(expectedTabs = [], extraIdParams = []) {
  const params = getScopedHashParams(expectedTabs);
  let recordId = params.get('recordId') || params.get('highlight') || '';
  if (!recordId && Array.isArray(extraIdParams)) {
    for (const key of extraIdParams) {
      const val = key ? params.get(key) : '';
      if (val) {
        recordId = val;
        break;
      }
    }
  }
  return {
    recordId,
    commentThreadId: params.get('commentThread') || '',
    subTab: params.get('subTab') || '',
  };
}
