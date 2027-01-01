import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_QUALITY_COMMISSION_PERIOD,
  buildMonthDaysThroughToday,
  isEligibleProductionEmployeeOnDate,
  isQualityInspectorStep,
  upsertQualityPeriod,
  deleteQualityPeriod,
  computeQualityDayBreakdown,
  computeQualityCommissions,
} from '../src/utils/hrQualityCommissionsHelpers.js';
import {
  resolveAdjustmentTypeMeta,
  summarizeEmployeeMonthlyAdjustments,
} from '../src/utils/hrDrop2And3Helpers.js';
import { normalizeCommissionsConfig } from '../src/utils/hrCommissionsHelpers.js';

const DEPARTMENTS = [
  { id: 'DEPT-PROD', code: 'PROD', nameAr: 'إدارة الإنتاج والتصنيع', nameEn: 'Production' },
  { id: 'DEPT-WH', code: 'WH', nameAr: 'إدارة المخازن', nameEn: 'Warehouses' },
];

const EMPLOYEES = [
  { id: 'WOR-1', employeeCode: 'WOR-1', nameAr: 'دعاء رمضان', departmentId: 'DEPT-PROD', hrProfile: { joinDate: '2026-01-01' } },
  { id: 'WOR-2', employeeCode: 'WOR-2', nameAr: 'اسماء محمد', departmentId: 'DEPT-PROD', hrProfile: { joinDate: '2026-01-01' } },
  { id: 'WOR-3', employeeCode: 'WOR-3', nameAr: 'رحمة عادل', departmentId: 'DEPT-PROD', hrProfile: { joinDate: '2026-01-01' } },
  { id: 'WOR-4', employeeCode: 'WOR-4', nameAr: 'فاطمة ثابت', departmentId: 'DEPT-PROD', hrProfile: { joinDate: '2026-01-01' } },
  { id: 'WOR-WH', employeeCode: 'WOR-WH', nameAr: 'باسم جلال', departmentId: 'DEPT-WH', hrProfile: { joinDate: '2026-01-01' } },
];

const PROCESSES = [
  {
    id: 'PROC-1',
    processCode: 'Proc.101',
    steps: [
      { stepNum: 1, name: 'تلقيم', isQualityInspector: false },
      { stepNum: 9, name: 'فحص نهائي', isQualityInspector: true },
    ],
  },
];

test('resolveAdjustmentTypeMeta & summarizeEmployeeMonthlyAdjustments separate regular awards from each commission type', () => {
  const adjustments = [
    { id: 'ADJ-MANUAL-1', employeeId: 'E1', monthKey: '2026-11', kind: 'award', valueMode: 'money', value: 200, status: 'active' },
    { id: 'ADJ-COMM-DEL-202611-E1', employeeId: 'E1', monthKey: '2026-11', kind: 'award', sourceType: 'hr_commissions_delivery', valueMode: 'money', value: 300, status: 'active' },
    { id: 'ADJ-COMM-SLS-202611-E1', employeeId: 'E1', monthKey: '2026-11', kind: 'award', sourceType: 'hr_commissions_sales', valueMode: 'money', value: 500, status: 'active' },
    { id: 'ADJ-COMM-LDG-202611-E1', employeeId: 'E1', monthKey: '2026-11', kind: 'award', sourceType: 'hr_commissions_loading', valueMode: 'money', value: 150, status: 'active' },
    { id: 'ADJ-COMM-QLT-202611-E1', employeeId: 'E1', monthKey: '2026-11', kind: 'award', sourceType: 'hr_commissions_quality', valueMode: 'money', value: 80, status: 'active' },
    { id: 'ADJ-DED-1', employeeId: 'E1', monthKey: '2026-11', kind: 'deduction', valueMode: 'money', value: 50, status: 'active' },
  ];

  assert.equal(resolveAdjustmentTypeMeta(adjustments[0]).labelAr, 'مكافأة');
  assert.equal(resolveAdjustmentTypeMeta(adjustments[1]).labelAr, 'عمولة توصيل');
  assert.equal(resolveAdjustmentTypeMeta(adjustments[2]).labelAr, 'عمولة مبيعات');
  assert.equal(resolveAdjustmentTypeMeta(adjustments[3]).labelAr, 'عمولة تحميل وتعتيق');
  assert.equal(resolveAdjustmentTypeMeta(adjustments[4]).labelAr, 'عمولة جودة إنتاج');
  assert.equal(resolveAdjustmentTypeMeta(adjustments[5]).labelAr, 'خصم');

  const sum = summarizeEmployeeMonthlyAdjustments(adjustments, 'E1', '2026-11', 100);
  assert.equal(sum.regularAwardsTotal, 200);
  assert.equal(sum.commissionsTotal, 1030);
  assert.equal(sum.awardsTotal, 1230); // backward compatibility
  assert.equal(sum.deductionsTotal, 50);
  assert.deepEqual(sum.commissionsByType, {
    delivery: 300,
    sales: 500,
    loading: 150,
    quality: 80,
    other: 0,
  });
});

test('isEligibleProductionEmployeeOnDate excludes absence, half_day, approved leaves, and other departments', () => {
  const attendanceLogs = [
    { employeeId: 'WOR-2', date: '2026-11-05', type: 'absence', status: 'active' },
    { employeeId: 'WOR-3', date: '2026-11-05', type: 'half_day', status: 'active' },
  ];
  const leaveRequests = [
    { employeeId: 'WOR-4', startDate: '2026-11-04', endDate: '2026-11-06', status: 'approved' },
  ];

  assert.equal(isEligibleProductionEmployeeOnDate(EMPLOYEES[0], '2026-11-05', DEFAULT_QUALITY_COMMISSION_PERIOD, DEPARTMENTS, attendanceLogs, leaveRequests), true);
  assert.equal(isEligibleProductionEmployeeOnDate(EMPLOYEES[1], '2026-11-05', DEFAULT_QUALITY_COMMISSION_PERIOD, DEPARTMENTS, attendanceLogs, leaveRequests), false); // absence
  assert.equal(isEligibleProductionEmployeeOnDate(EMPLOYEES[2], '2026-11-05', DEFAULT_QUALITY_COMMISSION_PERIOD, DEPARTMENTS, attendanceLogs, leaveRequests), false); // half_day excluded!
  assert.equal(isEligibleProductionEmployeeOnDate(EMPLOYEES[3], '2026-11-05', DEFAULT_QUALITY_COMMISSION_PERIOD, DEPARTMENTS, attendanceLogs, leaveRequests), false); // approved leave
  assert.equal(isEligibleProductionEmployeeOnDate(EMPLOYEES[4], '2026-11-05', DEFAULT_QUALITY_COMMISSION_PERIOD, DEPARTMENTS, attendanceLogs, leaveRequests), false); // DEPT-WH
});

test('isQualityInspectorStep checks explicit flag, process definition fallback, and legacy Arabic name', () => {
  const procMap = new Map(PROCESSES.map((p) => [p.id, p]));
  assert.equal(isQualityInspectorStep({ stepNum: 2, stepName: 'أي خطوة', isQualityInspector: true }, procMap, 'PROC-1'), true);
  assert.equal(isQualityInspectorStep({ stepNum: 9, stepName: 'فحص نهائي' }, procMap, 'PROC-1'), true);
  assert.equal(isQualityInspectorStep({ stepNum: 5, stepName: 'مراجع جودة' }, procMap, ''), true);
  assert.equal(isQualityInspectorStep({ stepNum: 1, stepName: 'تلقيم' }, procMap, 'PROC-1'), false);
});

test('computeQualityCommissions splits 70% QC pool by producedQtyLarge contribution % and 30% equally among other production workers with ROUNDUP', () => {
  // Day 2026-11-02: daily count = 100 units @ 1 EGP = 100 EGP pool
  // Pallet 1: 60 cartons, QC = WOR-1 only -> WOR-1 gets 60
  // Pallet 2: 40 cartons, QC = WOR-1 + WOR-2 -> WOR-1 gets +20 (80), WOR-2 gets +20 (20)
  // Total QC qty = 100 -> WOR-1 = 80% of 70 = 56 EGP, WOR-2 = 20% of 70 = 14 EGP
  // Other present production workers: WOR-3, WOR-4 -> each gets 30 / 2 = 15 EGP
  const res = computeQualityCommissions({
    monthKey: '2026-11',
    dailyLogs: { days: { '2026-11-02': { count: 100, notes: 'يوم عادي' } } },
    stagedPallets: [
      {
        id: 'PAL-1',
        productionDate: '2026-11-02',
        producedQtyLarge: 60,
        processId: 'PROC-1',
        stepStaffing: [
          { stepNum: 9, stepName: 'فحص نهائي', isQualityInspector: true, workers: [{ workerId: 'WOR-1', workerName: 'دعاء رمضان' }] },
        ],
      },
      {
        id: 'PAL-2',
        productionDate: '2026-11-02',
        producedQtyLarge: 40,
        processId: 'PROC-1',
        stepStaffing: [
          {
            stepNum: 9,
            stepName: 'فحص نهائي',
            workers: [
              { workerId: 'WOR-1', workerName: 'دعاء رمضان' },
              { workerId: 'WOR-2', workerName: 'اسماء محمد' },
            ],
          },
        ],
      },
    ],
    workOrders: [],
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs: [],
    leaveRequests: [],
    config: {},
  });

  const byId = new Map(res.workerRows.map((r) => [r.employeeId, r]));
  assert.equal(byId.get('WOR-1').qcShareTotalRaw, 56);
  assert.equal(byId.get('WOR-1').totalCommission, 56);
  assert.equal(byId.get('WOR-2').qcShareTotalRaw, 14);
  assert.equal(byId.get('WOR-2').totalCommission, 14);
  assert.equal(byId.get('WOR-3').prodShareTotalRaw, 15);
  assert.equal(byId.get('WOR-4').prodShareTotalRaw, 15);
  assert.equal(byId.has('WOR-WH'), false);
});

test('computeQualityCommissions gives 100% to present group when one group is empty, and applies ROUNDUP', () => {
  // Day 1 (2026-11-03): No QC inspectors assigned -> 100% of 10 EGP split among 4 present prod workers = 2.50 each -> ROUNDUP = 3
  // Day 2 (2026-11-04): Only WOR-1 is present (others absent/half_day) and worked as QC -> 100% of 10 EGP to WOR-1
  const res = computeQualityCommissions({
    monthKey: '2026-11',
    dailyLogs: {
      '2026-11-03': { count: 10 },
      '2026-11-04': { count: 10 },
    },
    stagedPallets: [
      {
        id: 'PAL-ONLY-QC',
        productionDate: '2026-11-04',
        producedQtyLarge: 50,
        stepStaffing: [{ stepNum: 9, stepName: 'مراجع جودة', workers: [{ workerId: 'WOR-1' }] }],
      },
    ],
    workOrders: [],
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs: [
      { employeeId: 'WOR-2', date: '2026-11-04', type: 'absence' },
      { employeeId: 'WOR-3', date: '2026-11-04', type: 'half_day' },
      { employeeId: 'WOR-4', date: '2026-11-04', type: 'absence' },
    ],
    leaveRequests: [],
    config: {},
  });

  const byId = new Map(res.workerRows.map((r) => [r.employeeId, r]));
  assert.equal(res.dayLines[0].fallbackMode, 'all_to_prod');
  assert.equal(res.dayLines[1].fallbackMode, 'all_to_qc');
  assert.equal(byId.get('WOR-1').totalBeforeRounding, 12.5);
  assert.equal(byId.get('WOR-1').totalCommission, 13); // ROUNDUP(12.5)
  assert.equal(byId.get('WOR-2').totalCommission, 3); // ROUNDUP(2.5)
});

test('continuous qualityPeriods stitch end dates and normalize cleanly in commissions config', () => {
  const periods = upsertQualityPeriod([DEFAULT_QUALITY_COMMISSION_PERIOD], {
    effectiveFrom: '2026-11-15',
    ratePerUnit: 1.5,
    qcPoolPct: 0.6,
    productionPoolPct: 0.4,
    productionDepartmentIds: ['DEPT-PROD'],
    roundingMode: 'round2',
  });
  assert.equal(periods.length, 2);
  assert.equal(periods[0].effectiveTo, '2026-11-14');
  assert.equal(periods[1].effectiveTo, '');

  const norm = normalizeCommissionsConfig({ qualityPeriods: periods });
  assert.equal(norm.qualityPeriods.length, 2);

  const afterDel = deleteQualityPeriod(periods, periods[1].id);
  assert.equal(afterDel.length, 1);
  assert.equal(afterDel[0].effectiveTo, '');
});

test('buildMonthDaysThroughToday stops at today for current month, full month for past, empty for future', () => {
  const cur = buildMonthDaysThroughToday('2026-12', '2026-12-05');
  assert.deepEqual(cur, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);

  const past = buildMonthDaysThroughToday('2026-11', '2026-12-30');
  assert.equal(past.length, 30);
  assert.equal(past[0], '2026-11-01');
  assert.equal(past[29], '2026-11-30');

  const future = buildMonthDaysThroughToday('2027-01', '2026-12-30');
  assert.deepEqual(future, []);
});

test('per-day overrides support exclude, add, role flip, QC weight override, and exact EGP override', () => {
  const res = computeQualityCommissions({
    monthKey: '2026-11',
    dailyLogs: {
      '2026-11-06': {
        count: 100,
        notes: 'تعديل يدوي',
        overrides: {
          excludedIds: ['WOR-4'],
          addedIds: ['WOR-WH'], // add warehouse worker manually
          roleOverrides: {
            'WOR-2': 'qc_inspector', // promote WOR-2 to QC
            'WOR-1': 'production', // demote WOR-1 to production
          },
          qcWeightOverrides: {
            'WOR-2': 100,
          },
          egpOverrides: {
            'WOR-WH': 25,
          },
        },
      },
    },
    stagedPallets: [
      {
        id: 'PAL-OV',
        productionDate: '2026-11-06',
        producedQtyLarge: 50,
        stepStaffing: [{ stepNum: 9, stepName: 'مراجع جودة', workers: [{ workerId: 'WOR-1' }] }],
      },
    ],
    workOrders: [],
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs: [],
    leaveRequests: [],
    config: {},
  });

  const dl = res.dayLines[0];
  assert.equal(dl.hasOverrides, true);
  assert.equal(dl.autoExcludedEmployees.length, 1);
  assert.equal(dl.autoExcludedEmployees[0].employeeId, 'WOR-4');

  const byId = new Map(dl.workers.map((w) => [w.employeeId, w]));
  assert.equal(byId.has('WOR-4'), false);
  // WOR-2 is sole QC Inspector -> gets 70 EGP
  assert.equal(byId.get('WOR-2').role, 'qc_inspector');
  assert.equal(byId.get('WOR-2').egpShare, 70);
  // WOR-1, WOR-3, WOR-WH are the 3 production workers (10 EGP auto each), WOR-WH overridden to 25 EGP
  assert.equal(byId.get('WOR-1').role, 'production');
  assert.equal(byId.get('WOR-1').egpShare, 10);
  assert.equal(byId.get('WOR-3').egpShare, 10);
  assert.equal(byId.get('WOR-WH').isAdded, true);
  assert.equal(byId.get('WOR-WH').isManualShare, true);
  assert.equal(byId.get('WOR-WH').egpShare, 25);

  // Live preview helper works even when count === 0
  const preview = computeQualityDayBreakdown({
    date: '2026-11-07',
    count: 0,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
  });
  assert.equal(preview.eligibleCount, 4);
  assert.equal(preview.dailyPool, 0);
  assert.equal(preview.hasActualProduction, false);
});

test('computeQualityDayBreakdown detects actual production days, absent/leave/half-day buckets, and adding a half-day worker', () => {
  const attendanceLogs = [
    { employeeId: 'WOR-2', date: '2026-11-08', type: 'absence', status: 'active' },
    { employeeId: 'WOR-3', date: '2026-11-08', type: 'half_day', status: 'active' },
  ];
  const leaveRequests = [
    { employeeId: 'WOR-4', startDate: '2026-11-08', endDate: '2026-11-08', status: 'approved' },
  ];
  const stagedPallets = [
    { id: 'PAL-D8', productionDate: '2026-11-08', producedQtyLarge: 120, processId: 'PROC-1', stepStaffing: [] },
  ];

  // Auto view: WOR-1 present, WOR-2 absent (dimmed), WOR-3 half-day (ignored), WOR-4 leave (dimmed)
  const autoDay = computeQualityDayBreakdown({
    date: '2026-11-08',
    count: 100,
    stagedPallets,
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs,
    leaveRequests,
  });
  assert.equal(autoDay.hasActualProduction, true);
  assert.equal(autoDay.palletCount, 1);
  assert.equal(autoDay.dayProducedQty, 120);
  assert.deepEqual(autoDay.workers.map((w) => w.employeeId), ['WOR-1']);
  assert.deepEqual(autoDay.halfDayEmployees.map((w) => w.employeeId), ['WOR-3']);
  assert.deepEqual(autoDay.absentEmployees.map((w) => w.employeeId), ['WOR-2']);
  assert.deepEqual(autoDay.leaveEmployees.map((w) => w.employeeId), ['WOR-4']);

  // Manually add the half-day worker (WOR-3) and exclude nothing -> 50/50 split of 100
  const withHalfDayAdded = computeQualityDayBreakdown({
    date: '2026-11-08',
    count: 100,
    overrides: { addedIds: ['WOR-3'] },
    stagedPallets,
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs,
    leaveRequests,
  });
  assert.equal(withHalfDayAdded.halfDayEmployees.length, 0);
  assert.equal(withHalfDayAdded.workers.length, 2);
  const w3 = withHalfDayAdded.workers.find((w) => w.employeeId === 'WOR-3');
  assert.equal(w3.attendanceStatus, 'half_day');
  assert.equal(w3.isAdded, true);
  assert.equal(w3.egpShare, 50);
});

test('computeQualityDayBreakdown handles production schema type="absent" and pallet.qtyLarge', () => {
  const day = computeQualityDayBreakdown({
    date: '2026-12-30',
    count: 100,
    stagedPallets: [
      { id: 'PAL-REAL', productionDate: '2026-12-30', qtyLarge: 10, processId: 'PROC-1', stepStaffing: [] },
    ],
    productionProcesses: PROCESSES,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    attendanceLogs: [
      { employeeId: 'WOR-2', date: '2026-12-30', type: 'absent', status: 'active' },
    ],
    leaveRequests: [],
  });
  assert.equal(day.hasActualProduction, true);
  assert.equal(day.dayProducedQty, 10);
  assert.deepEqual(day.absentEmployees.map((w) => w.employeeId), ['WOR-2']);
  assert.equal(day.workers.some((w) => w.employeeId === 'WOR-2'), false);
});
