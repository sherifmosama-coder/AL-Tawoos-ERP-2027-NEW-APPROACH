/**
 * Client Contracts, On-Invoice Discounts & Off-Invoice Deductions Engine
 * Pure JavaScript helpers (zero React / Firebase dependencies).
 */

export const CONTRACT_BRAND_LINES = [
  { id: 'tawoos', labelAr: 'منتجات الطاووس', labelEn: 'Tawoos Brand', shortCode: 'T' },
  { id: 'private_label', labelAr: 'برايفت لابل', labelEn: 'Private Label', shortCode: 'PL' },
  { id: 'both', labelAr: 'كلاهما (الطاووس + برايفت)', labelEn: 'Both (Tawoos + PL)', shortCode: 'ALL' },
];

export const DUE_DATE_ANCHORS = [
  { id: 'invoice_date', labelAr: 'من تاريخ الفاتورة', labelEn: 'From Invoice Date' },
  { id: 'end_of_supply_month', labelAr: 'من نهاية شهر التوريد', labelEn: 'From End of Supply Month' },
  { id: 'as_sold', labelAr: 'حسب البيع (تصريف)', labelEn: 'As Sold (Consignment)' },
];

export const DEDUCTION_TAX_MODES = [
  { id: 'pre_vat', labelAr: 'صافي بدون ضرائب (Pre-VAT)', labelEn: 'Pre-VAT (No Tax)', vatRate: 0, whtRate: 0 },
  { id: 'vat_14', labelAr: 'خاضع لضريبة 14% فقط (+14%)', labelEn: '+14% VAT Only', vatRate: 14, whtRate: 0 },
  { id: 'vat_14_wht_1', labelAr: 'ضريبة 14% وخصم 1% (+14% / -1%)', labelEn: '+14% VAT & -1% WHT', vatRate: 14, whtRate: 1 },
  { id: 'custom', labelAr: 'نسب ضريبية مخصصة', labelEn: 'Custom Tax Rates', vatRate: 0, whtRate: 0 },
];

export const ETA_INVOICE_STATUSES = [
  { id: 'not_applicable', labelAr: 'غير مطلوب (غير خاضع)', labelEn: 'Not Applicable', color: 'slate' },
  { id: 'pending', labelAr: 'في انتظار فاتورة العميل (ETA)', labelEn: 'Pending Client ETA Invoice', color: 'amber' },
  { id: 'received', labelAr: 'تم استلام الفاتورة', labelEn: 'Received', color: 'sky' },
  { id: 'verified', labelAr: 'مطابقة ومعتمدة على المنظومة', labelEn: 'Verified on ETA Portal', color: 'emerald' },
  { id: 'discrepancy', labelAr: 'يوجد فرق / اختلاف', labelEn: 'Amount / Data Discrepancy', color: 'rose' },
];

export const RULE_ENFORCEMENTS = [
  { id: 'strict', labelAr: 'إلزامي (Strict)', labelEn: 'Strict (Must Apply)' },
  { id: 'optional', labelAr: 'اختياري / ترويجي (Optional)', labelEn: 'Optional (When Needed)' },
];

export const RULE_FREQUENCIES = [
  { id: 'monthly', labelAr: 'شهري', labelEn: 'Monthly', shortCode: 'M' },
  { id: 'quarterly', labelAr: 'ربع سنوي', labelEn: 'Quarterly', shortCode: 'Q' },
  { id: 'annual', labelAr: 'سنوي', labelEn: 'Annual', shortCode: 'A' },
  { id: 'one_time', labelAr: 'مرة واحدة / حدث محدد', labelEn: 'One-Time / Event', shortCode: '1X' },
];

export const RULE_VALUE_TYPES = [
  { id: 'fixed', labelAr: 'مبلغ ثابت (EGP بدون ضريبة)', labelEn: 'Fixed EGP (Excl. VAT)' },
  { id: 'percent', labelAr: 'نسبة % من المبيعات (بدون ضريبة)', labelEn: '% of Pre-VAT Sales' },
  { id: 'tiered_percent', labelAr: 'شرائح مستهدف مبيعات (%)', labelEn: 'Volume Target Slabs (%)' },
];

export const RULE_TIER_MODES = [
  { id: 'retroactive', labelAr: 'بأثر رجعي على كامل المبيعات (Retroactive)', labelEn: 'Retroactive (Whole Volume)' },
  { id: 'marginal', labelAr: 'شرائح تصاعدية لكل شريحة (Marginal)', labelEn: 'Marginal (Progressive Brackets)' },
];

export const RULE_BRANCH_SCOPES = [
  { id: 'all', labelAr: 'كل الفروع', labelEn: 'All Branches' },
  { id: 'central_warehouses', labelAr: 'المخازن المركزية فقط (Central Warehouses)', labelEn: 'Central Warehouses Only' },
];

export const RULE_PRODUCT_SCOPES = [
  { id: 'all', labelAr: 'كل منتجات نطاق العقد', labelEn: 'All Contract Brand Products' },
  { id: 'categories', labelAr: 'تصنيفات منتجات محددة', labelEn: 'Specific Categories' },
  { id: 'products', labelAr: 'أصناف محددة', labelEn: 'Specific Products' },
];

// Legacy slot metadata kept for migrating older object-shaped `contract.rules`
export const CONTRACT_RULE_DEFINITIONS = [
  {
    key: 'M$',
    code: 'M$',
    periodType: 'monthly',
    frequency: 'monthly',
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم شهري ثابت (M$)',
    labelEn: 'Monthly Fixed (M$)',
    shortAr: 'شهري ثابت',
    shortEn: 'Monthly Fixed',
  },
  {
    key: 'M%',
    code: 'M%',
    periodType: 'monthly',
    frequency: 'monthly',
    valueType: 'percent',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم شهري % من المبيعات (M%)',
    labelEn: 'Monthly % of Sales (M%)',
    shortAr: 'شهري %',
    shortEn: 'Monthly %',
  },
  {
    key: 'M%-CS',
    code: 'M%-CS',
    periodType: 'monthly',
    frequency: 'monthly',
    valueType: 'percent',
    isPercent: true,
    isCentralSupply: true,
    labelAr: 'خصم شهري % توريد مركزي (M%-CS)',
    labelEn: 'Monthly % Central Supply (M%-CS)',
    shortAr: 'توريد مركزي %',
    shortEn: 'Central Supply %',
  },
  {
    key: 'Q1$',
    code: 'Q1$',
    periodType: 'quarterly',
    frequency: 'quarterly',
    quarter: 1,
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الأول (Q1$)',
    labelEn: 'Q1 Fixed (Q1$)',
    shortAr: 'Q1 ثابت',
    shortEn: 'Q1 Fixed',
  },
  {
    key: 'Q2$',
    code: 'Q2$',
    periodType: 'quarterly',
    frequency: 'quarterly',
    quarter: 2,
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الثاني (Q2$)',
    labelEn: 'Q2 Fixed (Q2$)',
    shortAr: 'Q2 ثابت',
    shortEn: 'Q2 Fixed',
  },
  {
    key: 'Q3$',
    code: 'Q3$',
    periodType: 'quarterly',
    frequency: 'quarterly',
    quarter: 3,
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الثالث (Q3$)',
    labelEn: 'Q3 Fixed (Q3$)',
    shortAr: 'Q3 ثابت',
    shortEn: 'Q3 Fixed',
  },
  {
    key: 'Q4$',
    code: 'Q4$',
    periodType: 'quarterly',
    frequency: 'quarterly',
    quarter: 4,
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الرابع (Q4$)',
    labelEn: 'Q4 Fixed (Q4$)',
    shortAr: 'Q4 ثابت',
    shortEn: 'Q4 Fixed',
  },
  {
    key: 'Q%',
    code: 'Q%',
    periodType: 'quarterly',
    frequency: 'quarterly',
    valueType: 'percent',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم ربع سنوي % (Q%)',
    labelEn: 'Quarterly % of Sales (Q%)',
    shortAr: 'ربع سنوي %',
    shortEn: 'Quarterly %',
  },
  {
    key: 'A$',
    code: 'A$',
    periodType: 'annual',
    frequency: 'annual',
    valueType: 'fixed',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم سنوي ثابت (A$)',
    labelEn: 'Annual Fixed (A$)',
    shortAr: 'سنوي ثابت',
    shortEn: 'Annual Fixed',
  },
  {
    key: 'A%',
    code: 'A%',
    periodType: 'annual',
    frequency: 'annual',
    valueType: 'percent',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم سنوي % من المبيعات (A%)',
    labelEn: 'Annual % of Sales (A%)',
    shortAr: 'سنوي %',
    shortEn: 'Annual %',
  },
];

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function normalizeDateStr(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
}

export function shiftDateByDays(dateStr, deltaDays = 0) {
  const norm = normalizeDateStr(dateStr);
  if (!norm) return '';
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(deltaDays || 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Strips `undefined` values recursively so Firestore `setDoc` never rejects payloads.
 */
export function sanitizeFirestorePayload(obj) {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeFirestorePayload(item));
  }
  const cleaned = {};
  Object.entries(obj).forEach(([k, v]) => {
    if (v !== undefined) {
      cleaned[k] = sanitizeFirestorePayload(v);
    }
  });
  return cleaned;
}

export function sanitizeVoucherDocId(voucherCode) {
  const clean = String(voucherCode || 'VOUCHER')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `DED-${clean || Date.now()}`;
}

function sanitizeCodeToken(val, fallback = 'RULE') {
  const clean = String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .toUpperCase();
  return clean || fallback;
}

/**
 * Normalizes `contract.rules` (either new dynamic array OR legacy object map)
 * into a clean array of rule objects.
 */
export function normalizeContractRules(rawRules) {
  if (Array.isArray(rawRules)) {
    return rawRules
      .filter((r) => r && typeof r === 'object')
      .map((r, idx) => ({
        id: String(r.id || `rule_${idx + 1}`),
        shortRef: String(r.shortRef || r.code || `R-${idx + 1}`).trim(),
        description: String(r.description || '').trim(),
        enforcement: r.enforcement === 'optional' ? 'optional' : 'strict',
        frequency: ['monthly', 'quarterly', 'annual', 'one_time'].includes(r.frequency)
          ? r.frequency
          : 'monthly',
        quarter: r.frequency === 'quarterly' && r.quarter ? Number(r.quarter) : null,
        valueType: ['fixed', 'percent', 'tiered_percent'].includes(r.valueType)
          ? r.valueType
          : 'percent',
        value: Number(r.value ?? 0) || 0,
        tierMode: r.tierMode === 'marginal' ? 'marginal' : 'retroactive',
        tiers: Array.isArray(r.tiers)
          ? r.tiers
              .map((t) => ({
                minSalesPreVat: Math.max(0, Number(t?.minSalesPreVat ?? 0) || 0),
                ratePct: Math.max(0, Number(t?.ratePct ?? 0) || 0),
              }))
              .sort((a, b) => a.minSalesPreVat - b.minSalesPreVat)
          : [],
        branchScope: r.branchScope === 'central_warehouses' ? 'central_warehouses' : 'all',
        productScope: ['all', 'categories', 'products'].includes(r.productScope)
          ? r.productScope
          : 'all',
        categoryIds: Array.isArray(r.categoryIds) ? r.categoryIds.filter(Boolean).map(String) : [],
        productIds: Array.isArray(r.productIds) ? r.productIds.filter(Boolean).map(String) : [],
      }));
  }

  if (rawRules && typeof rawRules === 'object') {
    const out = [];
    CONTRACT_RULE_DEFINITIONS.forEach((def) => {
      const legacy = rawRules[def.key];
      if (!legacy) return;
      const val = Number(legacy.value ?? 0);
      if (!(val > 0)) return;
      out.push({
        id: `legacy_${def.key.replace(/[^a-zA-Z0-9]/g, '_')}`,
        shortRef: def.code,
        description: def.labelAr,
        enforcement: 'strict',
        frequency: def.frequency,
        quarter: def.quarter || null,
        valueType: def.valueType,
        value: val,
        tierMode: 'retroactive',
        tiers: [],
        branchScope: def.isCentralSupply ? 'central_warehouses' : 'all',
        productScope: 'all',
        categoryIds: [],
        productIds: [],
      });
    });
    return out;
  }

  return [];
}

/**
 * Computes auto-derived contract lifecycle status from dates & manual status flags.
 * Manual 'draft' and 'terminated'/'cancelled' always win; otherwise derived from startDate..endDate.
 */
export function computeContractLifecycleStatus(contract, todayStr = normalizeDateStr(new Date())) {
  if (!contract) return 'draft';
  const raw = String(contract.status || '').toLowerCase();
  if (raw === 'draft') return 'draft';
  if (raw === 'terminated' || raw === 'cancelled') return 'terminated';

  const start = normalizeDateStr(contract.startDate);
  const end = normalizeDateStr(contract.endDate);
  if (start && todayStr < start) return 'scheduled';
  if (end && todayStr > end) return 'expired';
  return 'active';
}

export function brandsCollide(brandA = 'tawoos', brandB = 'tawoos') {
  const a = brandA || 'tawoos';
  const b = brandB || 'tawoos';
  return a === b || a === 'both' || b === 'both';
}

export function dateRangesOverlap(startA, endA, startB, endB) {
  const sA = normalizeDateStr(startA) || '0000-01-01';
  const eA = normalizeDateStr(endA) || '9999-12-31';
  const sB = normalizeDateStr(startB) || '0000-01-01';
  const eB = normalizeDateStr(endB) || '9999-12-31';
  return sA <= eB && sB <= eA;
}

/**
 * Finds any overlapping non-draft, non-terminated contract for the same client & colliding brand line.
 */
export function findOverlappingContract(candidate, existingContracts = [], ignoreIds = []) {
  if (!candidate || !candidate.clientId) return null;
  const candStatus = String(candidate.status || 'active').toLowerCase();
  if (candStatus === 'draft' || candStatus === 'terminated' || candStatus === 'cancelled') {
    return null;
  }

  const normClientId = String(candidate.clientId).trim();
  const candBrand = candidate.brandLine || 'tawoos';
  const ignoreSet = new Set([String(candidate.id || '').trim(), ...(ignoreIds || []).map((x) => String(x).trim())]);

  for (const existing of existingContracts || []) {
    if (!existing || (existing.recordType && existing.recordType !== 'contract')) continue;
    if (ignoreSet.has(String(existing.id || '').trim())) continue;

    const exStatus = String(existing.status || 'active').toLowerCase();
    if (exStatus === 'draft' || exStatus === 'terminated' || exStatus === 'cancelled') continue;
    if (String(existing.clientId || '').trim() !== normClientId) continue;

    if (!brandsCollide(candBrand, existing.brandLine || 'tawoos')) continue;
    if (dateRangesOverlap(candidate.startDate, candidate.endDate, existing.startDate, existing.endDate)) {
      return existing;
    }
  }
  return null;
}

/**
 * Enforces strictly non-overlapping period boundaries for Fixed Invoice Discount schedules
 * per Client + Branch scope (regardless of brand or contract).
 */
export function findOverlappingInvoiceDiscountSchedule(
  candidate,
  existingSchedules = [],
  ignoreIds = []
) {
  if (!candidate || !candidate.clientId) return null;
  const candStatus = String(candidate.status || 'active').toLowerCase();
  if (candStatus === 'draft' || candStatus === 'terminated' || candStatus === 'cancelled') {
    return null;
  }

  const ignoreSet = new Set([
    String(candidate.id || '').trim(),
    ...(ignoreIds || []).map((x) => String(x || '').trim()),
  ]);
  const normClientId = String(candidate.clientId).trim();
  const candAllBranches = candidate.applyToAllBranches !== false;
  const candBranches = new Set(
    (Array.isArray(candidate.branchIds) ? candidate.branchIds : []).map((b) => String(b).trim()).filter(Boolean)
  );

  for (const existing of existingSchedules || []) {
    if (!existing || existing.recordType !== 'invoice_discount') continue;
    const exId = String(existing.id || '').trim();
    if (exId && ignoreSet.has(exId)) continue;

    const exStatus = String(existing.status || 'active').toLowerCase();
    if (exStatus === 'draft' || exStatus === 'terminated' || exStatus === 'cancelled') continue;
    if (String(existing.clientId || '').trim() !== normClientId) continue;

    const exAllBranches = existing.applyToAllBranches !== false;
    let branchesCollide = candAllBranches || exAllBranches;
    if (!branchesCollide) {
      const exBranches = (Array.isArray(existing.branchIds) ? existing.branchIds : [])
        .map((b) => String(b).trim())
        .filter(Boolean);
      branchesCollide = exBranches.some((b) => candBranches.has(b));
    }
    if (!branchesCollide) continue;

    if (dateRangesOverlap(candidate.startDate, candidate.endDate, existing.startDate, existing.endDate)) {
      return existing;
    }
  }
  return null;
}

/**
 * Calculates tiered volume rebate amount (Retroactive whole-volume OR Marginal brackets).
 */
export function computeTieredRebateAmount(salesPreVat, tiers = [], tierMode = 'retroactive') {
  const sales = Math.max(0, Number(salesPreVat) || 0);
  const sorted = (Array.isArray(tiers) ? tiers : [])
    .map((t) => ({
      minSalesPreVat: Math.max(0, Number(t?.minSalesPreVat ?? 0) || 0),
      ratePct: Math.max(0, Number(t?.ratePct ?? 0) || 0),
    }))
    .sort((a, b) => a.minSalesPreVat - b.minSalesPreVat);

  if (sorted.length === 0 || sales <= 0) {
    return { baseAmount: 0, appliedRatePct: 0 };
  }

  if (tierMode === 'marginal') {
    let total = 0;
    for (let i = 0; i < sorted.length; i++) {
      const slabStart = sorted[i].minSalesPreVat;
      const slabEnd = i + 1 < sorted.length ? sorted[i + 1].minSalesPreVat : Infinity;
      if (sales <= slabStart) break;
      const taxableSlice = Math.min(sales, slabEnd) - slabStart;
      if (taxableSlice > 0) {
        total += taxableSlice * (sorted[i].ratePct / 100);
      }
    }
    const baseAmount = round2(total);
    const effectiveRate = sales > 0 ? round2((baseAmount / sales) * 100) : 0;
    return { baseAmount, appliedRatePct: effectiveRate };
  }

  // Retroactive (whole volume)
  let matched = null;
  for (const tier of sorted) {
    if (sales >= tier.minSalesPreVat) {
      matched = tier;
    }
  }
  if (!matched) {
    return { baseAmount: 0, appliedRatePct: 0 };
  }
  return {
    baseAmount: round2(sales * (matched.ratePct / 100)),
    appliedRatePct: matched.ratePct,
  };
}

/**
 * Groups contracts strictly by Client -> Brand Line (existing brands only) ->
 * single Active contract on top + descending chronological history/scheduled below.
 */
export function groupContractsByClientAndBrand(
  contracts = [],
  clientsById = {},
  todayStr = normalizeDateStr(new Date())
) {
  const clientGroups = {};

  (contracts || []).forEach((c) => {
    if (!c || (c.recordType && c.recordType !== 'contract')) return;
    const cid = String(c.clientId || 'unknown').trim();
    const cl = clientsById[cid] || null;
    const clientName = cl?.tradeNameAr || cl?.nameAr || c.clientName || cid;
    const clientNameEn = cl?.tradeNameEn || cl?.nameEn || c.clientNameEn || clientName;

    if (!clientGroups[cid]) {
      clientGroups[cid] = {
        clientId: cid,
        clientName,
        clientNameEn,
        clientCode: cl?.code || c.clientCode || cid,
        brandsMap: {},
        totalContracts: 0,
        activeCount: 0,
      };
    }

    const brand = c.brandLine || 'tawoos';
    if (!clientGroups[cid].brandsMap[brand]) {
      clientGroups[cid].brandsMap[brand] = [];
    }

    const lifecycleStatus = computeContractLifecycleStatus(c, todayStr);
    clientGroups[cid].brandsMap[brand].push({
      ...c,
      lifecycleStatus,
      normalizedRules: normalizeContractRules(c.rules),
    });
    clientGroups[cid].totalContracts += 1;
    if (lifecycleStatus === 'active') {
      clientGroups[cid].activeCount += 1;
    }
  });

  const brandOrder = ['tawoos', 'private_label', 'both'];

  return Object.values(clientGroups)
    .map((cg) => {
      const brands = brandOrder
        .filter((b) => Array.isArray(cg.brandsMap[b]) && cg.brandsMap[b].length > 0)
        .map((brandLine) => {
          const list = cg.brandsMap[brandLine];
          const activeList = list
            .filter((x) => x.lifecycleStatus === 'active')
            .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));

          // Enforce strictly one active contract on top; any extras fall into history sorted desc
          const activeContract = activeList[0] || null;
          const rest = list
            .filter((x) => !activeContract || x.id !== activeContract.id)
            .sort((a, b) => {
              const sCmp = String(b.startDate || '').localeCompare(String(a.startDate || ''));
              if (sCmp !== 0) return sCmp;
              return String(b.endDate || '9999-12-31').localeCompare(String(a.endDate || '9999-12-31'));
            });

          return {
            brandLine,
            activeContract,
            historyContracts: rest,
            totalCount: list.length,
          };
        });

      return {
        ...cg,
        brands,
      };
    })
    .sort((a, b) => String(a.clientName || '').localeCompare(String(b.clientName || ''), 'ar'));
}

/**
 * Groups standalone Fixed Invoice Discount schedules by Client
 * (pinning Active schedules on top, followed by descending chronological history).
 */
export function groupInvoiceDiscountsByClient(
  schedules = [],
  clientsById = {},
  todayStr = normalizeDateStr(new Date())
) {
  const clientGroups = {};

  (schedules || []).forEach((s) => {
    if (!s || s.recordType !== 'invoice_discount') return;
    const cid = String(s.clientId || 'unknown').trim();
    const cl = clientsById[cid] || null;
    const clientName = cl?.tradeNameAr || cl?.nameAr || s.clientName || cid;
    const clientNameEn = cl?.tradeNameEn || cl?.nameEn || s.clientNameEn || clientName;

    const effStart = normalizeDateStr(s.startDate);
    const effEnd = normalizeDateStr(s.endDate);
    const lifecycleStatus = computeContractLifecycleStatus(
      { ...s, startDate: effStart, endDate: effEnd },
      todayStr
    );

    if (!clientGroups[cid]) {
      clientGroups[cid] = {
        clientId: cid,
        clientName,
        clientNameEn,
        clientCode: cl?.code || s.clientCode || cid,
        schedules: [],
      };
    }

    clientGroups[cid].schedules.push({
      ...s,
      effectiveStartDate: effStart,
      effectiveEndDate: effEnd,
      lifecycleStatus,
    });
  });

  return Object.values(clientGroups)
    .map((cg) => {
      const activeSchedules = cg.schedules
        .filter((x) => x.lifecycleStatus === 'active')
        .sort((a, b) => String(b.effectiveStartDate || '').localeCompare(String(a.effectiveStartDate || '')));
      const historySchedules = cg.schedules
        .filter((x) => x.lifecycleStatus !== 'active')
        .sort((a, b) => {
          const cmp = String(b.effectiveStartDate || '').localeCompare(String(a.effectiveStartDate || ''));
          if (cmp !== 0) return cmp;
          return String(b.effectiveEndDate || '9999-12-31').localeCompare(String(a.effectiveEndDate || '9999-12-31'));
        });

      return {
        ...cg,
        activeSchedules,
        historySchedules,
        totalCount: cg.schedules.length,
      };
    })
    .sort((a, b) => String(a.clientName || '').localeCompare(String(b.clientName || ''), 'ar'));
}

/**
 * Computes taxed deduction amounts from a base pre-VAT amount.
 * Preserves negative signs for settlement reversals / credit adjustments.
 */
export function computeTaxedDeductionAmount(
  baseAmount,
  taxMode = 'pre_vat',
  customVatRate = 0,
  customWhtRate = 0
) {
  const base = round2(Number(baseAmount) || 0);
  let vatRate = 0;
  let whtRate = 0;

  if (taxMode === 'vat_14') {
    vatRate = 14;
    whtRate = 0;
  } else if (taxMode === 'vat_14_wht_1') {
    vatRate = 14;
    whtRate = 1;
  } else if (taxMode === 'custom') {
    vatRate = Math.max(0, Number(customVatRate) || 0);
    whtRate = Math.max(0, Number(customWhtRate) || 0);
  }

  const vatAmount = round2(base * (vatRate / 100));
  const whtAmount = round2(base * (whtRate / 100));
  const expectedAmount = round2(base + vatAmount - whtAmount);

  return {
    baseAmount: base,
    taxMode: taxMode || 'pre_vat',
    vatRate,
    vatAmount,
    whtRate,
    whtAmount,
    expectedAmount,
  };
}

/**
 * Computes an invoice's contractual due date given the contract's credit terms.
 */
export function computeInvoiceDueDate(invoiceDateStr, contract) {
  const normInvDate = normalizeDateStr(invoiceDateStr);
  const anchor = contract?.dueDateAnchor || 'invoice_date';
  const creditDays = Math.max(0, Math.floor(Number(contract?.creditDays) || 0));
  const payoutDayRule = String(contract?.payoutDayRule || '').trim();

  if (!normInvDate || anchor === 'as_sold') {
    return {
      dueDate: null,
      anchor,
      creditDays,
      payoutDayRule,
    };
  }

  const [y, m, d] = normInvDate.split('-').map(Number);
  let baseDate;
  if (anchor === 'end_of_supply_month') {
    baseDate = new Date(Date.UTC(y, m, 0));
  } else {
    baseDate = new Date(Date.UTC(y, m - 1, d));
  }

  baseDate.setUTCDate(baseDate.getUTCDate() + creditDays);
  const dueY = baseDate.getUTCFullYear();
  const dueM = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
  const dueD = String(baseDate.getUTCDate()).padStart(2, '0');

  return {
    dueDate: `${dueY}-${dueM}-${dueD}`,
    anchor,
    creditDays,
    payoutDayRule,
  };
}

/**
 * Resolves the active on-invoice fixed product discount (%) for a client/branch/date/product.
 * Operates independently of brand or parent contract using strict schedule period boundaries.
 */
export function resolveContractInvoiceDiscount({
  clientId,
  branchId = '',
  invoiceDate,
  productId,
  invoiceDiscountSchedules = [],
}) {
  if (!clientId || !productId || !Array.isArray(invoiceDiscountSchedules) || invoiceDiscountSchedules.length === 0) {
    return { discountPct: 0, scheduleId: null, scheduleCode: null };
  }

  const targetDate = normalizeDateStr(invoiceDate) || normalizeDateStr(new Date());
  const normClientId = String(clientId).trim();
  const normBranchId = String(branchId || '').trim();
  const normProductId = String(productId).trim();

  const candidates = invoiceDiscountSchedules.filter((sched) => {
    if (!sched || sched.recordType !== 'invoice_discount') return false;
    const st = String(sched.status || 'active').toLowerCase();
    if (st === 'draft' || st === 'cancelled' || st === 'terminated') return false;

    const effClientId = String(sched.clientId || '').trim();
    if (effClientId !== normClientId) return false;

    const start = normalizeDateStr(sched.startDate);
    const end = normalizeDateStr(sched.endDate);
    if (start && targetDate < start) return false;
    if (end && targetDate > end) return false;

    const applyAll = sched.applyToAllBranches !== false;
    if (!applyAll) {
      const allowed = Array.isArray(sched.branchIds) ? sched.branchIds.map((b) => String(b).trim()) : [];
      if (!normBranchId || !allowed.includes(normBranchId)) return false;
    }

    const pct = Number(sched.productDiscounts?.[normProductId] ?? 0);
    return pct > 0;
  });

  if (candidates.length === 0) {
    return { discountPct: 0, scheduleId: null, scheduleCode: null };
  }

  candidates.sort((a, b) => {
    const aSpec = a.applyToAllBranches === false ? 1 : 0;
    const bSpec = b.applyToAllBranches === false ? 1 : 0;
    if (aSpec !== bSpec) return bSpec - aSpec;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });

  const winner = candidates[0];
  const discountPct = round2(Number(winner.productDiscounts?.[normProductId] || 0));

  return {
    discountPct,
    scheduleId: winner.id || null,
    scheduleCode: winner.code || winner.scheduleCode || null,
  };
}

/**
 * Finds the active commercial contract for a client + brand line on a given date.
 */
export function resolveActiveContractForClient({
  clientId,
  brandLine = 'tawoos',
  date,
  contracts = [],
}) {
  if (!clientId || !Array.isArray(contracts)) return null;
  const targetDate = normalizeDateStr(date) || normalizeDateStr(new Date());
  const normClientId = String(clientId).trim();

  const matches = contracts.filter((c) => {
    if (!c || (c.recordType && c.recordType !== 'contract')) return false;
    if (c.status === 'draft' || c.status === 'cancelled' || c.status === 'terminated') return false;
    if (String(c.clientId || '').trim() !== normClientId) return false;

    const cBrand = c.brandLine || 'tawoos';
    if (cBrand !== 'both' && cBrand !== brandLine) return false;

    const start = normalizeDateStr(c.startDate);
    const end = normalizeDateStr(c.endDate);
    if (start && targetDate < start) return false;
    if (end && targetDate > end) return false;
    return true;
  });

  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const aExact = (a.brandLine || 'tawoos') === brandLine ? 1 : 0;
    const bExact = (b.brandLine || 'tawoos') === brandLine ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  return matches[0];
}

/**
 * Summarizes applied, remaining, and lifecycle status for a deduction voucher.
 */
export function summarizeDeductionStatus(voucher, todayStr = normalizeDateStr(new Date())) {
  const expectedAmount = round2(Number(voucher?.expectedAmount ?? voucher?.baseAmount ?? 0));
  const settlements = Array.isArray(voucher?.settlements) ? voucher.settlements : [];
  const appliedAmount = round2(
    settlements.reduce((sum, s) => sum + (Number(s?.appliedAmount ?? s?.actualDeducted ?? 0) || 0), 0)
  );
  const remainingAmount = round2(expectedAmount - appliedAmount);
  const usableAfter = normalizeDateStr(voucher?.usableAfterDate);

  let status = 'open';
  if (Math.abs(expectedAmount) > 0 && Math.abs(remainingAmount) < 0.01) {
    status = 'settled';
  } else if (expectedAmount === 0 && settlements.length === 0) {
    status = usableAfter && usableAfter > todayStr ? 'upcoming' : 'open';
  } else if (Math.abs(appliedAmount) > 0.009) {
    status = 'partial';
  } else if (usableAfter && usableAfter > todayStr) {
    status = 'upcoming';
  }

  return {
    expectedAmount,
    appliedAmount,
    remainingAmount,
    status,
  };
}

function getLastDayOfMonthStr(year, month) {
  const d = new Date(Date.UTC(year, month, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

function getBrandShortCode(brandLine) {
  const found = CONTRACT_BRAND_LINES.find((b) => b.id === brandLine);
  return found ? found.shortCode : 'T';
}

/**
 * Generates automatic contractual deduction vouchers from Strict contract rules + sales_invoices
 * for a given calendar year, merged with any persisted settlement/tax/ETA state.
 * Optional rules are skipped (dormant until explicitly triggered).
 */
export function computeAutoDeductionVouchers({
  contracts = [],
  salesInvoices = [],
  persistedDeductions = [],
  productsById = {},
  year = new Date().getFullYear(),
  todayStr = normalizeDateStr(new Date()),
}) {
  const targetYear = Number(year) || new Date().getFullYear();
  const yearStart = `${targetYear}-01-01`;
  const yearEnd = `${targetYear}-12-31`;

  const persistedByCode = {};
  (persistedDeductions || []).forEach((d) => {
    if (d && d.recordType === 'deduction' && d.voucherCode) {
      persistedByCode[String(d.voucherCode).trim()] = d;
    }
  });

  // Collect valid billed invoices in targetYear for line-level & invoice-level aggregation
  const yearInvoices = [];
  (salesInvoices || []).forEach((inv) => {
    if (!inv) return;
    const st = String(inv.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded' || st === 'cancelled') return;
    if (inv.isLatestVersion === false) return;

    const docTypeRaw = String(inv.docType || '').toLowerCase();
    if (docTypeRaw === 'deliverynote' || docTypeRaw === 'delivery_note' || docTypeRaw === 'dn') return;

    const invDate = normalizeDateStr(inv.invoiceDate || inv.date);
    if (!invDate || !invDate.startsWith(`${targetYear}-`)) return;

    const month = Number(invDate.slice(5, 7));
    if (!(month >= 1 && month <= 12)) return;

    const clientId = String(inv.clientId || inv.buyer?.clientId || inv.modelSnapshot?.buyer?.clientId || '').trim();
    if (!clientId) return;

    const branchId = String(inv.branchId || inv.buyer?.branchId || inv.modelSnapshot?.buyer?.branchId || '').trim();
    const brandLine = docTypeRaw === 'pl' || inv.isPrivateLabel ? 'private_label' : 'tawoos';
    const preVat = round2(
      Number(
        inv.totals?.netTotal ??
          inv.totals?.netPreTaxTotal ??
          inv.modelSnapshot?.totals?.netPreTaxTotal ??
          inv.netPreTaxTotal ??
          inv.subtotal ??
          0
      ) || 0
    );

    if (preVat <= 0) return;

    const lines = Array.isArray(inv.modelSnapshot?.lines) ? inv.modelSnapshot.lines : [];
    yearInvoices.push({ clientId, branchId, brandLine, month, preVat, lines });
  });

  const getFilteredSalesSum = ({
    clientId,
    contractBrand,
    months,
    centralSupplyBranchIds = null,
    productScope = 'all',
    categoryIds = [],
    productIds = [],
  }) => {
    const monthSet = new Set(months);
    const csSet = Array.isArray(centralSupplyBranchIds)
      ? new Set(centralSupplyBranchIds.map((b) => String(b).trim()))
      : null;
    const catSet = new Set((categoryIds || []).map((c) => String(c).trim()));
    const prodSet = new Set((productIds || []).map((p) => String(p).trim()));

    let sum = 0;
    for (const inv of yearInvoices) {
      if (inv.clientId !== clientId) continue;
      if (!monthSet.has(inv.month)) continue;
      if (contractBrand !== 'both' && inv.brandLine !== contractBrand) continue;
      if (csSet && !csSet.has(inv.branchId)) continue;

      if (productScope === 'all') {
        sum += inv.preVat;
      } else if (inv.lines.length > 0) {
        for (const l of inv.lines) {
          const pid = String(l.productId || '').trim();
          const linePreVat = Number(l.netAmount ?? 0) || 0;
          if (linePreVat <= 0) continue;
          if (productScope === 'products') {
            if (prodSet.has(pid)) sum += linePreVat;
          } else if (productScope === 'categories') {
            const pObj = productsById?.[pid];
            const pCat = String(pObj?.productionLine || pObj?.categoryId || pObj?.category || '').trim();
            if (pCat && catSet.has(pCat)) sum += linePreVat;
          }
        }
      }
    }
    return round2(sum);
  };

  const vouchers = [];
  const matchedCodes = new Set();

  (contracts || []).forEach((contract) => {
    if (!contract || (contract.recordType && contract.recordType !== 'contract')) return;
    if (contract.status === 'draft' || contract.status === 'cancelled' || contract.status === 'terminated') return;

    const cStart = normalizeDateStr(contract.startDate);
    const cEnd = normalizeDateStr(contract.endDate);
    if (cStart && cStart > yearEnd) return;
    if (cEnd && cEnd < yearStart) return;

    const clientId = String(contract.clientId || '').trim();
    if (!clientId) return;

    const brandLine = contract.brandLine || 'tawoos';
    const brandShort = getBrandShortCode(brandLine);
    const contractNum = String(contract.contractNumber || contract.id || 'CNT').trim();
    const csBranchIds = Array.isArray(contract.centralSupplyBranchIds)
      ? contract.centralSupplyBranchIds.map((x) => String(x).trim()).filter(Boolean)
      : [];

    const normalizedRules = normalizeContractRules(contract.rules);
    const usedRefTokens = new Set();

    normalizedRules.forEach((rule, rIdx) => {
      // Optional rules stay dormant until explicitly triggered in Tab 3
      if (rule.enforcement === 'optional') return;

      const isTiered = rule.valueType === 'tiered_percent';
      const isPercent = rule.valueType === 'percent' || isTiered;
      if (isTiered && (!Array.isArray(rule.tiers) || rule.tiers.length === 0)) return;
      if (!isTiered && !(Number(rule.value) > 0)) return;

      let refToken = sanitizeCodeToken(rule.shortRef, `R${rIdx + 1}`);
      if (usedRefTokens.has(refToken)) {
        refToken = `${refToken}_${rIdx + 1}`;
      }
      usedRefTokens.add(refToken);

      const periods = [];
      if (rule.frequency === 'monthly') {
        for (let m = 1; m <= 12; m++) {
          const mm = String(m).padStart(2, '0');
          const pStart = `${targetYear}-${mm}-01`;
          const pEnd = getLastDayOfMonthStr(targetYear, m);
          const usableAfterDate =
            m === 12 ? `${targetYear + 1}-01-01` : `${targetYear}-${String(m + 1).padStart(2, '0')}-01`;
          periods.push({
            label: `${targetYear}-${mm}`,
            months: [m],
            pStart,
            pEnd,
            usableAfterDate,
          });
        }
      } else if (rule.frequency === 'quarterly') {
        const qList = rule.quarter ? [Number(rule.quarter)] : [1, 2, 3, 4];
        qList.forEach((q) => {
          const startM = (q - 1) * 3 + 1;
          const endM = q * 3;
          const pStart = `${targetYear}-${String(startM).padStart(2, '0')}-01`;
          const pEnd = getLastDayOfMonthStr(targetYear, endM);
          const usableAfterDate =
            q === 4 ? `${targetYear + 1}-01-01` : `${targetYear}-${String(endM + 1).padStart(2, '0')}-01`;
          periods.push({
            label: `${targetYear}-Q${q}`,
            months: [startM, startM + 1, endM],
            pStart,
            pEnd,
            usableAfterDate,
          });
        });
      } else if (rule.frequency === 'annual') {
        periods.push({
          label: `${targetYear}`,
          months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          pStart: yearStart,
          pEnd: yearEnd,
          usableAfterDate: `${targetYear + 1}-01-01`,
        });
      } else if (rule.frequency === 'one_time') {
        periods.push({
          label: `${targetYear}-ONCE`,
          months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          pStart: cStart || yearStart,
          pEnd: cEnd || yearEnd,
          usableAfterDate: cStart || yearStart,
        });
      }

      const isLegacyObjFormat = !Array.isArray(contract.rules);

      periods.forEach((p) => {
        if (cStart && cStart > p.pEnd) return;
        if (cEnd && cEnd < p.pStart) return;

        // Preserve legacy voucherCode format for migrated rules so existing settlements match seamlessly
        const voucherCode = isLegacyObjFormat
          ? `${rule.shortRef}-${contractNum}-${brandShort}-[${p.label}]`
          : `${refToken}-${contractNum}-${brandShort}-[${p.label}]`;

        const persisted = persistedByCode[voucherCode] || null;

        let salesBasePreVat = 0;
        let baseAmount = 0;
        let appliedRate = Number(rule.value || 0);

        if (isPercent) {
          salesBasePreVat = getFilteredSalesSum({
            clientId,
            contractBrand: brandLine,
            months: p.months,
            centralSupplyBranchIds: rule.branchScope === 'central_warehouses' ? csBranchIds : null,
            productScope: rule.productScope || 'all',
            categoryIds: rule.categoryIds || [],
            productIds: rule.productIds || [],
          });

          if (isTiered) {
            const tiered = computeTieredRebateAmount(salesBasePreVat, rule.tiers, rule.tierMode);
            baseAmount = tiered.baseAmount;
            appliedRate = tiered.appliedRatePct;
          } else {
            baseAmount = round2(salesBasePreVat * (appliedRate / 100));
          }
        } else {
          baseAmount = round2(Number(rule.value) || 0);
        }

        if (isPercent && baseAmount <= 0 && !persisted) {
          return;
        }

        matchedCodes.add(voucherCode);

        // Tab 1 rules are always Pre-VAT; any tax/ETA tracking is applied per-voucher in Tab 3
        const taxMode = persisted?.taxMode || 'pre_vat';
        const taxCalc = computeTaxedDeductionAmount(
          baseAmount,
          taxMode,
          persisted?.customVatRate || 0,
          persisted?.customWhtRate || 0
        );

        const defaultEtaRequired = taxMode !== 'pre_vat';
        const defaultEtaStatus = defaultEtaRequired ? 'pending' : 'not_applicable';
        const etaInvoice = persisted?.etaInvoice
          ? {
              required: persisted.etaInvoice.required ?? defaultEtaRequired,
              status: persisted.etaInvoice.status || defaultEtaStatus,
              etaUuid: persisted.etaInvoice.etaUuid || '',
              etaInternalId: persisted.etaInvoice.etaInternalId || '',
              etaInvoiceDate: persisted.etaInvoice.etaInvoiceDate || '',
              etaIssuerTaxId: persisted.etaInvoice.etaIssuerTaxId || '',
              etaTotalAmount:
                persisted.etaInvoice.etaTotalAmount !== undefined && persisted.etaInvoice.etaTotalAmount !== null
                  ? Number(persisted.etaInvoice.etaTotalAmount)
                  : null,
              notes: persisted.etaInvoice.notes || '',
            }
          : {
              required: defaultEtaRequired,
              status: defaultEtaStatus,
              etaUuid: '',
              etaInternalId: '',
              etaInvoiceDate: '',
              etaIssuerTaxId: '',
              etaTotalAmount: null,
              notes: '',
            };

        const settlements = Array.isArray(persisted?.settlements) ? persisted.settlements : [];
        const statusSummary = summarizeDeductionStatus(
          {
            expectedAmount: taxCalc.expectedAmount,
            settlements,
            usableAfterDate: p.usableAfterDate,
          },
          todayStr
        );

        vouchers.push({
          id: persisted?.id || sanitizeVoucherDocId(voucherCode),
          recordType: 'deduction',
          sourceType: 'auto',
          voucherCode,
          contractId: contract.id,
          contractNumber: contractNum,
          clientId,
          clientName: contract.clientName || '',
          brandLine,
          ruleId: rule.id,
          ruleShortRef: rule.shortRef,
          ruleCode: rule.shortRef,
          periodType: rule.frequency,
          periodLabel: p.label,
          usableAfterDate: p.usableAfterDate,
          isPercent,
          isCentralSupply: rule.branchScope === 'central_warehouses',
          rateOrFixed: appliedRate,
          salesBasePreVat,
          ...taxCalc,
          settlements,
          ...statusSummary,
          etaInvoice,
          description: persisted?.description || `${rule.shortRef}${rule.description ? ` — ${rule.description}` : ''} (${p.label})`,
          descriptionEn: `${rule.shortRef} (${p.label})`,
          notes: persisted?.notes || '',
          isPersisted: Boolean(persisted),
        });
      });
    });
  });

  // Append manual X- deductions (and any triggered optional or orphan deductions)
  (persistedDeductions || []).forEach((d) => {
    if (!d || d.recordType !== 'deduction') return;
    if (d.voucherCode && matchedCodes.has(String(d.voucherCode).trim())) return;

    const dDate = normalizeDateStr(d.usableAfterDate || d.createdAt);
    const belongsToYear = !dDate || dDate.startsWith(`${targetYear}-`);
    const summaryPre = summarizeDeductionStatus(d, todayStr);
    if (!belongsToYear && summaryPre.status === 'settled') return;

    const taxCalc = computeTaxedDeductionAmount(
      d.baseAmount ?? d.expectedAmount ?? 0,
      d.taxMode || 'pre_vat',
      d.customVatRate || 0,
      d.customWhtRate || 0
    );
    const statusSummary = summarizeDeductionStatus(
      {
        expectedAmount: taxCalc.expectedAmount,
        settlements: d.settlements || [],
        usableAfterDate: d.usableAfterDate,
      },
      todayStr
    );

    vouchers.push({
      ...d,
      sourceType: d.sourceType || 'manual',
      ...taxCalc,
      ...statusSummary,
      etaInvoice: d.etaInvoice || {
        required: (d.taxMode || 'pre_vat') !== 'pre_vat',
        status: (d.taxMode || 'pre_vat') !== 'pre_vat' ? 'pending' : 'not_applicable',
        etaUuid: '',
        etaInternalId: '',
        etaInvoiceDate: '',
        etaIssuerTaxId: '',
        etaTotalAmount: null,
        notes: '',
      },
      isPersisted: true,
    });
  });

  vouchers.sort((a, b) => String(b.usableAfterDate || '').localeCompare(String(a.usableAfterDate || '')));
  return vouchers;
}

export function generateNextContractCode(existingDocs = [], prefix = 'CNT', year = new Date().getFullYear()) {
  const regex = new RegExp(`^${prefix}-${year}-(\\d+)$`, 'i');
  let maxSeq = 0;
  (existingDocs || []).forEach((item) => {
    const val = String(item?.contractNumber || item?.code || item?.voucherCode || item?.id || '').trim();
    const m = val.match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  });
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(3, '0')}`;
}

function resolveAuditBranchLabels(clientId, branchIds = [], clientsById = {}) {
  const arr = Array.isArray(branchIds) ? branchIds : [];
  if (arr.length === 0) return '—';
  const cl = clientsById[clientId] || null;
  const branches = Array.isArray(cl?.branches) ? cl.branches : [];
  return arr
    .map((bid) => {
      const found = branches.find((b, i) => (b.id || `br_${i}`) === bid);
      return found ? (found.nameAr || found.nameEn || found.name || bid) : bid;
    })
    .join('، ');
}

function formatAuditRuleSummary(rule) {
  if (!rule) return { ar: '—', en: '—' };
  const enfAr = rule.enforcement === 'optional' ? 'اختياري' : 'إلزامي';
  const enfEn = rule.enforcement === 'optional' ? 'Optional' : 'Strict';
  const valStr =
    rule.valueType === 'fixed'
      ? `${Number(rule.value || 0).toLocaleString()} EGP`
      : rule.valueType === 'tiered_percent'
        ? (rule.tiers || []).map((t) => `>=${t.minSalesPreVat}: ${t.ratePct}%`).join(' | ') || 'Tiered'
        : `${Number(rule.value || 0)}%`;
  const csAr = rule.branchScope === 'central_warehouses' ? ' • مخازن مركزية' : '';
  const csEn = rule.branchScope === 'central_warehouses' ? ' • Central Warehouses' : '';
  return {
    ar: `[${enfAr}] ${rule.frequency || 'monthly'} • ${valStr}${csAr}`,
    en: `[${enfEn}] ${rule.frequency || 'monthly'} • ${valStr}${csEn}`,
  };
}

function formatAuditVal(v) {
  if (v === undefined || v === null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}

/**
 * Builds a structured immutable audit trail entry with field-level metadata diffs,
 * contract rule diffs, and product discount diffs.
 */
export function buildContractAuditEntry({
  action = 'edit',
  recordType = 'contract',
  previousDoc = null,
  nextDoc = null,
  actorId = '',
  actorName = 'System',
  timestamp = new Date().toISOString(),
  productsById = {},
  clientsById = {},
  customSummaryAr = '',
  customSummaryEn = '',
}) {
  const refDoc = nextDoc || previousDoc || {};
  const effRecordType = recordType || refDoc.recordType || 'contract';
  const targetId = String(refDoc.id || '');
  const targetCode = String(refDoc.contractNumber || refDoc.code || refDoc.voucherCode || targetId);
  const clientId = String(refDoc.clientId || '');
  const cl = clientsById[clientId] || null;
  const clientName = cl?.tradeNameAr || cl?.nameAr || refDoc.clientName || clientId;
  const clientNameEn = cl?.tradeNameEn || cl?.nameEn || refDoc.clientNameEn || clientName;

  const metadata = [];
  const ruleChanges = [];
  const productChanges = [];

  if (previousDoc && nextDoc) {
    const pushDiff = (field, labelAr, labelEn, oldRaw, newRaw) => {
      const oldValue = formatAuditVal(oldRaw);
      const newValue = formatAuditVal(newRaw);
      if (oldValue !== newValue) {
        metadata.push({ field, labelAr, labelEn, oldValue, newValue });
      }
    };

    if (effRecordType === 'contract') {
      pushDiff('contractNumber', 'رقم العقد', 'Contract Number', previousDoc.contractNumber, nextDoc.contractNumber);
      pushDiff('brandLine', 'نطاق البراند', 'Brand Line', previousDoc.brandLine, nextDoc.brandLine);
      pushDiff('startDate', 'تاريخ البدء', 'Start Date', normalizeDateStr(previousDoc.startDate), normalizeDateStr(nextDoc.startDate));
      pushDiff('endDate', 'تاريخ الانتهاء', 'End Date', normalizeDateStr(previousDoc.endDate) || 'Open', normalizeDateStr(nextDoc.endDate) || 'Open');
      pushDiff('status', 'الحالة', 'Status', previousDoc.status, nextDoc.status);
      pushDiff('creditDays', 'فترة الائتمان (يوم)', 'Credit Days', previousDoc.creditDays ?? 0, nextDoc.creditDays ?? 0);
      pushDiff('dueDateAnchor', 'مرجع الاستحقاق', 'Due Anchor', previousDoc.dueDateAnchor, nextDoc.dueDateAnchor);
      pushDiff('payoutDayRule', 'قاعدة يوم السداد', 'Payout Rule', previousDoc.payoutDayRule, nextDoc.payoutDayRule);
      pushDiff('deducts1PctWht', 'خصم 1% أ.ت.ص', '1% WHT', previousDoc.deducts1PctWht !== false, nextDoc.deducts1PctWht !== false);
      pushDiff(
        'centralSupplyBranchIds',
        'المخازن المركزية',
        'Central Warehouses',
        resolveAuditBranchLabels(clientId, previousDoc.centralSupplyBranchIds, clientsById),
        resolveAuditBranchLabels(clientId, nextDoc.centralSupplyBranchIds, clientsById)
      );
      pushDiff(
        'attachments',
        'عدد المرفقات',
        'Attachments',
        Array.isArray(previousDoc.attachments) ? previousDoc.attachments.length : 0,
        Array.isArray(nextDoc.attachments) ? nextDoc.attachments.length : 0
      );
      pushDiff('notes', 'ملاحظات', 'Notes', previousDoc.notes, nextDoc.notes);
    } else if (effRecordType === 'invoice_discount') {
      pushDiff('code', 'كود الجدول', 'Schedule Code', previousDoc.code, nextDoc.code);
      pushDiff('startDate', 'تاريخ البدء', 'Start Date', normalizeDateStr(previousDoc.startDate), normalizeDateStr(nextDoc.startDate));
      pushDiff('endDate', 'تاريخ الانتهاء', 'End Date', normalizeDateStr(previousDoc.endDate) || 'Open', normalizeDateStr(nextDoc.endDate) || 'Open');
      pushDiff('status', 'الحالة', 'Status', previousDoc.status, nextDoc.status);
      pushDiff('applyToAllBranches', 'كل الفروع', 'All Branches', previousDoc.applyToAllBranches !== false, nextDoc.applyToAllBranches !== false);
      pushDiff(
        'branchIds',
        'الفروع المحددة',
        'Selected Branches',
        resolveAuditBranchLabels(clientId, previousDoc.branchIds, clientsById),
        resolveAuditBranchLabels(clientId, nextDoc.branchIds, clientsById)
      );
      pushDiff('notes', 'ملاحظات', 'Notes', previousDoc.notes, nextDoc.notes);
    } else if (effRecordType === 'deduction') {
      pushDiff('voucherCode', 'كود الإشعار', 'Voucher Code', previousDoc.voucherCode, nextDoc.voucherCode);
      pushDiff('status', 'الحالة', 'Status', previousDoc.status, nextDoc.status);
      pushDiff('expectedAmount', 'المستحق', 'Expected Amount', round2(previousDoc.expectedAmount), round2(nextDoc.expectedAmount));
      pushDiff('appliedAmount', 'المخصوم', 'Applied Amount', round2(previousDoc.appliedAmount), round2(nextDoc.appliedAmount));
      pushDiff('remainingAmount', 'المتبقي', 'Remaining', round2(previousDoc.remainingAmount), round2(nextDoc.remainingAmount));
      pushDiff('taxMode', 'النظام الضريبي', 'Tax Mode', previousDoc.taxMode, nextDoc.taxMode);
      pushDiff('usableAfterDate', 'صالح من تاريخ', 'Usable After', normalizeDateStr(previousDoc.usableAfterDate), normalizeDateStr(nextDoc.usableAfterDate));
      pushDiff('etaInvoice.status', 'حالة فاتورة ETA', 'ETA Status', previousDoc.etaInvoice?.status, nextDoc.etaInvoice?.status);
      pushDiff('etaInvoice.etaInternalId', 'رقم فاتورة ETA الداخلي', 'ETA Internal ID', previousDoc.etaInvoice?.etaInternalId, nextDoc.etaInvoice?.etaInternalId);
      pushDiff('etaInvoice.etaUuid', 'UUID المنظومة', 'ETA UUID', previousDoc.etaInvoice?.etaUuid, nextDoc.etaInvoice?.etaUuid);
      pushDiff('etaInvoice.etaTotalAmount', 'قيمة فاتورة ETA', 'ETA Total', previousDoc.etaInvoice?.etaTotalAmount, nextDoc.etaInvoice?.etaTotalAmount);
      pushDiff('notes', 'ملاحظات', 'Notes', previousDoc.notes, nextDoc.notes);
    }
  }

  if (effRecordType === 'contract' && action !== 'delete' && (previousDoc || nextDoc)) {
    const prevRules = normalizeContractRules(previousDoc?.rules);
    const nextRules = normalizeContractRules(nextDoc?.rules);
    const prevMap = new Map(prevRules.map((r) => [String(r.id || r.shortRef), r]));
    const nextMap = new Map(nextRules.map((r) => [String(r.id || r.shortRef), r]));

    if (previousDoc && nextDoc) {
      nextMap.forEach((nr, key) => {
        const pr = prevMap.get(key);
        const nrSum = formatAuditRuleSummary(nr);
        if (!pr) {
          ruleChanges.push({ type: 'added', shortRef: nr.shortRef, summaryAr: nrSum.ar, summaryEn: nrSum.en });
        } else {
          const prSum = formatAuditRuleSummary(pr);
          const changed =
            pr.shortRef !== nr.shortRef ||
            pr.description !== nr.description ||
            prSum.en !== nrSum.en ||
            pr.productScope !== nr.productScope ||
            JSON.stringify(pr.tiers || []) !== JSON.stringify(nr.tiers || []) ||
            JSON.stringify(pr.categoryIds || []) !== JSON.stringify(nr.categoryIds || []) ||
            JSON.stringify(pr.productIds || []) !== JSON.stringify(nr.productIds || []);
          if (changed) {
            ruleChanges.push({
              type: 'modified',
              shortRef: nr.shortRef,
              summaryAr: `${prSum.ar} ➔ ${nrSum.ar}`,
              summaryEn: `${prSum.en} ➔ ${nrSum.en}`,
            });
          }
        }
      });
      prevMap.forEach((pr, key) => {
        if (!nextMap.has(key)) {
          const prSum = formatAuditRuleSummary(pr);
          ruleChanges.push({ type: 'removed', shortRef: pr.shortRef, summaryAr: prSum.ar, summaryEn: prSum.en });
        }
      });
    } else if (nextDoc && (action === 'create' || action === 'renew')) {
      nextRules.forEach((nr) => {
        const nrSum = formatAuditRuleSummary(nr);
        ruleChanges.push({ type: 'added', shortRef: nr.shortRef, summaryAr: nrSum.ar, summaryEn: nrSum.en });
      });
    }
  }

  if (effRecordType === 'invoice_discount' && action !== 'delete' && (previousDoc || nextDoc)) {
    const prevProds = previousDoc?.productDiscounts || {};
    const nextProds = nextDoc?.productDiscounts || {};
    const allPids = new Set([...Object.keys(prevProds), ...Object.keys(nextProds)]);

    if (previousDoc && nextDoc) {
      allPids.forEach((pid) => {
        const oldPct = Number(prevProds[pid] || 0);
        const newPct = Number(nextProds[pid] || 0);
        if (oldPct === newPct) return;
        const p = productsById[pid] || {};
        productChanges.push({
          type: oldPct === 0 ? 'added' : newPct === 0 ? 'removed' : 'modified',
          productId: pid,
          productCode: p.code || pid,
          productNameAr: p.nameAr || pid,
          productNameEn: p.nameEn || p.nameAr || pid,
          oldPct,
          newPct,
        });
      });
    } else if (nextDoc && (action === 'create' || action === 'renew')) {
      Object.entries(nextProds).forEach(([pid, val]) => {
        const pct = Number(val || 0);
        if (pct <= 0) return;
        const p = productsById[pid] || {};
        productChanges.push({
          type: 'added',
          productId: pid,
          productCode: p.code || pid,
          productNameAr: p.nameAr || pid,
          productNameEn: p.nameEn || p.nameAr || pid,
          oldPct: 0,
          newPct: pct,
        });
      });
    }
  }

  const typeLabelAr =
    effRecordType === 'invoice_discount'
      ? 'جدول خصم الفواتير'
      : effRecordType === 'deduction'
        ? 'إشعار الخصم'
        : 'العقد';
  const typeLabelEn =
    effRecordType === 'invoice_discount'
      ? 'Invoice Discount Schedule'
      : effRecordType === 'deduction'
        ? 'Deduction Voucher'
        : 'Contract';

  const defaultSummaryMap = {
    create: {
      ar: `تم إنشاء ${typeLabelAr} (${targetCode}) للعميل ${clientName}`,
      en: `Created ${typeLabelEn} (${targetCode}) for ${clientNameEn}`,
    },
    edit: {
      ar: `تم تحديث بيانات ${typeLabelAr} (${targetCode})`,
      en: `Updated ${typeLabelEn} (${targetCode})`,
    },
    renew: {
      ar: `تم تجديد وإصدار فترة جديدة لـ${typeLabelAr} (${targetCode})`,
      en: `Renewed into new period ${typeLabelEn} (${targetCode})`,
    },
    auto_closed: {
      ar: `تم إغلاق ${typeLabelAr} (${targetCode}) تلقائياً لمنع تداخل الفترات`,
      en: `Auto-closed ${typeLabelEn} (${targetCode}) to prevent period overlap`,
    },
    settle: {
      ar: `تم تسجيل تسوية / مطابقة تحصيل على الإشعار (${targetCode})`,
      en: `Recorded settlement reconciliation on voucher (${targetCode})`,
    },
    eta_update: {
      ar: `تم تحديث بيانات الفاتورة الضريبية (ETA) للإشعار (${targetCode})`,
      en: `Updated Client ETA invoice details for (${targetCode})`,
    },
    delete: {
      ar: `تم حذف ${typeLabelAr} (${targetCode}) للعميل ${clientName}`,
      en: `Deleted ${typeLabelEn} (${targetCode}) for ${clientNameEn}`,
    },
  };

  const defaults = defaultSummaryMap[action] || defaultSummaryMap.edit;

  return {
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    action,
    recordType: effRecordType,
    targetId,
    targetCode,
    clientId,
    clientName,
    clientNameEn,
    performedBy: actorName || 'Authorized User',
    performedById: actorId || '',
    timestamp,
    summaryAr: customSummaryAr || defaults.ar,
    summaryEn: customSummaryEn || defaults.en,
    changes: {
      metadata,
      ruleChanges,
      productChanges,
    },
  };
}

/**
 * Aggregates all audit events across `client_contracts` documents (embedded `auditTrail[]`,
 * standalone `audit_log` deletion records, and baseline provenance for legacy pre-audit records),
 * sorted newest-first.
 */
export function buildAggregatedContractsAuditFeed(contractDocs = [], clientsById = {}) {
  const byId = new Map();

  (contractDocs || []).forEach((docItem) => {
    if (!docItem || !docItem.id) return;

    if (docItem.recordType === 'audit_log') {
      const cid = String(docItem.clientId || '');
      const cl = clientsById[cid] || null;
      const entryId = String(docItem.entryId || docItem.id);
      if (!byId.has(entryId)) {
        byId.set(entryId, {
          id: entryId,
          action: docItem.action || 'delete',
          recordType: docItem.targetRecordType || 'contract',
          targetId: docItem.targetId || '',
          targetCode: docItem.targetCode || docItem.code || '',
          clientId: cid,
          clientName: cl?.tradeNameAr || cl?.nameAr || docItem.clientName || cid,
          clientNameEn: cl?.tradeNameEn || cl?.nameEn || docItem.clientNameEn || docItem.clientName || cid,
          performedBy: docItem.performedBy || docItem.createdByName || 'User',
          performedById: docItem.performedById || docItem.createdBy || '',
          timestamp: docItem.timestamp || docItem.createdAt || '',
          summaryAr: docItem.summaryAr || docItem.description || '',
          summaryEn: docItem.summaryEn || docItem.notes || '',
          changes: docItem.changes || { metadata: [], ruleChanges: [], productChanges: [] },
          isDeletedTarget: true,
        });
      }
      return;
    }

    const rType = docItem.recordType || 'contract';
    const targetCode = String(docItem.contractNumber || docItem.code || docItem.voucherCode || docItem.id);
    const cid = String(docItem.clientId || '');
    const cl = clientsById[cid] || null;
    const clientName = cl?.tradeNameAr || cl?.nameAr || docItem.clientName || cid;
    const clientNameEn = cl?.tradeNameEn || cl?.nameEn || docItem.clientNameEn || clientName;

    const trail = Array.isArray(docItem.auditTrail) ? docItem.auditTrail : [];
    if (trail.length > 0) {
      trail.forEach((rawEntry, idx) => {
        if (!rawEntry || typeof rawEntry !== 'object') return;
        const entryId = String(rawEntry.id || `${docItem.id}_aud_${idx}`);
        if (!byId.has(entryId)) {
          byId.set(entryId, {
            ...rawEntry,
            id: entryId,
            recordType: rawEntry.recordType || rType,
            targetId: rawEntry.targetId || docItem.id,
            targetCode: rawEntry.targetCode || targetCode,
            clientId: rawEntry.clientId || cid,
            clientName: rawEntry.clientName || clientName,
            clientNameEn: rawEntry.clientNameEn || clientNameEn,
            changes: rawEntry.changes || { metadata: [], ruleChanges: [], productChanges: [] },
          });
        }
      });
    } else if (docItem.createdAt || docItem.updatedAt) {
      const legacyId = `LEGACY-${docItem.id}`;
      if (!byId.has(legacyId)) {
        byId.set(legacyId, {
          id: legacyId,
          action: 'create',
          recordType: rType,
          targetId: docItem.id,
          targetCode,
          clientId: cid,
          clientName,
          clientNameEn,
          performedBy: docItem.createdByName || docItem.updatedByName || 'System',
          performedById: docItem.createdBy || docItem.updatedBy || '',
          timestamp: docItem.createdAt || docItem.updatedAt,
          summaryAr: `سجل منشأ مسبقاً (${targetCode}) — ${clientName}`,
          summaryEn: `Legacy record created (${targetCode}) — ${clientNameEn}`,
          changes: { metadata: [], ruleChanges: [], productChanges: [] },
          isLegacyBaseline: true,
        });
      }
    }
  });

  return Array.from(byId.values()).sort((a, b) =>
    String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
  );
}
