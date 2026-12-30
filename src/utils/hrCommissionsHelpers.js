/**
 * Pure Helpers for HR Module Phase 4 — Part 1: Delivery & Driver Commissions (`عمولات`)
 * --------------------------------------------------------------------------------------
 * Covers:
 * 1. Wholesale Delivery Commissions (Driver + Delivery Rep, 0.5% split, excluding Rental Driver).
 * 2. Retail Route Driver Commissions (Zone A: 1.0/qty, Zone B: 1.5/qty + Special Products bonus / split).
 * 3. Rental Driver & Rental Vehicle placeholder detection & exclusion.
 * 4. Monthly per-employee summary aggregation (ready for Part 2 Sales Rep Target Scorecard plug-in).
 *
 * Pure ES module — zero Firebase / browser dependencies.
 */

import {
  PHYSICAL_DELIVERY_EXCLUDED_TYPES,
  isOrderRetailRoute,
} from './salesOrderUtils.js';
import {
  DEFAULT_REP_SCORECARD_CONFIG,
  normalizeRepScorecardConfig,
  computeSalesRepScorecard,
  resolveOrderRegion,
} from './hrRepScorecardHelpers.js';
import {
  DEFAULT_LOADING_COMMISSION_PERIOD,
  recomputeContinuousLoadingPeriods,
} from './hrLoadingCommissionsHelpers.js';
import {
  DEFAULT_QUALITY_COMMISSION_PERIOD,
  recomputeContinuousQualityPeriods,
} from './hrQualityCommissionsHelpers.js';

export const RENTAL_DRIVER_ID = 'RENTAL-DRIVER-DEFAULT';
export const RENTAL_VEHICLE_ID = 'RENTAL-VEHICLE-DEFAULT';

export const DEFAULT_COMMISSION_ZONES = [
  // Class A (Giza / West Cairo / Near)
  { name: 'فيصل', zoneClass: 'A' },
  { name: 'عمرانية', zoneClass: 'A' },
  { name: 'هرم', zoneClass: 'A' },
  { name: 'صفط اللبن', zoneClass: 'A' },
  { name: 'بولاق الدكرور', zoneClass: 'A' },
  { name: 'كرداسة', zoneClass: 'A' },
  { name: 'اكتوبر', zoneClass: 'A' },
  { name: 'الشيخ زايد', zoneClass: 'A' },
  { name: 'الهضبة', zoneClass: 'A' },
  { name: 'المنيب', zoneClass: 'A' },
  { name: 'الجيزة', zoneClass: 'A' },
  { name: 'ابو رواش', zoneClass: 'A' },
  { name: 'الدقي', zoneClass: 'A' },
  { name: 'عمارة البواب', zoneClass: 'A' },
  { name: 'ارض اللواء', zoneClass: 'A' },
  { name: 'الحوامدية', zoneClass: 'A' },
  { name: 'الفردوس', zoneClass: 'A' },
  { name: 'الاشجار', zoneClass: 'A' },
  { name: 'المهندسين', zoneClass: 'A' },
  { name: 'العجوزة', zoneClass: 'A' },
  { name: 'بشتيل', zoneClass: 'A' },
  { name: 'البراجيل', zoneClass: 'A' },
  { name: 'مصر القديمة', zoneClass: 'A' },
  { name: 'المنيل', zoneClass: 'A' },
  // Class B (East Cairo / Remote / Governorates)
  { name: 'المعادي', zoneClass: 'B' },
  { name: 'العاشر من رمضان', zoneClass: 'B' },
  { name: 'التجمع', zoneClass: 'B' },
  { name: 'مصر الجديدة', zoneClass: 'B' },
  { name: 'شبرا', zoneClass: 'B' },
  { name: 'امبابة', zoneClass: 'B' },
  { name: 'دمنهور', zoneClass: 'B' },
  { name: 'المنوفية', zoneClass: 'B' },
  { name: 'المحلة', zoneClass: 'B' },
  { name: 'مطروح', zoneClass: 'B' },
  { name: 'مدينة نصر', zoneClass: 'B' },
  { name: 'العباسية', zoneClass: 'B' },
  { name: 'بهتيم', zoneClass: 'B' },
  { name: 'روض الفرج', zoneClass: 'B' },
];

export const DEFAULT_SPECIAL_PRODUCTS = [
  { id: 'sp_apple_500', nameMatch: 'خل تفاح الطاووس ( 500 مللي )', rate: 0.025 },
  { id: 'sp_jerry_30l', nameMatch: 'جركن خل 30 لتر', rate: 0 },
  { id: 'sp_apple_250', nameMatch: 'خل تفاح الطاووس ( 250 مللي )', rate: 0.025 },
  { id: 'sp_tahini_260', nameMatch: 'طحينة الطاووس برطمان وسط (260 جرام صافي)', rate: 0.025 },
  { id: 'sp_tahini_140', nameMatch: 'طحينة الطاووس برطمان صغير (140 جرام صافي)', rate: 0.025 },
  { id: 'sp_tahini_sachet', nameMatch: 'طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)', rate: 0.025 },
  { id: 'sp_rose_250', nameMatch: 'ماء ورد الطاووس 250 مللي', rate: 0.025 },
  { id: 'sp_blossom_250', nameMatch: 'ماء زهر الطاووس 250 مللي', rate: 0.025 },
];

export const DEFAULT_COMMISSIONS_CONFIG = {
  wholesaleRate: 0.005,
  retailZoneARatePerQty: 1.0,
  retailZoneBRatePerQty: 1.5,
  specialProducts: DEFAULT_SPECIAL_PRODUCTS,
  zones: DEFAULT_COMMISSION_ZONES,
  rentalDriverIds: [RENTAL_DRIVER_ID],
  rentalDriverNames: ['سائق ايجار', 'سائق إيجار', 'Rental Driver'],
  rentalVehicleIds: [RENTAL_VEHICLE_ID],
};

const QUALIFYING_FULFILLMENT_STATUSES = new Set([
  'delivered',
  'paid',
  'settled',
  'completed',
]);

const EXCLUDED_ORDER_TYPES = new Set([
  ...PHYSICAL_DELIVERY_EXCLUDED_TYPES,
  'return',
  'sales_return',
  'credit_note',
  'cancelled',
]);

export function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function normalizeArabicText(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function subtractOneDayIso(isoDate = '') {
  const clean = String(isoDate || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function numOrNonNegative(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function normalizeSpecialProductsList(rawList) {
  return Array.isArray(rawList) && rawList.length > 0
    ? rawList
        .map((sp, idx) => {
          if (!sp || typeof sp !== 'object') return null;
          const nameMatch = String(sp.nameMatch || sp.name || '').trim();
          if (!nameMatch) return null;
          return {
            id: String(sp.id || `sp_${idx + 1}`).trim(),
            itemId: String(sp.itemId || '').trim(),
            nameMatch,
            rate: numOrNonNegative(sp.rate, 0),
          };
        })
        .filter(Boolean)
    : DEFAULT_SPECIAL_PRODUCTS.map((s) => ({ ...s }));
}

function normalizeZonesList(rawList) {
  return Array.isArray(rawList) && rawList.length > 0
    ? rawList
        .map((z) => {
          if (!z || typeof z !== 'object') return null;
          const name = String(z.name || '').trim();
          if (!name) return null;
          return {
            name,
            zoneClass: String(z.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
          };
        })
        .filter(Boolean)
    : DEFAULT_COMMISSION_ZONES.map((z) => ({ ...z }));
}

function stitchPeriodBounds(sorted = []) {
  for (let i = 0; i < sorted.length; i += 1) {
    sorted[i].effectiveTo =
      i < sorted.length - 1 ? subtractOneDayIso(sorted[i + 1].effectiveFrom) : '';
  }
  return sorted;
}

export function recomputeContinuousDeliveryPeriods(periods = []) {
  const byStartDate = new Map();
  (Array.isArray(periods) ? periods : []).forEach((p, idx) => {
    if (!p || typeof p !== 'object') return;
    const effFrom = String(p.effectiveFrom || '').trim();
    if (!ISO_DATE_PATTERN.test(effFrom)) return;
    byStartDate.set(effFrom, {
      id: String(p.id || `dp_${effFrom.replace(/-/g, '')}_${idx + 1}`).trim(),
      effectiveFrom: effFrom,
      effectiveTo: '',
      note: String(p.note || '').trim(),
      wholesaleRate: numOrNonNegative(p.wholesaleRate, DEFAULT_COMMISSIONS_CONFIG.wholesaleRate),
      retailZoneARatePerQty: numOrNonNegative(p.retailZoneARatePerQty, DEFAULT_COMMISSIONS_CONFIG.retailZoneARatePerQty),
      retailZoneBRatePerQty: numOrNonNegative(p.retailZoneBRatePerQty, DEFAULT_COMMISSIONS_CONFIG.retailZoneBRatePerQty),
      specialProducts: normalizeSpecialProductsList(p.specialProducts),
      zones: normalizeZonesList(p.zones),
    });
  });

  const sorted = Array.from(byStartDate.values()).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  return stitchPeriodBounds(sorted);
}

export function recomputeContinuousSalesPeriods(periods = []) {
  const byStartDate = new Map();
  (Array.isArray(periods) ? periods : []).forEach((p, idx) => {
    if (!p || typeof p !== 'object') return;
    const effFrom = String(p.effectiveFrom || '').trim();
    if (!ISO_DATE_PATTERN.test(effFrom)) return;
    byStartDate.set(effFrom, {
      id: String(p.id || `sp_${effFrom.replace(/-/g, '')}_${idx + 1}`).trim(),
      effectiveFrom: effFrom,
      effectiveTo: '',
      note: String(p.note || '').trim(),
      zones: normalizeZonesList(p.zones),
      repScorecard: normalizeRepScorecardConfig(p.repScorecard),
    });
  });

  const sorted = Array.from(byStartDate.values()).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  return stitchPeriodBounds(sorted);
}

export function recomputeContinuousPeriodBounds(periods = []) {
  const byStartDate = new Map();
  (Array.isArray(periods) ? periods : []).forEach((p, idx) => {
    if (!p || typeof p !== 'object') return;
    const effFrom = String(p.effectiveFrom || '').trim();
    if (!ISO_DATE_PATTERN.test(effFrom)) return;
    byStartDate.set(effFrom, {
      id: String(p.id || `cp_${effFrom.replace(/-/g, '')}_${idx + 1}`).trim(),
      effectiveFrom: effFrom,
      effectiveTo: '',
      note: String(p.note || '').trim(),
      wholesaleRate: numOrNonNegative(p.wholesaleRate, DEFAULT_COMMISSIONS_CONFIG.wholesaleRate),
      retailZoneARatePerQty: numOrNonNegative(p.retailZoneARatePerQty, DEFAULT_COMMISSIONS_CONFIG.retailZoneARatePerQty),
      retailZoneBRatePerQty: numOrNonNegative(p.retailZoneBRatePerQty, DEFAULT_COMMISSIONS_CONFIG.retailZoneBRatePerQty),
      specialProducts: normalizeSpecialProductsList(p.specialProducts),
      zones: normalizeZonesList(p.zones),
      repScorecard: normalizeRepScorecardConfig(p.repScorecard),
    });
  });

  const sorted = Array.from(byStartDate.values()).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  return stitchPeriodBounds(sorted);
}

export function upsertDeliveryPeriod(periods = [], newPeriod = {}) {
  const effFrom = String(newPeriod?.effectiveFrom || '').trim();
  if (!ISO_DATE_PATTERN.test(effFrom)) return recomputeContinuousDeliveryPeriods(periods);
  const nextId = String(newPeriod.id || `dp_${effFrom.replace(/-/g, '')}`).trim();
  const filtered = (Array.isArray(periods) ? periods : []).filter(
    (p) => p && p.id !== nextId && p.effectiveFrom !== effFrom
  );
  filtered.push({ ...newPeriod, id: nextId, effectiveFrom: effFrom });
  return recomputeContinuousDeliveryPeriods(filtered);
}

export function deleteDeliveryPeriod(periods = [], periodId = '') {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length <= 1) return recomputeContinuousDeliveryPeriods(list);
  return recomputeContinuousDeliveryPeriods(list.filter((p) => p?.id !== periodId));
}

export function upsertSalesPeriod(periods = [], newPeriod = {}) {
  const effFrom = String(newPeriod?.effectiveFrom || '').trim();
  if (!ISO_DATE_PATTERN.test(effFrom)) return recomputeContinuousSalesPeriods(periods);
  const nextId = String(newPeriod.id || `sp_${effFrom.replace(/-/g, '')}`).trim();
  const filtered = (Array.isArray(periods) ? periods : []).filter(
    (p) => p && p.id !== nextId && p.effectiveFrom !== effFrom
  );
  filtered.push({ ...newPeriod, id: nextId, effectiveFrom: effFrom });
  return recomputeContinuousSalesPeriods(filtered);
}

export function deleteSalesPeriod(periods = [], periodId = '') {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length <= 1) return recomputeContinuousSalesPeriods(list);
  return recomputeContinuousSalesPeriods(list.filter((p) => p?.id !== periodId));
}

export function upsertCommissionPeriod(periods = [], newPeriod = {}) {
  const effFrom = String(newPeriod?.effectiveFrom || '').trim();
  if (!ISO_DATE_PATTERN.test(effFrom)) {
    return recomputeContinuousPeriodBounds(periods);
  }
  const base = Array.isArray(periods) ? periods.slice() : [];
  const nextId = String(newPeriod.id || `cp_${effFrom.replace(/-/g, '')}`).trim();
  const filtered = base.filter(
    (p) => p && p.id !== nextId && p.effectiveFrom !== effFrom
  );
  filtered.push({
    ...newPeriod,
    id: nextId,
    effectiveFrom: effFrom,
  });
  return recomputeContinuousPeriodBounds(filtered);
}

export function deleteCommissionPeriod(periods = [], periodId = '') {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length <= 1) return recomputeContinuousPeriodBounds(list);
  return recomputeContinuousPeriodBounds(list.filter((p) => p?.id !== periodId));
}

function pickPeriodForDate(periods = [], isoDate = '') {
  const target = String(isoDate || '').trim().slice(0, 10);
  let matched = periods[periods.length - 1];
  if (ISO_DATE_PATTERN.test(target) && periods.length > 0) {
    const exact = periods.find(
      (p) => p.effectiveFrom <= target && (!p.effectiveTo || target <= p.effectiveTo)
    );
    if (exact) {
      matched = exact;
    } else if (target < periods[0].effectiveFrom) {
      matched = periods[0];
    }
  }
  return matched;
}

export function normalizeCommissionsConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const legacyPeriods =
    Array.isArray(src.periods) && src.periods.length > 0
      ? recomputeContinuousPeriodBounds(src.periods)
      : [];

  let deliveryPeriods = [];
  if (Array.isArray(src.deliveryPeriods) && src.deliveryPeriods.length > 0) {
    deliveryPeriods = recomputeContinuousDeliveryPeriods(src.deliveryPeriods);
  } else if (legacyPeriods.length > 0) {
    deliveryPeriods = recomputeContinuousDeliveryPeriods(legacyPeriods);
  }
  if (deliveryPeriods.length === 0) {
    deliveryPeriods = recomputeContinuousDeliveryPeriods([
      {
        id: 'dp_default',
        effectiveFrom: '2026-01-01',
        note: '',
        wholesaleRate: src.wholesaleRate,
        retailZoneARatePerQty: src.retailZoneARatePerQty,
        retailZoneBRatePerQty: src.retailZoneBRatePerQty,
        specialProducts: src.specialProducts,
        zones: src.zones,
      },
    ]);
  }

  let salesPeriods = [];
  if (Array.isArray(src.salesPeriods) && src.salesPeriods.length > 0) {
    salesPeriods = recomputeContinuousSalesPeriods(src.salesPeriods);
  } else if (legacyPeriods.length > 0) {
    salesPeriods = recomputeContinuousSalesPeriods(legacyPeriods);
  }
  if (salesPeriods.length === 0) {
    salesPeriods = recomputeContinuousSalesPeriods([
      {
        id: 'sp_default',
        effectiveFrom: '2026-01-01',
        note: '',
        zones: src.zones,
        repScorecard: src.repScorecard || DEFAULT_REP_SCORECARD_CONFIG,
      },
    ]);
  }

  const latestDelivery = deliveryPeriods[deliveryPeriods.length - 1];
  const latestSales = salesPeriods[salesPeriods.length - 1];

  let loadingPeriods = [];
  if (Array.isArray(src.loadingPeriods) && src.loadingPeriods.length > 0) {
    loadingPeriods = recomputeContinuousLoadingPeriods(src.loadingPeriods);
  }
  if (loadingPeriods.length === 0) {
    loadingPeriods = recomputeContinuousLoadingPeriods([DEFAULT_LOADING_COMMISSION_PERIOD]);
  }

  let qualityPeriods = [];
  if (Array.isArray(src.qualityPeriods) && src.qualityPeriods.length > 0) {
    qualityPeriods = recomputeContinuousQualityPeriods(src.qualityPeriods);
  }
  if (qualityPeriods.length === 0) {
    qualityPeriods = recomputeContinuousQualityPeriods([DEFAULT_QUALITY_COMMISSION_PERIOD]);
  }

  const rentalDriverIds = Array.from(
    new Set([
      RENTAL_DRIVER_ID,
      ...(Array.isArray(src.rentalDriverIds) ? src.rentalDriverIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ])
  );

  const rentalDriverNames = Array.from(
    new Set([
      ...DEFAULT_COMMISSIONS_CONFIG.rentalDriverNames,
      ...(Array.isArray(src.rentalDriverNames) ? src.rentalDriverNames : [])
        .map((nm) => String(nm || '').trim())
        .filter(Boolean),
    ])
  );

  const rentalVehicleIds = Array.from(
    new Set([
      RENTAL_VEHICLE_ID,
      ...(Array.isArray(src.rentalVehicleIds) ? src.rentalVehicleIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ])
  );

  return {
    deliveryPeriods,
    salesPeriods,
    loadingPeriods,
    qualityPeriods,
    periods: deliveryPeriods,
    wholesaleRate: latestDelivery.wholesaleRate,
    retailZoneARatePerQty: latestDelivery.retailZoneARatePerQty,
    retailZoneBRatePerQty: latestDelivery.retailZoneBRatePerQty,
    specialProducts: latestDelivery.specialProducts,
    zones: latestDelivery.zones,
    repScorecard: latestSales.repScorecard,
    rentalDriverIds,
    rentalDriverNames,
    rentalVehicleIds,
  };
}

export function resolveDeliveryConfigForDate(config = DEFAULT_COMMISSIONS_CONFIG, isoDate = '') {
  const norm = normalizeCommissionsConfig(config);
  const matched = pickPeriodForDate(norm.deliveryPeriods, isoDate);
  return {
    periodId: matched.id,
    effectiveFrom: matched.effectiveFrom,
    effectiveTo: matched.effectiveTo,
    note: matched.note || '',
    wholesaleRate: matched.wholesaleRate,
    retailZoneARatePerQty: matched.retailZoneARatePerQty,
    retailZoneBRatePerQty: matched.retailZoneBRatePerQty,
    specialProducts: matched.specialProducts,
    zones: matched.zones,
    rentalDriverIds: norm.rentalDriverIds,
    rentalDriverNames: norm.rentalDriverNames,
    rentalVehicleIds: norm.rentalVehicleIds,
  };
}

export function resolveSalesConfigForDate(config = DEFAULT_COMMISSIONS_CONFIG, isoDate = '') {
  const norm = normalizeCommissionsConfig(config);
  const matched = pickPeriodForDate(norm.salesPeriods, isoDate);
  return {
    periodId: matched.id,
    effectiveFrom: matched.effectiveFrom,
    effectiveTo: matched.effectiveTo,
    note: matched.note || '',
    zones: matched.zones,
    repScorecard: matched.repScorecard,
  };
}

export function resolveCommissionConfigForDate(config = DEFAULT_COMMISSIONS_CONFIG, isoDate = '') {
  const del = resolveDeliveryConfigForDate(config, isoDate);
  const sls = resolveSalesConfigForDate(config, isoDate);
  return {
    ...del,
    repScorecard: sls.repScorecard,
  };
}

export function resolveZoneClass(regionName = '', zones = DEFAULT_COMMISSION_ZONES) {
  const needle = normalizeArabicText(regionName);
  if (!needle) return 'A';
  const list = Array.isArray(zones) ? zones : DEFAULT_COMMISSION_ZONES;
  for (const z of list) {
    const zNorm = normalizeArabicText(z?.name || '');
    if (!zNorm) continue;
    if (zNorm === needle || needle.includes(zNorm) || zNorm.includes(needle)) {
      return String(z.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A';
    }
  }
  return 'A';
}

export function isRentalDriverAssignment({
  driverId = '',
  driverName = '',
  vehicleId = '',
  employeesById = null,
  vehiclesById = null,
  config = DEFAULT_COMMISSIONS_CONFIG,
} = {}) {
  const cfg = config || DEFAULT_COMMISSIONS_CONFIG;
  const cleanDriverId = String(driverId || '').trim();
  const cleanVehicleId = String(vehicleId || '').trim();
  const normDriverName = normalizeArabicText(driverName);

  const emp = cleanDriverId && employeesById ? employeesById.get(cleanDriverId) : null;
  const veh = cleanVehicleId && vehiclesById ? vehiclesById.get(cleanVehicleId) : null;

  const driverIsRental =
    cleanDriverId === RENTAL_DRIVER_ID ||
    (Array.isArray(cfg.rentalDriverIds) && cfg.rentalDriverIds.includes(cleanDriverId)) ||
    Boolean(emp?.isRentalPlaceholder) ||
    (Boolean(normDriverName) &&
      (Array.isArray(cfg.rentalDriverNames) ? cfg.rentalDriverNames : []).some(
        (rn) => normalizeArabicText(rn) === normDriverName
      ));

  const vehicleIsRental =
    cleanVehicleId === RENTAL_VEHICLE_ID ||
    (Array.isArray(cfg.rentalVehicleIds) && cfg.rentalVehicleIds.includes(cleanVehicleId)) ||
    Boolean(veh?.isRentalPlaceholder);

  // Exclude if driver is rental, OR if rental vehicle is assigned with no real driver (or rental driver).
  return driverIsRental || (vehicleIsRental && !cleanDriverId);
}

export function resolveOrderCommissionDate(order = {}) {
  if (!order || typeof order !== 'object') return '';
  return String(
    order.invoiceDate || order.deliveryDate || order.loadingDate || order.orderDate || ''
  )
    .trim()
    .slice(0, 10);
}

function getOrderValue(order = {}) {
  const vatMode = String(order?.vatMode || 'none').toLowerCase();
  const isInclusive = vatMode === 'inclusive' || vatMode === 'inclusive_wht';
  if (isInclusive) {
    return round2(Number(order.grandTotal ?? order.total ?? order.netPreTaxSubtotal ?? 0));
  }
  if (order.netPreTaxSubtotal !== undefined && order.netPreTaxSubtotal !== null) {
    return round2(Number(order.netPreTaxSubtotal));
  }
  if (order.subtotal !== undefined && order.subtotal !== null) {
    return round2(Number(order.subtotal));
  }
  return round2(Number(order.grandTotal ?? order.total ?? 0));
}

function getOrderItems(order = {}) {
  if (Array.isArray(order?.lines) && order.lines.length > 0) return order.lines;
  if (Array.isArray(order?.items) && order.items.length > 0) return order.items;
  return [];
}

function getOrderTotalQty(order = {}) {
  const items = getOrderItems(order);
  if (items.length > 0) {
    const sum = items.reduce((acc, it) => {
      const q = Number(it?.qty ?? it?.quantity ?? it?.cartons ?? 0);
      return acc + (Number.isFinite(q) ? q : 0);
    }, 0);
    if (sum > 0) return round2(sum);
  }
  return round2(Number(order?.totalCartons ?? order?.totalQty ?? 0));
}

function computeSpecialProductsBonusRaw(order = {}, specialProducts = []) {
  const items = getOrderItems(order);
  const rules = Array.isArray(specialProducts) ? specialProducts : [];
  if (items.length === 0 || rules.length === 0) return 0;

  let bonusSum = 0;
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const itemId = String(it.itemId || it.productId || '').trim();
    const itemNameNorm = normalizeArabicText(
      it.productNameAr || it.nameAr || it.itemNameAr || it.productNameEn || it.name || it.itemName || it.description || ''
    );
    const qty = Number(it.qty ?? it.quantity ?? it.cartons ?? 0);
    const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
    const rawLineVal =
      it.lineTotal !== undefined && it.lineTotal !== null
        ? Number(it.lineTotal)
        : it.total !== undefined && it.total !== null
        ? Number(it.total)
        : qty * unitPrice;
    const lineVal = Number.isFinite(rawLineVal) ? rawLineVal : 0;
    if (lineVal <= 0) continue;

    const matched = rules.find((sp) => {
      if (sp.itemId && itemId && sp.itemId === itemId) return true;
      const matchNorm = normalizeArabicText(sp.nameMatch || '');
      if (!matchNorm || !itemNameNorm) return false;
      return itemNameNorm.includes(matchNorm) || matchNorm.includes(itemNameNorm);
    });

    if (matched && Number(matched.rate) > 0) {
      bonusSum += lineVal * Number(matched.rate);
    }
  }
  return round2(bonusSum);
}

export function computeOrderCommissionLine({
  order,
  clients = [],
  segments = [],
  employeesById = null,
  vehiclesById = null,
  config = DEFAULT_COMMISSIONS_CONFIG,
} = {}) {
  if (!order || typeof order !== 'object') return null;
  if (order.isDeleted || order.deleted === true) return null;

  const orderType = String(order.orderType || '').toLowerCase().trim();
  if (EXCLUDED_ORDER_TYPES.has(orderType)) return null;

  const status = String(order.fulfillmentStatus || order.status || '').toLowerCase().trim();
  const isSettledRetail = String(order.retailSettlementStatus || '').toLowerCase() === 'settled';
  if (status === 'cancelled' || status === 'canceled') return null;
  if (!QUALIFYING_FULFILLMENT_STATUSES.has(status) && !isSettledRetail) return null;

  const driverId = String(order.assignedDriverId || order.driverId || '').trim();
  const driverName = String(order.assignedDriverName || order.driverName || '').trim();
  const repId = String(order.assignedDeliveryRepId || order.deliveryRepId || '').trim();
  const repName = String(order.assignedDeliveryRepName || order.deliveryRepName || '').trim();
  const vehicleId = String(order.assignedVehicleId || order.vehicleId || '').trim();

  const hasDriver = Boolean(driverId || driverName);
  const hasRep = Boolean(repId || repName);
  if (!hasDriver && !hasRep) return null;

  const orderDate = resolveOrderCommissionDate(order);
  const cfg = resolveDeliveryConfigForDate(config, orderDate);
  const isRentalDriver =
    hasDriver &&
    isRentalDriverAssignment({
      driverId,
      driverName,
      vehicleId,
      employeesById,
      vehiclesById,
      config: cfg,
    });

  const isRetailRoute = isOrderRetailRoute(order, clients, segments);
  const client = (Array.isArray(clients) ? clients : []).find((c) => c?.id === order.clientId) || null;
  const region = resolveOrderRegion(order, client);
  const zoneClass = isRetailRoute ? resolveZoneClass(region, cfg.zones) : '';

  const eligibleCount = (hasDriver && !isRentalDriver ? 1 : 0) + (hasRep ? 1 : 0);
  const splitCount = Math.max(1, eligibleCount);

  const orderValue = getOrderValue(order);
  const totalQty = getOrderTotalQty(order);
  const specialProductsBonusRaw = isRetailRoute
    ? computeSpecialProductsBonusRaw(order, cfg.specialProducts)
    : 0;

  let driverWholesale = 0;
  let driverRetailQty = 0;
  let driverSpecialProducts = 0;
  let repWholesale = 0;
  const repRetail = 0; // Plug-in slot for Part 2 Sales Rep Target Scorecard

  if (!isRetailRoute) {
    if (!isRentalDriver && hasDriver && orderValue > 0) {
      driverWholesale = round2((orderValue * cfg.wholesaleRate) / splitCount);
    }
    if (hasRep && orderValue > 0) {
      repWholesale = round2((orderValue * cfg.wholesaleRate) / splitCount);
    }
  } else {
    if (!isRentalDriver && hasDriver && totalQty > 0) {
      const ratePerQty = zoneClass === 'B' ? cfg.retailZoneBRatePerQty : cfg.retailZoneARatePerQty;
      driverRetailQty = round2(totalQty * ratePerQty);
    }
    if (!isRentalDriver && hasDriver && specialProductsBonusRaw > 0) {
      driverSpecialProducts = round2(specialProductsBonusRaw / splitCount);
    }
  }

  const driverTotal = round2(driverWholesale + driverRetailQty + driverSpecialProducts);
  const repTotal = round2(repWholesale + repRetail);

  const driverEmp = driverId && employeesById ? employeesById.get(driverId) : null;
  const repEmp = repId && employeesById ? employeesById.get(repId) : null;

  return {
    orderId: String(order.id || ''),
    serial: String(order.serial || order.orderNumber || order.id || ''),
    date: orderDate,
    appliedPeriodId: cfg.periodId || '',
    appliedEffectiveFrom: cfg.effectiveFrom || '',
    clientId: String(order.clientId || ''),
    clientName: String(order.clientName || client?.nameAr || client?.name || ''),
    channel: isRetailRoute ? 'retail_route' : 'wholesale',
    isRetailRoute,
    region,
    zoneClass,
    vehicleId,
    driverId,
    driverName: driverName || String(driverEmp?.nameAr || driverEmp?.nameEn || ''),
    isRentalDriver,
    repId,
    repName: repName || String(repEmp?.nameAr || repEmp?.nameEn || ''),
    splitCount,
    orderValue,
    totalQty,
    specialProductsBonusRaw,
    driverWholesale,
    driverRetailQty,
    driverSpecialProducts,
    driverTotal,
    repWholesale,
    repRetail,
    repTotal,
    lineTotalCommission: round2(driverTotal + repTotal),
  };
}

export function computeMonthlyCommissions({
  monthKey,
  orders = [],
  clients = [],
  segments = [],
  finishedProducts = [],
  categories = [],
  employees = [],
  vehicles = [],
  config = DEFAULT_COMMISSIONS_CONFIG,
  workingDaysOverrides = {},
} = {}) {
  const cleanMonth = String(monthKey || '').trim().slice(0, 7);
  const cfg = normalizeCommissionsConfig(config);

  const employeesById = new Map();
  (Array.isArray(employees) ? employees : []).forEach((e) => {
    if (e?.id) employeesById.set(String(e.id), e);
  });

  const vehiclesById = new Map();
  (Array.isArray(vehicles) ? vehicles : []).forEach((v) => {
    if (v?.id) vehiclesById.set(String(v.id), v);
  });

  const monthOrders = [];
  const orderLines = [];
  for (const order of Array.isArray(orders) ? orders : []) {
    const dt = resolveOrderCommissionDate(order);
    if (cleanMonth && (!dt || !dt.startsWith(cleanMonth))) continue;
    monthOrders.push(order);
    const line = computeOrderCommissionLine({
      order,
      clients,
      segments,
      employeesById,
      vehiclesById,
      config: cfg,
    });
    if (line) orderLines.push(line);
  }

  orderLines.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const monthNumber = /^\d{4}-\d{2}$/.test(cleanMonth) ? Number(cleanMonth.slice(5, 7)) : cleanMonth;
  const description = `عمولات عن شهر ${monthNumber}`;
  const deliveryDescription = `عمولات توصيل عن شهر ${monthNumber}`;
  const salesDescription = `عمولات مبيعات عن شهر ${monthNumber}`;

  const summaryMap = new Map();
  const deliveryMap = new Map();
  const salesMap = new Map();

  const ensureRow = (map, id, name, desc) => {
    const cleanId = String(id || '').trim();
    const cleanName = String(name || '').trim();
    const key = cleanId || `name:${normalizeArabicText(cleanName)}`;
    if (!key || key === 'name:') return null;
    if (!map.has(key)) {
      const emp = cleanId ? employeesById.get(cleanId) : null;
      map.set(key, {
        key,
        employeeId: cleanId,
        employeeCode: String(emp?.employeeCode || cleanId || ''),
        nameAr: String(emp?.nameAr || cleanName || cleanId),
        nameEn: String(emp?.nameEn || cleanName || cleanId),
        isLinkedEmployee: Boolean(emp),
        description: desc,
        driverOrderCount: 0,
        repOrderCount: 0,
        driverWholesale: 0,
        driverRetailQty: 0,
        driverSpecialProducts: 0,
        repWholesale: 0,
        repRetail: 0,
        totalCommission: 0,
      });
    }
    return map.get(key);
  };

  let totalWholesaleOrders = 0;
  let totalRetailRouteOrders = 0;
  let totalDriverWholesale = 0;
  let totalDriverRetailQty = 0;
  let totalDriverSpecial = 0;
  let totalRepWholesale = 0;

  for (const line of orderLines) {
    if (line.isRetailRoute) totalRetailRouteOrders += 1;
    else totalWholesaleOrders += 1;

    if (!line.isRentalDriver && (line.driverId || line.driverName)) {
      const drvRow = ensureRow(summaryMap, line.driverId, line.driverName, description);
      if (drvRow) {
        drvRow.driverOrderCount += 1;
        drvRow.driverWholesale = round2(drvRow.driverWholesale + line.driverWholesale);
        drvRow.driverRetailQty = round2(drvRow.driverRetailQty + line.driverRetailQty);
        drvRow.driverSpecialProducts = round2(drvRow.driverSpecialProducts + line.driverSpecialProducts);
        drvRow.totalCommission = round2(
          drvRow.driverWholesale + drvRow.driverRetailQty + drvRow.driverSpecialProducts + drvRow.repWholesale + drvRow.repRetail
        );
      }
      const delDrvRow = ensureRow(deliveryMap, line.driverId, line.driverName, deliveryDescription);
      if (delDrvRow) {
        delDrvRow.driverOrderCount += 1;
        delDrvRow.driverWholesale = round2(delDrvRow.driverWholesale + line.driverWholesale);
        delDrvRow.driverRetailQty = round2(delDrvRow.driverRetailQty + line.driverRetailQty);
        delDrvRow.driverSpecialProducts = round2(delDrvRow.driverSpecialProducts + line.driverSpecialProducts);
        delDrvRow.totalCommission = round2(
          delDrvRow.driverWholesale + delDrvRow.driverRetailQty + delDrvRow.driverSpecialProducts + delDrvRow.repWholesale
        );
      }
      totalDriverWholesale = round2(totalDriverWholesale + line.driverWholesale);
      totalDriverRetailQty = round2(totalDriverRetailQty + line.driverRetailQty);
      totalDriverSpecial = round2(totalDriverSpecial + line.driverSpecialProducts);
    }

    if (line.repId || line.repName) {
      const repRow = ensureRow(summaryMap, line.repId, line.repName, description);
      if (repRow) {
        repRow.repOrderCount += 1;
        repRow.repWholesale = round2(repRow.repWholesale + line.repWholesale);
        repRow.repRetail = round2(repRow.repRetail + line.repRetail);
        repRow.totalCommission = round2(
          repRow.driverWholesale + repRow.driverRetailQty + repRow.driverSpecialProducts + repRow.repWholesale + repRow.repRetail
        );
      }
      // Delivery Rep wholesale commission belongs under Delivery Commission scope
      if (!line.isRetailRoute && line.repWholesale > 0) {
        const delRepRow = ensureRow(deliveryMap, line.repId, line.repName, deliveryDescription);
        if (delRepRow) {
          delRepRow.repOrderCount += 1;
          delRepRow.repWholesale = round2(delRepRow.repWholesale + line.repWholesale);
          delRepRow.totalCommission = round2(
            delRepRow.driverWholesale + delRepRow.driverRetailQty + delRepRow.driverSpecialProducts + delRepRow.repWholesale
          );
        }
      }
      totalRepWholesale = round2(totalRepWholesale + line.repWholesale);
    }
  }

  // Part 2: Sales Rep Target, Commission & Under-Achievement Penalty Scorecards
  // Uses independent `salesPeriods` policy effective for the month.
  const monthPolicyDate = /^\d{4}-\d{2}$/.test(cleanMonth) ? `${cleanMonth}-28` : '';
  const salesPolicy = resolveSalesConfigForDate(cfg, monthPolicyDate);

  const scorecardReps = new Map();
  for (const ord of monthOrders) {
    if (!ord || ord.isDeleted || ord.deleted === true) continue;
    const ordType = String(ord.orderType || '').toLowerCase().trim();
    if (EXCLUDED_ORDER_TYPES.has(ordType)) continue;
    const status = String(ord.fulfillmentStatus || ord.status || '').toLowerCase().trim();
    const isSettledRetail = String(ord.retailSettlementStatus || '').toLowerCase() === 'settled';
    if (status === 'cancelled' || status === 'canceled') continue;
    if (!QUALIFYING_FULFILLMENT_STATUSES.has(status) && !isSettledRetail) continue;

    const isRetail = isOrderRetailRoute(ord, clients, segments);
    const repId = isRetail
      ? String(ord.assignedDeliveryRepId || ord.deliveryRepId || '').trim()
      : String(ord.salesRepId || '').trim();
    const repName = isRetail
      ? String(ord.assignedDeliveryRepName || ord.deliveryRepName || '').trim()
      : String(ord.salesRep || '').trim();
    if (!repId && !repName) continue;

    const key = repId || `name:${normalizeArabicText(repName)}`;
    if (!scorecardReps.has(key)) {
      scorecardReps.set(key, { key, repId, repName });
    }
  }

  const overridesMap = workingDaysOverrides && typeof workingDaysOverrides === 'object' ? workingDaysOverrides : {};
  const repScorecards = [];
  let totalRepRetail = 0;

  for (const rep of scorecardReps.values()) {
    const sc = computeSalesRepScorecard({
      repId: rep.repId,
      repName: rep.repName,
      orders: monthOrders,
      clients,
      segments,
      finishedProducts,
      categories,
      zones: salesPolicy.zones,
      scorecardConfig: salesPolicy.repScorecard || DEFAULT_REP_SCORECARD_CONFIG,
      workingDaysOverride: overridesMap[rep.key] || overridesMap[rep.repId] || null,
    });
    if (sc.lines.length === 0 && sc.netTotal === 0) continue;
    repScorecards.push({
      ...sc,
      key: rep.key,
      appliedEffectiveFrom: salesPolicy.effectiveFrom || '',
    });

    const repRow = ensureRow(summaryMap, rep.repId, rep.repName, description);
    if (repRow) {
      repRow.repRetail = round2(repRow.repRetail + sc.netTotal);
      repRow.totalCommission = round2(
        repRow.driverWholesale + repRow.driverRetailQty + repRow.driverSpecialProducts + repRow.repWholesale + repRow.repRetail
      );
    }

    const salesRow = ensureRow(salesMap, rep.repId, rep.repName, salesDescription);
    if (salesRow) {
      salesRow.repRetail = round2(salesRow.repRetail + sc.netTotal);
      salesRow.grossTotal = round2((salesRow.grossTotal || 0) + sc.grossTotal);
      salesRow.penaltyTotal = round2((salesRow.penaltyTotal || 0) + sc.penaltyTotal);
      salesRow.totalCommission = round2(salesRow.repRetail);
    }
    totalRepRetail = round2(totalRepRetail + sc.netTotal);
  }

  const deliverySummaryRows = Array.from(deliveryMap.values()).sort(
    (a, b) => b.totalCommission - a.totalCommission
  );
  const salesSummaryRows = Array.from(salesMap.values()).sort(
    (a, b) => b.totalCommission - a.totalCommission
  );
  const summaryRows = Array.from(summaryMap.values()).sort(
    (a, b) => b.totalCommission - a.totalCommission
  );
  const deliveryTotal = round2(deliverySummaryRows.reduce((acc, r) => acc + r.totalCommission, 0));
  const salesTotal = round2(salesSummaryRows.reduce((acc, r) => acc + r.totalCommission, 0));
  const grandTotal = round2(summaryRows.reduce((acc, r) => acc + r.totalCommission, 0));

  return {
    monthKey: cleanMonth,
    appliedSalesEffectiveFrom: salesPolicy.effectiveFrom || '',
    orderLines,
    deliverySummaryRows,
    salesSummaryRows,
    summaryRows,
    repScorecards,
    totals: {
      qualifyingOrders: orderLines.length,
      wholesaleOrders: totalWholesaleOrders,
      retailRouteOrders: totalRetailRouteOrders,
      driverWholesale: totalDriverWholesale,
      driverRetailQty: totalDriverRetailQty,
      driverSpecialProducts: totalDriverSpecial,
      repWholesale: totalRepWholesale,
      repRetailTotal: totalRepRetail,
      wholesaleTotal: round2(totalDriverWholesale + totalRepWholesale),
      retailDriverTotal: round2(totalDriverRetailQty + totalDriverSpecial),
      deliveryTotal,
      salesTotal,
      grandTotal,
    },
  };
}
