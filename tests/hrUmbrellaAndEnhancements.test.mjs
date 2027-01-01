import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_HR_CONFIG,
  validateSocialInsuranceLawPeriods,
  resolveInsuranceLawPeriodForDate,
  computeSocialInsuranceContribution,
  getSubordinateEmployeeIds,
  getAncestorManagerIds,
  isEmployeeUnderUmbrella,
  resolveLeaveHierarchyStatus,
  summarizeEmployeeMonthlyAdjustments,
} from '../src/utils/hrDrop2And3Helpers.js';

import {
  computeEmployeePayrollLine,
  buildPayrollAccrualJournalEntry,
} from '../src/utils/hrPayrollHelpers.js';

import { getVisibleOrgChartEmployeeIds } from '../src/utils/hrHelpers.js';

test('validateSocialInsuranceLawPeriods enforces 1st→last-day boundaries and rejects overlaps or gaps', () => {
  const valid = validateSocialInsuranceLawPeriods([
    { id: 'p1', effectiveFrom: '2025-01-01', effectiveTo: '2025-12-31' },
    { id: 'p2', effectiveFrom: '2026-01-01', effectiveTo: '' },
  ]);
  assert.equal(valid.valid, true);

  const midMonth = validateSocialInsuranceLawPeriods([
    { id: 'p1', effectiveFrom: '2025-01-15', effectiveTo: '2025-12-30' },
  ]);
  assert.equal(midMonth.valid, false);
  assert.equal(midMonth.errors.length, 2);

  const gap = validateSocialInsuranceLawPeriods([
    { id: 'p1', effectiveFrom: '2025-01-01', effectiveTo: '2025-11-30' },
    { id: 'p2', effectiveFrom: '2026-01-01', effectiveTo: '' },
  ]);
  assert.equal(gap.valid, false);
  assert.ok(gap.errors.some((e) => /gap/i.test(e)));

  const overlap = validateSocialInsuranceLawPeriods([
    { id: 'p1', effectiveFrom: '2025-01-01', effectiveTo: '2026-01-31' },
    { id: 'p2', effectiveFrom: '2026-01-01', effectiveTo: '' },
  ]);
  assert.equal(overlap.valid, false);
  assert.ok(overlap.errors.some((e) => /overlap/i.test(e)));

  const openEarly = validateSocialInsuranceLawPeriods([
    { id: 'p1', effectiveFrom: '2025-01-01', effectiveTo: '' },
    { id: 'p2', effectiveFrom: '2026-01-01', effectiveTo: '' },
  ]);
  assert.equal(openEarly.valid, false);
});

test('resolveInsuranceLawPeriodForDate flags fallback when date is outside configured brackets', () => {
  const rates = [
    { id: 'law_2025', effectiveFrom: '2025-01-01', effectiveTo: '2025-12-31', minInsurableWage: 2300, maxInsurableWage: 14500, companyRatePct: 18.75, employeeRatePct: 11 },
  ];
  const exact = resolveInsuranceLawPeriodForDate(rates, '2025-06-15');
  assert.equal(exact.usedFallbackLawPeriod, false);

  const fallback = resolveInsuranceLawPeriodForDate(rates, '2026-06-15');
  assert.equal(fallback.usedFallbackLawPeriod, true);
  assert.equal(fallback.period.id, 'law_2025');

  const calc = computeSocialInsuranceContribution(
    { startDate: '2026-01-01', insurableWage: 5000, status: 'active' },
    { ...DEFAULT_HR_CONFIG, socialInsuranceRates: rates },
    '2026-06'
  );
  assert.equal(calc.usedFallbackLawPeriod, true);
});

test('Org umbrella & ancestor helpers traverse multi-level multi-manager trees safely', () => {
  const employees = [
    { id: 'CEO', managerIds: [], linkedUserId: 'U_CEO' },
    { id: 'MGR_A', managerIds: ['CEO'], linkedUserId: 'U_MGR_A' },
    { id: 'MGR_B', managerIds: ['CEO'], linkedUserId: 'U_MGR_B' },
    { id: 'EMP_1', managerIds: ['MGR_A', 'MGR_B'], linkedUserId: '' },
    { id: 'EMP_2', managerIds: ['EMP_1'], linkedUserId: '' },
  ];

  const ceoSubs = getSubordinateEmployeeIds('CEO', employees);
  assert.deepEqual(new Set(ceoSubs), new Set(['MGR_A', 'MGR_B', 'EMP_1', 'EMP_2']));

  const mgrASubs = getSubordinateEmployeeIds('MGR_A', employees);
  assert.deepEqual(new Set(mgrASubs), new Set(['EMP_1', 'EMP_2']));

  assert.equal(isEmployeeUnderUmbrella('MGR_A', 'EMP_2', employees, false), true);
  assert.equal(isEmployeeUnderUmbrella('MGR_A', 'MGR_B', employees, false), false);
  assert.equal(isEmployeeUnderUmbrella('MGR_A', 'MGR_A', employees, false), false);
  assert.equal(isEmployeeUnderUmbrella('MGR_A', 'CEO', employees, true), true);

  const ancestors = getAncestorManagerIds('EMP_1', employees);
  assert.deepEqual(new Set(ancestors.map((a) => a.employeeId)), new Set(['MGR_A', 'MGR_B', 'CEO']));
});

test('resolveLeaveHierarchyStatus applies immediate approval + higher-manager veto', () => {
  assert.equal(resolveLeaveHierarchyStatus({}), 'pending');
  assert.equal(resolveLeaveHierarchyStatus({ MGR_A: { decision: 'approved' } }), 'approved');
  assert.equal(
    resolveLeaveHierarchyStatus({
      MGR_A: { decision: 'approved' },
      CEO: { decision: 'rejected' },
    }),
    'rejected'
  );
});

test('Salary adjustments (fixed & days-based) exclude rejected entries and feed balanced payroll JE', () => {
  const emp = {
    id: 'E1',
    employeeCode: 'EMP-001',
    nameAr: 'علي',
    nameEn: 'Ali',
    hrProfile: {
      paymentMethod: 'cash',
      salaryStructure: {
        baseSalary: 6000, // 30 days → 200/day
        incentives: 0,
        bonuses: 0,
        allowances: 0,
        expenseBucket: 'factory',
      },
    },
  };

  const salaryAdjustments = [
    { employeeId: 'E1', monthKey: '2026-06', kind: 'award', valueMode: 'fixed_egp', value: 300, status: 'active' },
    { employeeId: 'E1', monthKey: '2026-06', kind: 'deduction', valueMode: 'days', value: 1.5, status: 'active' }, // 300
    { employeeId: 'E1', monthKey: '2026-06', kind: 'deduction', valueMode: 'days', value: 5, status: 'rejected' }, // vetoed!
  ];

  const adjSum = summarizeEmployeeMonthlyAdjustments(salaryAdjustments, 'E1', '2026-06', 200);
  assert.equal(adjSum.awardsTotal, 300);
  assert.equal(adjSum.deductionsTotal, 300);

  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: DEFAULT_HR_CONFIG,
    salaryAdjustments,
    monthKey: '2026-06',
  });
  assert.equal(line.awardsPay, 300);
  assert.equal(line.disciplinaryDeductions, 300);
  assert.equal(line.netEarnings, 6000);

  const je = buildPayrollAccrualJournalEntry({
    run: { id: 'PAY-2026-06', monthKey: '2026-06', lines: [line] },
    hrConfig: DEFAULT_HR_CONFIG,
  });
  assert.equal(je.isBalanced, true);
  assert.equal(je.totalDebit, je.totalCredit);
});

test('getVisibleOrgChartEmployeeIds shows self + superiors + subordinates for non-admins and all for general admin', () => {
  const employees = [
    { id: 'CEO', managerIds: [] },
    { id: 'MGR_A', managerIds: ['CEO'] },
    { id: 'MGR_B', managerIds: ['CEO'] },
    { id: 'EMP_1', managerIds: ['MGR_A'] },
    { id: 'EMP_2', managerIds: ['EMP_1'] },
    { id: 'PEER_SUB', managerIds: ['MGR_B'] },
  ];

  // General admin sees everyone
  assert.deepEqual(
    new Set(getVisibleOrgChartEmployeeIds('MGR_A', employees, true)),
    new Set(['CEO', 'MGR_A', 'MGR_B', 'EMP_1', 'EMP_2', 'PEER_SUB'])
  );

  // MGR_A sees CEO (superior), self (MGR_A), EMP_1 & EMP_2 (subordinates), NOT MGR_B or PEER_SUB
  assert.deepEqual(
    new Set(getVisibleOrgChartEmployeeIds('MGR_A', employees, false)),
    new Set(['CEO', 'MGR_A', 'EMP_1', 'EMP_2'])
  );

  // Leaf employee sees self + ancestors only
  assert.deepEqual(
    new Set(getVisibleOrgChartEmployeeIds('EMP_2', employees, false)),
    new Set(['CEO', 'MGR_A', 'EMP_1', 'EMP_2'])
  );

  // Non-admin without linked employee sees nobody
  assert.deepEqual(getVisibleOrgChartEmployeeIds('', employees, false), []);
  assert.deepEqual(getVisibleOrgChartEmployeeIds('MISSING', employees, false), []);
});
