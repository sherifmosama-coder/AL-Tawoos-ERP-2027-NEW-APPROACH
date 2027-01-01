/**
 * Pure Helpers for HR Module Phase 4 — Part 2: Sales Rep Target & Penalty Scorecard
 * ---------------------------------------------------------------------------------
 * Unified, Sales-module-linked rule engine:
 * - Client Type links directly to Sales `client_segments` (+ optional `clientStatus` modifier: all | new | reactivated)
 * - Product Groups link strictly to Master Data `finished_product_categories` IDs (no keyword guessing)
 * - Zones (A / B) harvest automatically from `clients.region` & `clients.branches[].region` (fallback A)
 * - Unified `rules[]` co-locate Target + Commission Rates (rate1 / rate2 / boost) + Penalty Tiers
 * - Dual Rep Attribution:
 *     * Retail Route orders -> `assignedDeliveryRepId` / `assignedDeliveryRepName` (`clientStatus = 'all'`)
 *     * Non-Retail orders   -> `salesRepId` / `salesRep` with `salesRepAcquisitionTag`
 *
 * Pure ES module — zero Firebase / browser dependencies.
 */

import { isOrderRetailRoute, PHYSICAL_DELIVERY_EXCLUDED_TYPES } from './salesOrderUtils.js';

export const CLIENT_STATUS_MODIFIERS = [
  { id: 'all', labelAr: 'الكل (عادي / متكرر)', labelEn: 'All (Any Status)' },
  { id: 'new', labelAr: 'عميل جديد (1 / 2)', labelEn: 'New Client (1st / 2nd)' },
  { id: 'reactivated', labelAr: 'عميل متوقف عاد (1 / 2)', labelEn: 'Reactivated (1st / 2nd)' },
];

export const CLIENT_STATUS_MODIFIER_MAP = Object.fromEntries(
  CLIENT_STATUS_MODIFIERS.map((m) => [m.id, m])
);

export const SALES_REP_ACQUISITION_TAGS = [
  {
    id: 'standard',
    labelAr: 'عميل عادي / متكرر',
    labelEn: 'Standard / Existing',
    clientStatus: 'all',
    orderSequence: 1,
  },
  {
    id: 'new_1',
    labelAr: 'عميل جديد — أول طلب',
    labelEn: 'New Client — 1st Order',
    clientStatus: 'new',
    orderSequence: 1,
  },
  {
    id: 'new_2',
    labelAr: 'عميل جديد — ثاني طلب',
    labelEn: 'New Client — 2nd Order',
    clientStatus: 'new',
    orderSequence: 2,
  },
  {
    id: 'reactivated_1',
    labelAr: 'عميل متوقف — أول طلب',
    labelEn: 'Reactivated — 1st Order',
    clientStatus: 'reactivated',
    orderSequence: 1,
  },
  {
    id: 'reactivated_2',
    labelAr: 'عميل متوقف — ثاني طلب',
    labelEn: 'Reactivated — 2nd Order',
    clientStatus: 'reactivated',
    orderSequence: 2,
  },
];

export const SALES_REP_ACQUISITION_TAG_MAP = Object.fromEntries(
  SALES_REP_ACQUISITION_TAGS.map((t) => [t.id, t])
);

export const PENALTY_MODES = [
  { id: 'per_shortfall_value', labelAr: 'ج.م لكل جنيه عجز', labelEn: 'Per Shortfall EGP' },
  { id: 'per_shortfall_qty', labelAr: 'ج.م لكل كرتونة عجز', labelEn: 'Per Shortfall Qty' },
  { id: 'pct_of_achieved', labelAr: 'نسبة من قيمة المحقق', labelEn: '% of Achieved Value' },
  { id: 'fixed_egp', labelAr: 'مبلغ ثابت (ج.م)', labelEn: 'Fixed EGP' },
];

export const VALID_PENALTY_MODES = new Set(PENALTY_MODES.map((m) => m.id));

export const DEFAULT_REP_SCORECARD_CONFIG = {
  expectedWorkingDays: 25,
  rules: [],
};

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function normScorecardText(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function getOrderIsoDate(order = {}) {
  return String(
    order?.invoiceDate || order?.deliveryDate || order?.loadingDate || order?.orderDate || ''
  )
    .trim()
    .slice(0, 10);
}

function daysBetweenIso(fromIso, toIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) {
    return null;
  }
  const a = Date.UTC(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)) - 1, Number(fromIso.slice(8, 10)));
  const b = Date.UTC(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)) - 1, Number(toIso.slice(8, 10)));
  return Math.round((b - a) / 86400000);
}

/**
 * Auto-detects the Sales Rep acquisition tag for a client order based on prior non-cancelled orders.
 * - 0 prior orders -> `new_1`
 * - Gap >= `reactivationGapDays` since last order -> `reactivated_1`
 * - 1 prior order (within gap) -> `new_2`
 * - Follow-up after a `reactivated_1` order (or after a reactivation gap on the previous order) -> `reactivated_2`
 * - Otherwise -> `standard`
 */
export function detectClientAcquisitionTag({
  clientId = '',
  currentOrderId = '',
  currentOrderDate = '',
  allOrders = [],
  reactivationGapDays = 90,
} = {}) {
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) return 'standard';

  const cleanCurrentId = String(currentOrderId || '').trim();
  const refDate = String(currentOrderDate || '').trim().slice(0, 10);
  const gapThreshold = Number.isFinite(Number(reactivationGapDays)) && Number(reactivationGapDays) > 0
    ? Number(reactivationGapDays)
    : 90;

  const prior = (Array.isArray(allOrders) ? allOrders : [])
    .filter((o) => {
      if (!o || o.isDeleted || o.deleted === true) return false;
      if (o.isSplitParent) return false;
      if (String(o.clientId || '').trim() !== cleanClientId) return false;
      if (cleanCurrentId && String(o.id || '').trim() === cleanCurrentId) return false;
      if (o.isAdministrative || PHYSICAL_DELIVERY_EXCLUDED_TYPES.includes(o.orderType)) return false;
      const conf = String(o.confirmationStatus || '').toLowerCase();
      const fulf = String(o.fulfillmentStatus || o.status || '').toLowerCase();
      if (conf === 'canceled' || conf === 'cancelled') return false;
      if (fulf === 'canceled' || fulf === 'cancelled') return false;
      const ordDate = getOrderIsoDate(o);
      if (refDate && ordDate && ordDate > refDate) return false;
      return true;
    })
    .sort((a, b) => {
      const dA = getOrderIsoDate(a);
      const dB = getOrderIsoDate(b);
      if (dA !== dB) return dA.localeCompare(dB);
      return String(a.serial || a.id || '').localeCompare(String(b.serial || b.id || ''), 'en', { numeric: true });
    });

  if (prior.length === 0) return 'new_1';

  const last = prior[prior.length - 1];
  const lastDate = getOrderIsoDate(last);
  const gapFromLast = refDate && lastDate ? daysBetweenIso(lastDate, refDate) : null;

  if (gapFromLast !== null && gapFromLast >= gapThreshold) {
    return 'reactivated_1';
  }

  if (prior.length === 1) {
    return 'new_2';
  }

  if (last.salesRepAcquisitionTag === 'reactivated_1') {
    return 'reactivated_2';
  }

  // Historical fallback: if the previous order itself followed a >=90d gap and wasn't explicitly tagged
  const prevBeforeLast = prior[prior.length - 2];
  const prevDate = getOrderIsoDate(prevBeforeLast);
  const prevGap = prevDate && lastDate ? daysBetweenIso(prevDate, lastDate) : null;
  if (!last.salesRepAcquisitionTag && prevGap !== null && prevGap >= gapThreshold) {
    return 'reactivated_2';
  }

  return 'standard';
}

/**
 * Resolves the effective region string for a sales order:
 * order.region -> matched client.branches[].region -> client.region -> ''
 */
export function resolveOrderRegion(order = {}, client = null) {
  const ordRegion = String(order?.region || '').trim();
  if (ordRegion) return ordRegion;

  if (client && Array.isArray(client.branches) && order?.branchId) {
    const branch = client.branches.find((b) => String(b?.id || '') === String(order.branchId));
    const brRegion = String(branch?.region || '').trim();
    if (brRegion) return brRegion;
  }

  return String(client?.region || '').trim();
}

/**
 * Harvests unique regions from all clients and their branches, preserving saved Zone A/B
 * assignments and defaulting any unclassified region to Zone A.
 */
export function harvestClientRegions(clients = [], savedZones = []) {
  const savedMap = new Map();
  (Array.isArray(savedZones) ? savedZones : []).forEach((z) => {
    const name = String(z?.name || '').trim();
    const key = normScorecardText(name);
    if (!key) return;
    savedMap.set(key, {
      name,
      zoneClass: String(z?.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
    });
  });

  const harvested = new Map(); // normKey -> { name, zoneClass, clientIds: Set, isCustom }

  const register = (rawName, clientId) => {
    const name = String(rawName || '').trim();
    const key = normScorecardText(name);
    if (!key) return;
    if (!harvested.has(key)) {
      const saved = savedMap.get(key);
      harvested.set(key, {
        name: saved?.name || name,
        zoneClass: saved?.zoneClass || 'A',
        clientIds: new Set(),
        isCustom: false,
      });
    }
    if (clientId) harvested.get(key).clientIds.add(String(clientId));
  };

  (Array.isArray(clients) ? clients : []).forEach((c) => {
    if (!c || c.isDeleted || c.deleted === true) return;
    const cid = c.id || '';
    register(c.region, cid);
    if (Array.isArray(c.branches)) {
      c.branches.forEach((b) => register(b?.region, cid));
    }
  });

  // Preserve custom saved zones not currently linked to any client
  savedMap.forEach((saved, key) => {
    if (!harvested.has(key)) {
      harvested.set(key, {
        name: saved.name,
        zoneClass: saved.zoneClass,
        clientIds: new Set(),
        isCustom: true,
      });
    }
  });

  return Array.from(harvested.values())
    .map((entry) => ({
      name: entry.name,
      zoneClass: entry.zoneClass,
      clientCount: entry.clientIds.size,
      isCustom: entry.isCustom,
    }))
    .sort((a, b) => {
      if (b.clientCount !== a.clientCount) return b.clientCount - a.clientCount;
      return a.name.localeCompare(b.name, 'ar');
    });
}

/**
 * Resolves the canonical Sales client segment ID for an order.
 */
export function resolveOrderSegmentId(order = {}, client = null, segments = []) {
  const raw = String(
    order?.clientSegmentId || order?.segmentId || client?.segmentId || client?.segment || ''
  ).trim();
  if (!raw) return '';

  const rawNorm = normScorecardText(raw);
  const segList = Array.isArray(segments) ? segments : [];
  const matched = segList.find(
    (s) =>
      s?.id === raw ||
      (s?.code && normScorecardText(s.code) === rawNorm) ||
      (s?.nameAr && normScorecardText(s.nameAr) === rawNorm) ||
      (s?.nameEn && normScorecardText(s.nameEn) === rawNorm)
  );
  return matched ? String(matched.id) : raw;
}

/**
 * Resolves a line item's Master Data Finished Product Category ID (`finished_product_categories`).
 * Strictly ID-linked — zero keyword guessing.
 */
export function resolveItemCategoryId(item = {}, finishedProductsById = null, finishedProductsByCode = null) {
  if (!item || typeof item !== 'object') return '';
  const explicit = String(item.categoryId || '').trim();
  if (explicit) return explicit;

  const pid = String(item.productId || item.itemId || '').trim();
  const pcode = String(item.productCode || item.code || '').trim();

  let prod = null;
  if (pid && finishedProductsById) {
    prod = finishedProductsById.get(pid) || null;
  }
  if (!prod && pcode && finishedProductsByCode) {
    prod = finishedProductsByCode.get(pcode) || null;
  }
  if (!prod) return '';
  return String(prod.productionLine || prod.categoryId || '').trim();
}

function normClientStatus(raw) {
  const s = String(raw || 'all').trim().toLowerCase();
  if (s === 'new' || s === 'reactivated' || s === 'all') return s;
  return 'all';
}

function normalizePenaltyTier(t, idx) {
  if (!t || typeof t !== 'object') return null;
  const minPct = Number(t.minPct);
  const maxPct = Number(t.maxPct);
  const value = Number(t.value);
  return {
    id: String(t.id || `pt_${idx + 1}`).trim(),
    minPct: Number.isFinite(minPct) && minPct >= 0 ? minPct : 0,
    maxPct: Number.isFinite(maxPct) && maxPct >= 0 ? maxPct : 1,
    mode: VALID_PENALTY_MODES.has(t.mode) ? t.mode : 'pct_of_achieved',
    value: Number.isFinite(value) && value >= 0 ? value : 0,
  };
}

export function normalizeRepScorecardConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const expected = Number(src.expectedWorkingDays);
  const expectedWorkingDays = Number.isFinite(expected) && expected > 0 ? Math.round(expected) : 25;

  if (!Array.isArray(src.rules)) {
    return { expectedWorkingDays, rules: [] };
  }

  const rules = src.rules
    .map((r, idx) => {
      if (!r || typeof r !== 'object') return null;
      const categoryIds = Array.isArray(r.categoryIds)
        ? Array.from(new Set(r.categoryIds.map((c) => String(c || '').trim()).filter(Boolean)))
        : [];
      const targetVal = Number(r.target);
      const r1 = Number(r.rate1);
      const r2 = r.rate2 !== undefined && r.rate2 !== null && r.rate2 !== '' ? Number(r.rate2) : r1;
      const ovT =
        r.overAchieveThreshold !== undefined && r.overAchieveThreshold !== null && r.overAchieveThreshold !== ''
          ? Number(r.overAchieveThreshold)
          : null;
      const ovR =
        r.overAchieveRate !== undefined && r.overAchieveRate !== null && r.overAchieveRate !== ''
          ? Number(r.overAchieveRate)
          : null;
      const penaltyTiers = Array.isArray(r.penaltyTiers)
        ? r.penaltyTiers.map((pt, pIdx) => normalizePenaltyTier(pt, pIdx)).filter(Boolean)
        : [];

      return {
        id: String(r.id || `rule_${idx + 1}`).trim(),
        zoneClass: String(r.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
        segmentId: String(r.segmentId || '').trim(),
        clientStatus: normClientStatus(r.clientStatus),
        categoryIds,
        metric: String(r.metric || 'QTY').toUpperCase() === 'VALUE' ? 'VALUE' : 'QTY',
        target: Number.isFinite(targetVal) && targetVal >= 0 ? targetVal : 0,
        rate1: Number.isFinite(r1) && r1 >= 0 ? r1 : 0,
        rate2: Number.isFinite(r2) && r2 >= 0 ? r2 : 0,
        overAchieveThreshold: Number.isFinite(ovT) && ovT > 0 ? ovT : null,
        overAchieveRate: Number.isFinite(ovR) && ovR >= 0 ? ovR : null,
        penaltyTiers,
      };
    })
    .filter(Boolean);

  return { expectedWorkingDays, rules };
}

/**
 * Groups unified rules (or scorecard result lines) by:
 * - `'zone'` (default): Zone A / Zone B
 * - `'segment'`: Sales Client Segment ID
 * - `'category'`: Individual Product Category ID — multi-category rules repeat
 *   under EVERY category they belong to (ordered by `categories` sortOrder).
 */
export function groupRepRules(items = [], groupBy = 'zone', categories = []) {
  const list = Array.isArray(items) ? items : [];
  if (groupBy === 'category') {
    const map = new Map();
    const catOrder = new Map();
    (Array.isArray(categories) ? categories : []).forEach((c, idx) => {
      if (c?.id) catOrder.set(String(c.id), idx);
    });

    const pushTo = (key, categoryId, item) => {
      if (!map.has(key)) {
        map.set(key, { key, categoryId, items: [] });
      }
      map.get(key).items.push(item);
    };

    for (const item of list) {
      const catIds = Array.isArray(item?.categoryIds)
        ? Array.from(new Set(item.categoryIds.map((c) => String(c || '').trim()).filter(Boolean)))
        : [];
      if (catIds.length === 0) {
        pushTo('__all__', '', item);
      } else {
        for (const cid of catIds) {
          pushTo(cid, cid, item);
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.key === '__all__') return 1;
      if (b.key === '__all__') return -1;
      const oa = catOrder.has(a.key) ? catOrder.get(a.key) : 9999;
      const ob = catOrder.has(b.key) ? catOrder.get(b.key) : 9999;
      if (oa !== ob) return oa - ob;
      return a.key.localeCompare(b.key);
    });
  }

  if (groupBy === 'segment') {
    const map = new Map();
    for (const item of list) {
      const key = String(item?.segmentId || '').trim() || '__unassigned__';
      if (!map.has(key)) {
        map.set(key, { key, segmentId: String(item?.segmentId || '').trim(), items: [] });
      }
      map.get(key).items.push(item);
    }
    return Array.from(map.values());
  }

  // Default: group by Zone ('A', 'B')
  const zoneA = list.filter((it) => String(it?.zoneClass || 'A').toUpperCase() !== 'B');
  const zoneB = list.filter((it) => String(it?.zoneClass || 'A').toUpperCase() === 'B');
  const out = [];
  if (zoneA.length > 0) out.push({ key: 'A', zoneClass: 'A', items: zoneA });
  if (zoneB.length > 0) out.push({ key: 'B', zoneClass: 'B', items: zoneB });
  return out;
}

function resolveZoneClassLocal(regionName = '', zones = []) {
  const needle = normScorecardText(regionName);
  if (!needle) return 'A';
  for (const z of Array.isArray(zones) ? zones : []) {
    const zNorm = normScorecardText(z?.name || '');
    if (!zNorm) continue;
    if (zNorm === needle || needle.includes(zNorm) || zNorm.includes(needle)) {
      return String(z.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A';
    }
  }
  return 'A';
}

function computePenaltyFromTiers({
  tiers = [],
  proratedTarget = 0,
  achievedQty = 0,
  achievedValue = 0,
  achievementPct = 1,
}) {
  if (!(proratedTarget > 0) || !Array.isArray(tiers) || tiers.length === 0) {
    return { penalty: 0, matchedTier: null };
  }

  const matched = tiers.find(
    (t) => achievementPct >= t.minPct - 0.0001 && achievementPct <= t.maxPct + 0.0099
  );
  if (!matched) return { penalty: 0, matchedTier: null };

  let penalty = 0;
  switch (matched.mode) {
    case 'per_shortfall_value':
      penalty = Math.max(0, proratedTarget - achievedValue) * matched.value;
      break;
    case 'per_shortfall_qty':
      penalty = Math.max(0, proratedTarget - achievedQty) * matched.value;
      break;
    case 'pct_of_achieved':
      penalty = achievedValue * matched.value;
      break;
    case 'fixed_egp':
      penalty = matched.value;
      break;
    default:
      penalty = 0;
  }

  return { penalty: round2(Math.max(0, penalty)), matchedTier: matched };
}

function getOrderLineItems(order = {}) {
  if (Array.isArray(order?.lines) && order.lines.length > 0) return order.lines;
  if (Array.isArray(order?.items) && order.items.length > 0) return order.items;
  return [];
}

/**
 * Computes a single Sales Rep's monthly scorecard using unified Sales-linked rules.
 * Dual Rep Attribution:
 * - Retail Route orders (`isOrderRetailRoute`) -> `assignedDeliveryRepId` / `assignedDeliveryRepName` (`clientStatus = 'all'`)
 * - Non-Retail orders -> `salesRepId` / `salesRep` with `salesRepAcquisitionTag` (`standard` default)
 */
export function computeSalesRepScorecard({
  repId = '',
  repName = '',
  orders = [],
  clients = [],
  segments = [],
  finishedProducts = [],
  categories = [],
  zones = [],
  scorecardConfig = DEFAULT_REP_SCORECARD_CONFIG,
  workingDaysOverride = null,
} = {}) {
  const cfg = normalizeRepScorecardConfig(scorecardConfig);
  const cleanRepId = String(repId || '').trim();
  const normRepName = normScorecardText(repName);

  const clientById = new Map();
  (Array.isArray(clients) ? clients : []).forEach((c) => {
    if (c?.id) clientById.set(String(c.id), c);
  });

  const finishedProductsById = new Map();
  const finishedProductsByCode = new Map();
  (Array.isArray(finishedProducts) ? finishedProducts : []).forEach((p) => {
    if (p?.id) finishedProductsById.set(String(p.id), p);
    if (p?.code) finishedProductsByCode.set(String(p.code).trim(), p);
  });

  const categoryById = new Map();
  (Array.isArray(categories) ? categories : []).forEach((cat) => {
    if (cat?.id) categoryById.set(String(cat.id), cat);
  });

  const retailDatesA = new Set();
  const retailDatesB = new Set();

  // Normalized attributed line items for this rep
  const attributedItems = [];
  const dailyMap = new Map(); // date -> { date, zoneSet, orders: [], dayQty, dayValue }

  for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || order.isDeleted || order.deleted === true) continue;
    const status = String(order.fulfillmentStatus || order.status || '').toLowerCase().trim();
    const isSettledRetail = String(order.retailSettlementStatus || '').toLowerCase() === 'settled';
    if (status === 'cancelled' || status === 'canceled') continue;
    if (!['delivered', 'paid', 'settled', 'completed'].includes(status) && !isSettledRetail) continue;

    const isRetail = isOrderRetailRoute(order, clients, segments);
    const ordRepId = isRetail
      ? String(order.assignedDeliveryRepId || order.deliveryRepId || '').trim()
      : String(order.salesRepId || '').trim();
    const ordRepNameNorm = isRetail
      ? normScorecardText(order.assignedDeliveryRepName || order.deliveryRepName || '')
      : normScorecardText(order.salesRep || '');

    const repMatches =
      (cleanRepId && ordRepId === cleanRepId) ||
      (!cleanRepId && normRepName && ordRepNameNorm === normRepName) ||
      (cleanRepId && !ordRepId && normRepName && ordRepNameNorm === normRepName);
    if (!repMatches) continue;

    const client = clientById.get(String(order.clientId || '')) || null;
    const region = resolveOrderRegion(order, client);
    const zoneClass = resolveZoneClassLocal(region, zones);
    const segmentId = resolveOrderSegmentId(order, client, segments);
    const ordDate = getOrderIsoDate(order);

    const acqTag = isRetail
      ? 'standard'
      : String(order.salesRepAcquisitionTag || 'standard').trim();
    const tagInfo = SALES_REP_ACQUISITION_TAG_MAP[acqTag] || SALES_REP_ACQUISITION_TAG_MAP.standard;
    const clientStatus = isRetail ? 'all' : tagInfo.clientStatus;
    const orderSequence = isRetail ? 1 : tagInfo.orderSequence;

    if (isRetail && ordDate) {
      if (zoneClass === 'B') retailDatesB.add(ordDate);
      else retailDatesA.add(ordDate);
    }

    const items = getOrderLineItems(order);
    let orderQtySum = 0;
    let orderValSum = 0;
    const orderCatIds = new Set();

    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const qty = Number(it.qty ?? it.quantity ?? it.cartons ?? 0);
      const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
      const rawLineVal =
        it.lineTotal !== undefined && it.lineTotal !== null
          ? Number(it.lineTotal)
          : it.total !== undefined && it.total !== null
          ? Number(it.total)
          : qty * unitPrice;
      const lineVal = Number.isFinite(rawLineVal) ? rawLineVal : 0;
      if (qty <= 0 && lineVal <= 0) continue;

      const safeQty = Number.isFinite(qty) ? qty : 0;
      const categoryId = resolveItemCategoryId(it, finishedProductsById, finishedProductsByCode);
      attributedItems.push({
        orderId: String(order.id || ''),
        ordDate: ordDate || '—',
        zoneClass,
        segmentId,
        clientStatus,
        orderSequence,
        categoryId,
        qty: safeQty,
        value: lineVal,
      });

      orderQtySum = round2(orderQtySum + safeQty);
      orderValSum = round2(orderValSum + lineVal);
      if (categoryId) orderCatIds.add(categoryId);
    }

    if (orderQtySum > 0 || orderValSum > 0) {
      const dateKey = ordDate || '—';
      if (!dailyMap.has(dateKey)) {
        dailyMap.set(dateKey, {
          date: dateKey,
          zoneSet: new Set(),
          dayQty: 0,
          dayValue: 0,
          orders: [],
        });
      }
      const bucket = dailyMap.get(dateKey);
      bucket.zoneSet.add(zoneClass);
      bucket.dayQty = round2(bucket.dayQty + orderQtySum);
      bucket.dayValue = round2(bucket.dayValue + orderValSum);
      bucket.orders.push({
        orderId: String(order.id || ''),
        serial: String(order.serial || order.orderNumber || order.id || ''),
        clientName: String(order.clientName || client?.nameAr || client?.name || ''),
        segmentId,
        zoneClass,
        acqTag,
        isRetail,
        totalQty: orderQtySum,
        totalValue: orderValSum,
        categoryNames: Array.from(orderCatIds).map((cid) => {
          const cat = categoryById.get(cid);
          return cat ? String(cat.nameAr || cat.nameEn || cid) : cid;
        }),
        categoryBreakdown: [],
        grossCommission: 0,
      });
    }
  }

  const ov = workingDaysOverride && typeof workingDaysOverride === 'object' ? workingDaysOverride : {};
  const expectedDays =
    Number.isFinite(Number(ov.expectedDays)) && Number(ov.expectedDays) > 0
      ? Number(ov.expectedDays)
      : cfg.expectedWorkingDays;
  const autoDaysA = retailDatesA.size;
  const autoDaysB = retailDatesB.size;
  const actualDaysA =
    ov.actualDaysA !== undefined && ov.actualDaysA !== null && ov.actualDaysA !== ''
      ? Math.max(0, Number(ov.actualDaysA) || 0)
      : autoDaysA;
  const actualDaysB =
    ov.actualDaysB !== undefined && ov.actualDaysB !== null && ov.actualDaysB !== ''
      ? Math.max(0, Number(ov.actualDaysB) || 0)
      : autoDaysB;

  const factorA = expectedDays > 0 ? actualDaysA / expectedDays : 0;
  const factorB = expectedDays > 0 ? actualDaysB / expectedDays : 0;

  const lines = [];
  let grossTotal = 0;
  let penaltyTotal = 0;

  // Per-(date, orderId) category breakdown tracker so lower printout table reconciles 100% with grossTotal
  const orderCatAggMap = new Map(); // `${ordDate}__${orderId}` -> Map<catKey, { categoryId, categoryName, qty, value, commission, hits: [] }>
  const ensureOrderCatEntry = (it) => {
    const oKey = `${it.ordDate || '—'}__${it.orderId || ''}`;
    if (!orderCatAggMap.has(oKey)) orderCatAggMap.set(oKey, new Map());
    const catMap = orderCatAggMap.get(oKey);
    const catKey = it.categoryId || '__uncategorized__';
    if (!catMap.has(catKey)) {
      const catObj = it.categoryId ? categoryById.get(it.categoryId) : null;
      catMap.set(catKey, {
        categoryId: it.categoryId || '',
        categoryName: catObj ? String(catObj.nameAr || catObj.nameEn || it.categoryId) : (it.categoryId || 'أخرى / غير مصنف'),
        qty: 0,
        value: 0,
        commission: 0,
        hits: [],
      });
    }
    return catMap.get(catKey);
  };
  for (const it of attributedItems) {
    const cEntry = ensureOrderCatEntry(it);
    cEntry.qty = round2(cEntry.qty + it.qty);
    cEntry.value = round2(cEntry.value + it.value);
  }

  const fmtPctLabel = (dec) => `${Number((Number(dec || 0) * 100).toFixed(2))}%`;

  for (const rule of cfg.rules) {
    let achievedQty = 0;
    let achievedValue = 0;
    let value1 = 0;
    let value2 = 0;
    const matchedRuleItems = [];

    for (const it of attributedItems) {
      if (it.zoneClass !== rule.zoneClass) continue;
      if (rule.segmentId && it.segmentId !== rule.segmentId) continue;
      if (rule.clientStatus !== 'all' && it.clientStatus !== rule.clientStatus) continue;
      if (rule.categoryIds.length > 0 && !rule.categoryIds.includes(it.categoryId)) continue;

      achievedQty = round2(achievedQty + it.qty);
      achievedValue = round2(achievedValue + it.value);
      if (it.orderSequence === 2) value2 = round2(value2 + it.value);
      else value1 = round2(value1 + it.value);
      matchedRuleItems.push(it);
    }

    const factor = rule.zoneClass === 'B' ? factorB : factorA;
    const proratedTarget = rule.target > 0 ? Math.round(rule.target * factor) : 0;

    if (proratedTarget <= 0 && achievedQty <= 0 && achievedValue <= 0) continue;

    const achievedMetric = rule.metric === 'VALUE' ? achievedValue : achievedQty;
    const achievementPct = proratedTarget > 0 ? achievedMetric / proratedTarget : 1;

    const isBoostApplied = Boolean(
      rule.overAchieveThreshold !== null &&
        rule.overAchieveRate !== null &&
        proratedTarget > 0 &&
        achievementPct >= rule.overAchieveThreshold
    );

    const grossCommission = round2(
      isBoostApplied
        ? (value1 + value2) * rule.overAchieveRate
        : value1 * rule.rate1 + value2 * rule.rate2
    );

    // Attribute this rule's commission back to each matching (order, category) line
    if (grossCommission > 0 && matchedRuleItems.length > 0) {
      const ruleHitByOrderCat = new Map();
      for (const it of matchedRuleItems) {
        const effRate = isBoostApplied
          ? rule.overAchieveRate
          : it.orderSequence === 2
          ? rule.rate2
          : rule.rate1;
        if (!(effRate > 0)) continue;
        const cEntry = ensureOrderCatEntry(it);
        const hKey = `${it.ordDate || '—'}__${it.orderId || ''}__${it.categoryId || '__uncategorized__'}__${effRate}__${it.orderSequence}`;
        if (!ruleHitByOrderCat.has(hKey)) {
          ruleHitByOrderCat.set(hKey, {
            cEntry,
            rate: effRate,
            orderSequence: it.orderSequence,
            value: 0,
            qty: 0,
          });
        }
        const h = ruleHitByOrderCat.get(hKey);
        h.value = round2(h.value + it.value);
        h.qty = round2(h.qty + it.qty);
      }

      ruleHitByOrderCat.forEach((h) => {
        const comm = round2(h.value * h.rate);
        if (comm <= 0) return;
        const pctStr = fmtPctLabel(h.rate);
        const valStr = h.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const flags = [];
        if (isBoostApplied) flags.push('حافز تجاوز');
        else if (h.orderSequence === 2 && Math.abs(rule.rate1 - rule.rate2) > 1e-9) flags.push('طلب 2');
        const formulaAr = `${pctStr} × ${valStr}${flags.length > 0 ? ` · ${flags.join('، ')}` : ''}`;
        const formulaEn = `${pctStr} × ${valStr}${isBoostApplied ? ' · boost' : (h.orderSequence === 2 && Math.abs(rule.rate1 - rule.rate2) > 1e-9 ? ' · 2nd ord' : '')}`;

        h.cEntry.commission = round2(h.cEntry.commission + comm);
        h.cEntry.hits.push({
          ruleId: rule.id,
          rate: h.rate,
          value: h.value,
          qty: h.qty,
          commission: comm,
          isBoostApplied,
          orderSequence: h.orderSequence,
          formulaAr,
          formulaEn,
        });
      });
    }

    const { penalty, matchedTier } = computePenaltyFromTiers({
      tiers: rule.penaltyTiers,
      proratedTarget,
      achievedQty,
      achievedValue,
      achievementPct,
    });

    const netCommission = round2(grossCommission - penalty);
    grossTotal = round2(grossTotal + grossCommission);
    penaltyTotal = round2(penaltyTotal + penalty);

    const categoryNames = rule.categoryIds.map((cid) => {
      const cat = categoryById.get(cid);
      return cat ? String(cat.nameAr || cat.nameEn || cid) : cid;
    });

    lines.push({
      id: rule.id,
      ruleId: rule.id,
      zoneClass: rule.zoneClass,
      segmentId: rule.segmentId,
      clientStatus: rule.clientStatus,
      categoryIds: rule.categoryIds,
      categoryNames,
      metric: rule.metric,
      baseTarget: rule.target,
      proratedTarget,
      achievedQty,
      achievedValue,
      achievedMetric,
      achievementPct: round2(achievementPct * 10000) / 100,
      rate1: rule.rate1,
      rate2: rule.rate2,
      overAchieveThreshold: rule.overAchieveThreshold,
      overAchieveRate: rule.overAchieveRate,
      isBoostApplied,
      grossCommission,
      penalty,
      penaltyTierId: matchedTier?.id || '',
      penaltyMode: matchedTier?.mode || '',
      netCommission,
      isTargetAchieved: penalty <= 0,
    });
  }

  const dailyBreakdown = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      let dayGrossCommission = 0;
      const enrichedOrders = d.orders.map((o) => {
        const oKey = `${d.date}__${o.orderId}`;
        const catMap = orderCatAggMap.get(oKey);
        const categoryBreakdown = catMap
          ? Array.from(catMap.values()).map((c) => {
              const formulaAr =
                c.hits.length > 0
                  ? c.hits.map((h) => h.formulaAr).join(' + ')
                  : 'بدون قاعدة عمولة';
              const formulaEn =
                c.hits.length > 0
                  ? c.hits.map((h) => h.formulaEn).join(' + ')
                  : 'No matching rate';
              return {
                categoryId: c.categoryId,
                categoryName: c.categoryName,
                qty: c.qty,
                value: c.value,
                commission: c.commission,
                isBoostApplied: c.hits.some((h) => h.isBoostApplied),
                hits: c.hits,
                formulaAr,
                formulaEn,
              };
            })
          : [];
        const orderGrossCommission = round2(
          categoryBreakdown.reduce((s, c) => s + Number(c.commission || 0), 0)
        );
        dayGrossCommission = round2(dayGrossCommission + orderGrossCommission);
        return {
          ...o,
          categoryBreakdown,
          grossCommission: orderGrossCommission,
        };
      });
      return {
        date: d.date,
        zones: Array.from(d.zoneSet).sort(),
        orderCount: enrichedOrders.length,
        dayQty: d.dayQty,
        dayValue: d.dayValue,
        dayGrossCommission,
        orders: enrichedOrders,
      };
    });

  return {
    repId: cleanRepId,
    repName: String(repName || cleanRepId),
    expectedDays,
    autoDaysA,
    autoDaysB,
    actualDaysA,
    actualDaysB,
    factorA: round2(factorA * 100) / 100,
    factorB: round2(factorB * 100) / 100,
    lines,
    dailyBreakdown,
    grossTotal,
    penaltyTotal,
    netTotal: round2(grossTotal - penaltyTotal),
  };
}
