import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_HR_CONFIG,
  HR_ATTENDANCE_TYPES,
  isDateRestOrHoliday,
  computeAttendanceEntryMetrics,
} from '../src/utils/hrDrop2And3Helpers.js';
import {
  computeEmployeePayrollLine,
  buildPayrollAccrualJournalEntry,
} from '../src/utils/hrPayrollHelpers.js';

test('HR_ATTENDANCE_TYPES contains exactly the 6 standardized types with conditional minutes flags', () => {
  assert.deepEqual(
    HR_ATTENDANCE_TYPES.map((t) => t.value),
    ['late', 'overtime', 'absent', 'approved_leave', 'half_day', 'extra_day']
  );
  assert.deepEqual(
    HR_ATTENDANCE_TYPES.filter((t) => t.requiresMinutes).map((t) => t.value),
    ['late', 'overtime']
  );
});

test('isDateRestOrHoliday gates Extra Day strictly to weekly off days and official holidays', () => {
  const wp = DEFAULT_HR_CONFIG.workPolicies; // Friday=5 off, 2026-10-06 Armed Forces Day holiday
  assert.equal(isDateRestOrHoliday('2026-06-09', wp).isExtraDayAllowed, false); // Tuesday
  assert.equal(isDateRestOrHoliday('2026-06-12', wp).isExtraDayAllowed, true);  // Friday
  assert.equal(isDateRestOrHoliday('2026-10-06', wp).isExtraDayAllowed, true);  // Official Holiday
});

test('Late Grace is all-or-nothing: <= grace gives 0, > grace charges FULL minutes', () => {
  const wp = DEFAULT_HR_CONFIG.workPolicies; // graceMinutesLate = 15
  const atGrace = computeAttendanceEntryMetrics({ date: '2026-06-09', type: 'late', lateMinutes: 15 }, wp);
  assert.equal(atGrace.withinGrace, true);
  assert.equal(atGrace.lateMinutesNet, 0);

  const pastGrace = computeAttendanceEntryMetrics({ date: '2026-06-09', type: 'late', lateMinutes: 16 }, wp);
  assert.equal(pastGrace.withinGrace, false);
  assert.equal(pastGrace.lateMinutesNet, 16);

  const wayPast = computeAttendanceEntryMetrics({ date: '2026-06-09', type: 'late', lateMinutes: 45 }, wp);
  assert.equal(wayPast.withinGrace, false);
  assert.equal(wayPast.lateMinutesNet, 45);
});

test('Extra Day pays 1 full day × weekend/holiday multiplier and keeps payroll JE balanced', () => {
  const emp = {
    id: 'EMP-1',
    employeeCode: 'EMP-001',
    nameAr: 'أحمد',
    nameEn: 'Ahmed',
    hrProfile: {
      paymentMethod: 'cash',
      salaryStructure: {
        baseSalary: 5200, // 26 days → 200/day
        incentives: 0,
        bonuses: 0,
        allowances: 0,
        expenseBucket: 'factory',
      },
    },
  };

  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: DEFAULT_HR_CONFIG,
    attendanceLogs: [
      { employeeId: 'EMP-1', date: '2026-06-12', type: 'extra_day' }, // Friday → 1 × 2.0 = 2.0 days → 400 EGP
      { employeeId: 'EMP-1', date: '2026-06-09', type: 'late', lateMinutes: 20 }, // >15m → 20m = (20/60)*25 = 8.33
      { employeeId: 'EMP-1', date: '2026-06-09', type: 'overtime', overtimeMinutes: 60 }, // 60m × 1.35 = 81m → (81/60)*25 = 33.75
    ],
    monthKey: '2026-06',
  });

  assert.equal(line.extraDays, 2);
  assert.equal(line.extraDayPay, 400);
  assert.equal(line.lateDeduction, 8.33);
  assert.equal(line.overtimePay, 33.75);

  const je = buildPayrollAccrualJournalEntry({
    run: { id: 'PAY-2026-06', monthKey: '2026-06', lines: [line] },
    hrConfig: DEFAULT_HR_CONFIG,
  });
  assert.equal(je.isBalanced, true);
  assert.equal(je.totalDebit, je.totalCredit);
});
