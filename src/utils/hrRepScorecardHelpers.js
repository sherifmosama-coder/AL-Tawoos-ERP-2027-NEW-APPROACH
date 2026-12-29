/**
 * Pure Helpers for HR Module Phase 4 — Part 2: Sales Rep Target & Penalty Scorecard (`تارجت مندوب`)
 * -------------------------------------------------------------------------------------------------
 * Computes monthly Field/Retail Sales Rep commissions with:
 * - Expected vs. Actual Working-Days proration per Zone (A / B)
 * - 5 product buckets: WHITE T, WHITE O, other, tahini (with bulk tahini -50% value adjustment), Rice
 * - 4 client acquisition types: retail, new_wholesale, reactivated_wholesale, sirga
 * - Over-achievement rate boost (e.g. Rice >= 110% -> 4%)
 * - Under-achievement penalty tiers (per_shortfall_value, per_shortfall_qty, pct_of_achieved, fixed_egp)
 *
 * Pure ES module — zero Firebase / browser dependencies.
 */

import { isOrderRetailRoute } from './salesOrderUtils.js';

export const CLIENT_ACQUISITION_TYPES = [
  { id: 'retail', labelAr: 'تجزئة', labelEn: 'Retail' },
  { id: 'new_wholesale', labelAr: 'جملة جديد', labelEn: 'New Wholesale' },
  { id: 'reactivated_wholesale', labelAr: 'جملة متوقف', labelEn: 'Reactivated Wholesale' },
  { id: 'sirga', labelAr: 'سرجة / عطارة', labelEn: 'Sirga / Spice' },
];

export const CLIENT_ACQUISITION_TYPE_MAP = Object.fromEntries(
  CLIENT_ACQUISITION_TYPES.map((t) => [t.id, t])
);

export const PRODUCT_BUCKETS = ['WHITE T', 'WHITE O', 'other', 'tahini', 'Rice'];

export const DEFAULT_PRODUCT_BUCKET_RULES = {
  whiteOKeywords: ['اورجانو', 'أورجانو', 'organo'],
  whiteTKeywords: ['خل الطاووس', 'باندل 4 خل', 'جالون خل', 'جركن خل', 'white t'],
  tahiniKeywords: ['طحينة', 'طحينه', 'tahini'],
  tahiniHalfValueKeywords: ['باستلة كبير', 'باستله كبير', '17 كجم', '16.4'],
  riceKeywords: ['ارز', 'أرز', 'رز ', 'rice'],
};

export const DEFAULT_REP_TARGETS = [
  // Retail Zone A (active from 2026-04-01 defaults matching `تارجت مندوب`)
  { id: 'tgt_ret_a_oth_tah', zoneClass: 'A', clientType: 'retail', productGroups: ['other', 'tahini'], metric: 'VALUE', target: 4500 },
  { id: 'tgt_ret_a_wt', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], metric: 'QTY', target: 1560 },
  { id: 'tgt_ret_a_wo', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE O'], metric: 'QTY', target: 300 },
  { id: 'tgt_ret_a_rice', zoneClass: 'A', clientType: 'retail', productGroups: ['Rice'], metric: 'QTY', target: 22 },
  // New Wholesale Zone A
  { id: 'tgt_nw_a_wt_oth_tah', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], metric: 'QTY', target: 150 },
  { id: 'tgt_nw_a_wo', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE O'], metric: 'QTY', target: 50 },
  // Retail Zone B
  { id: 'tgt_ret_b_oth_tah', zoneClass: 'B', clientType: 'retail', productGroups: ['other', 'tahini'], metric: 'VALUE', target: 3500 },
  { id: 'tgt_ret_b_wt', zoneClass: 'B', clientType: 'retail', productGroups: ['WHITE T'], metric: 'QTY', target: 400 },
  { id: 'tgt_ret_b_wo', zoneClass: 'B', clientType: 'retail', productGroups: ['WHITE O'], metric: 'QTY', target: 350 },
  { id: 'tgt_ret_b_rice', zoneClass: 'B', clientType: 'retail', productGroups: ['Rice'], metric: 'QTY', target: 22 },
  // New Wholesale Zone B
  { id: 'tgt_nw_b_wt_oth_tah', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], metric: 'QTY', target: 50 },
  { id: 'tgt_nw_b_wo', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE O'], metric: 'QTY', target: 100 },
];

export const DEFAULT_REP_COMMISSION_RATES = [
  // Retail Zone A
  { id: 'cr_ret_a_oth_tah', zoneClass: 'A', clientType: 'retail', productGroups: ['other', 'tahini'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_a_wt', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_a_wo', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE O'], rate1: 0.015, rate2: 0.015, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_a_rice', zoneClass: 'A', clientType: 'retail', productGroups: ['Rice'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: 1.1, overAchieveRate: 0.04 },
  // Wholesale Acquisition Zone A
  { id: 'cr_nw_a_wt_oth_tah', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.04, rate2: 0.04, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_nw_a_wo', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE O'], rate1: 0.02, rate2: 0.02, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_rw_a_wt_oth_tah', zoneClass: 'A', clientType: 'reactivated_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_rw_a_wo', zoneClass: 'A', clientType: 'reactivated_wholesale', productGroups: ['WHITE O'], rate1: 0.0125, rate2: 0.0125, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_sg_a_wt_oth_tah', zoneClass: 'A', clientType: 'sirga', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.02, rate2: 0.02, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_sg_a_wo', zoneClass: 'A', clientType: 'sirga', productGroups: ['WHITE O'], rate1: 0.01, rate2: 0.01, overAchieveThreshold: null, overAchieveRate: null },
  // Retail Zone B
  { id: 'cr_ret_b_wt_oth', zoneClass: 'B', clientType: 'retail', productGroups: ['WHITE T', 'other'], rate1: 0.07, rate2: 0.07, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_b_wo', zoneClass: 'B', clientType: 'retail', productGroups: ['WHITE O'], rate1: 0.04, rate2: 0.04, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_b_tah', zoneClass: 'B', clientType: 'retail', productGroups: ['tahini'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_ret_b_rice', zoneClass: 'B', clientType: 'retail', productGroups: ['Rice'], rate1: 0.025, rate2: 0.025, overAchieveThreshold: 1.1, overAchieveRate: 0.04 },
  // Wholesale Acquisition Zone B
  { id: 'cr_nw_b_wt', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.10, rate2: 0.05, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_nw_b_wo', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE O'], rate1: 0.05, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_rw_b_wt', zoneClass: 'B', clientType: 'reactivated_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.10, rate2: 0.05, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_rw_b_wo', zoneClass: 'B', clientType: 'reactivated_wholesale', productGroups: ['WHITE O'], rate1: 0.05, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_sg_b_wt', zoneClass: 'B', clientType: 'sirga', productGroups: ['WHITE T', 'other', 'tahini'], rate1: 0.10, rate2: 0.05, overAchieveThreshold: null, overAchieveRate: null },
  { id: 'cr_sg_b_wo', zoneClass: 'B', clientType: 'sirga', productGroups: ['WHITE O'], rate1: 0.05, rate2: 0.025, overAchieveThreshold: null, overAchieveRate: null },
];

export const DEFAULT_REP_PENALTY_TIERS = [
  // Retail A - other, tahini
  { id: 'pt_ret_a_ot_1', zoneClass: 'A', clientType: 'retail', productGroups: ['other', 'tahini'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_value', value: 0.5 },
  // Retail A - WHITE T
  { id: 'pt_ret_a_wt_1', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], minPct: 0, maxPct: 0.49, mode: 'pct_of_achieved', value: 0.025 },
  { id: 'pt_ret_a_wt_2', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], minPct: 0.50, maxPct: 0.69, mode: 'pct_of_achieved', value: 0.015 },
  { id: 'pt_ret_a_wt_3', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], minPct: 0.70, maxPct: 0.79, mode: 'pct_of_achieved', value: 0.01 },
  { id: 'pt_ret_a_wt_4', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE T'], minPct: 0.80, maxPct: 0.89, mode: 'pct_of_achieved', value: 0.005 },
  // Retail A - WHITE O
  { id: 'pt_ret_a_wo_1', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE O'], minPct: 0, maxPct: 0.69, mode: 'pct_of_achieved', value: 0.015 },
  { id: 'pt_ret_a_wo_2', zoneClass: 'A', clientType: 'retail', productGroups: ['WHITE O'], minPct: 0.70, maxPct: 0.89, mode: 'pct_of_achieved', value: 0.01 },
  // Retail B - other, tahini
  { id: 'pt_ret_b_ot_1', zoneClass: 'B', clientType: 'retail', productGroups: ['other', 'tahini'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_value', value: 0.5 },
  // New Wholesale A
  { id: 'pt_nw_a_wt_1', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_qty', value: 5 },
  { id: 'pt_nw_a_wo_1', zoneClass: 'A', clientType: 'new_wholesale', productGroups: ['WHITE O'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_qty', value: 10 },
  // New Wholesale B
  { id: 'pt_nw_b_wt_1', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE T', 'other', 'tahini'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_qty', value: 10 },
  { id: 'pt_nw_b_wo_1', zoneClass: 'B', clientType: 'new_wholesale', productGroups: ['WHITE O'], minPct: 0, maxPct: 0.70, mode: 'per_shortfall_qty', value: 3 },
  // Rice A & B
  { id: 'pt_rice_a_1', zoneClass: 'A', clientType: 'retail', productGroups: ['Rice'], minPct: 0, maxPct: 0.49, mode: 'fixed_egp', value: 1000 },
  { id: 'pt_rice_a_2', zoneClass: 'A', clientType: 'retail', productGroups: ['Rice'], minPct: 0.50, maxPct: 0.79, mode: 'fixed_egp', value: 750 },
  { id: 'pt_rice_a_3', zoneClass: 'A', clientType: 'retail', productGroups: ['Rice'], minPct: 0.80, maxPct: 0.99, mode: 'fixed_egp', value: 500 },
  { id: 'pt_rice_b_1', zoneClass: 'B', clientType: 'retail', productGroups: ['Rice'], minPct: 0, maxPct: 0.49, mode: 'fixed_egp', value: 1000 },
  { id: 'pt_rice_b_2', zoneClass: 'B', clientType: 'retail', productGroups: ['Rice'], minPct: 0.50, maxPct: 0.79, mode: 'fixed_egp', value: 750 },
  { id: 'pt_rice_b_3', zoneClass: 'B', clientType: 'retail', productGroups: ['Rice'], minPct: 0.80, maxPct: 0.99, mode: 'fixed_egp', value: 500 },
];

export const DEFAULT_REP_SCORECARD_CONFIG = {
  expectedWorkingDays: 25,
  repTargets: DEFAULT_REP_TARGETS,
  repCommissionRates: DEFAULT_REP_COMMISSION_RATES,
  repPenaltyTiers: DEFAULT_REP_PENALTY_TIERS,
};

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normText(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function normProductGroups(rawGroups) {
  const arr = Array.isArray(rawGroups)
    ? rawGroups
    : String(rawGroups || '')
        .split(',')
        .map((s) => s.trim());
  const out = arr
    .map((g) => String(g || '').trim())
    .filter((g) => PRODUCT_BUCKETS.includes(g));
  return Array.from(new Set(out));
}

function normClientType(raw) {
  const s = String(raw || '').trim();
  if (CLIENT_ACQUISITION_TYPE_MAP[s]) return s;
  if (s === 'تجزئة') return 'retail';
  if (s === 'جملة جديد') return 'new_wholesale';
  if (s === 'جملة متوقف') return 'reactivated_wholesale';
  if (s === 'سرجة / عطارة' || s === 'سرجة') return 'sirga';
  return 'retail';
}

export function normalizeRepScorecardConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const expected = Number(src.expectedWorkingDays);
  const expectedWorkingDays = Number.isFinite(expected) && expected > 0 ? Math.round(expected) : 25;

  const repTargets =
    Array.isArray(src.repTargets) && src.repTargets.length > 0
      ? src.repTargets
          .map((t, idx) => {
            if (!t || typeof t !== 'object') return null;
            const productGroups = normProductGroups(t.productGroups);
            if (productGroups.length === 0) return null;
            const targetVal = Number(t.target);
            return {
              id: String(t.id || `tgt_${idx + 1}`).trim(),
              zoneClass: String(t.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
              clientType: normClientType(t.clientType),
              productGroups,
              metric: String(t.metric || 'QTY').toUpperCase() === 'VALUE' ? 'VALUE' : 'QTY',
              target: Number.isFinite(targetVal) && targetVal >= 0 ? targetVal : 0,
            };
          })
          .filter(Boolean)
      : DEFAULT_REP_TARGETS.map((t) => ({ ...t, productGroups: [...t.productGroups] }));

  const repCommissionRates =
    Array.isArray(src.repCommissionRates) && src.repCommissionRates.length > 0
      ? src.repCommissionRates
          .map((r, idx) => {
            if (!r || typeof r !== 'object') return null;
            const productGroups = normProductGroups(r.productGroups);
            if (productGroups.length === 0) return null;
            const r1 = Number(r.rate1);
            const r2 = r.rate2 !== undefined && r.rate2 !== null && r.rate2 !== '' ? Number(r.rate2) : r1;
            const ovT = r.overAchieveThreshold !== undefined && r.overAchieveThreshold !== null && r.overAchieveThreshold !== '' ? Number(r.overAchieveThreshold) : null;
            const ovR = r.overAchieveRate !== undefined && r.overAchieveRate !== null && r.overAchieveRate !== '' ? Number(r.overAchieveRate) : null;
            return {
              id: String(r.id || `cr_${idx + 1}`).trim(),
              zoneClass: String(r.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
              clientType: normClientType(r.clientType),
              productGroups,
              rate1: Number.isFinite(r1) && r1 >= 0 ? r1 : 0,
              rate2: Number.isFinite(r2) && r2 >= 0 ? r2 : 0,
              overAchieveThreshold: Number.isFinite(ovT) && ovT > 0 ? ovT : null,
              overAchieveRate: Number.isFinite(ovR) && ovR >= 0 ? ovR : null,
            };
          })
          .filter(Boolean)
      : DEFAULT_REP_COMMISSION_RATES.map((r) => ({ ...r, productGroups: [...r.productGroups] }));

  const VALID_MODES = new Set(['per_shortfall_value', 'per_shortfall_qty', 'pct_of_achieved', 'fixed_egp']);
  const repPenaltyTiers =
    Array.isArray(src.repPenaltyTiers) && src.repPenaltyTiers.length > 0
      ? src.repPenaltyTiers
          .map((p, idx) => {
            if (!p || typeof p !== 'object') return null;
            const productGroups = normProductGroups(p.productGroups);
            if (productGroups.length === 0) return null;
            const minPct = Number(p.minPct);
            const maxPct = Number(p.maxPct);
            const val = Number(p.value);
            return {
              id: String(p.id || `pt_${idx + 1}`).trim(),
              zoneClass: String(p.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A',
              clientType: normClientType(p.clientType),
              productGroups,
              minPct: Number.isFinite(minPct) && minPct >= 0 ? minPct : 0,
              maxPct: Number.isFinite(maxPct) && maxPct >= 0 ? maxPct : 1,
              mode: VALID_MODES.has(p.mode) ? p.mode : 'pct_of_achieved',
              value: Number.isFinite(val) && val >= 0 ? val : 0,
            };
          })
          .filter(Boolean)
      : DEFAULT_REP_PENALTY_TIERS.map((p) => ({ ...p, productGroups: [...p.productGroups] }));

  return {
    expectedWorkingDays,
    repTargets,
    repCommissionRates,
    repPenaltyTiers,
  };
}

export function classifyItemProductBucket(item = {}) {
  const explicit = String(item?.commissionBucket || '').trim();
  const nameNorm = normText(
    [item?.nameAr, item?.itemNameAr, item?.nameEn, item?.name, item?.itemName, item?.description]
      .filter(Boolean)
      .join(' ')
  );

  const isHalfValueTahini = DEFAULT_PRODUCT_BUCKET_RULES.tahiniHalfValueKeywords.some((kw) =>
    nameNorm.includes(normText(kw))
  );

  if (PRODUCT_BUCKETS.includes(explicit)) {
    return { bucket: explicit, isHalfValueTahini: explicit === 'tahini' && isHalfValueTahini };
  }

  if (DEFAULT_PRODUCT_BUCKET_RULES.riceKeywords.some((kw) => nameNorm.includes(normText(kw)))) {
    return { bucket: 'Rice', isHalfValueTahini: false };
  }
  if (DEFAULT_PRODUCT_BUCKET_RULES.tahiniKeywords.some((kw) => nameNorm.includes(normText(kw)))) {
    return { bucket: 'tahini', isHalfValueTahini };
  }
  if (DEFAULT_PRODUCT_BUCKET_RULES.whiteOKeywords.some((kw) => nameNorm.includes(normText(kw)))) {
    return { bucket: 'WHITE O', isHalfValueTahini: false };
  }
  if (DEFAULT_PRODUCT_BUCKET_RULES.whiteTKeywords.some((kw) => nameNorm.includes(normText(kw)))) {
    return { bucket: 'WHITE T', isHalfValueTahini: false };
  }
  return { bucket: 'other', isHalfValueTahini: false };
}

export function resolveOrderClientAcquisitionType(order = {}, client = null, isRetailRoute = false) {
  if (isRetailRoute) return 'retail';
  const raw = String(order?.commissionClientType || client?.commissionClientType || '').trim();
  if (['new_wholesale', 'reactivated_wholesale', 'sirga'].includes(raw)) return raw;
  return null;
}

function getRateForBucket({ rates = [], clientType, zoneClass, bucket }) {
  return (
    rates.find(
      (r) =>
        r.clientType === clientType &&
        r.zoneClass === zoneClass &&
        r.productGroups.includes(bucket)
    ) || null
  );
}

function computeCommissionForGroup({
  clientType,
  zoneClass,
  productGroups,
  bucketStats,
  rates,
  achievementPct,
}) {
  let gross = 0;
  for (const bucket of productGroups) {
    const key = `${clientType}::${zoneClass}::${bucket}`;
    const st = bucketStats.get(key);
    if (!st) continue;
    const rule = getRateForBucket({ rates, clientType, zoneClass, bucket });
    if (!rule) continue;

    if (
      rule.overAchieveThreshold !== null &&
      rule.overAchieveRate !== null &&
      achievementPct >= rule.overAchieveThreshold
    ) {
      gross += (st.value1 + st.value2) * rule.overAchieveRate;
    } else {
      gross += st.value1 * rule.rate1 + st.value2 * rule.rate2;
    }
  }
  return round2(gross);
}

function computePenaltyForGroup({
  tiers,
  clientType,
  zoneClass,
  productGroups,
  proratedTarget,
  achievedQty,
  achievedValue,
  achievementPct,
}) {
  if (!(proratedTarget > 0)) return { penalty: 0, matchedTier: null };

  const targetGroupsKey = [...productGroups].sort().join('|');
  const matching = (tiers || []).filter((t) => {
    if (t.clientType !== clientType || t.zoneClass !== zoneClass) return false;
    const tgKey = [...t.productGroups].sort().join('|');
    if (tgKey !== targetGroupsKey) return false;
    return achievementPct >= t.minPct - 0.0001 && achievementPct <= t.maxPct + 0.0099;
  });

  if (matching.length === 0) return { penalty: 0, matchedTier: null };
  const tier = matching[0];
  let penalty = 0;

  switch (tier.mode) {
    case 'per_shortfall_value':
      penalty = Math.max(0, proratedTarget - achievedValue) * tier.value;
      break;
    case 'per_shortfall_qty':
      penalty = Math.max(0, proratedTarget - achievedQty) * tier.value;
      break;
    case 'pct_of_achieved':
      penalty = achievedValue * tier.value;
      break;
    case 'fixed_egp':
      penalty = tier.value;
      break;
    default:
      penalty = 0;
  }

  return { penalty: round2(Math.max(0, penalty)), matchedTier: tier };
}

function resolveZoneClassLocal(regionName = '', zones = []) {
  const needle = normText(regionName);
  if (!needle) return 'A';
  for (const z of Array.isArray(zones) ? zones : []) {
    const zNorm = normText(z?.name || '');
    if (!zNorm) continue;
    if (zNorm === needle || needle.includes(zNorm) || zNorm.includes(needle)) {
      return String(z.zoneClass || 'A').toUpperCase() === 'B' ? 'B' : 'A';
    }
  }
  return 'A';
}

export function computeSalesRepScorecard({
  repId = '',
  repName = '',
  orders = [],
  clients = [],
  segments = [],
  zones = [],
  scorecardConfig = DEFAULT_REP_SCORECARD_CONFIG,
  workingDaysOverride = null,
} = {}) {
  const cfg = normalizeRepScorecardConfig(scorecardConfig);
  const cleanRepId = String(repId || '').trim();
  const normRepName = normText(repName);

  const clientById = new Map();
  (Array.isArray(clients) ? clients : []).forEach((c) => {
    if (c?.id) clientById.set(String(c.id), c);
  });

  // Collect qualifying orders assigned to this rep
  const retailDatesA = new Set();
  const retailDatesB = new Set();
  // key: `${clientType}::${zoneClass}::${bucket}` -> { qty, rawValue, adjustedValue, value1, value2 }
  const bucketStats = new Map();
  const activeCommissionOnlyKeys = new Map();

  for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || order.isDeleted || order.deleted === true) continue;
    const status = String(order.fulfillmentStatus || order.status || '').toLowerCase().trim();
    const isSettledRetail = String(order.retailSettlementStatus || '').toLowerCase() === 'settled';
    if (status === 'cancelled' || status === 'canceled') continue;
    if (!['delivered', 'paid', 'settled', 'completed'].includes(status) && !isSettledRetail) continue;

    const ordRepId = String(order.assignedDeliveryRepId || order.deliveryRepId || '').trim();
    const ordRepNameNorm = normText(order.assignedDeliveryRepName || order.deliveryRepName || '');
    const repMatches =
      (cleanRepId && ordRepId === cleanRepId) ||
      (!cleanRepId && normRepName && ordRepNameNorm === normRepName) ||
      (cleanRepId && !ordRepId && normRepName && ordRepNameNorm === normRepName);
    if (!repMatches) continue;

    const client = clientById.get(String(order.clientId || '')) || null;
    const isRetail = isOrderRetailRoute(order, clients, segments);
    const clientType = resolveOrderClientAcquisitionType(order, client, isRetail);
    if (!clientType) continue;

    const region = String(order.region || client?.region || '').trim();
    const zoneClass = resolveZoneClassLocal(region, zones);
    const ordDate = String(order.invoiceDate || order.deliveryDate || order.loadingDate || order.orderDate || '').slice(0, 10);

    if (clientType === 'retail' && ordDate) {
      if (zoneClass === 'B') retailDatesB.add(ordDate);
      else retailDatesA.add(ordDate);
    }

    const seq = Number(order.repOrderSequence || 1) === 2 ? 2 : 1;
    const items = Array.isArray(order.items) ? order.items : [];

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

      const { bucket, isHalfValueTahini } = classifyItemProductBucket(it);
      // Bulk tahini pail carries a 0.5x value weighting in `تارجت مندوب`
      const effectiveVal = isHalfValueTahini ? lineVal * 0.5 : lineVal;
      const key = `${clientType}::${zoneClass}::${bucket}`;
      if (!bucketStats.has(key)) {
        bucketStats.set(key, { qty: 0, value: 0, value1: 0, value2: 0 });
      }
      const st = bucketStats.get(key);
      st.qty = round2(st.qty + (Number.isFinite(qty) ? qty : 0));
      st.value = round2(st.value + effectiveVal);
      if (seq === 2) st.value2 = round2(st.value2 + effectiveVal);
      else st.value1 = round2(st.value1 + effectiveVal);

      if (clientType === 'reactivated_wholesale' || clientType === 'sirga') {
        activeCommissionOnlyKeys.set(`${clientType}::${zoneClass}`, { clientType, zoneClass });
      }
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

  for (const tgt of cfg.repTargets) {
    const factor = tgt.zoneClass === 'B' ? factorB : factorA;
    const proratedTarget = Math.round(tgt.target * factor);

    let achievedQty = 0;
    let achievedValue = 0;
    for (const bucket of tgt.productGroups) {
      const st = bucketStats.get(`${tgt.clientType}::${tgt.zoneClass}::${bucket}`);
      if (!st) continue;
      achievedQty = round2(achievedQty + st.qty);
      achievedValue = round2(achievedValue + st.value);
    }

    if (proratedTarget <= 0 && achievedQty <= 0 && achievedValue <= 0) continue;

    const achievedMetric = tgt.metric === 'VALUE' ? achievedValue : achievedQty;
    const achievementPct = proratedTarget > 0 ? achievedMetric / proratedTarget : 1;

    const grossCommission = computeCommissionForGroup({
      clientType: tgt.clientType,
      zoneClass: tgt.zoneClass,
      productGroups: tgt.productGroups,
      bucketStats,
      rates: cfg.repCommissionRates,
      achievementPct,
    });

    const { penalty, matchedTier } = computePenaltyForGroup({
      tiers: cfg.repPenaltyTiers,
      clientType: tgt.clientType,
      zoneClass: tgt.zoneClass,
      productGroups: tgt.productGroups,
      proratedTarget,
      achievedQty,
      achievedValue,
      achievementPct,
    });

    const netCommission = round2(grossCommission - penalty);
    grossTotal = round2(grossTotal + grossCommission);
    penaltyTotal = round2(penaltyTotal + penalty);

    lines.push({
      id: tgt.id,
      clientType: tgt.clientType,
      zoneClass: tgt.zoneClass,
      productGroups: tgt.productGroups,
      metric: tgt.metric,
      baseTarget: tgt.target,
      proratedTarget,
      achievedQty,
      achievedValue,
      achievedMetric,
      achievementPct: round2(achievementPct * 10000) / 100, // e.g. 30.17 (%)
      grossCommission,
      penalty,
      penaltyTierId: matchedTier?.id || '',
      penaltyMode: matchedTier?.mode || '',
      netCommission,
      isTargetAchieved: penalty <= 0,
    });
  }

  // Standalone commission-only acquisition buckets (reactivated_wholesale, sirga)
  for (const { clientType, zoneClass } of activeCommissionOnlyKeys.values()) {
    const groups = PRODUCT_BUCKETS;
    let achievedQty = 0;
    let achievedValue = 0;
    for (const bucket of groups) {
      const st = bucketStats.get(`${clientType}::${zoneClass}::${bucket}`);
      if (!st) continue;
      achievedQty = round2(achievedQty + st.qty);
      achievedValue = round2(achievedValue + st.value);
    }
    if (achievedQty <= 0 && achievedValue <= 0) continue;

    const grossCommission = computeCommissionForGroup({
      clientType,
      zoneClass,
      productGroups: groups,
      bucketStats,
      rates: cfg.repCommissionRates,
      achievementPct: 1,
    });
    if (grossCommission <= 0) continue;

    grossTotal = round2(grossTotal + grossCommission);
    lines.push({
      id: `acq_${clientType}_${zoneClass}`,
      clientType,
      zoneClass,
      productGroups: groups,
      metric: 'VALUE',
      baseTarget: 0,
      proratedTarget: 0,
      achievedQty,
      achievedValue,
      achievedMetric: achievedValue,
      achievementPct: 100,
      grossCommission,
      penalty: 0,
      penaltyTierId: '',
      penaltyMode: '',
      netCommission: grossCommission,
      isTargetAchieved: true,
    });
  }

  const netTotal = round2(grossTotal - penaltyTotal);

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
    grossTotal,
    penaltyTotal,
    netTotal,
  };
}
