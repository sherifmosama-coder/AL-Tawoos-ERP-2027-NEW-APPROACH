/**
 * Pure Helpers for HR Commissions — Production Quality Commission (`جودة`)
 * -------------------------------------------------------------------------
 * Computes monthly production quality commissions from:
 * - Manual daily quality counts (`عدد عبوات الجودة`) stored per year in
 *   `system_config/hr_commissions_quality_logs_<YYYY>`.
 * - Active & present Production department employees (default `DEPT-PROD`):
 *   excludes `absence`, `half_day`, and any approved leave covering the date.
 * - QC Inspector attribution via `step.isQualityInspector === true`
 *   (fallback to live `production_processes` step definition and legacy
 *   `مراجع جودة` name matching).
 * - Daily pool split: 70% to QC Inspectors weighted by contribution % of total
 *   produced quantity (`producedQtyLarge` cartons on `staged_floor_pallets`,
 *   falling back to `work_orders` if no pallets exist for that order on date);
 *   30% split equally among other present production workers.
 *   If either group is empty on a day, 100% goes to the present group.
 * - Supports effective-dated continuous `qualityPeriods[]` and `ROUNDUP(..., 0)`.
 *
 * Pure ES module — zero Firebase / browser dependencies.
 */

export const RENTAL_DRIVER_ID_PLACEHOLDER = 'RENTAL-DRIVER-DEFAULT';
export const DEFAULT_PRODUCTION_DEPARTMENT_ID = 'DEPT-PROD';
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

export const DEFAULT_QUALITY_COMMISSION_PERIOD = {
  id: 'qp_20260101',
  effectiveFrom: '2026-01-01',
  effectiveTo: '',
  note: '',
  ratePerUnit: 1,
  qcPoolPct: 0.7,
  productionPoolPct: 0.3,
  productionDepartmentIds: [DEFAULT_PRODUCTION_DEPARTMENT_ID],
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

function applyRounding(amount, roundingMode = 'ceil_int') {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (roundingMode === 'ceil_int') {
    return Math.ceil(Math.round(n * 1e6) / 1e6);
  }
  return round2(n);
}

function toIsoDateOnly(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (ISO_DATE_RE.test(trimmed.slice(0, 10))) return trimmed.slice(0, 10);
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return '';
  }
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  if (typeof val?.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString().slice(0, 10);
  }
  return '';
}

export function normalizeQualityPeriod(raw = {}, fallback = DEFAULT_QUALITY_COMMISSION_PERIOD) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_QUALITY_COMMISSION_PERIOD;

  const numOr = (val, fb, max = null) => {
    if (val === '' || val === null || val === undefined) return fb;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return fb;
    if (max !== null && n > max) return max;
    return n;
  };

  const effRaw = String(src.effectiveFrom || '').trim();
  const effectiveFrom = ISO_DATE_RE.test(effRaw)
    ? effRaw
    : ISO_DATE_RE.test(String(base.effectiveFrom || ''))
    ? String(base.effectiveFrom)
    : '2026-01-01';

  const rawDeptIds = Array.isArray(src.productionDepartmentIds)
    ? src.productionDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
    : Array.isArray(base.productionDepartmentIds)
    ? base.productionDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
    : [DEFAULT_PRODUCTION_DEPARTMENT_ID];

  const productionDepartmentIds = Array.from(
    new Set(rawDeptIds.length > 0 ? rawDeptIds : [DEFAULT_PRODUCTION_DEPARTMENT_ID])
  );

  const rawRound = String(src.roundingMode || base.roundingMode || 'ceil_int')
    .trim()
    .toLowerCase();
  const roundingMode = rawRound === 'round2' ? 'round2' : 'ceil_int';

  return {
    id: String(src.id || `qp_${effectiveFrom.replace(/-/g, '')}`).trim(),
    effectiveFrom,
    effectiveTo: String(src.effectiveTo || '').trim(),
    note: String(src.note || '').trim(),
    ratePerUnit: numOr(src.ratePerUnit, base.ratePerUnit ?? 1),
    qcPoolPct: numOr(src.qcPoolPct, base.qcPoolPct ?? 0.7, 1),
    productionPoolPct: numOr(src.productionPoolPct, base.productionPoolPct ?? 0.3, 1),
    productionDepartmentIds,
    roundingMode,
  };
}

export function recomputeContinuousQualityPeriods(periods = []) {
  const byDate = new Map();
  (Array.isArray(periods) ? periods : []).forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const norm = normalizeQualityPeriod(p);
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

export function upsertQualityPeriod(periods = [], newPeriod = {}) {
  const effFrom = String(newPeriod?.effectiveFrom || '').trim();
  if (!ISO_DATE_RE.test(effFrom)) {
    return recomputeContinuousQualityPeriods(periods);
  }
  const base = Array.isArray(periods) ? periods.slice() : [];
  const nextId = String(newPeriod.id || `qp_${effFrom.replace(/-/g, '')}`).trim();
  const filtered = base.filter(
    (p) => p && p.id !== nextId && p.effectiveFrom !== effFrom
  );
  filtered.push({ ...newPeriod, id: nextId, effectiveFrom: effFrom });
  return recomputeContinuousQualityPeriods(filtered);
}

export function deleteQualityPeriod(periods = [], periodId = '') {
  const list = Array.isArray(periods) ? periods : [];
  if (list.length <= 1) return recomputeContinuousQualityPeriods(list);
  return recomputeContinuousQualityPeriods(list.filter((p) => p?.id !== periodId));
}

export function resolveQualityPeriodForDate(periods = [], isoDate = '') {
  const list =
    Array.isArray(periods) && periods.length > 0
      ? periods
      : [normalizeQualityPeriod(DEFAULT_QUALITY_COMMISSION_PERIOD)];
  const target = String(isoDate || '').trim().slice(0, 10);
  if (!ISO_DATE_RE.test(target)) return list[list.length - 1];
  const exact = list.find(
    (p) => p.effectiveFrom <= target && (!p.effectiveTo || target <= p.effectiveTo)
  );
  if (exact) return exact;
  return target < list[0].effectiveFrom ? list[0] : list[list.length - 1];
}

export function isEmployeeInProductionDepartments(employee, period = {}, departments = []) {
  if (!employee || typeof employee !== 'object') return false;
  const targetDeptIds =
    Array.isArray(period?.productionDepartmentIds) && period.productionDepartmentIds.length > 0
      ? period.productionDepartmentIds.map((d) => String(d || '').trim()).filter(Boolean)
      : [DEFAULT_PRODUCTION_DEPARTMENT_ID];

  const targetSet = new Set(targetDeptIds);
  const allowedCodes = new Set();
  const deptById = new Map();
  (Array.isArray(departments) ? departments : []).forEach((d) => {
    if (!d?.id) return;
    deptById.set(String(d.id), d);
    if (targetSet.has(String(d.id)) && d.code) {
      allowedCodes.add(String(d.code).trim().toUpperCase());
    }
  });

  const cands = new Set();
  if (employee.departmentId) cands.add(String(employee.departmentId).trim());
  if (employee.hrProfile?.departmentId) cands.add(String(employee.hrProfile.departmentId).trim());
  if (Array.isArray(employee.departmentIds)) {
    employee.departmentIds.forEach((d) => {
      if (d) cands.add(String(d).trim());
    });
  }
  if (Array.isArray(employee.hrProfile?.departmentIds)) {
    employee.hrProfile.departmentIds.forEach((d) => {
      if (d) cands.add(String(d).trim());
    });
  }
  if (employee.departmentCode) cands.add(String(employee.departmentCode).trim().toUpperCase());
  if (employee.department) {
    const ds = String(employee.department).trim();
    cands.add(ds);
    cands.add(ds.toUpperCase());
  }

  for (const cand of cands) {
    if (targetSet.has(cand) || allowedCodes.has(cand.toUpperCase())) return true;
    const meta = deptById.get(cand);
    if (meta && targetSet.has(String(meta.id))) return true;
  }
  return false;
}

/**
 * Checks whether an employee is an active, present production worker on `isoDate`.
 * Excludes `absence`, `half_day`, and any approved leave covering `isoDate`.
 */
export function isEligibleProductionEmployeeOnDate(
  emp,
  isoDate,
  period = {},
  departments = [],
  attendanceLogs = [],
  leaveRequests = []
) {
  if (!emp || typeof emp !== 'object') return false;
  if (emp.isRentalPlaceholder || emp.excludeFromPayroll) return false;
  if (String(emp.id || '') === RENTAL_DRIVER_ID_PLACEHOLDER) return false;
  if (emp.status === 'inactive' || emp.isActive === false) return false;

  const cleanDate = String(isoDate || '').trim().slice(0, 10);
  if (!ISO_DATE_RE.test(cleanDate)) return false;

  const joinDate = String(emp.hrProfile?.joinDate || emp.hrProfile?.hireDate || emp.hireDate || '')
    .trim()
    .slice(0, 10);
  if (ISO_DATE_RE.test(joinDate) && cleanDate < joinDate) return false;

  const termDate = String(emp.hrProfile?.terminationDate || emp.terminationDate || '')
    .trim()
    .slice(0, 10);
  if (ISO_DATE_RE.test(termDate) && cleanDate > termDate) return false;

  if (!isEmployeeInProductionDepartments(emp, period, departments)) return false;

  const empId = String(emp.id || '').trim();

  // Exclude absence AND half_day attendance exceptions on this date
  const hasAbsenceOrHalfDay = (Array.isArray(attendanceLogs) ? attendanceLogs : []).some((log) => {
    if (!log || typeof log !== 'object') return false;
    if (String(log.employeeId || '').trim() !== empId) return false;
    if (String(log.status || 'active').toLowerCase() === 'rejected') return false;
    const logDate = String(log.date || '').trim().slice(0, 10);
    if (logDate !== cleanDate) return false;
    const t = String(log.type || log.eventType || '').trim().toLowerCase();
    return t === 'absence' || t === 'half_day';
  });
  if (hasAbsenceOrHalfDay) return false;

  // Exclude any approved leave covering this date
  const hasApprovedLeave = (Array.isArray(leaveRequests) ? leaveRequests : []).some((req) => {
    if (!req || typeof req !== 'object') return false;
    if (String(req.employeeId || '').trim() !== empId) return false;
    if (String(req.status || '').trim().toLowerCase() !== 'approved') return false;
    const start = String(req.startDate || req.fromDate || '').trim().slice(0, 10);
    const end = String(req.endDate || req.toDate || start).trim().slice(0, 10);
    if (!ISO_DATE_RE.test(start)) return false;
    return cleanDate >= start && cleanDate <= (ISO_DATE_RE.test(end) ? end : start);
  });
  if (hasApprovedLeave) return false;

  return true;
}

/**
 * Determines whether a process/work-order/pallet step is a Quality Inspector step.
 * Priority: explicit `step.isQualityInspector`, live `production_processes` definition,
 * and normalized Arabic/English legacy name match (`مراجع جودة` / `مسئول جودة` / `quality inspector`).
 */
export function isQualityInspectorStep(step, processById = null, processId = '') {
  if (!step || typeof step !== 'object') return false;
  if (step.isQualityInspector === true) return true;

  if (processById && processId) {
    const proc = processById.get(String(processId)) || null;
    if (proc && Array.isArray(proc.steps)) {
      const matched = proc.steps.find(
        (ps) =>
          (step.stepNum !== undefined && Number(ps.stepNum) === Number(step.stepNum)) ||
          (step.stepName && normText(ps.name) === normText(step.stepName))
      );
      if (matched && matched.isQualityInspector === true) return true;
    }
  }

  const nm = normText(step.stepName || step.name || '');
  return (
    nm.includes('مراجع جوده') ||
    nm.includes('مسئول جوده') ||
    nm.includes('فحص جوده') ||
    nm.includes('quality inspector') ||
    nm.includes('qc inspector')
  );
}

function normalizeDailyLogsList(dailyLogs, cleanMonth) {
  const byDate = new Map();
  if (Array.isArray(dailyLogs)) {
    dailyLogs.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const d = String(item.date || '').trim().slice(0, 10);
      if (!ISO_DATE_RE.test(d)) return;
      if (MONTH_KEY_RE.test(cleanMonth) && !d.startsWith(cleanMonth)) return;
      const count = Number(item.count || 0);
      if (!Number.isFinite(count) || count <= 0) return;
      byDate.set(d, { date: d, count, notes: String(item.notes || '').trim() });
    });
  } else if (dailyLogs && typeof dailyLogs === 'object') {
    const srcMap =
      dailyLogs.days && typeof dailyLogs.days === 'object' ? dailyLogs.days : dailyLogs;
    Object.entries(srcMap).forEach(([dateKey, val]) => {
      const d = String(dateKey || '').trim().slice(0, 10);
      if (!ISO_DATE_RE.test(d)) return;
      if (MONTH_KEY_RE.test(cleanMonth) && !d.startsWith(cleanMonth)) return;
      const obj = typeof val === 'number' ? { count: val, notes: '' } : val || {};
      const count = Number(obj.count || 0);
      if (!Number.isFinite(count) || count <= 0) return;
      byDate.set(d, { date: d, count, notes: String(obj.notes || '').trim() });
    });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes monthly Production Quality Commissions (`جودة`).
 */
export function computeQualityCommissions({
  monthKey = '',
  dailyLogs = {},
  stagedPallets = [],
  workOrders = [],
  productionProcesses = [],
  employees = [],
  departments = [],
  attendanceLogs = [],
  leaveRequests = [],
  config = {},
} = {}) {
  const cleanMonth = String(monthKey || '').trim().slice(0, 7);
  const periods = recomputeContinuousQualityPeriods(
    Array.isArray(config?.qualityPeriods) && config.qualityPeriods.length > 0
      ? config.qualityPeriods
      : [DEFAULT_QUALITY_COMMISSION_PERIOD]
  );

  const processById = new Map();
  (Array.isArray(productionProcesses) ? productionProcesses : []).forEach((proc) => {
    if (!proc) return;
    if (proc.id) processById.set(String(proc.id), proc);
    if (proc.processCode) processById.set(String(proc.processCode), proc);
  });

  const woById = new Map();
  (Array.isArray(workOrders) ? workOrders : []).forEach((wo) => {
    if (!wo?.id) return;
    woById.set(String(wo.id), wo);
  });

  // Pre-index pallets and work orders by date (YYYY-MM-DD)
  const palletsByDate = new Map();
  const orderIdsWithPalletsByDate = new Map();
  (Array.isArray(stagedPallets) ? stagedPallets : []).forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const st = String(p.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'voided' || st === 'deleted') return;
    const d = toIsoDateOnly(p.productionDate || p.completedAt || p.createdAt);
    if (!d) return;
    if (MONTH_KEY_RE.test(cleanMonth) && !d.startsWith(cleanMonth)) return;
    if (!palletsByDate.has(d)) palletsByDate.set(d, []);
    palletsByDate.get(d).push(p);
    const woId = String(p.workOrderId || p.orderId || '').trim();
    if (woId) {
      if (!orderIdsWithPalletsByDate.has(d)) orderIdsWithPalletsByDate.set(d, new Set());
      orderIdsWithPalletsByDate.get(d).add(woId);
    }
  });

  const ordersByDate = new Map();
  (Array.isArray(workOrders) ? workOrders : []).forEach((wo) => {
    if (!wo || typeof wo !== 'object') return;
    const st = String(wo.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'voided') return;
    const d = toIsoDateOnly(wo.productionDate || wo.completedAt || wo.scheduledDate || wo.plannedDate);
    if (!d) return;
    if (MONTH_KEY_RE.test(cleanMonth) && !d.startsWith(cleanMonth)) return;
    if (!ordersByDate.has(d)) ordersByDate.set(d, []);
    ordersByDate.get(d).push(wo);
  });

  const logEntries = normalizeDailyLogsList(dailyLogs, cleanMonth);
  const monthNum = MONTH_KEY_RE.test(cleanMonth) ? Number(cleanMonth.slice(5, 7)) : 0;
  const description = monthNum
    ? `عمولة جودة إنتاج عن شهر ${monthNum}`
    : 'عمولة جودة إنتاج';

  const empById = new Map();
  const empByNormName = new Map();
  (Array.isArray(employees) ? employees : []).forEach((e) => {
    if (!e?.id) return;
    empById.set(String(e.id), e);
    if (e.nameAr) empByNormName.set(normText(e.nameAr), e);
    if (e.nameEn) empByNormName.set(normText(e.nameEn), e);
    if (e.name) empByNormName.set(normText(e.name), e);
  });

  const workerAggMap = new Map();
  const ensureWorker = (empObj, roundingMode) => {
    const id = String(empObj.id);
    if (!workerAggMap.has(id)) {
      workerAggMap.set(id, {
        key: id,
        employeeId: id,
        employeeCode: String(empObj.employeeCode || id).trim(),
        nameAr: String(empObj.nameAr || empObj.nameEn || id).trim(),
        nameEn: String(empObj.nameEn || empObj.nameAr || id).trim(),
        isLinkedEmployee: true,
        qcDaysCount: 0,
        prodDaysCount: 0,
        totalQcProducedQty: 0,
        qcShareTotalRaw: 0,
        prodShareTotalRaw: 0,
        totalBeforeRounding: 0,
        totalCommission: 0,
        roundingMode,
        description,
        days: [],
      });
    }
    return workerAggMap.get(id);
  };

  const dayLines = [];
  let totalUnits = 0;
  let totalProducedQty = 0;
  let totalPool = 0;

  logEntries.forEach(({ date, count, notes }) => {
    const period = resolveQualityPeriodForDate(periods, date);
    const dailyPool = round4(count * period.ratePerUnit);
    totalUnits = round2(totalUnits + count);
    totalPool = round4(totalPool + dailyPool);

    // 1. Eligible present production workers on this date (excludes absence, half_day, approved leaves)
    const eligibleMap = new Map();
    const eligibleNormNameMap = new Map();
    (Array.isArray(employees) ? employees : []).forEach((emp) => {
      if (
        isEligibleProductionEmployeeOnDate(
          emp,
          date,
          period,
          departments,
          attendanceLogs,
          leaveRequests
        )
      ) {
        const eid = String(emp.id);
        eligibleMap.set(eid, emp);
        if (emp.nameAr) eligibleNormNameMap.set(normText(emp.nameAr), eid);
        if (emp.nameEn) eligibleNormNameMap.set(normText(emp.nameEn), eid);
        if (emp.name) eligibleNormNameMap.set(normText(emp.name), eid);
      }
    });

    const resolveEligibleEmpId = (w) => {
      if (!w) return '';
      const rawId = typeof w === 'object' ? String(w.workerId || w.id || '').trim() : '';
      if (rawId && eligibleMap.has(rawId)) return rawId;
      const rawName = typeof w === 'string' ? w : String(w.workerName || w.name || '').trim();
      if (rawName) {
        const nm = normText(rawName);
        if (eligibleNormNameMap.has(nm)) return eligibleNormNameMap.get(nm);
        // Check global empByNormName to resolve ID if it exists
        const gEmp = empByNormName.get(nm);
        if (gEmp && eligibleMap.has(String(gEmp.id))) return String(gEmp.id);
      }
      if (rawId && empById.has(rawId)) {
        const eid = String(empById.get(rawId).id);
        if (eligibleMap.has(eid)) return eid;
      }
      return '';
    };

    // 2. Gather production records for this date (pallets primary, orders without pallets fallback)
    const dayPallets = palletsByDate.get(date) || [];
    const palletOrderIds = orderIdsWithPalletsByDate.get(date) || new Set();
    const dayFallbackOrders = (ordersByDate.get(date) || []).filter(
      (wo) => !palletOrderIds.has(String(wo.id))
    );

    const records = [
      ...dayPallets.map((p) => {
        const parentWo = woById.get(String(p.workOrderId || p.orderId || '')) || null;
        return {
          sourceType: 'pallet',
          id: String(p.id || ''),
          qty: Number(p.producedQtyLarge ?? p.producedQty ?? p.qty ?? 0),
          processId: String(p.processId || p.processCode || parentWo?.processId || parentWo?.processCode || ''),
          stepStaffing:
            Array.isArray(p.stepStaffing) && p.stepStaffing.length > 0
              ? p.stepStaffing
              : Array.isArray(parentWo?.stepStaffing)
              ? parentWo.stepStaffing
              : [],
        };
      }),
      ...dayFallbackOrders.map((wo) => ({
        sourceType: 'work_order',
        id: String(wo.id || ''),
        qty: Number(wo.producedQtyLarge ?? wo.producedQty ?? wo.actualQty ?? wo.targetQty ?? 0),
        processId: String(wo.processId || wo.processCode || ''),
        stepStaffing: Array.isArray(wo.stepStaffing) ? wo.stepStaffing : [],
      })),
    ];

    const qcQtyByEmpId = new Map();
    const qcPresenceSet = new Set();
    let dayProducedQty = 0;

    records.forEach((rec) => {
      const qty = Number.isFinite(rec.qty) && rec.qty > 0 ? rec.qty : 0;
      const inspectorIdsSet = new Set();
      (rec.stepStaffing || []).forEach((step) => {
        if (!isQualityInspectorStep(step, processById, rec.processId)) return;
        (step.workers || []).forEach((w) => {
          const eid = resolveEligibleEmpId(w);
          if (eid) inspectorIdsSet.add(eid);
        });
      });

      const inspectorIds = Array.from(inspectorIdsSet);
      if (qty > 0) dayProducedQty += qty;

      if (inspectorIds.length > 0) {
        const sharePerInspector = qty > 0 ? qty / inspectorIds.length : 0;
        inspectorIds.forEach((eid) => {
          qcPresenceSet.add(eid);
          qcQtyByEmpId.set(eid, round4((qcQtyByEmpId.get(eid) || 0) + sharePerInspector));
        });
      }
    });

    totalProducedQty = round2(totalProducedQty + dayProducedQty);

    const qcIds = Array.from(qcPresenceSet);
    const otherIds = Array.from(eligibleMap.keys()).filter((eid) => !qcPresenceSet.has(eid));

    let qcBudget = 0;
    let prodBudget = 0;
    if (qcIds.length > 0 && otherIds.length > 0) {
      qcBudget = dailyPool * period.qcPoolPct;
      prodBudget = dailyPool * period.productionPoolPct;
    } else if (qcIds.length > 0 && otherIds.length === 0) {
      qcBudget = dailyPool;
      prodBudget = 0;
    } else if (qcIds.length === 0 && otherIds.length > 0) {
      qcBudget = 0;
      prodBudget = dailyPool;
    }

    const totalQcQty = Array.from(qcQtyByEmpId.values()).reduce((s, v) => s + v, 0);
    const qcDetails = [];
    const prodDetails = [];

    qcIds.forEach((eid) => {
      const empObj = eligibleMap.get(eid);
      const attributedQty = qcQtyByEmpId.get(eid) || 0;
      const contribRatio = totalQcQty > 0 ? attributedQty / totalQcQty : 1 / qcIds.length;
      const shareEgp = round4(qcBudget * contribRatio);
      const unitShare = round4(count * (qcBudget / (dailyPool || 1)) * contribRatio);

      const entry = ensureWorker(empObj, period.roundingMode);
      entry.qcDaysCount += 1;
      entry.totalQcProducedQty = round2(entry.totalQcProducedQty + attributedQty);
      entry.qcShareTotalRaw = round4(entry.qcShareTotalRaw + shareEgp);
      entry.totalBeforeRounding = round4(entry.totalBeforeRounding + shareEgp);
      entry.days.push({
        date,
        dailyUnits: count,
        dailyPool: round2(dailyPool),
        role: 'qc_inspector',
        attributedQty: round2(attributedQty),
        dayTotalQcQty: round2(totalQcQty),
        contributionPct: round2(contribRatio * 100),
        unitShare: round2(unitShare),
        egpShare: round2(shareEgp),
      });

      qcDetails.push({
        employeeId: eid,
        name: entry.nameAr,
        attributedQty: round2(attributedQty),
        contributionPct: round2(contribRatio * 100),
        egpShare: round2(shareEgp),
      });
    });

    if (otherIds.length > 0 && prodBudget > 0) {
      const eqRatio = 1 / otherIds.length;
      const shareEgp = round4(prodBudget * eqRatio);
      const unitShare = round4(count * (prodBudget / (dailyPool || 1)) * eqRatio);
      otherIds.forEach((eid) => {
        const empObj = eligibleMap.get(eid);
        const entry = ensureWorker(empObj, period.roundingMode);
        entry.prodDaysCount += 1;
        entry.prodShareTotalRaw = round4(entry.prodShareTotalRaw + shareEgp);
        entry.totalBeforeRounding = round4(entry.totalBeforeRounding + shareEgp);
        entry.days.push({
          date,
          dailyUnits: count,
          dailyPool: round2(dailyPool),
          role: 'production',
          attributedQty: 0,
          dayTotalQcQty: round2(totalQcQty),
          contributionPct: round2(eqRatio * 100),
          unitShare: round2(unitShare),
          egpShare: round2(shareEgp),
        });
        prodDetails.push({
          employeeId: eid,
          name: entry.nameAr,
          egpShare: round2(shareEgp),
        });
      });
    }

    dayLines.push({
      date,
      count,
      notes,
      ratePerUnit: period.ratePerUnit,
      dailyPool: round2(dailyPool),
      dayProducedQty: round2(dayProducedQty),
      totalQcQty: round2(totalQcQty),
      eligibleCount: eligibleMap.size,
      qcCount: qcIds.length,
      otherCount: otherIds.length,
      qcBudget: round2(qcBudget),
      prodBudget: round2(prodBudget),
      fallbackMode:
        qcIds.length === 0 && otherIds.length > 0
          ? 'all_to_prod'
          : otherIds.length === 0 && qcIds.length > 0
          ? 'all_to_qc'
          : eligibleMap.size === 0
          ? 'no_eligible'
          : 'split',
      qcDetails,
      prodDetails,
    });
  });

  const monthRefDate = MONTH_KEY_RE.test(cleanMonth) ? `${cleanMonth}-28` : '';
  const monthPeriod = resolveQualityPeriodForDate(periods, monthRefDate);

  const workerRows = Array.from(workerAggMap.values()).map((w) => {
    const totalCommission = applyRounding(w.totalBeforeRounding, monthPeriod.roundingMode);
    return {
      key: w.key,
      employeeId: w.employeeId,
      employeeCode: w.employeeCode,
      nameAr: w.nameAr,
      nameEn: w.nameEn,
      isLinkedEmployee: w.isLinkedEmployee,
      qcDaysCount: w.qcDaysCount,
      prodDaysCount: w.prodDaysCount,
      totalDaysCount: w.qcDaysCount + w.prodDaysCount,
      totalQcProducedQty: w.totalQcProducedQty,
      qcShareTotalRaw: round2(w.qcShareTotalRaw),
      prodShareTotalRaw: round2(w.prodShareTotalRaw),
      totalBeforeRounding: round2(w.totalBeforeRounding),
      totalCommission,
      roundingMode: monthPeriod.roundingMode,
      description: w.description,
      days: [...w.days].sort((a, b) => a.date.localeCompare(b.date)),
    };
  });

  workerRows.sort((a, b) => {
    if (b.totalCommission !== a.totalCommission) return b.totalCommission - a.totalCommission;
    return String(a.nameAr || '').localeCompare(String(b.nameAr || ''), 'ar');
  });

  const totalBeforeRounding = round2(workerRows.reduce((s, r) => s + r.totalBeforeRounding, 0));
  const totalCommission = round2(workerRows.reduce((s, r) => s + r.totalCommission, 0));
  const qcWorkerCount = workerRows.filter((r) => r.qcDaysCount > 0).length;

  return {
    monthKey: cleanMonth,
    activePeriod: monthPeriod,
    dayLines,
    workerRows,
    totals: {
      daysLogged: dayLines.length,
      totalUnits,
      totalProducedQty,
      totalPool: round2(totalPool),
      totalBeforeRounding,
      totalCommission,
      workerCount: workerRows.length,
      qcWorkerCount,
    },
  };
}
