/**
 * Al-Tawoos ERP — HR Drop 4 Payroll & GL Helpers
 * Zero React / Firebase SDK imports — safe for Vite client bundle, Cloud Functions, and Node tests.
 * Keep in sync with functions/hr/hrPayrollHelpers.js.
 */

import {
  normalizeHrConfig,
  getMonthBounds,
  PAYROLL_DAILY_RATE_DIVISOR,
  resolveEmployeeCategory,
  computeSocialInsuranceContribution,
  summarizeEmployeeMonthlyAttendance,
  countWorkingDaysBetween,
  summarizeEmployeeMonthlyAdjustments,
} from './hrDrop2And3Helpers.js';

export const HR_EXPENSE_BUCKETS = [
  { value: 'factory', labelAr: 'أجور المصنع والتشغيل (3010201)', labelEn: 'Factory & Operating (3010201)', glKey: 'factoryWagesAccountCode', defaultCode: '3010201' },
  { value: 'sales', labelAr: 'أجور البيع والتسويق (3020101)', labelEn: 'Sales & Marketing (3020101)', glKey: 'salesWagesAccountCode', defaultCode: '3020101' },
  { value: 'admin', labelAr: 'أجور عمومية وإدارية (3020201)', labelEn: 'General & Admin (3020201)', glKey: 'adminWagesAccountCode', defaultCode: '3020201' },
];

export const HR_EXPENSE_BUCKETS_MAP = Object.fromEntries(
  HR_EXPENSE_BUCKETS.map((b) => [b.value, b])
);

export const DEFAULT_SALARY_STRUCTURE = {
  baseSalary: 0,
  incentives: 0,
  bonuses: 0,
  allowances: 0,
  allowanceItems: [], // [{ id, label, amount, frequency: 'monthly' | 'daily' }]
  expenseBucket: 'admin', // 'factory' | 'sales' | 'admin'
  contractArticles: '',
  effectiveDate: '',
  endDate: '',
  updatedAt: '',
};

/**
 * Returns the ISO date string for the day immediately before `isoDate` (YYYY-MM-DD).
 */
export function getDayBeforeIsoDate(isoDate = '') {
  const s = toIsoDate(isoDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const dt = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

/**
 * Normalizes an array of named allowance rows (`monthly` | `daily`).
 */
export function normalizeAllowanceItems(rawItems, legacyAllowancesTotal = 0) {
  if (Array.isArray(rawItems) && rawItems.length > 0) {
    return rawItems
      .filter((it) => it && typeof it === 'object')
      .map((it, idx) => ({
        id: String(it.id || `alw_${idx + 1}`).trim(),
        label: String(it.label || it.name || '').trim(),
        amount: Math.max(0, round2(it.amount ?? 0)),
        frequency: String(it.frequency || 'monthly').toLowerCase() === 'daily' ? 'daily' : 'monthly',
      }))
      .filter((it) => it.amount > 0 || it.label);
  }
  const legacy = Math.max(0, round2(legacyAllowancesTotal ?? 0));
  if (legacy > 0) {
    return [{ id: 'alw_legacy', label: 'بدل شهري / Monthly Allowance', amount: legacy, frequency: 'monthly' }];
  }
  return [];
}

/**
 * Sums monthly and daily allowance items separately.
 */
export function summarizeAllowanceItems(allowanceItems = []) {
  let monthlyTotal = 0;
  let dailyRateTotal = 0;
  for (const it of Array.isArray(allowanceItems) ? allowanceItems : []) {
    const amt = Math.max(0, round2(it?.amount ?? 0));
    if (String(it?.frequency || 'monthly').toLowerCase() === 'daily') {
      dailyRateTotal = round2(dailyRateTotal + amt);
    } else {
      monthlyTotal = round2(monthlyTotal + amt);
    }
  }
  return { monthlyTotal, dailyRateTotal };
}

/**
 * Computes continuous salary history by closing the previous active entry's `endDate`
 * to `dayBefore(newEntry.effectiveDate)`.
 */
export function appendContinuousSalaryHistory(existingHistory = [], prevStruct = null, nextEffectiveDate = '', meta = {}) {
  const history = Array.isArray(existingHistory) ? existingHistory.map((h) => ({ ...h })) : [];
  const nextEff = toIsoDate(nextEffectiveDate);
  const closeDate = getDayBeforeIsoDate(nextEff);

  if (history.length > 0) {
    const lastIdx = history.length - 1;
    if (!history[lastIdx].endDate && closeDate) {
      history[lastIdx] = {
        ...history[lastIdx],
        endDate: closeDate >= (toIsoDate(history[lastIdx].effectiveDate) || '0000-01-01') ? closeDate : history[lastIdx].effectiveDate,
      };
    }
  } else if (prevStruct && (Number(prevStruct.baseSalary) > 0 || (Array.isArray(prevStruct.allowanceItems) && prevStruct.allowanceItems.length > 0))) {
    history.push({
      ...prevStruct,
      endDate: closeDate || '',
      archivedAt: meta.nowIso || new Date().toISOString(),
      archivedBy: meta.byId || '',
      archivedByName: meta.byName || '',
      reason: meta.reason || 'Previous salary structure',
    });
  }

  return history;
}

/**
 * Normalizes a salary history array into strictly continuous, non-overlapping periods:
 * - Keeps the latest edit (by `changedAt`) when multiple entries share the same `effectiveDate`.
 * - Sorts chronologically and sets each prior entry's `endDate = dayBefore(next.effectiveDate)`.
 * - Returns newest-first so index 0 is always the active period (`endDate: ''`).
 */
export function normalizeContinuousSalaryHistory(rawHistory = []) {
  const byEffDate = new Map();
  for (const raw of Array.isArray(rawHistory) ? rawHistory : []) {
    if (!raw || typeof raw !== 'object') continue;
    const eff = toIsoDate(raw.effectiveDate);
    if (!eff) continue;
    const existing = byEffDate.get(eff);
    if (!existing) {
      byEffDate.set(eff, { ...raw, effectiveDate: eff });
    } else {
      const prevTs = String(existing.changedAt || existing.archivedAt || '');
      const nextTs = String(raw.changedAt || raw.archivedAt || '');
      if (nextTs >= prevTs) {
        byEffDate.set(eff, { ...raw, effectiveDate: eff });
      }
    }
  }
  const asc = Array.from(byEffDate.values()).sort((a, b) =>
    a.effectiveDate.localeCompare(b.effectiveDate)
  );
  for (let i = 0; i < asc.length; i += 1) {
    if (i < asc.length - 1) {
      asc[i].endDate = getDayBeforeIsoDate(asc[i + 1].effectiveDate);
    } else {
      asc[i].endDate = '';
    }
  }
  return asc.reverse();
}

function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function toIsoDate(val) {
  return String(val || '').trim().slice(0, 10);
}

/**
 * Normalizes an employee's salary structure safely.
 */
export function normalizeSalaryStructure(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const bucket = ['factory', 'sales', 'admin'].includes(String(src.expenseBucket || '').toLowerCase())
    ? String(src.expenseBucket).toLowerCase()
    : 'admin';
  const allowanceItems = normalizeAllowanceItems(src.allowanceItems, src.allowances);
  const { monthlyTotal } = summarizeAllowanceItems(allowanceItems);

  return {
    baseSalary: Math.max(0, round2(src.baseSalary ?? 0)),
    incentives: Math.max(0, round2(src.incentives ?? 0)),
    bonuses: Math.max(0, round2(src.bonuses ?? 0)),
    allowances: monthlyTotal,
    allowanceItems,
    expenseBucket: bucket,
    contractArticles: String(src.contractArticles || '').trim(),
    effectiveDate: toIsoDate(src.effectiveDate),
    endDate: toIsoDate(src.endDate),
    updatedAt: String(src.updatedAt || '').trim(),
  };
}

/**
 * Returns fixed monthly gross salary (base + monthly allowances; daily allowances vary by attendance).
 */
export function computeMonthlyGrossSalary(struct = {}) {
  const s = normalizeSalaryStructure(struct);
  const { monthlyTotal } = summarizeAllowanceItems(s.allowanceItems);
  return round2(s.baseSalary + s.incentives + s.bonuses + monthlyTotal);
}

/**
 * Computes a single employee's monthly payroll line from live HR, Insurance, Attendance,
 * Unpaid Leaves, and Staff Loans (`custody_ledger`) data.
 */
export function computeEmployeePayrollLine({
  employee = {},
  hrConfig = {},
  socialInsuranceRecords = [],
  attendanceLogs = [],
  leaveRequests = [],
  salaryAdjustments = [],
  custodyLedgerDoc = null,
  monthKey = '',
  overrides = {},
} = {}) {
  const cfg = normalizeHrConfig(hrConfig);
  const wp = cfg.workPolicies;
  const { monthKey: cleanMonth, monthStart, monthEnd } = getMonthBounds(monthKey);

  const empId = String(employee?.id || employee?.employeeCode || '').trim();
  const empCategory = resolveEmployeeCategory(employee);
  const struct = normalizeSalaryStructure(employee?.hrProfile?.salaryStructure);
  const dailyRate = struct.baseSalary / PAYROLL_DAILY_RATE_DIVISOR;

  // Attendance & Overtime for this employee in target month
  const empLogs = (Array.isArray(attendanceLogs) ? attendanceLogs : []).filter(
    (l) => l && String(l.employeeId) === empId
  );
  const attSummary = summarizeEmployeeMonthlyAttendance(empLogs, wp, cleanMonth, { [empId]: empCategory });
  const att = attSummary.byEmployee[empId] || {
    unpaidAbsenceDays: 0,
    lateMinutesNet: 0,
    lateDayEquivalent: 0,
    overtimeMinutes: 0,
    overtimeDayEquivalent: 0,
    effectiveOvertimeMinutes: 0,
    overtimeHours: 0,
    effectiveOvertimeHours: 0,
    effectiveExtraDays: 0,
  };

  const overtimePay = round2(Number(att.overtimeDayEquivalent || 0) * dailyRate);
  const extraDayPay = round2(Number(att.effectiveExtraDays || 0) * dailyRate);
  const absenceDeduction = round2(att.unpaidAbsenceDays * dailyRate);
  const lateDeduction = round2(Number(att.lateDayEquivalent || 0) * dailyRate);

  // Approved unpaid & total approved leaves overlapping monthKey
  let unpaidLeaveDays = 0;
  let allApprovedLeaveDays = 0;
  const approvedLeaveDaysByType = {
    annual: 0,
    sick: 0,
    emergency: 0,
    unpaid: 0,
  };
  for (const req of Array.isArray(leaveRequests) ? leaveRequests : []) {
    if (!req || String(req.employeeId) !== empId) continue;
    if (String(req.status || '').toLowerCase() !== 'approved') continue;
    const s = toIsoDate(req.startDate);
    const e = toIsoDate(req.endDate || req.startDate);
    if (!s || !e || s > monthEnd || e < monthStart) continue;
    const overlapStart = s < monthStart ? monthStart : s;
    const overlapEnd = e > monthEnd ? monthEnd : e;
    const dCount = countWorkingDaysBetween(overlapStart, overlapEnd, wp);
    allApprovedLeaveDays += dCount;
    const lvType = String(req.leaveType || 'annual').toLowerCase();
    if (lvType === 'unpaid') {
      unpaidLeaveDays += dCount;
      approvedLeaveDaysByType.unpaid = round2(approvedLeaveDaysByType.unpaid + dCount);
    } else if (lvType === 'sick') {
      approvedLeaveDaysByType.sick = round2(approvedLeaveDaysByType.sick + dCount);
    } else if (lvType === 'emergency' || lvType === 'casual') {
      approvedLeaveDaysByType.emergency = round2(approvedLeaveDaysByType.emergency + dCount);
    } else {
      approvedLeaveDaysByType.annual = round2(approvedLeaveDaysByType.annual + dCount);
    }
  }
  unpaidLeaveDays = round2(unpaidLeaveDays);
  allApprovedLeaveDays = round2(allApprovedLeaveDays);
  const unpaidLeaveDeduction = round2(unpaidLeaveDays * dailyRate);

  // Allowances split: monthly (fixed) vs daily (present day = 1, half day = 1, extra day = 1; absent/leave = 0)
  const { monthlyTotal: monthlyAllowancePay, dailyRateTotal: dailyAllowanceRate } =
    summarizeAllowanceItems(struct.allowanceItems);
  const workingDaysInMonth = countWorkingDaysBetween(monthStart, monthEnd, wp);
  let fullAbsentDays = 0;
  let halfDaysCount = 0;
  for (const log of empLogs) {
    if (!log) continue;
    const d = toIsoDate(log.date);
    if (d < monthStart || d > monthEnd) continue;
    const lt = String(log.type || '').toLowerCase();
    if (lt === 'absent') fullAbsentDays += 1;
    else if (lt === 'half_day') halfDaysCount += 1;
  }
  const dailyAllowanceDays = Math.max(
    0,
    round2(workingDaysInMonth - fullAbsentDays - allApprovedLeaveDays + Number(att.effectiveExtraDays || 0))
  );
  const dailyAllowancePay = dailyAllowanceRate > 0 ? round2(dailyAllowanceDays * dailyAllowanceRate) : 0;

  // Social Insurance (active record for this employee in target month)
  let companySiShare = 0;
  let employeeSiShare = 0;
  let insurableWage = 0;
  let hasActiveSi = false;
  const empSiRecords = (Array.isArray(socialInsuranceRecords) ? socialInsuranceRecords : []).filter(
    (r) => r && String(r.employeeId) === empId
  );
  for (const rec of empSiRecords) {
    const calc = computeSocialInsuranceContribution(rec, cfg, cleanMonth);
    if (calc.activeInMonth) {
      hasActiveSi = true;
      companySiShare = round2(companySiShare + calc.companyShare);
      employeeSiShare = round2(employeeSiShare + calc.employeeShare);
      insurableWage = round2(insurableWage + calc.clampedWage);
      break; // one active period per employee per month
    }
  }

  // Staff Loans / Advances available in custody_ledger + scheduled installments due in this monthKey
  const availableAdvanceBalance = Math.max(
    0,
    round2(Number(custodyLedgerDoc?.currentAdvanceBalance || 0))
  );
  const scheduledInstallmentRefs = [];
  let scheduledInstallmentTotal = 0;
  const activeAdvancesMap =
    custodyLedgerDoc?.activeAdvances && typeof custodyLedgerDoc.activeAdvances === 'object'
      ? custodyLedgerDoc.activeAdvances
      : {};
  for (const [advId, adv] of Object.entries(activeAdvancesMap)) {
    if (!adv || String(adv.status || '') === 'reversed' || String(adv.status || '') === 'settled') continue;
    const insts = Array.isArray(adv.installments) ? adv.installments : [];
    for (const inst of insts) {
      if (!inst || String(inst.status || '') !== 'scheduled') continue;
      if (String(inst.monthKey || '').trim().slice(0, 7) !== cleanMonth) continue;
      const amt = Math.max(0, round2(Number(inst.plannedAmount ?? inst.amount ?? 0)));
      if (amt <= 0) continue;
      scheduledInstallmentRefs.push({
        advanceId: String(adv.id || advId),
        installmentId: String(inst.id || ''),
        plannedAmount: amt,
      });
      scheduledInstallmentTotal = round2(scheduledInstallmentTotal + amt);
    }
  }

  // Active (non-rejected) Salary Deductions, Regular Awards & Commissions for this employee/month
  const adjSummary = summarizeEmployeeMonthlyAdjustments(salaryAdjustments, empId, cleanMonth, dailyRate);
  const awardsPay = adjSummary.awardsTotal;
  const regularAwardsPay = adjSummary.regularAwardsTotal;
  const commissionsTotal = adjSummary.commissionsTotal;
  const commissionsByType = adjSummary.commissionsByType;
  const disciplinaryDeductions = adjSummary.deductionsTotal;

  // Manual overrides (draft adjustments — bonusAdjustment/otherDeductions kept for backward compatibility only)
  const bonusAdjustment = round2(Number(overrides?.bonusAdjustment ?? 0));
  const otherDeductions = Math.max(0, round2(Number(overrides?.otherDeductions ?? 0)));
  const hasExplicitLoanOverride =
    overrides?.loanDeduction !== undefined &&
    overrides?.loanDeduction !== null &&
    overrides?.loanDeduction !== '';
  const requestedLoanDeduction = hasExplicitLoanOverride
    ? Math.max(0, round2(Number(overrides.loanDeduction)))
    : scheduledInstallmentTotal;

  const grossBeforeDeductions = round2(
    struct.baseSalary +
      struct.incentives +
      struct.bonuses +
      monthlyAllowancePay +
      dailyAllowancePay +
      awardsPay +
      bonusAdjustment +
      overtimePay +
      extraDayPay
  );
  const attendanceAndLeaveDeductions = round2(
    absenceDeduction + lateDeduction + unpaidLeaveDeduction + disciplinaryDeductions + otherDeductions
  );
  const netEarnings = round2(Math.max(0, grossBeforeDeductions - attendanceAndLeaveDeductions));
  const maxAffordableLoan = Math.max(0, round2(netEarnings - employeeSiShare));
  const loanDeduction = round2(Math.min(availableAdvanceBalance, maxAffordableLoan, requestedLoanDeduction));
  const netPay = round2(Math.max(0, netEarnings - employeeSiShare - loanDeduction));

  const totalAllowancesEarned = round2(monthlyAllowancePay + dailyAllowancePay);
  const paidDays = round2(
    Math.max(
      0,
      PAYROLL_DAILY_RATE_DIVISOR -
        Number(att.unpaidAbsenceDays || 0) -
        unpaidLeaveDays +
        Number(att.effectiveExtraDays || 0)
    )
  );
  const paidDaysEgp = round2(paidDays * dailyRate + totalAllowancesEarned);

  const defaultPaymentMethod =
    employee?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';
  const rawOverrideMethod = String(overrides?.paymentMethod || '').toLowerCase();
  const hasMethodOverride = ['cash', 'bank_transfer', 'split'].includes(rawOverrideMethod);
  let paymentMethod = hasMethodOverride ? rawOverrideMethod : defaultPaymentMethod;
  let cashPayAmount = 0;
  let bankPayAmount = 0;
  if (paymentMethod === 'split') {
    const rawBank =
      overrides?.bankPayAmount !== undefined && overrides?.bankPayAmount !== null && overrides?.bankPayAmount !== ''
        ? Number(overrides.bankPayAmount)
        : Number(overrides?.cashPayAmount !== undefined ? netPay - Number(overrides.cashPayAmount) : netPay / 2);
    bankPayAmount = round2(Math.max(0, Math.min(netPay, Number.isFinite(rawBank) ? rawBank : 0)));
    cashPayAmount = round2(Math.max(0, netPay - bankPayAmount));
    if (bankPayAmount <= 0) paymentMethod = 'cash';
    else if (cashPayAmount <= 0) paymentMethod = 'bank_transfer';
  } else if (paymentMethod === 'bank_transfer') {
    bankPayAmount = netPay;
    cashPayAmount = 0;
  } else {
    cashPayAmount = netPay;
    bankPayAmount = 0;
  }
  const paymentOverridden = paymentMethod !== defaultPaymentMethod;

  return {
    employeeId: empId,
    employeeCode: String(employee?.employeeCode || empId),
    employeeNameAr: String(employee?.nameAr || employee?.nameEn || empId),
    employeeNameEn: String(employee?.nameEn || employee?.nameAr || empId),
    departmentId: String(
      employee?.departmentId ||
        (Array.isArray(employee?.departmentIds) ? employee.departmentIds[0] : '') ||
        ''
    ),
    expenseBucket: struct.expenseBucket,
    paymentMethod,
    defaultPaymentMethod,
    cashPayAmount,
    bankPayAmount,
    paymentOverridden,
    bankAccountSummary: bankPayAmount > 0
      ? String(employee?.hrProfile?.bankAccount?.iban || employee?.hrProfile?.bankAccount?.accountNumber || '')
      : '',
    hasActiveSi,
    baseSalary: struct.baseSalary,
    incentives: struct.incentives,
    bonuses: struct.bonuses,
    allowances: struct.allowances,
    allowanceItems: struct.allowanceItems || [],
    monthlyAllowancePay,
    dailyAllowanceRate,
    dailyAllowanceDays,
    dailyAllowancePay,
    totalAllowancesEarned,
    paidDays,
    paidDaysEgp,
    workingDaysInMonth,
    halfDaysCount,
    allApprovedLeaveDays,
    approvedLeaveDaysByType,
    awardsPay,
    regularAwardsPay,
    commissionsTotal,
    commissionsByType,
    bonusAdjustment,
    overtimeHours: att.effectiveOvertimeHours,
    overtimeMinutes: att.effectiveOvertimeMinutes ?? round2(att.effectiveOvertimeHours * 60),
    overtimeDayEquivalent: round2(Number(att.overtimeDayEquivalent || 0)),
    overtimePay,
    extraDays: Number(att.effectiveExtraDays || 0),
    extraDayPay,
    unpaidAbsenceDays: att.unpaidAbsenceDays,
    absenceDeduction,
    lateMinutesNet: att.lateMinutesNet,
    lateDayEquivalent: round2(Number(att.lateDayEquivalent || 0)),
    lateDeduction,
    unpaidLeaveDays,
    unpaidLeaveDeduction,
    disciplinaryDeductions,
    otherDeductions,
    grossBeforeDeductions,
    attendanceAndLeaveDeductions,
    netEarnings,
    insurableWage,
    companySiShare,
    employeeSiShare,
    totalSiPayable: round2(companySiShare + employeeSiShare),
    availableAdvanceBalance,
    scheduledInstallmentTotal,
    scheduledInstallmentRefs,
    loanDeduction,
    netPay,
    notes: String(overrides?.notes || '').trim(),
  };
}

/**
 * Aggregates monthly payroll totals across all employee lines.
 */
export function summarizePayrollLines(lines = []) {
  let employeeCount = 0;
  let totalBaseSalary = 0;
  let totalOvertimePay = 0;
  let totalGrossEarnings = 0;
  let totalCompanySiShare = 0;
  let totalEmployeeSiShare = 0;
  let totalLoanDeductions = 0;
  let totalNetPay = 0;
  let cashNetTotal = 0;
  let bankNetTotal = 0;

  for (const l of Array.isArray(lines) ? lines : []) {
    if (!l) continue;
    employeeCount += 1;
    totalBaseSalary += Number(l.baseSalary || 0);
    totalOvertimePay += Number(l.overtimePay || 0);
    totalGrossEarnings += Number(l.netEarnings || 0);
    totalCompanySiShare += Number(l.companySiShare || 0);
    totalEmployeeSiShare += Number(l.employeeSiShare || 0);
    totalLoanDeductions += Number(l.loanDeduction || 0);
    const np = Number(l.netPay || 0);
    totalNetPay += np;
    const hasSplitAmounts = l.cashPayAmount !== undefined || l.bankPayAmount !== undefined;
    if (hasSplitAmounts) {
      bankNetTotal += Number(l.bankPayAmount || 0);
      cashNetTotal += Number(l.cashPayAmount || 0);
    } else if (l.paymentMethod === 'bank_transfer') {
      bankNetTotal += np;
    } else {
      cashNetTotal += np;
    }
  }

  return {
    employeeCount,
    totalBaseSalary: round2(totalBaseSalary),
    totalOvertimePay: round2(totalOvertimePay),
    totalGrossEarnings: round2(totalGrossEarnings),
    totalCompanySiShare: round2(totalCompanySiShare),
    totalEmployeeSiShare: round2(totalEmployeeSiShare),
    totalSiPayable: round2(totalCompanySiShare + totalEmployeeSiShare),
    totalLoanDeductions: round2(totalLoanDeductions),
    totalNetPay: round2(totalNetPay),
    cashNetTotal: round2(cashNetTotal),
    bankNetTotal: round2(bankNetTotal),
  };
}

/**
 * Builds balanced double-entry Accrual Journal Entry (`JE-PAY-${monthKey}`) for a payroll run.
 * - Dr: Factory/Sales/Admin Wages Expense (`netEarnings + companySiShare` minus any cleared opening leave carryover liability)
 * - Dr: Accrued Leave Carryover (`2020305`) = opening liability draw-down for encashed carryover days
 *       (so ONLY the salary raise difference remains in Wages Expense!)
 * - Cr: Accrued Wages (`2020301`) = `totalNetPay`
 * - Cr: Social Insurance Authority (`2020204`) = `totalSiPayable`
 * - Cr: Staff Loans (`1020402`) = per-employee `loanDeduction` with worker subledger
 *
 * Guarantees `totalDebit === totalCredit` (`diff === 0`).
 */
export function buildPayrollAccrualJournalEntry({
  run = {},
  hrConfig = {},
  actorName = 'System',
  entryDate = '',
  openingLeaveClearItems = [],
} = {}) {
  const cfg = normalizeHrConfig(hrConfig);
  const gl = cfg.glLinks;
  const lines = Array.isArray(run?.lines) ? run.lines : [];
  const monthKey = String(run?.monthKey || '').trim().slice(0, 7);
  const entryId = `JE-PAY-${monthKey}`;
  const resolvedDate = toIsoDate(entryDate) || getMonthBounds(monthKey).monthEnd;

  // Map approved opening-carryover leave encashments being cleared in this payroll JE
  const leaveClearList = (Array.isArray(openingLeaveClearItems) ? openingLeaveClearItems : [])
    .filter((item) => item && round2(Number(item.liabilityClearEgp || 0)) > 0);
  const leaveClearTotal = round2(leaveClearList.reduce((s, it) => s + round2(Number(it.liabilityClearEgp || 0)), 0));
  const leaveRaiseVarianceTotal = round2(
    leaveClearList.reduce((s, it) => s + round2(Number(it.raiseVarianceEgp ?? (Number(it.encashAmountEgp || 0) - Number(it.liabilityClearEgp || 0)))), 0)
  );
  const bucketByEmp = new Map();

  // Group debits by expenseBucket
  const bucketTotals = { factory: 0, sales: 0, admin: 0 };
  let totalNetPay = 0;
  let totalSiPayable = 0;
  const loanCredits = [];

  for (const l of lines) {
    if (!l) continue;
    const companySi = round2(Number(l.companySiShare || 0));
    const employeeSi = round2(Number(l.employeeSiShare || 0));
    const loanDed = round2(Number(l.loanDeduction || 0));
    const netPay = round2(Number(l.netPay || 0));

    // Exact employee expense = netPay + employeeSi + loanDed + companySi
    // (Using this identity guarantees exact Dr === Cr even if netEarnings was clamped at 0)
    const employeeExpense = round2(netPay + employeeSi + loanDed + companySi);
    const bucket = ['factory', 'sales', 'admin'].includes(l.expenseBucket)
      ? l.expenseBucket
      : 'admin';
    if (l.employeeId) bucketByEmp.set(String(l.employeeId), bucket);

    bucketTotals[bucket] = round2(bucketTotals[bucket] + employeeExpense);
    totalNetPay = round2(totalNetPay + netPay);
    totalSiPayable = round2(totalSiPayable + companySi + employeeSi);

    if (loanDed > 0) {
      loanCredits.push({
        accountCode: gl.staffLoansAccountCode || '1020402',
        accountNameAr: 'السلف',
        accountNameEn: 'Staff Loans',
        nature: 'credit',
        debit: 0,
        credit: loanDed,
        subledgerType: 'worker',
        subledgerId: String(l.employeeId || ''),
        subledgerName: String(l.employeeNameAr || l.employeeNameEn || l.employeeId || ''),
        notes: `خصم سلفة من مسير رواتب ${monthKey}`,
      });
    }
  }

  // Subtract cleared opening leave carryover liability from each employee's expense bucket
  // so ONLY the salary raise delta stays in Wages Expense.
  const leaveLiabilityDebits = [];
  for (const item of leaveClearList) {
    const clearAmt = round2(Number(item.liabilityClearEgp || 0));
    const encAmt = round2(Number(item.encashAmountEgp || 0));
    const raiseDelta = round2(
      item.raiseVarianceEgp !== undefined ? Number(item.raiseVarianceEgp) : (encAmt - clearAmt)
    );
    const empId = String(item.employeeId || '');
    const bucket = bucketByEmp.get(empId) || (['factory', 'sales', 'admin'].includes(item.expenseBucket) ? item.expenseBucket : 'admin');
    bucketTotals[bucket] = round2(bucketTotals[bucket] - clearAmt);

    const empLabel = String(item.employeeNameAr || item.employeeNameEn || empId);
    const daysLabel = round2(Number(item.days || 0));
    const yrLabel = item.year ? ` ${item.year}` : '';
    const raiseTextAr =
      raiseDelta > 0.005
        ? `فرق زيادة الراتب المحمّل على المصروف: ${raiseDelta.toFixed(2)} ج.م`
        : raiseDelta < -0.005
        ? `وفر/انخفاض عن الرصيد الافتتاحي (رد للمصروف): ${Math.abs(raiseDelta).toFixed(2)} ج.م`
        : 'بدون فرق عن قيمة التقييم الافتتاحي';
    const raiseTextEn =
      raiseDelta > 0.005
        ? `raise variance expensed: ${raiseDelta.toFixed(2)} EGP`
        : raiseDelta < -0.005
        ? `decrease vs opening credited to expense: ${Math.abs(raiseDelta).toFixed(2)} EGP`
        : 'zero variance vs opening valuation';

    leaveLiabilityDebits.push({
      accountCode: gl.accruedLeaveCarryoverAccountCode || '2020305',
      accountNameAr: 'مخصص رصيد الإجازات المرحّل',
      accountNameEn: 'Accrued Leave Carryover',
      nature: 'debit',
      debit: clearAmt,
      credit: 0,
      subledgerType: 'worker',
      subledgerId: empId,
      subledgerName: empLabel,
      notes: `إقفال مخصص رصيد إجازات سنوية مرحّلة${yrLabel} (${daysLabel} يوم) للموظف ${empLabel} — المنصرف: ${encAmt.toFixed(2)} ج.م، المقفل من 2020305: ${clearAmt.toFixed(2)} ج.م، ${raiseTextAr} | Clearing opening leave carryover (${daysLabel}d) — paid: ${encAmt.toFixed(2)}, cleared 2020305: ${clearAmt.toFixed(2)}, ${raiseTextEn}`,
    });
  }

  const jeLines = [];
  for (const meta of HR_EXPENSE_BUCKETS) {
    const amt = round2(bucketTotals[meta.value] || 0);
    if (Math.abs(amt) <= 0.005) continue;
    const isNegative = amt < 0;
    jeLines.push({
      accountCode: gl[meta.glKey] || meta.defaultCode,
      accountNameAr: meta.labelAr.split(' (')[0],
      accountNameEn: meta.labelEn.split(' (')[0],
      nature: isNegative ? 'credit' : 'debit',
      debit: isNegative ? 0 : amt,
      credit: isNegative ? Math.abs(amt) : 0,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: isNegative
        ? `رد فرق تقييم رصيد إجازات مرحّلة أقل من المسجل افتتاحياً — ${monthKey}`
        : leaveClearTotal > 0
        ? `إثبات أجور ورواتب وحصة شركة تأمينات (بعد خصم مخصص الإجازات المرحّلة المقفل من 2020305 وتضمين فرق زيادة الراتب فقط) — ${monthKey}`
        : `إثبات أجور ورواتب وحصة شركة تأمينات — ${monthKey}`,
    });
  }

  jeLines.push(...leaveLiabilityDebits);

  if (totalNetPay > 0) {
    jeLines.push({
      accountCode: gl.accruedWagesAccountCode || '2020301',
      accountNameAr: 'أجور مستحقة',
      accountNameEn: 'Accrued Wages and Salaries',
      nature: 'credit',
      debit: 0,
      credit: totalNetPay,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `صافي رواتب مستحقة الصرف — ${monthKey}`,
    });
  }

  if (totalSiPayable > 0) {
    jeLines.push({
      accountCode: gl.socialInsurancePayableAccountCode || '2020204',
      accountNameAr: 'هيئة التأمينات الاجتماعية',
      accountNameEn: 'Social Insurance Authority',
      nature: 'credit',
      debit: 0,
      credit: totalSiPayable,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `حصة الشركة والموظفين المستحقة لهيئة التأمينات — ${monthKey}`,
    });
  }

  jeLines.push(...loanCredits);

  const totalDebit = round2(jeLines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCredit = round2(jeLines.reduce((s, l) => s + Number(l.credit || 0), 0));
  const nowIso = new Date().toISOString();
  const leaveDescAr =
    leaveClearTotal > 0
      ? ` — شاملة إقفال مخصص إجازات مرحّلة ${leaveClearTotal.toFixed(2)} ج.م من 2020305${leaveRaiseVarianceTotal !== 0 ? ` (فرق زيادة الراتب على المصروف: ${leaveRaiseVarianceTotal.toFixed(2)} ج.م)` : ''}`
      : '';
  const leaveDescEn =
    leaveClearTotal > 0
      ? ` — incl. clearing ${leaveClearTotal.toFixed(2)} EGP opening leave carryover from 2020305${leaveRaiseVarianceTotal !== 0 ? ` (raise variance expensed: ${leaveRaiseVarianceTotal.toFixed(2)} EGP)` : ''}`
      : '';

  return {
    id: entryId,
    entryNumber: entryId,
    sourceDocType: 'hr_payroll',
    sourceDocId: String(run?.id || `PAY-${monthKey}`),
    docLabelAr: 'قيد استحقاق مسير الرواتب والأجور',
    docLabelEn: 'Monthly Payroll Accrual Entry',
    entryDate: resolvedDate,
    accountingMonth: monthKey,
    referenceNumber: String(run?.id || `PAY-${monthKey}`),
    descriptionAr: `إثبات استحقاق رواتب شهر ${monthKey} (${lines.length} موظف)${leaveDescAr}`,
    descriptionEn: `Monthly payroll accrual for ${monthKey} (${lines.length} employees)${leaveDescEn}`,
    status: 'posted',
    lines: jeLines,
    totalDebit,
    totalCredit,
    isBalanced: Math.abs(totalDebit - totalCredit) <= 0.01,
    isTaxOfficial: Boolean(run?.isTaxOfficial),
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}
