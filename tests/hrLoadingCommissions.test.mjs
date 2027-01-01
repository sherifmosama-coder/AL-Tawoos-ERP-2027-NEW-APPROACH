import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LOADING_COMMISSION_PERIOD,
  isDedicatedLoadingWorker,
  buildProductWeightIndex,
  resolveColumnUnitWeightKg,
  upsertLoadingPeriod,
  deleteLoadingPeriod,
  computeLoadingCommissions,
} from '../src/utils/hrLoadingCommissionsHelpers.js';
import { normalizeCommissionsConfig } from '../src/utils/hrCommissionsHelpers.js';

const DEPARTMENTS = [
  { id: 'DEPT-WH', code: 'WH', nameAr: 'إدارة المخازن واللوجستيات', nameEn: 'Warehouses & Logistics' },
  { id: 'DEPT-PROD', code: 'PROD', nameAr: 'إدارة الإنتاج والتصنيع', nameEn: 'Production & Manufacturing' },
];

const EMPLOYEES = [
  {
    id: 'WOR-001',
    employeeCode: 'WOR-001',
    nameAr: 'محمود مصطفي',
    departmentId: 'DEPT-WH',
    hrProfile: { employeeCategory: 'basic' },
  },
  {
    id: 'WOR-002',
    employeeCode: 'WOR-002',
    nameAr: 'باسم جلال',
    departmentIds: ['DEPT-PROD', 'DEPT-WH'],
    employeeCategory: 'basic',
  },
  {
    id: 'EMP-010',
    employeeCode: 'EMP-010',
    nameAr: 'مشرف مخزن',
    departmentId: 'DEPT-WH',
    hrProfile: { employeeCategory: 'pro' },
  },
  {
    id: 'WOR-020',
    employeeCode: 'WOR-020',
    nameAr: 'فاطمة الصباح',
    departmentId: 'DEPT-PROD',
    hrProfile: { employeeCategory: 'basic' },
  },
  {
    id: 'WOR-021',
    employeeCode: 'WOR-021',
    nameAr: 'يارا',
    departmentId: 'DEPT-PROD',
    hrProfile: { employeeCategory: 'basic' },
  },
  {
    id: 'WOR-022',
    employeeCode: 'WOR-022',
    nameAr: 'حنين',
    departmentId: 'DEPT-PROD',
    hrProfile: { employeeCategory: 'basic' },
  },
];

const PRODUCTS = [
  {
    id: 'FP-V1',
    code: 'V-1L',
    largeUnitWeightKg: 12,
    packagingOptions: [
      { optionSuffix: 'A', optionCode: 'V-1L-A', largeUnitWeightKg: 12 },
      { optionSuffix: 'B', optionCode: 'V-1L-B', largeUnitWeightKg: 6 },
    ],
  },
  {
    id: 'FP-KG',
    code: 'BULK-1',
    largeUnitWeightKg: 1,
  },
  {
    id: 'FP-NOWEIGHT',
    code: 'NO-W',
    largeUnitWeightKg: 0,
  },
];

test('isDedicatedLoadingWorker requires BOTH warehouse dept AND blue collar (basic)', () => {
  const policy = DEFAULT_LOADING_COMMISSION_PERIOD;
  assert.equal(isDedicatedLoadingWorker(EMPLOYEES[0], policy, DEPARTMENTS), true); // DEPT-WH + basic
  assert.equal(isDedicatedLoadingWorker(EMPLOYEES[1], policy, DEPARTMENTS), true); // multi-dept incl DEPT-WH + basic
  assert.equal(isDedicatedLoadingWorker(EMPLOYEES[2], policy, DEPARTMENTS), false); // DEPT-WH + pro (white collar)
  assert.equal(isDedicatedLoadingWorker(EMPLOYEES[3], policy, DEPARTMENTS), false); // DEPT-PROD + basic
});

test('buildProductWeightIndex resolves option-specific weights and fallback top-level weights', () => {
  const idx = buildProductWeightIndex(PRODUCTS);
  assert.equal(resolveColumnUnitWeightKg({ productCode: 'V-1L', optionSuffix: 'A' }, idx), 12);
  assert.equal(resolveColumnUnitWeightKg({ productCode: 'V-1L', optionSuffix: 'B' }, idx), 6);
  assert.equal(resolveColumnUnitWeightKg({ productId: 'FP-KG' }, idx), 1);
  assert.equal(resolveColumnUnitWeightKg({ productCode: 'NO-W' }, idx), 0);
});

test('computeLoadingCommissions filters dispatched/returned only, honors effortPct & dual roles, and matches sheet ×3 ROUNDUP', () => {
  const truckDispatches = [
    // Excluded: status is 'loaded' (not dispatched yet)
    {
      id: 'T-LOADED',
      loadingOrderNumber: '110199',
      loadingDate: '2026-11-01',
      dispatchStatus: 'loaded',
      columns: [{ productCode: 'V-1L', optionSuffix: 'A', totalDispatchedQty: 100 }],
      loadingWorkers: [{ workerId: 'WOR-001', name: 'محمود مصطفي', effortPct: 100 }],
      offloadingWorkers: [],
    },
    // Excluded: wrong month
    {
      id: 'T-OCT',
      loadingOrderNumber: '100101',
      loadingDate: '2026-10-31',
      dispatchStatus: 'dispatched',
      columns: [{ productCode: 'V-1L', optionSuffix: 'A', totalDispatchedQty: 100 }],
      loadingWorkers: [{ workerId: 'WOR-001', name: 'محمود مصطفي', effortPct: 100 }],
      offloadingWorkers: [],
    },
    // Included: unequal effort split + dual role (WOR-001 loads 60% and rides along 100%)
    // Weight = 100 * 12 + 50 * 6 = 1500 kg
    // Loading pool = 1500 * 0.01 = 15.00 -> WOR-001 gets 60% = 9.00, WOR-002 gets 40% = 6.00
    // Offloading pool = 1500 * 0.005 = 7.50 -> WOR-001 gets 100% = 7.50
    {
      id: 'T-1',
      loadingOrderNumber: '110101',
      loadingDate: '2026-11-05',
      dispatchStatus: 'dispatched',
      vehicleName: 'دبابة',
      driverName: 'ابراهيم',
      columns: [
        { productCode: 'V-1L', optionSuffix: 'A', lockedQty: 80, extraQty: 20, totalDispatchedQty: 100 },
        { productCode: 'V-1L', optionSuffix: 'B', lockedQty: 50, extraQty: 0, totalDispatchedQty: 50 },
      ],
      loadingWorkers: [
        { workerId: 'WOR-001', name: 'محمود مصطفي', effortPct: 60 },
        { workerId: 'WOR-002', name: 'باسم جلال', effortPct: 40 },
      ],
      offloadingWorkers: [{ workerId: 'WOR-001', name: 'محمود مصطفي', effortPct: 100 }],
    },
    // Included: exact November sheet Row 52 parity check!
    // 1159 kg split 3 ways equally among non-core helpers -> 3.8633... * 3 = 11.59 -> ROUNDUP = 12 EGP each
    {
      id: 'T-52',
      loadingOrderNumber: '111004',
      loadingDate: '2026-11-10',
      dispatchStatus: 'returned',
      vehicleName: 'دبابة 2',
      driverName: 'رضا',
      columns: [{ productId: 'FP-KG', totalDispatchedQty: 1159 }],
      loadingWorkers: [
        { workerId: 'WOR-020', name: 'فاطمة الصباح', effortPct: 33.3333333 },
        { workerId: 'WOR-021', name: 'يارا', effortPct: 33.3333333 },
        { workerId: 'WOR-022', name: 'حنين', effortPct: 33.3333334 },
      ],
      offloadingWorkers: [],
    },
    // Included: missing product weight warning + white-collar WH employee gets ×3
    {
      id: 'T-MISS',
      loadingOrderNumber: '111201',
      loadingDate: '2026-11-12',
      dispatchStatus: 'dispatched',
      columns: [
        { productCode: 'NO-W', nameAr: 'صنف بدون وزن', totalDispatchedQty: 10 },
        { productId: 'FP-KG', totalDispatchedQty: 100 },
      ],
      loadingWorkers: [{ workerId: 'EMP-010', name: 'مشرف مخزن', effortPct: 100 }],
      offloadingWorkers: [],
    },
  ];

  const res = computeLoadingCommissions({
    monthKey: '2026-11',
    truckDispatches,
    finishedProducts: PRODUCTS,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    config: {},
  });

  assert.equal(res.totals.tripCount, 3);
  assert.equal(res.totals.totalWeightKg, 1500 + 1159 + 100);
  assert.equal(res.missingWeightTrips.length, 1);
  assert.equal(res.missingWeightTrips[0].loadingOrderNumber, '111201');

  const byId = new Map(res.workerRows.map((r) => [r.employeeId, r]));

  // WOR-001 (dedicated 1×): 9.00 loading + 7.50 offloading = 16.50 -> ROUNDUP = 17
  const w1 = byId.get('WOR-001');
  assert.equal(w1.isDedicated, true);
  assert.equal(w1.appliedMultiplier, 1);
  assert.equal(w1.loadingTotalRaw, 9);
  assert.equal(w1.offloadingTotalRaw, 7.5);
  assert.equal(w1.totalBeforeRounding, 16.5);
  assert.equal(w1.totalCommission, 17);
  assert.equal(w1.uniqueTripCount, 1);
  assert.equal(w1.dailyBreakdown.length, 1);

  // WOR-002 (dedicated 1×, multi-dept): 6.00
  const w2 = byId.get('WOR-002');
  assert.equal(w2.isDedicated, true);
  assert.equal(w2.totalCommission, 6);

  // Helpers from DEPT-PROD (3×): 11.59 -> ROUNDUP = 12 each
  for (const id of ['WOR-020', 'WOR-021', 'WOR-022']) {
    const h = byId.get(id);
    assert.equal(h.isDedicated, false);
    assert.equal(h.appliedMultiplier, 3);
    assert.equal(h.totalCommission, 12);
  }

  // White collar in DEPT-WH (3×): 100 * 0.01 * 3 = 3
  const sup = byId.get('EMP-010');
  assert.equal(sup.isDedicated, false);
  assert.equal(sup.totalCommission, 3);
});

test('continuous loadingPeriods stitch end dates and support mid-month rate change + round2', () => {
  let periods = upsertLoadingPeriod([DEFAULT_LOADING_COMMISSION_PERIOD], {
    effectiveFrom: '2026-11-15',
    loadingRatePerKg: 0.02,
    offloadingRatePerKg: 0.01,
    nonCoreMultiplier: 2,
    dedicatedDepartmentIds: ['DEPT-WH'],
    dedicatedCategory: 'basic',
    roundingMode: 'round2',
  });
  assert.equal(periods.length, 2);
  assert.equal(periods[0].effectiveTo, '2026-11-14');
  assert.equal(periods[1].effectiveTo, '');

  const normalized = normalizeCommissionsConfig({ loadingPeriods: periods });
  assert.equal(normalized.loadingPeriods.length, 2);

  const res = computeLoadingCommissions({
    monthKey: '2026-11',
    truckDispatches: [
      {
        id: 'T-EARLY',
        loadingDate: '2026-11-10',
        dispatchStatus: 'dispatched',
        columns: [{ productId: 'FP-KG', totalDispatchedQty: 1000 }],
        loadingWorkers: [{ workerId: 'WOR-001', name: 'محمود مصطفي' }], // legacy no effortPct -> equal fallback
      },
      {
        id: 'T-LATE',
        loadingDate: '2026-11-20',
        dispatchStatus: 'dispatched',
        columns: [{ productId: 'FP-KG', totalDispatchedQty: 1000 }],
        loadingWorkers: [{ workerId: 'WOR-001', name: 'محمود مصطفي', effortPct: 100 }],
      },
    ],
    finishedProducts: PRODUCTS,
    employees: EMPLOYEES,
    departments: DEPARTMENTS,
    config: normalized,
  });

  // 1000 * 0.01 + 1000 * 0.02 = 30.00
  assert.equal(res.workerRows[0].totalCommission, 30);

  // Deleting later period re-opens the first period
  const remaining = deleteLoadingPeriod(periods, periods[1].id);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].effectiveTo, '');
});
