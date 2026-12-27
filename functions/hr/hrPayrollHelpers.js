/**
 * Al-Tawoos ERP — HR Drop 4 Payroll & GL Helpers
 * Zero React / Firebase SDK imports — safe for Vite client bundle, Cloud Functions, and Node tests.
 * Keep in sync with functions/hr/hrPayrollHelpers.js.
 */

import {
  normalizeHrConfig,
  getMonthBounds,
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
  expenseBucket: 'admin', // 'factory' | 'sales' | 'admin'
  contractArticles: '',
  effectiveDate: '',
  updatedAt: '',
};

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

  return {
    baseSalary: Math.max(0, round2(src.baseSalary ?? 0)),
    incentives: Math.max(0, round2(src.incentives ?? 0)),
    bonuses: Math.max(0, round2(src.bonuses ?? 0)),
    allowances: Math.max(0, round2(src.allowances ?? 0)),
    expenseBucket: bucket,
    contractArticles: String(src.contractArticles || '').trim(),
    effectiveDate: toIsoDate(src.effectiveDate),
    updatedAt: String(src.updatedAt || '').trim(),
  };
}

/**
 * Returns fixed monthly gross salary (base + incentives + bonuses + allowances).
 */
export function computeMonthlyGrossSalary(struct = {}) {
  const s = normalizeSalaryStructure(struct);
  return round2(s.baseSalary + s.incentives + s.bonuses + s.allowances);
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
  const struct = normalizeSalaryStructure(employee?.hrProfile?.salaryStructure);
  const stdDays = Math.max(1, Number(wp.standardWorkDaysPerMonth || 26));
  const stdHours = Math.max(1, Number(wp.standardHoursPerDay || 8));

  const dailyRate = struct.baseSalary / stdDays;
  const hourlyRate = dailyRate / stdHours;

  // Attendance & Overtime for this employee in target month
  const empLogs = (Array.isArray(attendanceLogs) ? attendanceLogs : []).filter(
    (l) => l && String(l.employeeId) === empId
  );
  const attSummary = summarizeEmployeeMonthlyAttendance(empLogs, wp, cleanMonth);
  const att = attSummary.byEmployee[empId] || {
    unpaidAbsenceDays: 0,
    lateMinutesNet: 0,
    overtimeMinutes: 0,
    effectiveOvertimeMinutes: 0,
    overtimeHours: 0,
    effectiveOvertimeHours: 0,
    effectiveExtraDays: 0,
  };

  const overtimePay = round2(
    ((att.effectiveOvertimeMinutes ?? (att.effectiveOvertimeHours * 60)) / 60) * hourlyRate
  );
  const extraDayPay = round2(Number(att.effectiveExtraDays || 0) * dailyRate);
  const absenceDeduction = round2(att.unpaidAbsenceDays * dailyRate);
  const lateDeduction =
    wp.latePenaltyMode === 'none'
      ? 0
      : round2((att.lateMinutesNet / 60) * hourlyRate);

  // Approved unpaid leaves overlapping monthKey
  let unpaidLeaveDays = 0;
  for (const req of Array.isArray(leaveRequests) ? leaveRequests : []) {
    if (!req || String(req.employeeId) !== empId) continue;
    if (String(req.status || '').toLowerCase() !== 'approved') continue;
    if (String(req.leaveType || '').toLowerCase() !== 'unpaid') continue;
    const s = toIsoDate(req.startDate);
    const e = toIsoDate(req.endDate || req.startDate);
    if (!s || !e || s > monthEnd || e < monthStart) continue;
    const overlapStart = s < monthStart ? monthStart : s;
    const overlapEnd = e > monthEnd ? monthEnd : e;
    unpaidLeaveDays += countWorkingDaysBetween(overlapStart, overlapEnd, wp);
  }
  unpaidLeaveDays = round2(unpaidLeaveDays);
  const unpaidLeaveDeduction = round2(unpaidLeaveDays * dailyRate);

  // Social Insurance (active record for this employee in target month)
  let companySiShare = 0;
  let employeeSiShare = 0;
  let insurableWage = 0;
  const empSiRecords = (Array.isArray(socialInsuranceRecords) ? socialInsuranceRecords : []).filter(
    (r) => r && String(r.employeeId) === empId
  );
  for (const rec of empSiRecords) {
    const calc = computeSocialInsuranceContribution(rec, cfg, cleanMonth);
    if (calc.activeInMonth) {
      companySiShare = round2(companySiShare + calc.companyShare);
      employeeSiShare = round2(employeeSiShare + calc.employeeShare);
      insurableWage = round2(insurableWage + calc.clampedWage);
      break; // one active period per employee per month
    }
  }

  // Staff Loans / Advances available in custody_ledger
  const availableAdvanceBalance = Math.max(
    0,
    round2(Number(custodyLedgerDoc?.currentAdvanceBalance || 0))
  );

  // Active (non-rejected) Salary Deductions & Awards for this employee/month
  const adjSummary = summarizeEmployeeMonthlyAdjustments(salaryAdjustments, empId, cleanMonth, dailyRate);
  const awardsPay = adjSummary.awardsTotal;
  const disciplinaryDeductions = adjSummary.deductionsTotal;

  // Manual overrides (draft adjustments)
  const bonusAdjustment = round2(Number(overrides?.bonusAdjustment ?? 0));
  const otherDeductions = Math.max(0, round2(Number(overrides?.otherDeductions ?? 0)));
  const requestedLoanDeduction =
    overrides?.loanDeduction !== undefined && overrides?.loanDeduction !== null && overrides?.loanDeduction !== ''
      ? Math.max(0, round2(Number(overrides.loanDeduction)))
      : 0;
  const loanDeduction = round2(Math.min(availableAdvanceBalance, requestedLoanDeduction));

  const grossBeforeDeductions = round2(
    struct.baseSalary +
      struct.incentives +
      struct.bonuses +
      struct.allowances +
      awardsPay +
      bonusAdjustment +
      overtimePay +
      extraDayPay
  );
  const attendanceAndLeaveDeductions = round2(
    absenceDeduction + lateDeduction + unpaidLeaveDeduction + disciplinaryDeductions + otherDeductions
  );
  const netEarnings = round2(Math.max(0, grossBeforeDeductions - attendanceAndLeaveDeductions));
  const netPay = round2(Math.max(0, netEarnings - employeeSiShare - loanDeduction));

  const paymentMethod =
    employee?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';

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
    bankAccountSummary: paymentMethod === 'bank_transfer'
      ? String(employee?.hrProfile?.bankAccount?.iban || employee?.hrProfile?.bankAccount?.accountNumber || '')
      : '',
    baseSalary: struct.baseSalary,
    incentives: struct.incentives,
    bonuses: struct.bonuses,
    allowances: struct.allowances,
    awardsPay,
    bonusAdjustment,
    overtimeHours: att.effectiveOvertimeHours,
    overtimeMinutes: att.effectiveOvertimeMinutes ?? round2(att.effectiveOvertimeHours * 60),
    overtimePay,
    extraDays: Number(att.effectiveExtraDays || 0),
    extraDayPay,
    unpaidAbsenceDays: att.unpaidAbsenceDays,
    absenceDeduction,
    lateMinutesNet: att.lateMinutesNet,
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
    if (l.paymentMethod === 'bank_transfer') bankNetTotal += np;
    else cashNetTotal += np;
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
 * - Dr: Factory/Sales/Admin Wages Expense (`netEarnings + companySiShare` per employee bucket)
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
} = {}) {
  const cfg = normalizeHrConfig(hrConfig);
  const gl = cfg.glLinks;
  const lines = Array.isArray(run?.lines) ? run.lines : [];
  const monthKey = String(run?.monthKey || '').trim().slice(0, 7);
  const entryId = `JE-PAY-${monthKey}`;
  const resolvedDate = toIsoDate(entryDate) || getMonthBounds(monthKey).monthEnd;

  // Group debits by expenseBucket
  const bucketTotals = { factory: 0, sales: 0, admin: 0 };
  let totalNetPay = 0;
  let totalSiPayable = 0;
  const loanCredits = [];

  for (const l of lines) {
    if (!l) continue;
    const netEarnings = round2(Number(l.netEarnings || 0));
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

  const jeLines = [];
  for (const meta of HR_EXPENSE_BUCKETS) {
    const amt = round2(bucketTotals[meta.value] || 0);
    if (amt <= 0) continue;
    jeLines.push({
      accountCode: gl[meta.glKey] || meta.defaultCode,
      accountNameAr: meta.labelAr.split(' (')[0],
      accountNameEn: meta.labelEn.split(' (')[0],
      nature: 'debit',
      debit: amt,
      credit: 0,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `إثبات أجور ورواتب وحصة شركة تأمينات — ${monthKey}`,
    });
  }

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
    descriptionAr: `إثبات استحقاق رواتب شهر ${monthKey} (${lines.length} موظف)`,
    descriptionEn: `Monthly payroll accrual for ${monthKey} (${lines.length} employees)`,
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
