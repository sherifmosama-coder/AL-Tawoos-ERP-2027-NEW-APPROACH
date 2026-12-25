import { TAB_ALLOWED_PARAMS, buildCanonicalHash, parseHashLocation } from './urlRouting.js';

const KNOWN_ERP_HOSTS = new Set([
  'al-tawoos-erp.web.app',
  'al-tawoos-erp.firebaseapp.com',
  'localhost',
  '127.0.0.1',
]);

const DEFAULT_MODULE_BY_TAB = {
  fg_inward: 'production',
  fg_balances: 'production',
  work_orders: 'production',
  liquid_tanks: 'production',
  liquid_storage: 'production',
  faulty_fg: 'production',
  production_reports: 'production',
  cash_safes: 'finance',
  cash_safes_hub: 'finance',
  custodies_advances: 'finance',
  banks: 'finance',
  dues_tracking: 'finance',
  party_statements: 'finance',
  accounts: 'finance',
  financial_statements: 'finance',
  gl_routing: 'finance',
  orders: 'purchases',
  receipts: 'purchases',
  transfers: 'purchases',
  stock: 'purchases',
  stock_count: 'purchases',
  spare_parts: 'purchases',
  sales_orders: 'sales',
  loading_plan: 'sales',
  truck_dispatch: 'sales',
  sales_invoicing: 'sales',
  price_lists: 'sales',
  client_contracts: 'sales',
  opening_balances: 'opening_balances',
  ob_safes: 'opening_balances',
  ob_banks: 'opening_balances',
  ob_cheques: 'opening_balances',
  ob_raw_materials: 'opening_balances',
  ob_wip_liquids: 'opening_balances',
  ob_finished_goods: 'opening_balances',
  ob_clients: 'opening_balances',
  ob_suppliers: 'opening_balances',
  ob_staff_custodies: 'opening_balances',
  ob_balance_sheet: 'opening_balances',
};

function isRecognizedErpHostname(hostname, currentOrigin) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (KNOWN_ERP_HOSTS.has(host)) return true;
  if (currentOrigin) {
    try {
      const originHost = new URL(currentOrigin).hostname.toLowerCase();
      if (originHost && originHost === host) return true;
    } catch {
      // ignore invalid origin
    }
  }
  return false;
}

/**
 * Resolves any scanned QR payload (ERP HTTPS URL, hash route, query string, JSON payload, or raw pallet ID)
 * into a structured internal navigation target when possible.
 *
 * @param {string} rawText
 * @param {string} [currentOrigin]
 * @returns {{
 *   kind: 'internal_route' | 'external_url' | 'unknown',
 *   raw: string,
 *   tabId?: string,
 *   moduleId?: string,
 *   params?: URLSearchParams,
 *   canonicalHash?: string,
 *   palletId?: string,
 *   url?: string,
 * }}
 */
export function resolveScannedQrRoute(rawText, currentOrigin = '') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return { kind: 'unknown', raw: '' };
  }

  // 1. JSON payload e.g. {"palletId":"PAL-01"} or {"hash":"#fg_inward?..."}
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.hash || obj?.url) {
        return resolveScannedQrRoute(obj.hash || obj.url, currentOrigin);
      }
      if (obj?.palletId) {
        const p = new URLSearchParams({ palletId: String(obj.palletId) });
        const canonicalHash = buildCanonicalHash('fg_inward', 'production', p);
        return {
          kind: 'internal_route',
          raw: trimmed,
          tabId: 'fg_inward',
          moduleId: 'production',
          params: p,
          canonicalHash,
          palletId: String(obj.palletId),
        };
      }
    } catch {
      // fall through
    }
  }

  // 2. Direct Pallet ID code (e.g. "PAL-123-P01" or "PAL-...")
  if (/^PAL-[A-Za-z0-9_-]+$/i.test(trimmed)) {
    const p = new URLSearchParams({ palletId: trimmed });
    const canonicalHash = buildCanonicalHash('fg_inward', 'production', p);
    return {
      kind: 'internal_route',
      raw: trimmed,
      tabId: 'fg_inward',
      moduleId: 'production',
      params: p,
      canonicalHash,
      palletId: trimmed,
    };
  }

  // 3. Direct hash route (#tab?params or #tab)
  if (trimmed.startsWith('#')) {
    const parsed = parseHashLocation(trimmed);
    const tabId = parsed.tab || (parsed.params.get('palletId') ? 'fg_inward' : '');
    if (tabId) {
      const moduleId = parsed.params.get('module') || DEFAULT_MODULE_BY_TAB[tabId] || '';
      const canonicalHash = buildCanonicalHash(tabId, moduleId, parsed.params);
      return {
        kind: 'internal_route',
        raw: trimmed,
        tabId,
        moduleId,
        params: parsed.params,
        canonicalHash,
        palletId: parsed.params.get('palletId') || undefined,
      };
    }
  }

  // 4. Bare query string e.g. ?palletId=PAL-1&tab=fg_inward
  if (trimmed.startsWith('?')) {
    const qs = new URLSearchParams(trimmed.slice(1));
    const tabId = qs.get('tab') || (qs.get('palletId') ? 'fg_inward' : '');
    if (tabId) {
      const moduleId = qs.get('module') || DEFAULT_MODULE_BY_TAB[tabId] || '';
      const canonicalHash = buildCanonicalHash(tabId, moduleId, qs);
      return {
        kind: 'internal_route',
        raw: trimmed,
        tabId,
        moduleId,
        params: qs,
        canonicalHash,
        palletId: qs.get('palletId') || undefined,
      };
    }
  }

  // 5. Full HTTP(S) URL
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsedUrl = new URL(trimmed);
      if (isRecognizedErpHostname(parsedUrl.hostname, currentOrigin)) {
        const hashPart = parsedUrl.hash && parsedUrl.hash !== '#' ? parsedUrl.hash : '';
        if (hashPart) {
          const parsed = parseHashLocation(hashPart);
          const tabId = parsed.tab || parsedUrl.searchParams.get('tab') || (parsed.params.get('palletId') ? 'fg_inward' : '');
          if (tabId) {
            const merged = new URLSearchParams(parsed.params.toString());
            // Merge any searchParams that are allowed on this tab
            const allowed = TAB_ALLOWED_PARAMS[tabId] || [];
            parsedUrl.searchParams.forEach((v, k) => {
              if ((k === 'module' || allowed.includes(k)) && !merged.get(k)) {
                merged.set(k, v);
              }
            });
            const moduleId = merged.get('module') || DEFAULT_MODULE_BY_TAB[tabId] || '';
            const canonicalHash = buildCanonicalHash(tabId, moduleId, merged);
            return {
              kind: 'internal_route',
              raw: trimmed,
              tabId,
              moduleId,
              params: merged,
              canonicalHash,
              palletId: merged.get('palletId') || undefined,
            };
          }
        }

        const qs = parsedUrl.searchParams;
        const tabId = qs.get('tab') || (qs.get('palletId') ? 'fg_inward' : '');
        if (tabId) {
          const moduleId = qs.get('module') || DEFAULT_MODULE_BY_TAB[tabId] || '';
          const canonicalHash = buildCanonicalHash(tabId, moduleId, qs);
          return {
            kind: 'internal_route',
            raw: trimmed,
            tabId,
            moduleId,
            params: qs,
            canonicalHash,
            palletId: qs.get('palletId') || undefined,
          };
        }
      }
      return { kind: 'external_url', raw: trimmed, url: trimmed };
    } catch {
      return { kind: 'unknown', raw: trimmed };
    }
  }

  return { kind: 'unknown', raw: trimmed };
}

/**
 * Builds the canonical deep-link URL to open Finished Goods Inward Gate directly on mobile.
 */
export function buildFgInwardMobileGateUrl(origin = '', options = {}) {
  const baseOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  const params = new URLSearchParams();
  params.set('mobileGate', '1');
  if (options?.palletId) {
    params.set('palletId', String(options.palletId));
  }
  const hash = buildCanonicalHash('fg_inward', 'production', params);
  return `${baseOrigin}${hash}`;
}
