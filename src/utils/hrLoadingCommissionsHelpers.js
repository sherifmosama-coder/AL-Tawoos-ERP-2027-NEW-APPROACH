/**
 * Pure Helpers for HR Commissions — Loading & Offloading Workers (`عمال تحميل`)
 * ----------------------------------------------------------------------------
 * Computes monthly loading (`تحميل`) & offloading/ride-along (`طلوع مع السيارة`)
 * commissions from confirmed/dispatched `truck_dispatches` documents:
 *
 * - Trip status MUST be dispatched (`dispatched` or `returned`; excludes `loaded`/drafts).
 * - Trip weight = SUM(totalDispatchedQty * largeUnitWeightKg) using total loaded qty
 *   (lockedQty + extraQty) for both loading and offloading.
 * - Shares split using each worker's `effortPct / 100` (equal fallback if omitted).
 * - Dedicated loading workers (matching department e.g. `DEPT-WH` Warehouses & Logistics
 *   AND category e.g. `basic` Blue Collar) receive `1×`; all other helpers receive
 *   `nonCoreMultiplier` (default `3×`).
 * - Supports effective-dated continuous `loadingPeriods[]` and `ROUNDUP(..., 0)` rounding.
 *
 * Pure ES module — zero Firebase / browser dependencies.
 */

export const RENTAL_DRIVER_ID_PLACEHOLDER = 'RENTAL-DRIVER-DEFAULT';
export const DEFAULT_DEDICATED_DEPARTMENT_ID = 'DEPT-WH';
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

export const DISPATCHED_STATUSES = new Set(['dispatched', 'returned']);

export const DEFAULT_LOADING_COMMISSION_PERIOD = {
  id: 'lp_20260101',
  effectiveFrom: '2026-01-01',
  effectiveTo: '',
  note: '',
  loadingRatePerKg: 0.01,
  offloadingRatePerKg: 0.005,
  nonCoreMultiplier: 3,
  dedicatedDepartmentIds: [DEFAULT_DEDICATED_DEPARTMENT_ID],
  dedicatedCategory: 'basic', // 'basic' (Blue Collar) | 'pro' (White Collar) | 'all'
  roundingMode: 'ceil_int', // 'ceil_int' (ROUNDUP to whole EGP) | 'round2'
};

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function round4(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
}

function subtractOneDayIso(isoDate = '') {
  const match = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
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

export function normalizeLoadingPeriod(raw = {}, fallback = DEFAULT_LOADING_COMMISSION_PERIOD) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_LOADING_COMMISSION_PERIOD;

  const numOr = (val, fb) => {
    if (val === '' || val === null || val === undefined) return fb;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fb;
  };

  const effRaw = String(src.effectiveFrom || '').trim();
  const effectiveFrom = ISO_DATE_RE.test(effRaw)
    ? effRaw
    : ISO_DATE_RE.test(String(base.effectiveFrom || ''))
    ? String(base.effectiveFrom)
    : '2026-01-01';

  const rawDeptIds = Array.isArray(src.dedicatedDepartmentIds)
    ? src.dedicatedDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
    : Array.isArray(base.dedicatedDepartmentIds)
    ? base.dedicatedDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
    : [DEFAULT_DEDICATED_DEPARTMENT_ID];

  const dedicatedDepartmentIds = Array.from(
    new Set(rawDeptIds.length > 0 ? rawDeptIds : [DEFAULT_DEDICATED_DEPARTMENT_ID])
  );

  const rawCat = String(src.dedicatedCategory || base.dedicatedCategory || 'basic')
    .trim()
    .toLowerCase();
  const dedicatedCategory =
    rawCat === 'pro' || rawCat === 'all' ? rawCat : 'basic';

  const rawRound = String(src.roundingMode || base.roundingMode || 'ceil_int')
    .trim()
    .toLowerCase();
  const roundingMode = rawRound === 'round2' ? 'round2' : 'ceil_int';

  return {
    id: String(src.id || `lp_${effectiveFrom.replace(/-/g, '')}`).trim(),
    effectiveFrom,
    effectiveTo: String(src.effectiveTo || '').trim(),
    note: String(src.note || '').trim(),
    loadingRatePerKg: numOr(src.loadingRatePerKg, base.loadingRatePerKg ?? 0.01),
    offloadingRatePerKg: numOr(src.offloadingRatePerKg, base.offloadingRatePerKg ?? 0.005),
    nonCoreMultiplier: numOr(src.nonCoreMultiplier, base.nonCoreMultiplier ?? 3),
    dedicatedDepartmentIds,
    dedicatedCategory,
    roundingMode,
  };
}

export function recomputeContinuousLoadingPeriods(periods = []) {
  const byDate = new Map();
  (Array.isArray(periods) ? periods : []).forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const norm = normalizeLoadingPeriod(p);
    byDate.set(norm.effectiveFrom, norm);
  });
  const sorted = Array.from(byDate.values()).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  for (let i = 0; i < sorted.length; i += 1) {
    sorted[i] = {
      ...sorted[i],
      effectiveTo: i < sorted.length - 1 ? subtractOneDayIso(sorted[i + 1].effectiveFrom) : '',
    };
  }
  return sorted;
}

export function upsertLoadingPeriod(periods = [], newPeriod = {}) {
  const effFrom = String(newPeriod?.effectiveFrom || '').trim();
  if (!ISO_DATE_RE.test(effFrom)) {
    return recomputeContinuousLoadingPeriods(periods);
  }
  const base = Array.isArray(periods) ? periods.slice() : [];
  const nextId = String(newPeriod.id || `lp_${effFrom.replace(/-/g, '')}`).trim();
  const filtered = base.filter(
    (p) => p && p.id !== nextId && p.effectiveFrom !== effFrom
  );
  filtered.push({ ...newPeriod, id: nextId, effectiveFrom: effFrom });
  return recomputeContinuousLoadingPeriods(filtered);
}

export function deleteLoadingPeriod(periods = [], periodId = '') {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length <= 1) return recomputeContinuousLoadingPeriods(list);
  return recomputeContinuousLoadingPeriods(list.filter((p) => p?.id !== periodId));
}

export function resolveLoadingPeriodForDate(periods = [], isoDate = '') {
  const list = Array.isArray(periods) && periods.length > 0
    ? periods
    : [normalizeLoadingPeriod(DEFAULT_LOADING_COMMISSION_PERIOD)];
  const target = String(isoDate || '').trim().slice(0, 10);
  if (!ISO_DATE_RE.test(target)) return list[list.length - 1];
  const exact = list.find(
    (p) => p.effectiveFrom <= target && (!p.effectiveTo || target <= p.effectiveTo)
  );
  if (exact) return exact;
  return target < list[0].effectiveFrom ? list[0] : list[list.length - 1];
}

/**
 * Resolves an employee's collar category (`basic` = Blue Collar, `pro` = White Collar).
 */
export function resolveEmployeeCollar(employee = {}) {
  if (!employee || typeof employee !== 'object') return 'basic';
  if (employee?.hrProfile?.employeeCategory === 'pro' || employee?.employeeCategory === 'pro') {
    return 'pro';
  }
  return 'basic';
}

/**
 * Determines whether an HR employee qualifies as a Dedicated Loading Worker (`1×`)
 * under the active loading commission period policy:
 * - Belongs to one of `policy.dedicatedDepartmentIds` (default: `['DEPT-WH']`).
 * - Matches `policy.dedicatedCategory` (default: `'basic'` / Blue Collar).
 */
export function isDedicatedLoadingWorker(employee, policy = {}, departments = []) {
  if (!employee || typeof employee !== 'object') return false;

  const targetDeptIds = Array.isArray(policy?.dedicatedDepartmentIds) && policy.dedicatedDepartmentIds.length > 0
    ? policy.dedicatedDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
    : [DEFAULT_DEDICATED_DEPARTMENT_ID];

  const targetSet = new Set(targetDeptIds);
  // Also accept matching department `code` or normalized English/Arabic name for legacy rows
  const allowedCodes = new Set();
  const deptById = new Map();
  (Array.isArray(departments) ? departments : []).forEach((d) => {
    if (!d?.id) return;
    deptById.set(String(d.id), d);
    if (targetSet.has(String(d.id)) && d.code) {
      allowedCodes.add(String(d.code).trim().toUpperCase());
    }
  });

  const empDeptCandidates = new Set();
  if (employee.departmentId) empDeptCandidates.add(String(employee.departmentId).trim());
  if (employee.hrProfile?.departmentId) empDeptCandidates.add(String(employee.hrProfile.departmentId).trim());
  if (Array.isArray(employee.departmentIds)) {
    employee.departmentIds.forEach((d) => {
      if (d) empDeptCandidates.add(String(d).trim());
    });
  }
  if (Array.isArray(employee.hrProfile?.departmentIds)) {
    employee.hrProfile.departmentIds.forEach((d) => {
      if (d) empDeptCandidates.add(String(d).trim());
    });
  }
  if (employee.departmentCode) empDeptCandidates.add(String(employee.departmentCode).trim().toUpperCase());
  if (employee.department) {
    const depStr = String(employee.department).trim();
    empDeptCandidates.add(depStr);
    empDeptCandidates.add(depStr.toUpperCase());
  }

  let deptMatch = false;
  for (const cand of empDeptCandidates) {
    if (targetSet.has(cand) || allowedCodes.has(cand.toUpperCase())) {
      deptMatch = true;
      break;
    }
    const meta = deptById.get(cand);
    if (meta && targetSet.has(String(meta.id))) {
      deptMatch = true;
      break;
    }
  }
  if (!deptMatch) return false;

  const requiredCat = String(policy?.dedicatedCategory || 'basic').trim().toLowerCase();
  if (requiredCat === 'all') return true;
  return resolveEmployeeCollar(employee) === requiredCat;
}

/**
 * Indexes `finished_products` large-unit gross weights (`largeUnitWeightKg`)
 * across product IDs, product codes, and packaging option suffixes/codes.
 */
export function buildProductWeightIndex(finishedProducts = []) {
  const byOptionKey = new Map();
  const byProductId = new Map();
  const byProductCode = new Map();

  const pickPositive = (...vals) => {
    for (const v of vals) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
  };

  (Array.isArray(finishedProducts) ? finishedProducts : []).forEach((prod) => {
    if (!prod || typeof prod !== 'object') return;
    const pid = String(prod.id || '').trim();
    const pcode = String(prod.code || prod.productCode || '').trim();
    const fallbackWeight = pickPositive(
      prod.largeUnitWeightKg,
      prod.grossWeightKg,
      prod.weightKg,
      prod.caseWeightKg
    );

    const opts = Array.isArray(prod.packagingOptions) ? prod.packagingOptions : [];
    let primaryOptWeight = 0;

    opts.forEach((opt, idx) => {
      if (!opt || typeof opt !== 'object') return;
      const optWeight = pickPositive(
        opt.largeUnitWeightKg,
        opt.grossWeightKg,
        opt.weightKg,
        opt.caseWeightKg,
        fallbackWeight
      );
      if (idx === 0 && optWeight > 0) primaryOptWeight = optWeight;

      const suffix = String(opt.optionSuffix || opt.suffix || opt.optionCode || '').trim();
      const optCode = String(opt.optionCode || opt.code || '').trim();
      if (pcode && suffix && optWeight > 0) {
        byOptionKey.set(`${pcode}::${suffix}`, optWeight);
      }
      if (pid && suffix && optWeight > 0) {
        byOptionKey.set(`${pid}::${suffix}`, optWeight);
      }
      if (optCode && optWeight > 0) {
        byOptionKey.set(`opt:${optCode}`, optWeight);
      }
    });

    const resolvedProdWeight = pickPositive(primaryOptWeight, fallbackWeight);
    if (pid && resolvedProdWeight > 0) byProductId.set(pid, resolvedProdWeight);
    if (pcode && resolvedProdWeight > 0) byProductCode.set(pcode, resolvedProdWeight);
  });

  return { byOptionKey, byProductId, byProductCode };
}

export function resolveColumnUnitWeightKg(col = {}, weightIndex = null) {
  if (!col || typeof col !== 'object') return 0;
  // Use snapshotted column weight if ever present
  const direct = Number(col.largeUnitWeightKg || col.grossWeightKg || col.unitWeightKg || col.weightKg || 0);
  if (Number.isFinite(direct) && direct > 0) return direct;

  if (!weightIndex) return 0;
  const pcode = String(col.productCode || '').trim();
  const pid = String(col.productId || '').trim();
  const suffix = String(col.optionSuffix || '').trim();
  const optCode = String(col.optionCode || '').trim();

  if (pcode && suffix && weightIndex.byOptionKey.has(`${pcode}::${suffix}`)) {
    return weightIndex.byOptionKey.get(`${pcode}::${suffix}`);
  }
  if (pid && suffix && weightIndex.byOptionKey.has(`${pid}::${suffix}`)) {
    return weightIndex.byOptionKey.get(`${pid}::${suffix}`);
  }
  if (optCode && weightIndex.byOptionKey.has(`opt:${optCode}`)) {
    return weightIndex.byOptionKey.get(`opt:${optCode}`);
  }
  if (pid && weightIndex.byProductId.has(pid)) {
    return weightIndex.byProductId.get(pid);
  }
  if (pcode && weightIndex.byProductCode.has(pcode)) {
    return weightIndex.byProductCode.get(pcode);
  }
  return 0;
}

function resolveCrewShares(workers = []) {
  const list = (Array.isArray(workers) ? workers : []).filter((w) => w && typeof w === 'object');
  if (list.length === 0) return [];

  const parsedPcts = list.map((w) => {
    const raw = w.effortPct;
    if (raw === '' || raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  });

  const hasValidPct = parsedPcts.some((v) => v !== null && v > 0);
  if (hasValidPct) {
    return list.map((w, idx) => ({
      worker: w,
      effortPct: parsedPcts[idx] !== null ? parsedPcts[idx] : 0,
      shareRatio: (parsedPcts[idx] !== null ? parsedPcts[idx] : 0) / 100,
    }));
  }

  // Fallback equal split if no effortPct saved on a legacy record
  const eqRatio = 1 / list.length;
  return list.map((w) => ({
    worker: w,
    effortPct: round2(eqRatio * 100),
    shareRatio: eqRatio,
  }));
}

function applyRounding(amount, roundingMode = 'ceil_int') {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (roundingMode === 'ceil_int') {
    // Guard against tiny floating-point overshoot like 12.000000000000002 -> 13
    return Math.ceil(Math.round(n * 1e6) / 1e6);
  }
  return round2(n);
}

/**
 * Computes monthly loading & offloading worker commissions from `truck_dispatches`.
 */
export function computeLoadingCommissions({
  monthKey = '',
  truckDispatches = [],
  finishedProducts = [],
  employees = [],
  departments = [],
  config = {},
} = {}) {
  const cleanMonth = String(monthKey || '').trim().slice(0, 7);
  const periods = recomputeContinuousLoadingPeriods(
    Array.isArray(config?.loadingPeriods) && config.loadingPeriods.length > 0
      ? config.loadingPeriods
      : [DEFAULT_LOADING_COMMISSION_PERIOD]
  );

  const empById = new Map();
  const empByNormName = new Map();
  (Array.isArray(employees) ? employees : []).forEach((e) => {
    if (!e?.id) return;
    empById.set(String(e.id), e);
    if (e.nameAr) empByNormName.set(normText(e.nameAr), e);
    if (e.nameEn) empByNormName.set(normText(e.nameEn), e);
    if (e.name) empByNormName.set(normText(e.name), e);
  });

  const weightIndex = buildProductWeightIndex(finishedProducts);
  const monthNum = MONTH_KEY_RE.test(cleanMonth) ? Number(cleanMonth.slice(5, 7)) : 0;
  const description = monthNum
    ? `عمولة تحميل و تعتيق عن شهر ${monthNum}`
    : 'عمولة تحميل و تعتيق';

  const tripLines = [];
  const missingWeightTrips = [];
  const unlinkedWorkerTrips = [];
  const workerAggMap = new Map();

  let totalWeightKg = 0;
  let loadingPoolTotal = 0;
  let offloadingPoolTotal = 0;

  const ensureWorker = (rawWorker, empObj, tripPeriod, isDedicated) => {
    const rawId = String(rawWorker?.workerId || '').trim();
    const resolvedId = empObj?.id ? String(empObj.id) : '';
    const key = resolvedId || (rawId ? `unlinked:${rawId}` : `name:${normText(rawWorker?.name || '')}`);

    if (!workerAggMap.has(key)) {
      const displayNameAr = String(empObj?.nameAr || rawWorker?.name || empObj?.nameEn || rawId || '—').trim();
      const displayNameEn = String(empObj?.nameEn || rawWorker?.nameEn || empObj?.nameAr || rawId || '—').trim();
      const isExcluded =
        Boolean(empObj?.isRentalPlaceholder || empObj?.excludeFromPayroll) ||
        resolvedId === RENTAL_DRIVER_ID_PLACEHOLDER;

      workerAggMap.set(key, {
        key,
        employeeId: resolvedId,
        employeeCode: String(empObj?.employeeCode || '').trim(),
        nameAr: displayNameAr,
        nameEn: displayNameEn,
        departmentId: String(
          empObj?.departmentId ||
            empObj?.hrProfile?.departmentId ||
            (Array.isArray(empObj?.departmentIds) ? empObj.departmentIds[0] : '') ||
            ''
        ).trim(),
        collar: empObj ? resolveEmployeeCollar(empObj) : 'basic',
        isLinkedEmployee: Boolean(empObj),
        isExcludedFromPayroll: isExcluded,
        isDedicated,
        multipliersSet: new Set(),
        loadingTripsCount: 0,
        offloadingTripsCount: 0,
        uniqueTripIds: new Set(),
        loadingWeightKg: 0,
        offloadingWeightKg: 0,
        loadingTotalRaw: 0,
        offloadingTotalRaw: 0,
        subtotalRaw: 0,
        totalBeforeRounding: 0,
        totalCommission: 0,
        roundingMode: tripPeriod.roundingMode,
        description,
        trips: [],
        dailyMap: new Map(),
      });
    }
    return workerAggMap.get(key);
  };

  const recordWorkerTrip = (entry, tripMeta, role, effortPct, shareRatio, ratePerKg, rawShare, multiplier) => {
    const multipliedShare = rawShare * multiplier;
    entry.multipliersSet.add(multiplier);
    entry.uniqueTripIds.add(tripMeta.tripId);
    if (role === 'loading') {
      entry.loadingTripsCount += 1;
      entry.loadingWeightKg = round2(entry.loadingWeightKg + tripMeta.tripWeightKg * shareRatio);
      entry.loadingTotalRaw = round4(entry.loadingTotalRaw + rawShare);
    } else {
      entry.offloadingTripsCount += 1;
      entry.offloadingWeightKg = round2(entry.offloadingWeightKg + tripMeta.tripWeightKg * shareRatio);
      entry.offloadingTotalRaw = round4(entry.offloadingTotalRaw + rawShare);
    }
    entry.subtotalRaw = round4(entry.subtotalRaw + rawShare);
    entry.totalBeforeRounding = round4(entry.totalBeforeRounding + multipliedShare);

    const tripDetail = {
      tripId: tripMeta.tripId,
      loadingOrderNumber: tripMeta.loadingOrderNumber,
      date: tripMeta.date,
      vehicleName: tripMeta.vehicleName,
      driverName: tripMeta.driverName,
      dispatchStatus: tripMeta.dispatchStatus,
      role,
      tripWeightKg: tripMeta.tripWeightKg,
      effortPct: round2(effortPct),
      ratePerKg,
      rawShare: round4(rawShare),
      multiplier,
      finalShare: round4(multipliedShare),
    };
    entry.trips.push(tripDetail);

    const dateKey = tripMeta.date || '—';
    if (!entry.dailyMap.has(dateKey)) {
      entry.dailyMap.set(dateKey, {
        date: dateKey,
        tripIds: new Set(),
        dayWeightKg: 0,
        dayLoadingRaw: 0,
        dayOffloadingRaw: 0,
        dayRawTotal: 0,
        dayMultipliedTotal: 0,
        trips: [],
      });
    }
    const dayBucket = entry.dailyMap.get(dateKey);
    dayBucket.tripIds.add(tripMeta.tripId);
    dayBucket.dayWeightKg = round2(dayBucket.dayWeightKg + tripMeta.tripWeightKg * shareRatio);
    if (role === 'loading') {
      dayBucket.dayLoadingRaw = round4(dayBucket.dayLoadingRaw + rawShare);
    } else {
      dayBucket.dayOffloadingRaw = round4(dayBucket.dayOffloadingRaw + rawShare);
    }
    dayBucket.dayRawTotal = round4(dayBucket.dayRawTotal + rawShare);
    dayBucket.dayMultipliedTotal = round4(dayBucket.dayMultipliedTotal + multipliedShare);
    dayBucket.trips.push(tripDetail);
  };

  (Array.isArray(truckDispatches) ? truckDispatches : []).forEach((disp) => {
    if (!disp || typeof disp !== 'object') return;
    const status = String(disp.dispatchStatus || '').trim().toLowerCase();
    if (!DISPATCHED_STATUSES.has(status)) return;

    const dateStr = String(disp.loadingDate || '').trim().slice(0, 10);
    if (MONTH_KEY_RE.test(cleanMonth) && !dateStr.startsWith(cleanMonth)) return;

    const period = resolveLoadingPeriodForDate(periods, dateStr);
    const cols = Array.isArray(disp.columns) ? disp.columns : [];
    const missingSkus = [];
    let tripWeightKgRaw = 0;

    cols.forEach((col) => {
      if (!col || typeof col !== 'object') return;
      const qty = Number(
        col.totalDispatchedQty !== undefined && col.totalDispatchedQty !== null
          ? col.totalDispatchedQty
          : Number(col.lockedQty || 0) + Number(col.extraQty || 0)
      );
      if (!Number.isFinite(qty) || qty <= 0) return;
      const unitWeightKg = resolveColumnUnitWeightKg(col, weightIndex);
      if (unitWeightKg > 0) {
        tripWeightKgRaw += qty * unitWeightKg;
      } else {
        missingSkus.push(String(col.nameAr || col.nameEn || col.productCode || col.colKey || 'SKU'));
      }
    });

    // Matches spreadsheet ROUND(SUMPRODUCT(...)) to nearest whole kg
    const tripWeightKg = Math.round(tripWeightKgRaw);
    const tripId = String(disp.id || disp.tripKey || '').trim();
    const loadingOrderNumber = String(disp.loadingOrderNumber || tripId || '—').trim();
    const vehicleName = String(disp.vehicleName || '').trim();
    const driverName = String(disp.driverName || '').trim();

    if (missingSkus.length > 0) {
      missingWeightTrips.push({
        tripId,
        loadingOrderNumber,
        date: dateStr,
        missingSkus,
      });
    }

    const loadingShares = resolveCrewShares(disp.loadingWorkers);
    const offloadingShares = resolveCrewShares(disp.offloadingWorkers);

    const tripLoadingPool = loadingShares.length > 0 ? round4(tripWeightKg * period.loadingRatePerKg) : 0;
    const tripOffloadingPool =
      offloadingShares.length > 0 ? round4(tripWeightKg * period.offloadingRatePerKg) : 0;

    const tripMeta = {
      tripId,
      loadingOrderNumber,
      date: dateStr,
      vehicleName,
      driverName,
      dispatchStatus: status,
      tripWeightKg,
    };

    const resolveEmp = (rawWorker) => {
      const wid = String(rawWorker?.workerId || '').trim();
      if (wid && empById.has(wid)) return empById.get(wid);
      const nm = normText(rawWorker?.name || '');
      if (nm && empByNormName.has(nm)) return empByNormName.get(nm);
      return null;
    };

    const unlinkedNames = [];

    const loadingDetails = loadingShares.map(({ worker, effortPct, shareRatio }) => {
      const empObj = resolveEmp(worker);
      if (!empObj) unlinkedNames.push(String(worker?.name || worker?.workerId || '—'));
      const isDedicated = empObj ? isDedicatedLoadingWorker(empObj, period, departments) : false;
      const multiplier = isDedicated ? 1 : period.nonCoreMultiplier;
      const rawShare = tripWeightKg * period.loadingRatePerKg * shareRatio;
      const entry = ensureWorker(worker, empObj, period, isDedicated);
      recordWorkerTrip(
        entry,
        tripMeta,
        'loading',
        effortPct,
        shareRatio,
        period.loadingRatePerKg,
        rawShare,
        multiplier
      );
      return {
        workerId: entry.employeeId || String(worker?.workerId || ''),
        name: entry.nameAr,
        effortPct: round2(effortPct),
        isDedicated,
        multiplier,
        rawShare: round4(rawShare),
        finalShare: round4(rawShare * multiplier),
      };
    });

    const offloadingDetails = offloadingShares.map(({ worker, effortPct, shareRatio }) => {
      const empObj = resolveEmp(worker);
      if (!empObj) unlinkedNames.push(String(worker?.name || worker?.workerId || '—'));
      const isDedicated = empObj ? isDedicatedLoadingWorker(empObj, period, departments) : false;
      const multiplier = isDedicated ? 1 : period.nonCoreMultiplier;
      const rawShare = tripWeightKg * period.offloadingRatePerKg * shareRatio;
      const entry = ensureWorker(worker, empObj, period, isDedicated);
      recordWorkerTrip(
        entry,
        tripMeta,
        'offloading',
        effortPct,
        shareRatio,
        period.offloadingRatePerKg,
        rawShare,
        multiplier
      );
      return {
        workerId: entry.employeeId || String(worker?.workerId || ''),
        name: entry.nameAr,
        effortPct: round2(effortPct),
        isDedicated,
        multiplier,
        rawShare: round4(rawShare),
        finalShare: round4(rawShare * multiplier),
      };
    });

    if (unlinkedNames.length > 0) {
      unlinkedWorkerTrips.push({
        tripId,
        loadingOrderNumber,
        date: dateStr,
        names: Array.from(new Set(unlinkedNames)),
      });
    }

    totalWeightKg += tripWeightKg;
    loadingPoolTotal = round4(loadingPoolTotal + tripLoadingPool);
    offloadingPoolTotal = round4(offloadingPoolTotal + tripOffloadingPool);

    tripLines.push({
      ...tripMeta,
      periodId: period.id,
      loadingRatePerKg: period.loadingRatePerKg,
      offloadingRatePerKg: period.offloadingRatePerKg,
      loadingPool: tripLoadingPool,
      offloadingPool: tripOffloadingPool,
      loadingWorkers: loadingDetails,
      offloadingWorkers: offloadingDetails,
      hasMissingWeight: missingSkus.length > 0,
      missingSkus,
    });
  });

  tripLines.sort((a, b) => {
    const dc = String(a.date || '').localeCompare(String(b.date || ''));
    if (dc !== 0) return dc;
    return String(a.loadingOrderNumber || '').localeCompare(String(b.loadingOrderNumber || ''));
  });

  // Active period for default rounding mode display at month level
  const monthRefDate = MONTH_KEY_RE.test(cleanMonth) ? `${cleanMonth}-28` : '';
  const monthPeriod = resolveLoadingPeriodForDate(periods, monthRefDate);

  const workerRows = Array.from(workerAggMap.values()).map((w) => {
    const multipliers = Array.from(w.multipliersSet).sort((a, b) => a - b);
    const totalCommission = applyRounding(w.totalBeforeRounding, monthPeriod.roundingMode);
    const tripsSorted = [...w.trips].sort((a, b) => {
      const dc = String(a.date || '').localeCompare(String(b.date || ''));
      if (dc !== 0) return dc;
      const nc = String(a.loadingOrderNumber || '').localeCompare(String(b.loadingOrderNumber || ''));
      if (nc !== 0) return nc;
      return a.role.localeCompare(b.role);
    });
    const dailyBreakdown = Array.from(w.dailyMap.values())
      .map((d) => ({
        date: d.date,
        tripCount: d.tripIds.size,
        dayWeightKg: d.dayWeightKg,
        dayLoadingRaw: d.dayLoadingRaw,
        dayOffloadingRaw: d.dayOffloadingRaw,
        dayRawTotal: d.dayRawTotal,
        dayMultipliedTotal: d.dayMultipliedTotal,
        trips: d.trips,
      }))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

    return {
      key: w.key,
      employeeId: w.employeeId,
      employeeCode: w.employeeCode,
      nameAr: w.nameAr,
      nameEn: w.nameEn,
      departmentId: w.departmentId,
      collar: w.collar,
      isLinkedEmployee: w.isLinkedEmployee,
      isExcludedFromPayroll: w.isExcludedFromPayroll,
      isDedicated: w.isDedicated,
      appliedMultiplier: multipliers.length === 1 ? multipliers[0] : null,
      multipliers,
      loadingTripsCount: w.loadingTripsCount,
      offloadingTripsCount: w.offloadingTripsCount,
      uniqueTripCount: w.uniqueTripIds.size,
      loadingWeightKg: w.loadingWeightKg,
      offloadingWeightKg: w.offloadingWeightKg,
      loadingTotalRaw: round2(w.loadingTotalRaw),
      offloadingTotalRaw: round2(w.offloadingTotalRaw),
      subtotalRaw: round2(w.subtotalRaw),
      totalBeforeRounding: round2(w.totalBeforeRounding),
      totalCommission,
      roundingMode: monthPeriod.roundingMode,
      description: w.description,
      trips: tripsSorted,
      dailyBreakdown,
    };
  });

  workerRows.sort((a, b) => {
    if (b.totalCommission !== a.totalCommission) return b.totalCommission - a.totalCommission;
    return String(a.nameAr || '').localeCompare(String(b.nameAr || ''), 'ar');
  });

  const totalBeforeRounding = round2(workerRows.reduce((s, r) => s + r.totalBeforeRounding, 0));
  const totalCommission = round2(workerRows.reduce((s, r) => s + r.totalCommission, 0));
  const dedicatedCount = workerRows.filter((r) => r.isDedicated).length;
  const helperCount = workerRows.length - dedicatedCount;

  return {
    monthKey: cleanMonth,
    activePeriod: monthPeriod,
    tripLines,
    workerRows,
    missingWeightTrips,
    unlinkedWorkerTrips,
    totals: {
      tripCount: tripLines.length,
      totalWeightKg,
      totalWeightTon: round2(totalWeightKg / 1000),
      loadingPoolTotal: round2(loadingPoolTotal),
      offloadingPoolTotal: round2(offloadingPoolTotal),
      totalBeforeRounding,
      totalCommission,
      workerCount: workerRows.length,
      dedicatedCount,
      helperCount,
    },
  };
}
