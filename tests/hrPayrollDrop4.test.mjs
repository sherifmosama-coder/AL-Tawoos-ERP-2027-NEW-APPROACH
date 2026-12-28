import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_HR_CONFIG } from '../src/utils/hrDrop2And3Helpers.js';
import {
  normalizeSalaryStructure,
  normalizeContinuousSalaryHistory,
  computeMonthlyGrossSalary,
  computeEmployeePayrollLine,
  summarizePayrollLines,
  buildPayrollAccrualJournalEntry,
} from '../src/utils/hrPayrollHelpers.js';
import { computeHrPayrollPendingAlerts } from '../src/utils/smartWatchersCore.js';

test('normalizeSalaryStructure & computeMonthlyGrossSalary handle defaults and buckets', () => {
  const s = normalizeSalaryStructure({
    baseSalary: 10000,
    incentives: 1500,
    bonuses: 500,
    allowances: 1000,
    expenseBucket: 'factory',
  });
  assert.equal(s.expenseBucket, 'factory');
  assert.equal(computeMonthlyGrossSalary(s), 13000);

  const fallback = normalizeSalaryStructure({ baseSalary: -50, expenseBucket: 'unknown' });
  assert.equal(fallback.baseSalary, 0);
  assert.equal(fallback.expenseBucket, 'admin');
});

test('computeEmployeePayrollLine computes OT, absence, late, unpaid leave, SI, and capped loan deduction', () => {
  const emp = {
    id: 'EMP-1',
    employeeCode: 'EMP-001',
    nameAr: 'أحمد',
    nameEn: 'Ahmed',
    hrProfile: {
      paymentMethod: 'bank_transfer',
      bankAccount: { iban: 'EG001234' },
      salaryStructure: {
        baseSalary: 12000, // 30 days → 400/day
        incentives: 600,
        bonuses: 0,
        allowances: 0,
        expenseBucket: 'factory',
      },
    },
  };

  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: DEFAULT_HR_CONFIG,
    socialInsuranceRecords: [
      { employeeId: 'EMP-1', startDate: '2026-01-01', insurableWage: 10000, status: 'active' },
    ],
    attendanceLogs: [
      // Default rule: 60m = 0.125 day → 120m OT = 0.25d (100 EGP); 60m late = 0.125d (50 EGP)
      { employeeId: 'EMP-1', date: '2027-06-08', type: 'overtime', overtimeMinutes: 120, lateMinutes: 60 },
      // Wednesday 2027-06-09: absent 1 day → 400 EGP
      { employeeId: 'EMP-1', date: '2027-06-09', type: 'absent' },
    ],
    leaveRequests: [
      // Approved unpaid leave 1 working day (2027-06-10 Thu) → 400 EGP
      { employeeId: 'EMP-1', leaveType: 'unpaid', status: 'approved', startDate: '2027-06-10', endDate: '2027-06-10' },
    ],
    custodyLedgerDoc: { currentAdvanceBalance: 500 },
    monthKey: '2027-06',
    overrides: { bonusAdjustment: 200, otherDeductions: 100, loanDeduction: 800 }, // clamped to 500!
  });

  assert.equal(line.overtimePay, 100);
  assert.equal(line.absenceDeduction, 400);
  assert.equal(line.lateDeduction, 50);
  assert.equal(line.unpaidLeaveDeduction, 400);
  assert.equal(line.companySiShare, 1875);
  assert.equal(line.employeeSiShare, 1100);
  assert.equal(line.loanDeduction, 500);
  // grossBefore = 12000 + 600 + 200 + 100 = 12900
  // att/leave/other = 400 + 50 + 400 + 100 = 950
  // netEarnings = 11950
  // netPay = 11950 - 1100 - 500 = 10350
  assert.equal(line.netEarnings, 11950);
  assert.equal(line.netPay, 10350);
  assert.equal(line.paymentMethod, 'bank_transfer');
});

test('buildPayrollAccrualJournalEntry produces strictly balanced GL entry across buckets & loan subledgers', () => {
  const lines = [
    {
      employeeId: 'E1',
      employeeNameAr: 'أحمد',
      expenseBucket: 'factory',
      paymentMethod: 'cash',
      netEarnings: 10000,
      companySiShare: 1875,
      employeeSiShare: 1100,
      loanDeduction: 500,
      netPay: 8400,
    },
    {
      employeeId: 'E2',
      employeeNameAr: 'سارة',
      expenseBucket: 'sales',
      paymentMethod: 'bank_transfer',
      netEarnings: 12000,
      companySiShare: 2250,
      employeeSiShare: 1320,
      loanDeduction: 0,
      netPay: 10680,
    },
  ];
  const totals = summarizePayrollLines(lines);
  assert.equal(totals.cashNetTotal, 8400);
  assert.equal(totals.bankNetTotal, 10680);
  assert.equal(totals.totalNetPay, 19080);

  const je = buildPayrollAccrualJournalEntry({
    run: { id: 'PAY-2026-06', monthKey: '2026-06', lines, isTaxOfficial: true },
    hrConfig: DEFAULT_HR_CONFIG,
    actorName: 'Admin',
  });

  assert.equal(je.id, 'JE-PAY-2026-06');
  assert.equal(je.isBalanced, true);
  assert.equal(je.totalDebit, je.totalCredit);
  assert.equal(je.totalDebit, 26125); // (10000+1875) + (12000+2250)

  const drFactory = je.lines.find((l) => l.accountCode === '3010201');
  const drSales = je.lines.find((l) => l.accountCode === '3020101');
  const crAccrued = je.lines.find((l) => l.accountCode === '2020301');
  const crSi = je.lines.find((l) => l.accountCode === '2020204');
  const crLoan = je.lines.find((l) => l.accountCode === '1020402');

  assert.equal(drFactory.debit, 11875);
  assert.equal(drSales.debit, 14250);
  assert.equal(crAccrued.credit, 19080);
  assert.equal(crSi.credit, 6545); // 1875+1100+2250+1320
  assert.equal(crLoan.credit, 500);
  assert.equal(crLoan.subledgerType, 'worker');
  assert.equal(crLoan.subledgerId, 'E1');
});

test('computeHrPayrollPendingAlerts flags draft and approved-unpaid runs only', () => {
  const hits = computeHrPayrollPendingAlerts({
    payrollRuns: [
      { id: 'PAY-2026-12', monthKey: '2026-12', status: 'draft', totals: { employeeCount: 5, totalNetPay: 50000 } },
      { id: 'PAY-2026-11', monthKey: '2026-11', status: 'approved', cashPaid: true, bankPaid: false, totals: { cashNetTotal: 20000, bankNetTotal: 30000, totalNetPay: 50000 } },
      { id: 'PAY-2026-10', monthKey: '2026-10', status: 'approved', cashPaid: true, bankPaid: true, totals: { cashNetTotal: 20000, bankNetTotal: 30000 } },
      { id: 'PAY-2026-09', monthKey: '2026-09', status: 'paid', totals: { totalNetPay: 40000 } },
    ],
  });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'PAY-2026-12');
  assert.equal(hits[1].id, 'PAY-2026-11');
  assert.equal(hits[1].bankPending, true);
  assert.equal(hits[1].cashPending, false);
});

test('computeEmployeePayrollLine supports split Cash/Bank override with strict sum invariant', () => {
  const emp = {
    id: 'EMP-SPLIT',
    employeeCode: 'EMP-099',
    nameAr: 'أحمد',
    hrProfile: {
      paymentMethod: 'cash',
      salaryStructure: {
        baseSalary: 9000,
        expenseBucket: 'management',
      },
    },
  };
  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    overrides: { paymentMethod: 'split', bankPayAmount: 6000 },
  });
  assert.equal(line.paymentMethod, 'split');
  assert.equal(line.paymentOverridden, true);
  assert.equal(line.bankPayAmount, 6000);
  assert.equal(line.cashPayAmount, 3000);
  assert.equal(line.bankPayAmount + line.cashPayAmount, line.netPay);
  assert.equal(line.hasActiveSi, false);

  const totals = summarizePayrollLines([line]);
  assert.equal(totals.bankNetTotal, 6000);
  assert.equal(totals.cashNetTotal, 3000);
  assert.equal(totals.totalNetPay, 9000);
});

test('computeEmployeePayrollLine clamps loanDeduction to available advance and netEarnings - employeeSi', () => {
  const emp = {
    id: 'EMP-LOAN',
    hrProfile: {
      paymentMethod: 'cash',
      salaryStructure: { baseSalary: 5000, expenseBucket: 'cogs_labor' },
    },
  };
  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    custodyLedgerDoc: { currentAdvanceBalance: 1200 },
    overrides: { loanDeduction: 4000 },
  });
  assert.equal(line.loanDeduction, 1200);
  assert.equal(line.netPay, 3800);

  const lineOverNet = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    custodyLedgerDoc: { currentAdvanceBalance: 10000 },
    overrides: { loanDeduction: 9000 },
  });
  assert.equal(lineOverNet.loanDeduction, 5000);
  assert.equal(lineOverNet.netPay, 0);
});

test('computeEmployeePayrollLine sets hasActiveSi true when active social insurance record exists', () => {
  const emp = {
    id: 'EMP-SI',
    hrProfile: {
      paymentMethod: 'bank_transfer',
      salaryStructure: { baseSalary: 10000, expenseBucket: 'selling_admin' },
    },
  };
  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    socialInsuranceRecords: [
      {
        employeeId: 'EMP-SI',
        startDate: '2026-01-01',
        endDate: '',
        insurableWage: 5000,
      },
    ],
  });
  assert.equal(line.hasActiveSi, true);
  assert.ok(line.employeeSiShare > 0);
  assert.ok(line.companySiShare > 0);
});

test('computeEmployeePayrollLine reconciles paidDays, paidDaysEgp, allowances, OT/late, awards/deductions into netPay', () => {
  const emp = {
    id: 'EMP-RECON',
    hrProfile: {
      collar: 'pro',
      paymentMethod: 'cash',
      salaryStructure: {
        baseSalary: 9000, // 300/day
        expenseBucket: 'admin',
        allowanceItems: [
          { id: 'a1', label: 'بدل انتقال', amount: 1000, frequency: 'monthly' },
          { id: 'a2', label: 'بدل وجبة', amount: 50, frequency: 'daily' },
        ],
      },
    },
  };
  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    attendanceLogs: [
      { employeeId: 'EMP-RECON', date: '2026-12-03', type: 'absent' }, // -1 day
      { employeeId: 'EMP-RECON', date: '2026-12-06', type: 'half_day' }, // -0.5 day
    ],
    salaryAdjustments: [
      { id: 'adj1', employeeId: 'EMP-RECON', monthKey: '2026-12', kind: 'award', valueMode: 'fixed_egp', value: 500, status: 'active' },
      { id: 'adj2', employeeId: 'EMP-RECON', monthKey: '2026-12', kind: 'deduction', valueMode: 'fixed_egp', value: 200, status: 'active' },
    ],
    custodyLedgerDoc: { currentAdvanceBalance: 1000 },
    overrides: { loanDeduction: 400 },
  });

  assert.equal(line.paidDays, 28.5);
  assert.equal(line.monthlyAllowancePay, 1000);
  assert.equal(line.totalAllowancesEarned, round2(1000 + line.dailyAllowancePay));
  assert.equal(line.paidDaysEgp, round2(28.5 * 300 + 1000 + line.dailyAllowancePay));

  const recomputedNet = round2(
    line.paidDaysEgp +
      (line.awardsPay - line.disciplinaryDeductions) +
      (line.overtimePay - line.lateDeduction) -
      line.employeeSiShare -
      line.loanDeduction
  );
  assert.equal(line.netPay, recomputedNet);
});

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

test('computeEmployeePayrollLine auto-populates loanDeduction from scheduled installments due in monthKey', () => {
  const emp = {
    id: 'EMP-INST',
    hrProfile: {
      paymentMethod: 'cash',
      salaryStructure: { baseSalary: 12000, expenseBucket: 'admin' },
    },
  };
  const custodyLedgerDoc = {
    currentAdvanceBalance: 30000,
    activeAdvances: {
      'ADV-001': {
        id: 'ADV-001',
        status: 'active',
        installments: [
          { id: 'i1', monthKey: '2026-11', plannedAmount: 10000, status: 'deducted' },
          { id: 'i2', monthKey: '2026-12', plannedAmount: 5000, status: 'scheduled' },
          { id: 'i3', monthKey: '2027-01', plannedAmount: 5000, status: 'scheduled' },
        ],
      },
      'ADV-002': {
        id: 'ADV-002',
        status: 'partially_settled',
        installments: [
          { id: 'i4', monthKey: '2026-12', plannedAmount: 2500, status: 'scheduled' },
        ],
      },
    },
  };

  // No explicit override -> auto-fills 5000 + 2500 = 7500
  const autoLine = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    custodyLedgerDoc,
  });
  assert.equal(autoLine.scheduledInstallmentTotal, 7500);
  assert.equal(autoLine.scheduledInstallmentRefs.length, 2);
  assert.equal(autoLine.loanDeduction, 7500);
  assert.equal(autoLine.netPay, 4500);

  // Explicit General Admin override -> 0 wins over auto-filled schedule
  const overriddenLine = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: {},
    monthKey: '2026-12',
    custodyLedgerDoc,
    overrides: { loanDeduction: 0 },
  });
  assert.equal(overriddenLine.scheduledInstallmentTotal, 7500);
  assert.equal(overriddenLine.loanDeduction, 0);
  assert.equal(overriddenLine.netPay, 12000);
});

test('normalizeContinuousSalaryHistory deduplicates same effectiveDate, fixes endDates & orders newest-first', () => {
  const raw = [
    { id: '1', effectiveDate: '2026-12-27', endDate: '2026-12-27', baseSalary: 20000, changedAt: '2026-12-27T10:00:00Z' },
    { id: '2', effectiveDate: '2026-12-27', endDate: '', baseSalary: 22000, changedAt: '2026-12-27T12:00:00Z' },
    { id: '3', effectiveDate: '2026-09-01', endDate: '2026-09-01', baseSalary: 18000, changedAt: '2026-09-01T08:00:00Z' },
    { id: '4', effectiveDate: '2026-09-01', endDate: '', baseSalary: 19000, changedAt: '2026-09-01T09:00:00Z' },
  ];
  const out = normalizeContinuousSalaryHistory(raw);
  assert.equal(out.length, 2);
  // Newest-first active period
  assert.equal(out[0].id, '2');
  assert.equal(out[0].effectiveDate, '2026-12-27');
  assert.equal(out[0].endDate, '');
  assert.equal(out[0].baseSalary, 22000);
  // Prior period closed to day before next effectiveDate
  assert.equal(out[1].id, '4');
  assert.equal(out[1].effectiveDate, '2026-09-01');
  assert.equal(out[1].endDate, '2026-12-26');
  assert.equal(out[1].baseSalary, 19000);
});

test('hrReverseLeaveEncashment & employee/group payroll approve/reverse contracts are wired', async () => {
  const { readFileSync } = await import('node:fs');
  const indexSrc = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  assert.ok(indexSrc.includes('hrReverseLeaveEncashment'));

  const engineSrc = readFileSync(new URL('../functions/hr/hrPayrollEngine.js', import.meta.url), 'utf8');
  assert.ok(engineSrc.includes('getPayrollLineStatus'));
  assert.ok(engineSrc.includes('derivePayrollRunStatus'));
  assert.ok(engineSrc.includes('buildSubsetReversalJe'));
  assert.ok(engineSrc.includes('hr_payroll_employee_reversed'));
  assert.ok(engineSrc.includes('partially_approved'));

  const configSrc = readFileSync(new URL('../functions/hr/hrConfigAndInsuranceEngine.js', import.meta.url), 'utf8');
  assert.ok(configSrc.includes('export const hrReverseLeaveEncashment'));
  assert.ok(configSrc.includes('Reverse the employee\'s payroll first.'));
});
