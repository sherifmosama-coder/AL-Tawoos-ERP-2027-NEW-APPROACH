/**
 * Pure Helpers for HR Commissions — Production Quality Commission (`جودة`)
 * -------------------------------------------------------------------------
 * Computes monthly production quality commissions from:
 * - Manual daily quality counts (`عدد عبوات الجودة`) + optional per-day crew/share
 *   overrides stored per year in `system_config/hr_commissions_quality_logs_<YYYY>`.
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
 * - Supports full per-day overrides: exclude/add workers, flip QC ↔ Production role,
 *   override QC weight, or override exact EGP share.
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

/**
 * Returns ISO date strings from `YYYY-MM-01` through `min(todayIso, monthEnd)`.
 * Returns `[]` for future months.
 */
export function buildMonthDaysThroughToday(monthKey = '', todayIso = '') {
  const cleanMonth = String(monthKey || '').trim().slice(0, 7);
  if (!MONTH_KEY_RE.test(cleanMonth)) return [];
  const year = Number(cleanMonth.slice(0, 4));
  const month = Number(cleanMonth.slice(5, 7)); // 1..12
  if (month < 1 || month > 12) return [];

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthStart = `${cleanMonth}-01`;
  const monthEnd = `${cleanMonth}-${String(daysInMonth).padStart(2, '0')}`;
  const cleanToday = ISO_DATE_RE.test(String(todayIso || '').trim().slice(0, 10))
    ? String(todayIso).trim().slice(0, 10)
    : monthEnd;

  if (monthStart > cleanToday) return [];
  const endDate = cleanToday < monthEnd ? cleanToday : monthEnd;
  const endDay = Number(endDate.slice(8, 10));

  const out = [];
  for (let d = 1; d <= endDay; d += 1) {
    out.push(`${cleanMonth}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function normalizeQualityDayOverrides(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const excludedIds = Array.from(
    new Set(
      (Array.isArray(src.excludedIds) ? src.excludedIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 100);
  const addedIds = Array.from(
    new Set(
      (Array.isArray(src.addedIds) ? src.addedIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 100);

  const roleOverrides = {};
  if (src.roleOverrides && typeof src.roleOverrides === 'object') {
    Object.entries(src.roleOverrides).forEach(([id, role]) => {
      const cid = String(id || '').trim();
      const cr = String(role || '').trim().toLowerCase();
      if (cid && (cr === 'qc_inspector' || cr === 'production')) {
        roleOverrides[cid] = cr;
      }
    });
  }

  const qcWeightOverrides = {};
  if (src.qcWeightOverrides && typeof src.qcWeightOverrides === 'object') {
    Object.entries(src.qcWeightOverrides).forEach(([id, val]) => {
      const cid = String(id || '').trim();
      if (!cid || val === '' || val === null || val === undefined) return;
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) {
        qcWeightOverrides[cid] = round2(n);
      }
    });
  }

  const egpOverrides = {};
  if (src.egpOverrides && typeof src.egpOverrides === 'object') {
    Object.entries(src.egpOverrides).forEach(([id, val]) => {
      const cid = String(id || '').trim();
      if (!cid || val === '' || val === null || val === undefined) return;
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) {
        egpOverrides[cid] = round2(n);
      }
    });
  }

  return {
    excludedIds,
    addedIds,
    roleOverrides,
    qcWeightOverrides,
    egpOverrides,
  };
}

export function hasQualityDayOverrides(overrides = null) {
  const ov = normalizeQualityDayOverrides(overrides);
  return (
    ov.excludedIds.length > 0 ||
    ov.addedIds.length > 0 ||
    Object.keys(ov.roleOverrides).length > 0 ||
    Object.keys(ov.qcWeightOverrides).length > 0 ||
    Object.keys(ov.egpOverrides).length > 0
  );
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
 * Classifies a production employee's attendance status on `isoDate`.
 * Returns `{ status: 'present' | 'half_day' | 'absent' | 'leave', leaveType }`.
 */
export function getEmployeeAttendanceStatusOnDate(
  emp,
  isoDate,
  attendanceLogs = [],
  leaveRequests = []
) {
  const empId = String(emp?.id || '').trim();
  const cleanDate = String(isoDate || '').trim().slice(0, 10);
  if (!empId || !ISO_DATE_RE.test(cleanDate)) {
    return { status: 'absent', leaveType: '' };
  }

  let hasHalfDay = false;
  let hasAbsence = false;
  (Array.isArray(attendanceLogs) ? attendanceLogs : []).forEach((log) => {
    if (!log || typeof log !== 'object') return;
    if (String(log.employeeId || '').trim() !== empId) return;
    if (String(log.status || 'active').toLowerCase() === 'rejected') return;
    if (String(log.date || '').trim().slice(0, 10) !== cleanDate) return;
    const t = String(log.type || log.eventType || '').trim().toLowerCase();
    if (t === 'absent' || t === 'absence' || t === 'unpaid_absence') hasAbsence = true;
    else if (t === 'half_day') hasHalfDay = true;
  });

  if (hasAbsence) return { status: 'absent', leaveType: '' };

  const matchedLeave = (Array.isArray(leaveRequests) ? leaveRequests : []).find((req) => {
    if (!req || typeof req !== 'object') return false;
    if (String(req.employeeId || '').trim() !== empId) return false;
    if (String(req.status || '').trim().toLowerCase() !== 'approved') return false;
    const start = String(req.startDate || req.fromDate || '').trim().slice(0, 10);
    const end = String(req.endDate || req.toDate || start).trim().slice(0, 10);
    if (!ISO_DATE_RE.test(start)) return false;
    return cleanDate >= start && cleanDate <= (ISO_DATE_RE.test(end) ? end : start);
  });
  if (matchedLeave) {
    return {
      status: 'leave',
      leaveType: String(matchedLeave.leaveType || matchedLeave.type || '').trim(),
    };
  }

  if (hasHalfDay) return { status: 'half_day', leaveType: '' };
  return { status: 'present', leaveType: '' };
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

  return getEmployeeAttendanceStatusOnDate(emp, cleanDate, attendanceLogs, leaveRequests).status === 'present';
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
  const pushEntry = (rawDate, rawVal) => {
    const d = String(rawDate || '').trim().slice(0, 10);
    if (!ISO_DATE_RE.test(d)) return;
    if (MONTH_KEY_RE.test(cleanMonth) && !d.startsWith(cleanMonth)) return;
    const obj = typeof rawVal === 'number' ? { count: rawVal, notes: '' } : rawVal || {};
    const count = Math.max(0, Number(obj.count || 0) || 0);
    const overrides = normalizeQualityDayOverrides(obj.overrides);
    const hasOv = hasQualityDayOverrides(overrides);
    if (count <= 0 && !hasOv) return;
    byDate.set(d, {
      date: d,
      count,
      notes: String(obj.notes || '').trim(),
      overrides,
    });
  };

  if (Array.isArray(dailyLogs)) {
    dailyLogs.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      pushEntry(item.date, item);
    });
  } else if (dailyLogs && typeof dailyLogs === 'object') {
    const srcMap =
      dailyLogs.days && typeof dailyLogs.days === 'object' ? dailyLogs.days : dailyLogs;
    Object.entries(srcMap).forEach(([dateKey, val]) => pushEntry(dateKey, val));
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function buildQualityLookups({ productionProcesses = [], workOrders = [], stagedPallets = [], employees = [], cleanMonth = '' }) {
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

  const empById = new Map();
  const empByNormName = new Map();
  (Array.isArray(employees) ? employees : []).forEach((e) => {
    if (!e?.id) return;
    empById.set(String(e.id), e);
    if (e.nameAr) empByNormName.set(normText(e.nameAr), e);
    if (e.nameEn) empByNormName.set(normText(e.nameEn), e);
    if (e.name) empByNormName.set(normText(e.name), e);
  });

  return { processById, woById, palletsByDate, orderIdsWithPalletsByDate, ordersByDate, empById, empByNormName };
}

function evaluateSingleQualityDay({
  date,
  count = 0,
  notes = '',
  overrides = null,
  period,
  employees = [],
  departments = [],
  attendanceLogs = [],
  leaveRequests = [],
  lookups,
}) {
  const safeCount = Number.isFinite(Number(count)) && Number(count) > 0 ? Number(count) : 0;
  const ov = normalizeQualityDayOverrides(overrides);
  const hasOv = hasQualityDayOverrides(ov);
  const dailyPool = round4(safeCount * period.ratePerUnit);

  const { processById, woById, palletsByDate, orderIdsWithPalletsByDate, ordersByDate, empById, empByNormName } = lookups;

  // 1. Classify ALL active production employees employed on this date
  const autoEligibleMap = new Map();
  const attendanceStatusByEmpId = new Map();
  const halfDayEmployees = [];
  const absentEmployees = [];
  const leaveEmployees = [];
  const addedSet = new Set(ov.addedIds);
  const excludedSet = new Set(ov.excludedIds);

  (Array.isArray(employees) ? employees : []).forEach((emp) => {
    if (!emp || typeof emp !== 'object') return;
    if (emp.isRentalPlaceholder || emp.excludeFromPayroll) return;
    if (String(emp.id || '') === RENTAL_DRIVER_ID_PLACEHOLDER) return;
    if (emp.status === 'inactive' || emp.isActive === false) return;

    const joinDate = String(emp.hrProfile?.joinDate || emp.hrProfile?.hireDate || emp.hireDate || '')
      .trim()
      .slice(0, 10);
    if (ISO_DATE_RE.test(joinDate) && date < joinDate) return;

    const termDate = String(emp.hrProfile?.terminationDate || emp.terminationDate || '')
      .trim()
      .slice(0, 10);
    if (ISO_DATE_RE.test(termDate) && date > termDate) return;

    if (!isEmployeeInProductionDepartments(emp, period, departments)) return;

    const eid = String(emp.id);
    const attMeta = getEmployeeAttendanceStatusOnDate(emp, date, attendanceLogs, leaveRequests);
    attendanceStatusByEmpId.set(eid, attMeta.status);

    const summaryItem = {
      employeeId: eid,
      employeeCode: String(emp.employeeCode || eid).trim(),
      nameAr: String(emp.nameAr || emp.nameEn || eid).trim(),
      nameEn: String(emp.nameEn || emp.nameAr || eid).trim(),
      attendanceStatus: attMeta.status,
      leaveType: attMeta.leaveType || '',
    };

    if (attMeta.status === 'present') {
      autoEligibleMap.set(eid, emp);
    } else if (attMeta.status === 'half_day') {
      if (!addedSet.has(eid) || excludedSet.has(eid)) {
        halfDayEmployees.push(summaryItem);
      }
    } else if (attMeta.status === 'absent') {
      if (!addedSet.has(eid) || excludedSet.has(eid)) {
        absentEmployees.push(summaryItem);
      }
    } else if (attMeta.status === 'leave') {
      if (!addedSet.has(eid) || excludedSet.has(eid)) {
        leaveEmployees.push(summaryItem);
      }
    }
  });

  // Sort non-present lists alphabetically
  const sortAr = (a, b) => a.nameAr.localeCompare(b.nameAr, 'ar');
  halfDayEmployees.sort(sortAr);
  absentEmployees.sort(sortAr);
  leaveEmployees.sort(sortAr);

  // 2. Apply exclude/add overrides
  const eligibleMap = new Map();
  const autoExcludedEmployees = [];
  autoEligibleMap.forEach((emp, eid) => {
    if (excludedSet.has(eid)) {
      autoExcludedEmployees.push({
        employeeId: eid,
        employeeCode: String(emp.employeeCode || eid).trim(),
        nameAr: String(emp.nameAr || emp.nameEn || eid).trim(),
        nameEn: String(emp.nameEn || emp.nameAr || eid).trim(),
        attendanceStatus: 'present',
      });
    } else {
      eligibleMap.set(eid, emp);
    }
  });
  ov.addedIds.forEach((aid) => {
    if (excludedSet.has(aid)) return;
    if (eligibleMap.has(aid)) return;
    const empObj = empById.get(aid);
    if (empObj) {
      eligibleMap.set(aid, empObj);
    }
  });

  const eligibleNormNameMap = new Map();
  eligibleMap.forEach((emp, eid) => {
    if (emp.nameAr) eligibleNormNameMap.set(normText(emp.nameAr), eid);
    if (emp.nameEn) eligibleNormNameMap.set(normText(emp.nameEn), eid);
    if (emp.name) eligibleNormNameMap.set(normText(emp.name), eid);
  });

  const resolveEligibleEmpId = (w) => {
    if (!w) return '';
    const rawId = typeof w === 'object' ? String(w.workerId || w.id || '').trim() : '';
    if (rawId && eligibleMap.has(rawId)) return rawId;
    const rawName = typeof w === 'string' ? w : String(w.workerName || w.name || '').trim();
    if (rawName) {
      const nm = normText(rawName);
      if (eligibleNormNameMap.has(nm)) return eligibleNormNameMap.get(nm);
      const gEmp = empByNormName.get(nm);
      if (gEmp && eligibleMap.has(String(gEmp.id))) return String(gEmp.id);
    }
    if (rawId && empById.has(rawId)) {
      const eid = String(empById.get(rawId).id);
      if (eligibleMap.has(eid)) return eid;
    }
    return '';
  };

  // 3. Gather production records for this date (pallets primary, orders without pallets fallback)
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
        qty: Number(p.producedQtyLarge ?? p.qtyLarge ?? p.producedQty ?? p.qty ?? 0),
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
      qty: Number(wo.producedQtyLarge ?? wo.qtyLarge ?? wo.producedQty ?? wo.actualQty ?? wo.targetQty ?? 0),
      processId: String(wo.processId || wo.processCode || ''),
      stepStaffing: Array.isArray(wo.stepStaffing) ? wo.stepStaffing : [],
    })),
  ];

  const autoQcQtyByEmpId = new Map();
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
        autoQcQtyByEmpId.set(eid, round4((autoQcQtyByEmpId.get(eid) || 0) + sharePerInspector));
      });
    }
  });

  // 4. Apply role overrides (`qc_inspector` / `production`)
  const autoQcSet = new Set(qcPresenceSet);
  eligibleMap.forEach((_, eid) => {
    const rOv = ov.roleOverrides[eid];
    if (rOv === 'qc_inspector') {
      qcPresenceSet.add(eid);
    } else if (rOv === 'production') {
      qcPresenceSet.delete(eid);
    }
  });

  const qcIds = Array.from(qcPresenceSet);
  const otherIds = Array.from(eligibleMap.keys()).filter((eid) => !qcPresenceSet.has(eid));

  // 5. Pool split with 100% empty-group fallback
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

  // 6. Apply QC weight overrides
  const effectiveQcQtyByEmpId = new Map();
  qcIds.forEach((eid) => {
    if (ov.qcWeightOverrides[eid] !== undefined) {
      effectiveQcQtyByEmpId.set(eid, ov.qcWeightOverrides[eid]);
    } else {
      effectiveQcQtyByEmpId.set(eid, autoQcQtyByEmpId.get(eid) || 0);
    }
  });
  const totalQcQty = Array.from(effectiveQcQtyByEmpId.values()).reduce((s, v) => s + v, 0);

  const qcDetails = [];
  const prodDetails = [];
  const workers = [];

  qcIds.forEach((eid) => {
    const empObj = eligibleMap.get(eid);
    const autoQty = autoQcQtyByEmpId.get(eid) || 0;
    const attributedQty = effectiveQcQtyByEmpId.get(eid) || 0;
    const contribRatio = totalQcQty > 0 ? attributedQty / totalQcQty : 1 / qcIds.length;
    const autoShareEgp = round4(qcBudget * contribRatio);
    const hasManualEgp = ov.egpOverrides[eid] !== undefined;
    const shareEgp = hasManualEgp ? ov.egpOverrides[eid] : autoShareEgp;
    const unitShare = dailyPool > 0 ? round4(safeCount * (shareEgp / dailyPool)) : 0;

    const item = {
      employeeId: eid,
      employeeCode: String(empObj?.employeeCode || eid).trim(),
      nameAr: String(empObj?.nameAr || empObj?.nameEn || eid).trim(),
      nameEn: String(empObj?.nameEn || empObj?.nameAr || eid).trim(),
      name: String(empObj?.nameAr || empObj?.nameEn || eid).trim(),
      attendanceStatus: attendanceStatusByEmpId.get(eid) || 'other_dept',
      role: 'qc_inspector',
      autoRole: autoQcSet.has(eid) ? 'qc_inspector' : 'production',
      isAdded: addedSet.has(eid) && !autoEligibleMap.has(eid),
      isRoleOverridden: ov.roleOverrides[eid] !== undefined,
      isWeightOverridden: ov.qcWeightOverrides[eid] !== undefined,
      isManualShare: hasManualEgp,
      autoAttributedQty: round2(autoQty),
      attributedQty: round2(attributedQty),
      dayTotalQcQty: round2(totalQcQty),
      contributionPct: round2(contribRatio * 100),
      unitShare: round2(unitShare),
      autoEgpShare: round2(autoShareEgp),
      egpShare: round2(shareEgp),
    };
    qcDetails.push(item);
    workers.push(item);
  });

  if (otherIds.length > 0) {
    const eqRatio = 1 / otherIds.length;
    const autoShareEgp = round4(prodBudget * eqRatio);
    otherIds.forEach((eid) => {
      const empObj = eligibleMap.get(eid);
      const hasManualEgp = ov.egpOverrides[eid] !== undefined;
      const shareEgp = hasManualEgp ? ov.egpOverrides[eid] : autoShareEgp;
      const unitShare = dailyPool > 0 ? round4(safeCount * (shareEgp / dailyPool)) : 0;

      const item = {
        employeeId: eid,
        employeeCode: String(empObj?.employeeCode || eid).trim(),
        nameAr: String(empObj?.nameAr || empObj?.nameEn || eid).trim(),
        nameEn: String(empObj?.nameEn || empObj?.nameAr || eid).trim(),
        name: String(empObj?.nameAr || empObj?.nameEn || eid).trim(),
        attendanceStatus: attendanceStatusByEmpId.get(eid) || 'other_dept',
        role: 'production',
        autoRole: autoQcSet.has(eid) ? 'qc_inspector' : 'production',
        isAdded: addedSet.has(eid) && !autoEligibleMap.has(eid),
        isRoleOverridden: ov.roleOverrides[eid] !== undefined,
        isWeightOverridden: false,
        isManualShare: hasManualEgp,
        autoAttributedQty: round2(autoQcQtyByEmpId.get(eid) || 0),
        attributedQty: 0,
        dayTotalQcQty: round2(totalQcQty),
        contributionPct: round2(eqRatio * 100),
        unitShare: round2(unitShare),
        autoEgpShare: round2(autoShareEgp),
        egpShare: round2(shareEgp),
      };
      prodDetails.push(item);
      workers.push(item);
    });
  }

  qcDetails.sort((a, b) => b.egpShare - a.egpShare || a.nameAr.localeCompare(b.nameAr, 'ar'));
  prodDetails.sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  workers.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'qc_inspector' ? -1 : 1;
    if (a.role === 'qc_inspector' && b.egpShare !== a.egpShare) return b.egpShare - a.egpShare;
    return a.nameAr.localeCompare(b.nameAr, 'ar');
  });

  const fallbackMode =
    qcIds.length === 0 && otherIds.length > 0
      ? 'all_to_prod'
      : otherIds.length === 0 && qcIds.length > 0
      ? 'all_to_qc'
      : eligibleMap.size === 0
      ? 'no_eligible'
      : 'split';

  const hasActualProduction =
    dayPallets.length > 0 || dayFallbackOrders.length > 0 || dayProducedQty > 0;

  return {
    date,
    count: safeCount,
    notes,
    ratePerUnit: period.ratePerUnit,
    dailyPool: round2(dailyPool),
    hasActualProduction,
    palletCount: dayPallets.length,
    workOrderCount: dayFallbackOrders.length,
    dayProducedQty: round2(dayProducedQty),
    totalQcQty: round2(totalQcQty),
    eligibleCount: eligibleMap.size,
    qcCount: qcIds.length,
    otherCount: otherIds.length,
    qcBudget: round2(qcBudget),
    prodBudget: round2(prodBudget),
    fallbackMode,
    hasOverrides: hasOv,
    overrides: ov,
    autoExcludedEmployees,
    halfDayEmployees,
    absentEmployees,
    leaveEmployees,
    qcDetails,
    prodDetails,
    workers,
  };
}

/**
 * Pure single-day breakdown helper for live inline previews (even when count === 0).
 */
export function computeQualityDayBreakdown({
  date = '',
  count = 0,
  notes = '',
  overrides = null,
  stagedPallets = [],
  workOrders = [],
  productionProcesses = [],
  employees = [],
  departments = [],
  attendanceLogs = [],
  leaveRequests = [],
  config = {},
} = {}) {
  const cleanDate = String(date || '').trim().slice(0, 10);
  const cleanMonth = ISO_DATE_RE.test(cleanDate) ? cleanDate.slice(0, 7) : '';
  const periods = recomputeContinuousQualityPeriods(
    Array.isArray(config?.qualityPeriods) && config.qualityPeriods.length > 0
      ? config.qualityPeriods
      : [DEFAULT_QUALITY_COMMISSION_PERIOD]
  );
  const period = resolveQualityPeriodForDate(periods, cleanDate);
  const lookups = buildQualityLookups({
    productionProcesses,
    workOrders,
    stagedPallets,
    employees,
    cleanMonth,
  });
  return evaluateSingleQualityDay({
    date: cleanDate,
    count,
    notes,
    overrides,
    period,
    employees,
    departments,
    attendanceLogs,
    leaveRequests,
    lookups,
  });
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
  const lookups = buildQualityLookups({
    productionProcesses,
    workOrders,
    stagedPallets,
    employees,
    cleanMonth,
  });

  const logEntries = normalizeDailyLogsList(dailyLogs, cleanMonth);
  const monthNum = MONTH_KEY_RE.test(cleanMonth) ? Number(cleanMonth.slice(5, 7)) : 0;
  const description = monthNum
    ? `عمولة جودة إنتاج عن شهر ${monthNum}`
    : 'عمولة جودة إنتاج';

  const workerAggMap = new Map();
  const ensureWorker = (w, roundingMode) => {
    const id = String(w.employeeId);
    if (!workerAggMap.has(id)) {
      workerAggMap.set(id, {
        key: id,
        employeeId: id,
        employeeCode: String(w.employeeCode || id).trim(),
        nameAr: String(w.nameAr || w.nameEn || id).trim(),
        nameEn: String(w.nameEn || w.nameAr || id).trim(),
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

  logEntries.forEach(({ date, count, notes, overrides }) => {
    if (count <= 0 && !hasQualityDayOverrides(overrides)) return;
    const period = resolveQualityPeriodForDate(periods, date);
    const dl = evaluateSingleQualityDay({
      date,
      count,
      notes,
      overrides,
      period,
      employees,
      departments,
      attendanceLogs,
      leaveRequests,
      lookups,
    });

    totalUnits = round2(totalUnits + dl.count);
    totalProducedQty = round2(totalProducedQty + dl.dayProducedQty);
    totalPool = round4(totalPool + dl.dailyPool);

    dl.workers.forEach((w) => {
      if (dl.count <= 0 && !w.isManualShare) return;
      const entry = ensureWorker(w, period.roundingMode);
      if (w.role === 'qc_inspector') {
        entry.qcDaysCount += 1;
        entry.totalQcProducedQty = round2(entry.totalQcProducedQty + w.attributedQty);
        entry.qcShareTotalRaw = round4(entry.qcShareTotalRaw + w.egpShare);
      } else {
        entry.prodDaysCount += 1;
        entry.prodShareTotalRaw = round4(entry.prodShareTotalRaw + w.egpShare);
      }
      entry.totalBeforeRounding = round4(entry.totalBeforeRounding + w.egpShare);
      entry.days.push({
        date,
        dailyUnits: dl.count,
        dailyPool: dl.dailyPool,
        role: w.role,
        attributedQty: w.attributedQty,
        dayTotalQcQty: w.dayTotalQcQty,
        contributionPct: w.contributionPct,
        unitShare: w.unitShare,
        egpShare: w.egpShare,
        isManualShare: w.isManualShare,
        isRoleOverridden: w.isRoleOverridden,
      });
    });

    dayLines.push(dl);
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
      daysLogged: dayLines.filter((d) => d.count > 0 || d.hasOverrides).length,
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
