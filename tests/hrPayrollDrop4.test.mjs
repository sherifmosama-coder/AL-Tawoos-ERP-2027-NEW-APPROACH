import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_HR_CONFIG } from '../src/utils/hrDrop2And3Helpers.js';
import {
  normalizeSalaryStructure,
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
        baseSalary: 10400, // 26 days → 400/day, 8 hrs → 50/hr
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
      // Tuesday 2026-06-09: 120m OT × 1.35 = 162m (2.7h) → 135 EGP; 60m late (>15m grace → FULL 60m charged!) → 50 EGP
      { employeeId: 'EMP-1', date: '2026-06-09', type: 'overtime', overtimeMinutes: 120, lateMinutes: 60 },
      // Wednesday 2026-06-10: absent 1 day → 400 EGP
      { employeeId: 'EMP-1', date: '2026-06-10', type: 'absent' },
    ],
    leaveRequests: [
      // Approved unpaid leave 1 working day (2026-06-11 Thu) → 400 EGP
      { employeeId: 'EMP-1', leaveType: 'unpaid', status: 'approved', startDate: '2026-06-11', endDate: '2026-06-11' },
    ],
    custodyLedgerDoc: { currentAdvanceBalance: 500 },
    monthKey: '2026-06',
    overrides: { bonusAdjustment: 200, otherDeductions: 100, loanDeduction: 800 }, // clamped to 500!
  });

  assert.equal(line.overtimePay, 135);
  assert.equal(line.absenceDeduction, 400);
  assert.equal(line.lateDeduction, 50);
  assert.equal(line.unpaidLeaveDeduction, 400);
  assert.equal(line.companySiShare, 1875);
  assert.equal(line.employeeSiShare, 1100);
  assert.equal(line.loanDeduction, 500);
  // grossBefore = 10400 + 600 + 200 + 135 = 11335
  // att/leave/other = 400 + 50 + 400 + 100 = 950
  // netEarnings = 10385
  // netPay = 10385 - 1100 - 500 = 8785
  assert.equal(line.netEarnings, 10385);
  assert.equal(line.netPay, 8785);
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
