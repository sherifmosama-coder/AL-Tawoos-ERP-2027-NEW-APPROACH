import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_HR_CONFIG,
  HR_ATTENDANCE_TYPES,
  isDateRestOrHoliday,
  checkAttendanceConflict,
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
  const wp = DEFAULT_HR_CONFIG.workPolicies; // Friday=5 off, 2027-10-06 Armed Forces Day holiday
  assert.equal(isDateRestOrHoliday('2027-06-08', wp).isExtraDayAllowed, false); // Tuesday
  assert.equal(isDateRestOrHoliday('2027-06-11', wp).isExtraDayAllowed, true);  // Friday
  assert.equal(isDateRestOrHoliday('2027-10-06', wp).isExtraDayAllowed, true);  // Official Holiday
});

test('No late grace: continuous pro-rata day-partition conversion per category (pro / basic)', () => {
  const wp = {
    ...DEFAULT_HR_CONFIG.workPolicies,
    dayPartitionRules: {
      basic: {
        late: { everyMinutes: 30, dayRate: 0.2 },
        overtime: { everyMinutes: 60, dayRate: 0.25 },
      },
      pro: {
        late: { everyMinutes: 60, dayRate: 0.125 },
        overtime: { everyMinutes: 60, dayRate: 0.125 },
      },
    },
  };

  const basicLate = computeAttendanceEntryMetrics({ date: '2027-06-08', type: 'late', lateMinutes: 15 }, wp, 'basic');
  assert.equal(basicLate.lateMinutesNet, 15);
  assert.equal(basicLate.lateDayEquivalent, 0.1);

  const proLate = computeAttendanceEntryMetrics({ date: '2027-06-08', type: 'late', lateMinutes: 30 }, wp, 'pro');
  assert.equal(proLate.lateMinutesNet, 30);
  assert.equal(proLate.lateDayEquivalent, 0.0625);

  const basicOt = computeAttendanceEntryMetrics({ date: '2027-06-08', type: 'overtime', overtimeMinutes: 90 }, wp, 'basic');
  assert.equal(basicOt.overtimeDayEquivalent, 0.375);
});

test('Extra Day is always x1 and payroll uses fixed 30-day divisor with category day-partition rules', () => {
  const emp = {
    id: 'EMP-1',
    employeeCode: 'EMP-001',
    nameAr: 'أحمد',
    nameEn: 'Ahmed',
    hrProfile: {
      employeeCategory: 'basic',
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

  const cfg = {
    ...DEFAULT_HR_CONFIG,
    workPolicies: {
      ...DEFAULT_HR_CONFIG.workPolicies,
      dayPartitionRules: {
        basic: {
          late: { everyMinutes: 30, dayRate: 0.2 },      // 15m → 0.1d → 20 EGP
          overtime: { everyMinutes: 60, dayRate: 0.25 }, // 60m → 0.25d → 50 EGP
        },
        pro: {
          late: { everyMinutes: 60, dayRate: 0.125 },
          overtime: { everyMinutes: 60, dayRate: 0.125 },
        },
      },
    },
  };

  const line = computeEmployeePayrollLine({
    employee: emp,
    hrConfig: cfg,
    attendanceLogs: [
      { employeeId: 'EMP-1', date: '2027-06-11', type: 'extra_day' }, // Friday → always 1.0 day → 200 EGP
      { employeeId: 'EMP-1', date: '2027-06-08', type: 'late', lateMinutes: 15 },
      { employeeId: 'EMP-1', date: '2027-06-08', type: 'overtime', overtimeMinutes: 60 },
    ],
    monthKey: '2027-06',
  });

  assert.equal(line.extraDays, 1);
  assert.equal(line.extraDayPay, 200);
  assert.equal(line.lateDeduction, 20);
  assert.equal(line.overtimePay, 50);

  const je = buildPayrollAccrualJournalEntry({
    run: { id: 'PAY-2027-06', monthKey: '2027-06', lines: [line] },
    hrConfig: cfg,
  });
  assert.equal(je.isBalanced, true);
  assert.equal(je.totalDebit, je.totalCredit);
});

test('checkAttendanceConflict blocks absent/leave with other events while allowing late + overtime', () => {
  assert.equal(checkAttendanceConflict('late', ['absent']).conflict, true);
  assert.equal(checkAttendanceConflict('overtime', ['absent']).conflict, true);
  assert.equal(checkAttendanceConflict('absent', ['late']).conflict, true);
  assert.equal(checkAttendanceConflict('absent', ['overtime']).conflict, true);
  assert.equal(checkAttendanceConflict('half_day', ['approved_leave']).conflict, true);
  assert.equal(checkAttendanceConflict('extra_day', ['half_day']).conflict, true);
  assert.equal(checkAttendanceConflict('half_day', ['extra_day']).conflict, true);
  assert.equal(checkAttendanceConflict('overtime', ['late']).conflict, false);
  assert.equal(checkAttendanceConflict('late', ['overtime']).conflict, false);
  assert.equal(checkAttendanceConflict('late', ['late']).conflict, false);
});
