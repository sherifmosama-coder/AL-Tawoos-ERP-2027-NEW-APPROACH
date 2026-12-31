import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_HR_CONFIG,
  HR_ATTENDANCE_TYPES_MAP,
  normalizeHrConfig,
  resolveEventAppearance,
  findInsuranceLawPeriodForDate,
  computeSocialInsuranceContribution,
  summarizeMonthlySocialInsurance,
  computeAttendanceEntryMetrics,
  summarizeEmployeeMonthlyAttendance,
  countWorkingDaysBetween,
  computeEmployeeLeaveBalances,
  normalizeLeaveEntitlementPeriods,
  validateLeavePeriodOverlap,
  findLeavePeriodForDate,
  normalizeOpeningLeaveCarryover,
  computeLeaveEncashmentAmount,
  computeKpiWeightedScore,
  getKpiRatingTier,
} from '../src/utils/hrDrop2And3Helpers.js';
import { OPENING_BALANCE_TABS } from '../src/utils/openingBalancesSchema.js';

import {
  computeHrDocumentExpiringAlerts,
  computeHrInsuranceExpiringAlerts,
  computeHrPendingLeavesAlerts,
} from '../src/utils/smartWatchersCore.js';

test('normalizeHrConfig returns Egyptian 2025/2026 Law 148 periods, 2027 holidays, working hours, and GL links', () => {
  const cfg = normalizeHrConfig({});
  assert.equal(cfg.workPolicies.workStartTime, '09:00');
  assert.equal(cfg.workPolicies.workEndTime, '17:00');
  assert.deepEqual(cfg.workPolicies.weeklyOffDays, [5]);
  assert.ok(cfg.workPolicies.officialHolidays.length >= 10);
  assert.ok(cfg.workPolicies.officialHolidays.every((h) => h.date.startsWith('2027-')));
  assert.equal(cfg.socialInsuranceRates.length, 2);
  assert.equal(cfg.glLinks.socialInsurancePayableAccountCode, '2020204');
  assert.equal(cfg.glLinks.accruedWagesAccountCode, '2020301');
  assert.equal(cfg.glLinks.staffLoansAccountCode, '1020402');

  const p2025 = findInsuranceLawPeriodForDate(cfg.socialInsuranceRates, '2025-06-15');
  assert.equal(p2025.id, 'law148_2025');
  assert.equal(p2025.maxInsurableWage, 14500);

  const p2026 = findInsuranceLawPeriodForDate(cfg.socialInsuranceRates, '2026-06-15');
  assert.equal(p2026.id, 'law148_2026');
  assert.equal(p2026.minInsurableWage, 2700);
  assert.equal(p2026.maxInsurableWage, 16700);
});

test('computeSocialInsuranceContribution clamps min/max wages and computes exact shares', () => {
  const cfg = normalizeHrConfig(DEFAULT_HR_CONFIG);

  // Within 2026 bounds (10,000 EGP)
  const normal = computeSocialInsuranceContribution(
    { startDate: '2026-01-01', endDate: '', insurableWage: 10000, status: 'active' },
    cfg,
    '2026-06'
  );
  assert.equal(normal.activeInMonth, true);
  assert.equal(normal.isClamped, false);
  assert.equal(normal.companyShare, 1875);
  assert.equal(normal.employeeShare, 1100);
  assert.equal(normal.totalDue, 2975);

  // Below 2026 min (2,000 → clamped to 2,700)
  const belowMin = computeSocialInsuranceContribution(
    { startDate: '2026-01-01', insurableWage: 2000, status: 'active' },
    cfg,
    '2026-06'
  );
  assert.equal(belowMin.isClamped, true);
  assert.equal(belowMin.clampedReason, 'below_min');
  assert.equal(belowMin.clampedWage, 2700);

  // Above 2026 max (25,000 → clamped to 16,700)
  const aboveMax = computeSocialInsuranceContribution(
    { startDate: '2026-01-01', insurableWage: 25000, status: 'active' },
    cfg,
    '2026-06'
  );
  assert.equal(aboveMax.isClamped, true);
  assert.equal(aboveMax.clampedReason, 'above_max');
  assert.equal(aboveMax.clampedWage, 16700);

  // Ended before target month
  const ended = computeSocialInsuranceContribution(
    { startDate: '2025-01-01', endDate: '2026-04-30', insurableWage: 10000, status: 'ended' },
    cfg,
    '2026-06'
  );
  assert.equal(ended.activeInMonth, false);
  assert.equal(ended.totalDue, 0);

  const summary = summarizeMonthlySocialInsurance(
    [
      { startDate: '2026-01-01', insurableWage: 10000, status: 'active' },
      { startDate: '2026-01-01', insurableWage: 2000, status: 'active' },
      { startDate: '2025-01-01', endDate: '2026-04-30', insurableWage: 10000, status: 'ended' },
    ],
    cfg,
    '2026-06'
  );
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.totalInsurableWage, 12700);
  assert.equal(summary.totalPayableAuthority, Number((12700 * 0.2975).toFixed(2)));
});

test('computeAttendanceEntryMetrics applies continuous day-partition rules with no grace and extra day x1', () => {
  const wp = DEFAULT_HR_CONFIG.workPolicies;

  const weekday = computeAttendanceEntryMetrics(
    { date: '2027-06-08', type: 'overtime', lateMinutes: 30, overtimeMinutes: 120 },
    wp,
    'basic'
  );
  assert.equal(weekday.lateMinutesNet, 30);
  assert.equal(weekday.lateDayEquivalent, 0.0625);
  assert.equal(weekday.overtimeDayEquivalent, 0.25);
  assert.equal(weekday.unpaidAbsenceDays, 0);

  // Official holiday (2027-10-06 Armed Forces Day): Extra Day is always x1
  const holiday = computeAttendanceEntryMetrics(
    { date: '2027-10-06', type: 'extra_day', overtimeHours: 4 },
    wp,
    'pro'
  );
  assert.equal(holiday.isHoliday, true);
  assert.equal(holiday.extraDayMultiplier, 1);
  assert.equal(holiday.effectiveExtraDays, 1);

  const summary = summarizeEmployeeMonthlyAttendance(
    [
      { employeeId: 'E1', date: '2027-06-08', type: 'absent' },
      { employeeId: 'E1', date: '2027-06-09', type: 'half_day', lateMinutes: 25, overtimeMinutes: 60 },
      { employeeId: 'E2', date: '2027-05-01', type: 'absent' }, // excluded (different month)
    ],
    wp,
    '2027-06'
  );
  assert.equal(summary.totals.logsCount, 2);
  assert.equal(summary.totals.unpaidAbsenceDays, 1.5);
  assert.equal(summary.totals.lateMinutesNet, 25);
  assert.equal(summary.totals.overtimeDayEquivalent, 0.125);
});

test('countWorkingDaysBetween and computeEmployeeLeaveBalances exclude weekly offs and use per-employee entitlements', () => {
  const wp = DEFAULT_HR_CONFIG.workPolicies;
  // 2027-10-03 (Sun) to 2027-10-09 (Sat) = 7 calendar days - Fri (Oct 8) - Holiday (Oct 6) = 5 working days
  const days = countWorkingDaysBetween('2027-10-03', '2027-10-09', wp);
  assert.equal(days, 5);

  const balances = computeEmployeeLeaveBalances(
    'EMP-1',
    [
      { employeeId: 'EMP-1', leaveType: 'annual', startDate: '2027-02-01', endDate: '2027-02-03', daysCount: 3, status: 'approved' },
      { employeeId: 'EMP-1', leaveType: 'annual', startDate: '2027-03-01', endDate: '2027-03-02', daysCount: 2, status: 'pending' },
      { employeeId: 'EMP-1', leaveType: 'casual', startDate: '2027-04-01', endDate: '2027-04-01', daysCount: 1, status: 'approved' },
      { employeeId: 'EMP-1', leaveType: 'annual', startDate: '2026-02-01', endDate: '2026-02-05', daysCount: 5, status: 'approved' }, // wrong year
      { employeeId: 'EMP-2', leaveType: 'annual', startDate: '2027-02-01', endDate: '2027-02-05', daysCount: 5, status: 'approved' }, // wrong employee
    ],
    wp,
    2027,
    { hrProfile: { leaveEntitlements: { annual: 21, casual: 6, sick: 14 } } }
  );
  assert.equal(balances.annual.approvedDays, 3);
  assert.equal(balances.annual.pendingDays, 2);
  assert.equal(balances.annual.remainingDays, 18);
  assert.equal(balances.casual.remainingDays, 5);
});

test('computeKpiWeightedScore handles higher_better, lower_better, capping, and tiers', () => {
  const res = computeKpiWeightedScore([
    { titleAr: 'Output', target: 100, actual: 120, weight: 60, direction: 'higher_better' }, // 120%
    { titleAr: 'Defects', target: 2, actual: 1, weight: 40, direction: 'lower_better' },   // 200% capped at 150%
  ]);
  assert.equal(res.items[0].attainmentPct, 120);
  assert.equal(res.items[1].attainmentPct, 150);
  assert.equal(res.overallScore, 132);
  assert.equal(res.ratingTier, 'exceptional');
  assert.equal(getKpiRatingTier(85).id, 'meets');
  assert.equal(getKpiRatingTier(70).id, 'needs_improvement');
});

test('HR Smart Watchers detect expiring docs, expiring medical insurance, and pending leaves', () => {
  const employees = [
    {
      id: 'E1',
      nameAr: 'أحمد',
      nameEn: 'Ahmed',
      status: 'active',
      hrProfile: {
        documents: [
          { id: 'd1', type: 'driving_license', labelAr: 'رخصة', labelEn: 'License', requiresRenewal: true, expiryDate: '2026-12-20', alertDaysBefore: 30 },
          { id: 'd2', type: 'national_id', labelAr: 'بطاقة', labelEn: 'ID', requiresRenewal: true, expiryDate: '2027-01-10', alertDaysBefore: 30 },
          { id: 'd3', type: 'other', requiresRenewal: false, expiryDate: '2025-01-01' },
        ],
        medicalInsurance: { enrolled: true, provider: 'AXA', policyNumber: 'P-1', expiryDate: '2027-01-05' },
      },
    },
    {
      id: 'E2',
      nameAr: 'محمد',
      status: 'inactive',
      hrProfile: {
        documents: [{ id: 'd4', type: 'national_id', requiresRenewal: true, expiryDate: '2025-01-01' }],
        medicalInsurance: { enrolled: true, expiryDate: '2025-01-01' },
      },
    },
  ];

  const docHits = computeHrDocumentExpiringAlerts({ employees, lookaheadDays: 30, todayStr: '2026-12-26' });
  assert.equal(docHits.length, 2);
  assert.equal(docHits[0].status, 'expired');
  assert.equal(docHits[1].status, 'expiring_soon');

  const medHits = computeHrInsuranceExpiringAlerts({ employees, lookaheadDays: 30, todayStr: '2026-12-26' });
  assert.equal(medHits.length, 1);
  assert.equal(medHits[0].employeeId, 'E1');

  const leaveHits = computeHrPendingLeavesAlerts({
    leaveRequests: [
      { id: 'L2', employeeId: 'E2', startDate: '2027-01-10', daysCount: 2, status: 'pending' },
      { id: 'L1', employeeId: 'E1', startDate: '2027-01-02', daysCount: 3, status: 'pending' },
      { id: 'L3', employeeId: 'E1', startDate: '2027-01-01', daysCount: 1, status: 'approved' },
    ],
  });
  assert.equal(leaveHits.length, 2);
  assert.equal(leaveHits[0].id, 'L1');
});

test('attendance types are strictly standardized to 6 types and eventAppearance is configurable', () => {
  const keys = Object.keys(HR_ATTENDANCE_TYPES_MAP).sort();
  assert.deepEqual(keys, [
    'absent',
    'approved_leave',
    'extra_day',
    'half_day',
    'late',
    'overtime',
  ]);
  assert.equal(HR_ATTENDANCE_TYPES_MAP.present, undefined);
  assert.equal(HR_ATTENDANCE_TYPES_MAP.day_off, undefined);
  assert.equal(HR_ATTENDANCE_TYPES_MAP.mission, undefined);
  assert.equal(HR_ATTENDANCE_TYPES_MAP.holiday_work, undefined);

  const cfg = normalizeHrConfig({
    workPolicies: {
      eventAppearance: {
        late: { icon: 'AlertTriangle', color: 'rose' },
        overtime: { icon: 'INVALID_ICON', color: 'INVALID_COLOR' },
      },
    },
  });

  const lateApp = resolveEventAppearance('late', cfg.workPolicies);
  assert.equal(lateApp.icon, 'AlertTriangle');
  assert.equal(lateApp.color, 'rose');

  const otApp = resolveEventAppearance('overtime', cfg.workPolicies);
  assert.equal(otApp.icon, 'Timer');
  assert.equal(otApp.color, 'indigo');
});

test('normalizeLeaveEntitlementPeriods supports legacy fallback and sorts multi-period newest-first', () => {
  const legacyEmp = { id: 'E1', hrProfile: { leaveEntitlements: { annual: 21, casual: 6, sick: 0 } } };
  const legacyPeriods = normalizeLeaveEntitlementPeriods(legacyEmp, 2026);
  assert.equal(legacyPeriods.length, 1);
  assert.equal(legacyPeriods[0].isLegacyFallback, true);
  assert.equal(legacyPeriods[0].startDate, '2026-01-01');
  assert.equal(legacyPeriods[0].endDate, '2026-12-31');
  assert.equal(legacyPeriods[0].annual, 21);

  const multiEmp = {
    id: 'E2',
    hrProfile: {
      leaveEntitlementPeriods: [
        { id: 'P1', startDate: '2025-07-01', endDate: '2026-06-30', annual: 15, casual: 4, sick: 0 },
        { id: 'P2', startDate: '2026-07-01', endDate: '2027-06-30', annual: 21, casual: 6, sick: 2 },
      ],
    },
  };
  const sorted = normalizeLeaveEntitlementPeriods(multiEmp);
  assert.equal(sorted[0].id, 'P2');
  assert.equal(sorted[1].id, 'P1');
  assert.equal(findLeavePeriodForDate(sorted, '2026-05-10').id, 'P1');
  assert.equal(findLeavePeriodForDate(sorted, '2026-09-01').id, 'P2');
  assert.equal(findLeavePeriodForDate(sorted, '2024-01-01'), null);
});

test('validateLeavePeriodOverlap rejects reversed and overlapping ranges, allows adjacent', () => {
  const existing = [{ id: 'P1', startDate: '2026-01-01', endDate: '2026-12-31' }];
  assert.equal(validateLeavePeriodOverlap(existing, { startDate: '2026-12-31', endDate: '2026-01-01' }).valid, false);
  assert.equal(validateLeavePeriodOverlap(existing, { startDate: '2026-06-01', endDate: '2027-05-31' }).valid, false);
  assert.equal(validateLeavePeriodOverlap(existing, { startDate: '2027-01-01', endDate: '2027-12-31' }).valid, true);
  assert.equal(validateLeavePeriodOverlap(existing, { startDate: '2026-01-01', endDate: '2026-12-31' }, 'P1').valid, true);
});

test('computeEmployeeLeaveBalances deducts approved + encashed + pending encashment and isolates openingCarryover', () => {
  const emp = {
    id: 'E3',
    hrProfile: {
      leaveEntitlementPeriods: [
        { id: 'P26', startDate: '2026-01-01', endDate: '2026-12-31', annual: 21, casual: 6, sick: 0, encashedAnnualDays: 5, pendingEncashDays: 2 },
      ],
      openingLeaveCarryover: { year: 2025, days: 10, encashedDays: 3, pendingEncashDays: 1 },
    },
  };
  const leaves = [
    { employeeId: 'E3', leaveType: 'annual', startDate: '2026-03-01', endDate: '2026-03-04', daysCount: 4, status: 'approved' },
    { employeeId: 'E3', leaveType: 'annual', startDate: '2025-12-10', endDate: '2025-12-12', daysCount: 3, status: 'approved' },
  ];
  const bal = computeEmployeeLeaveBalances('E3', leaves, DEFAULT_HR_CONFIG.workPolicies, '2026-08-01', emp);
  assert.equal(bal.hasValidPeriod, true);
  assert.equal(bal.period.id, 'P26');
  // 21 - 4 approved - 5 encashed - 2 pending = 10 (opening carryover NEVER added!)
  assert.equal(bal.annual.remainingDays, 10);
  assert.equal(bal.openingCarryover.remainingDays, 6);
  assert.equal(normalizeOpeningLeaveCarryover(emp).days, 10);
});

test('computeLeaveEncashmentAmount strictly uses Base Salary / 30 * days', () => {
  assert.equal(computeLeaveEncashmentAmount(9000, 5), 1500);
  assert.equal(computeLeaveEncashmentAmount(20000, 3), 2000);
  assert.equal(computeLeaveEncashmentAmount(0, 10), 0);
});

test('openingBalancesSchema registers staff_leaves tab with 2020306 liability GL account', () => {
  const tab = OPENING_BALANCE_TABS.find((t) => t.id === 'staff_leaves');
  assert.ok(tab);
  assert.equal(tab.routeTabId, 'ob_staff_leaves');
  assert.deepEqual(tab.glAccounts, ['2020306']);
});
