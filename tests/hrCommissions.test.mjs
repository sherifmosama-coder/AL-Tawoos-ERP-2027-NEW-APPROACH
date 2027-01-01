import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RENTAL_DRIVER_ID,
  RENTAL_VEHICLE_ID,
  DEFAULT_COMMISSIONS_CONFIG,
  resolveZoneClass,
  subtractOneDayIso,
  upsertCommissionPeriod,
  deleteCommissionPeriod,
  upsertDeliveryPeriod,
  deleteDeliveryPeriod,
  upsertSalesPeriod,
  deleteSalesPeriod,
  resolveCommissionConfigForDate,
  resolveDeliveryConfigForDate,
  resolveSalesConfigForDate,
  computeOrderCommissionLine,
  computeMonthlyCommissions,
} from '../src/utils/hrCommissionsHelpers.js';
import {
  detectClientAcquisitionTag,
  resolveOrderRegion,
  harvestClientRegions,
  resolveItemCategoryId,
  groupRepRules,
  normalizeRepScorecardConfig,
  computeSalesRepScorecard,
} from '../src/utils/hrRepScorecardHelpers.js';

const CLIENTS = [
  {
    id: 'c_whs',
    nameAr: 'جملة الماسة',
    segmentId: 'seg_wholesale',
    region: 'فيصل',
    branches: [{ id: 'br_1', region: 'المعادي' }],
  },
  { id: 'c_ret', nameAr: 'تجزئة المهندسين', segmentId: 'seg_retail', region: 'المهندسين' },
  { id: 'c_ret_b', nameAr: 'تجزئة المعادي', segmentId: 'seg_retail', region: 'المعادي' },
  { id: 'c_ret_unknown', nameAr: 'تجزئة جديدة', segmentId: 'seg_retail', region: 'منطقة غير مسجلة' },
];

const SEGMENTS = [
  { id: 'seg_wholesale', nameAr: 'جملة', nameEn: 'Wholesale' },
  { id: 'seg_retail', nameAr: 'تجزئة', nameEn: 'Retail' },
];

const CATEGORIES = [
  { id: 'cat_vinegar', nameAr: 'خل أبيض', nameEn: 'White Vinegar' },
  { id: 'cat_apple', nameAr: 'خل تفاح', nameEn: 'Apple Cider' },
  { id: 'cat_rice', nameAr: 'أرز', nameEn: 'Rice' },
];

const FINISHED_PRODUCTS = [
  { id: 'p_wt_900', code: 'WT-900', nameAr: 'خل الطاووس 900 مللي', productionLine: 'cat_vinegar' },
  { id: 'p_ac_500', code: 'AC-500', nameAr: 'خل تفاح الطاووس 500 مللي', productionLine: 'cat_apple' },
  { id: 'p_rice_1k', code: 'RC-1K', nameAr: 'أرز عريض 1 كيلو', categoryId: 'cat_rice' },
];

const EMPLOYEES = [
  { id: 'drv_1', employeeCode: 'EMP-01', nameAr: 'إبراهيم', nameEn: 'Ibrahim' },
  { id: 'drv_2', employeeCode: 'EMP-02', nameAr: 'عاطف عطية', nameEn: 'Atef' },
  { id: 'rep_1', employeeCode: 'EMP-03', nameAr: 'أحمد خالد', nameEn: 'Ahmed Khaled' },
  { id: 'srep_1', employeeCode: 'EMP-04', nameAr: 'محمود سعيد', nameEn: 'Mahmoud Said' },
  {
    id: RENTAL_DRIVER_ID,
    employeeCode: 'RENT-DRV',
    nameAr: 'سائق إيجار',
    nameEn: 'Rental Driver',
    isRentalPlaceholder: true,
    excludeFromPayroll: true,
  },
];

const VEHICLES = [
  {
    id: RENTAL_VEHICLE_ID,
    nameAr: 'سيارة إيجار',
    isRentalPlaceholder: true,
  },
];

const empMap = new Map(EMPLOYEES.map((e) => [e.id, e]));
const vehMap = new Map(VEHICLES.map((v) => [v.id, v]));

test('wholesale delivery commission: 1 person gets 100% of 0.5%; driver + rep split 50/50', () => {
  const solo = computeOrderCommissionLine({
    order: {
      id: 'ORD-1',
      serial: '1768',
      invoiceDate: '2026-11-01',
      clientId: 'c_whs',
      fulfillmentStatus: 'delivered',
      vatMode: 'none',
      netPreTaxSubtotal: 18500,
      assignedDriverId: 'drv_1',
      assignedDriverName: 'إبراهيم',
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(solo.channel, 'wholesale');
  assert.equal(solo.splitCount, 1);
  assert.equal(solo.driverWholesale, 92.5);
  assert.equal(solo.repWholesale, 0);

  const split = computeOrderCommissionLine({
    order: {
      id: 'ORD-2',
      serial: '1772',
      invoiceDate: '2026-11-02',
      clientId: 'c_whs',
      fulfillmentStatus: 'delivered',
      vatMode: 'inclusive',
      grandTotal: 20000,
      assignedDriverId: 'drv_1',
      assignedDeliveryRepId: 'rep_1',
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(split.splitCount, 2);
  assert.equal(split.driverWholesale, 50);
  assert.equal(split.repWholesale, 50);
});

test('rental driver is excluded from split and gets 0; accompanying rep gets 100%', () => {
  const line = computeOrderCommissionLine({
    order: {
      id: 'ORD-RENT',
      serial: '1800',
      invoiceDate: '2026-11-05',
      clientId: 'c_whs',
      fulfillmentStatus: 'delivered',
      netPreTaxSubtotal: 10000,
      assignedVehicleId: RENTAL_VEHICLE_ID,
      assignedDriverId: RENTAL_DRIVER_ID,
      assignedDriverName: 'سائق إيجار',
      assignedDeliveryRepId: 'rep_1',
      assignedDeliveryRepName: 'أحمد خالد',
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(line.isRentalDriver, true);
  assert.equal(line.splitCount, 1);
  assert.equal(line.driverTotal, 0);
  assert.equal(line.repWholesale, 50);
});

test('retail route driver commission uses Zone A (1.0/qty), Zone B (1.5/qty), defaults unmapped to A, and reads order.lines', () => {
  assert.equal(resolveZoneClass('المهندسين'), 'A');
  assert.equal(resolveZoneClass('المعادي'), 'B');
  assert.equal(resolveZoneClass('منطقة غير مسجلة'), 'A');

  const zoneALine = computeOrderCommissionLine({
    order: {
      id: 'ORD-RA',
      serial: '1771',
      invoiceDate: '2026-11-01',
      clientId: 'c_ret',
      isRetailRouteOrder: true,
      retailSettlementStatus: 'settled',
      assignedDriverId: 'drv_2',
      assignedDeliveryRepId: 'rep_1',
      lines: [
        { productNameAr: 'خل الطاووس ( 900 مللي )', qty: 38, lineTotal: 6000 },
        { productNameAr: 'خل تفاح الطاووس ( 500 مللي )', qty: 10, lineTotal: 2000 },
      ],
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(zoneALine.channel, 'retail_route');
  assert.equal(zoneALine.zoneClass, 'A');
  assert.equal(zoneALine.totalQty, 48);
  assert.equal(zoneALine.driverWholesale, 0);
  assert.equal(zoneALine.driverRetailQty, 48);
  assert.equal(zoneALine.driverSpecialProducts, 25); // 2000 * 2.5% / 2
  assert.equal(zoneALine.driverTotal, 73);
  assert.equal(zoneALine.repTotal, 0);

  const zoneBLine = computeOrderCommissionLine({
    order: {
      id: 'ORD-RB',
      serial: '1850',
      invoiceDate: '2026-11-10',
      clientId: 'c_ret_b',
      isRetailRouteOrder: true,
      fulfillmentStatus: 'delivered',
      assignedDriverId: 'drv_2',
      lines: [{ productNameAr: 'خل الطاووس ( 900 مللي )', qty: 20, lineTotal: 3000 }],
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(zoneBLine.zoneClass, 'B');
  assert.equal(zoneBLine.driverRetailQty, 30);
  assert.equal(zoneBLine.driverSpecialProducts, 0);
});

test('subtractOneDayIso, upsertCommissionPeriod, and deleteCommissionPeriod handle continuous bounds', () => {
  assert.equal(subtractOneDayIso('2026-03-01'), '2026-02-28');
  assert.equal(subtractOneDayIso('2024-03-01'), '2024-02-29');
  assert.equal(subtractOneDayIso('2027-01-01'), '2026-12-31');

  let periods = [{ id: 'p1', effectiveFrom: '2026-01-01', wholesaleRate: 0.005 }];
  periods = upsertCommissionPeriod(periods, { id: 'p2', effectiveFrom: '2026-07-01', wholesaleRate: 0.01 });
  assert.equal(periods[0].effectiveTo, '2026-06-30');
  assert.equal(periods[1].effectiveTo, '');

  periods = upsertCommissionPeriod(periods, { id: 'pMid', effectiveFrom: '2026-04-01', wholesaleRate: 0.0075 });
  assert.deepEqual(
    periods.map((p) => [p.id, p.effectiveFrom, p.effectiveTo]),
    [
      ['p1', '2026-01-01', '2026-03-31'],
      ['pMid', '2026-04-01', '2026-06-30'],
      ['p2', '2026-07-01', ''],
    ]
  );

  periods = deleteCommissionPeriod(periods, 'pMid');
  assert.equal(periods.length, 2);
  assert.equal(periods[0].effectiveTo, '2026-06-30');
  assert.equal(periods[1].effectiveTo, '');
});

test('computeMonthlyCommissions applies mid-month retroactive policy changes per order date', () => {
  const config = {
    periods: [
      { id: 'p_old', effectiveFrom: '2026-01-01', wholesaleRate: 0.005 },
      { id: 'p_new', effectiveFrom: '2026-11-15', wholesaleRate: 0.01 },
    ],
  };

  assert.equal(resolveCommissionConfigForDate(config, '2026-11-14').wholesaleRate, 0.005);
  assert.equal(resolveCommissionConfigForDate(config, '2026-11-15').wholesaleRate, 0.01);

  const report = computeMonthlyCommissions({
    monthKey: '2026-11',
    orders: [
      {
        id: 'EARLY',
        invoiceDate: '2026-11-10',
        clientId: 'c_whs',
        fulfillmentStatus: 'delivered',
        netPreTaxSubtotal: 10000,
        assignedDriverId: 'drv_1',
      },
      {
        id: 'LATE',
        invoiceDate: '2026-11-20',
        clientId: 'c_whs',
        fulfillmentStatus: 'delivered',
        netPreTaxSubtotal: 10000,
        assignedDriverId: 'drv_1',
      },
    ],
    clients: CLIENTS,
    segments: SEGMENTS,
    employees: EMPLOYEES,
    vehicles: VEHICLES,
    config,
  });

  assert.equal(report.orderLines.find((l) => l.orderId === 'EARLY').driverWholesale, 50);
  assert.equal(report.orderLines.find((l) => l.orderId === 'LATE').driverWholesale, 100);
  assert.equal(report.totals.grandTotal, 150);
});

test('detectClientAcquisitionTag covers new_1, new_2, reactivated_1, reactivated_2, and standard', () => {
  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-01',
      allOrders: [],
    }),
    'new_1'
  );

  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-10',
      allOrders: [
        { id: 'O1', clientId: 'c_whs', invoiceDate: '2026-11-01', fulfillmentStatus: 'delivered' },
      ],
    }),
    'new_2'
  );

  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-20',
      allOrders: [
        { id: 'O1', clientId: 'c_whs', invoiceDate: '2026-11-01', fulfillmentStatus: 'delivered' },
        { id: 'O2', clientId: 'c_whs', invoiceDate: '2026-11-10', fulfillmentStatus: 'delivered' },
      ],
    }),
    'standard'
  );

  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-20',
      allOrders: [
        { id: 'O1', clientId: 'c_whs', invoiceDate: '2026-07-01', fulfillmentStatus: 'delivered' },
      ],
    }),
    'reactivated_1'
  );

  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-28',
      allOrders: [
        { id: 'O1', clientId: 'c_whs', invoiceDate: '2026-07-01', fulfillmentStatus: 'delivered' },
        {
          id: 'O2',
          clientId: 'c_whs',
          invoiceDate: '2026-11-20',
          fulfillmentStatus: 'delivered',
          salesRepAcquisitionTag: 'reactivated_1',
        },
      ],
    }),
    'reactivated_2'
  );

  // Historical fallback without explicit tag
  assert.equal(
    detectClientAcquisitionTag({
      clientId: 'c_whs',
      currentOrderDate: '2026-11-28',
      allOrders: [
        { id: 'O1', clientId: 'c_whs', invoiceDate: '2026-07-01', fulfillmentStatus: 'delivered' },
        { id: 'O2', clientId: 'c_whs', invoiceDate: '2026-11-20', fulfillmentStatus: 'delivered' },
      ],
    }),
    'reactivated_2'
  );
});

test('resolveItemCategoryId strictly uses Master Data IDs with zero keyword guessing', () => {
  const byId = new Map(FINISHED_PRODUCTS.map((p) => [p.id, p]));
  const byCode = new Map(FINISHED_PRODUCTS.map((p) => [p.code, p]));

  assert.equal(resolveItemCategoryId({ categoryId: 'cat_custom' }, byId, byCode), 'cat_custom');
  assert.equal(resolveItemCategoryId({ productId: 'p_wt_900' }, byId, byCode), 'cat_vinegar');
  assert.equal(resolveItemCategoryId({ productCode: 'AC-500' }, byId, byCode), 'cat_apple');
  assert.equal(resolveItemCategoryId({ productId: 'p_rice_1k' }, byId, byCode), 'cat_rice');
  // Unlinked SKU name containing "خل" must NOT guess a category
  assert.equal(resolveItemCategoryId({ productNameAr: 'خل الطاووس 900 مللي' }, byId, byCode), '');
});

test('resolveOrderRegion & harvestClientRegions deduplicate, count clients, fallback A, and keep custom zones', () => {
  const client = CLIENTS[0];
  assert.equal(resolveOrderRegion({ region: 'هرم' }, client), 'هرم');
  assert.equal(resolveOrderRegion({ branchId: 'br_1' }, client), 'المعادي');
  assert.equal(resolveOrderRegion({}, client), 'فيصل');

  const harvested = harvestClientRegions(CLIENTS, [
    { name: 'المعادي', zoneClass: 'B' },
    { name: 'شرم الشيخ', zoneClass: 'B' },
  ]);

  const maadi = harvested.find((z) => z.name === 'المعادي');
  const mohandessin = harvested.find((z) => z.name === 'المهندسين');
  const custom = harvested.find((z) => z.name === 'شرم الشيخ');

  assert.equal(maadi.zoneClass, 'B');
  assert.equal(maadi.clientCount, 2); // c_whs branch + c_ret_b
  assert.equal(maadi.isCustom, false);
  assert.equal(mohandessin.zoneClass, 'A'); // fallback A
  assert.equal(mohandessin.clientCount, 1);
  assert.equal(custom.zoneClass, 'B');
  assert.equal(custom.clientCount, 0);
  assert.equal(custom.isCustom, true);
});

test('normalizeRepScorecardConfig returns empty rules when absent and groupRepRules groups by zone & segment', () => {
  const empty = normalizeRepScorecardConfig({});
  assert.equal(empty.expectedWorkingDays, 25);
  assert.deepEqual(empty.rules, []);

  const rules = [
    { id: 'r1', zoneClass: 'A', segmentId: 'seg_retail' },
    { id: 'r2', zoneClass: 'B', segmentId: 'seg_retail' },
    { id: 'r3', zoneClass: 'A', segmentId: 'seg_wholesale' },
  ];

  const byZone = groupRepRules(rules, 'zone');
  assert.equal(byZone.length, 2);
  assert.equal(byZone[0].zoneClass, 'A');
  assert.equal(byZone[0].items.length, 2);
  assert.equal(byZone[1].zoneClass, 'B');
  assert.equal(byZone[1].items.length, 1);

  const bySeg = groupRepRules(rules, 'segment');
  assert.equal(bySeg.length, 2);
  assert.equal(bySeg[0].segmentId, 'seg_retail');
  assert.equal(bySeg[0].items.length, 2);
  assert.equal(bySeg[1].segmentId, 'seg_wholesale');
  assert.equal(bySeg[1].items.length, 1);
});

test('computeSalesRepScorecard evaluates unified rules with dual attribution, proration, rate1/rate2, boost, and penalties', () => {
  const scorecardConfig = {
    expectedWorkingDays: 25,
    rules: [
      {
        id: 'rule_ret_a_apple',
        zoneClass: 'A',
        segmentId: 'seg_retail',
        clientStatus: 'all',
        categoryIds: ['cat_apple'],
        metric: 'VALUE',
        target: 4500,
        rate1: 0.025,
        rate2: 0.025,
        overAchieveThreshold: null,
        overAchieveRate: null,
        penaltyTiers: [{ id: 'pt1', minPct: 0, maxPct: 0.7, mode: 'per_shortfall_value', value: 0.5 }],
      },
      {
        id: 'rule_ret_a_wt',
        zoneClass: 'A',
        segmentId: 'seg_retail',
        clientStatus: 'all',
        categoryIds: ['cat_vinegar'],
        metric: 'QTY',
        target: 1560,
        rate1: 0.025,
        rate2: 0.025,
        overAchieveThreshold: null,
        overAchieveRate: null,
        penaltyTiers: [{ id: 'pt2', minPct: 0, maxPct: 0.49, mode: 'pct_of_achieved', value: 0.025 }],
      },
      {
        id: 'rule_ret_a_rice',
        zoneClass: 'A',
        segmentId: 'seg_retail',
        clientStatus: 'all',
        categoryIds: ['cat_rice'],
        metric: 'QTY',
        target: 22,
        rate1: 0.025,
        rate2: 0.025,
        overAchieveThreshold: 1.1,
        overAchieveRate: 0.04,
        penaltyTiers: [{ id: 'pt3', minPct: 0, maxPct: 0.99, mode: 'fixed_egp', value: 500 }],
      },
      {
        id: 'rule_whs_new_b',
        zoneClass: 'B',
        segmentId: 'seg_wholesale',
        clientStatus: 'new',
        categoryIds: ['cat_vinegar'],
        metric: 'QTY',
        target: 0,
        rate1: 0.1,
        rate2: 0.05,
        overAchieveThreshold: null,
        overAchieveRate: null,
        penaltyTiers: [],
      },
    ],
  };

  const orders = [
    // Retail Route order attributed to assignedDeliveryRepId (`rep_1`)
    {
      id: 'R1',
      invoiceDate: '2026-11-05',
      clientId: 'c_ret',
      isRetailRouteOrder: true,
      retailSettlementStatus: 'settled',
      assignedDeliveryRepId: 'rep_1',
      assignedDeliveryRepName: 'أحمد خالد',
      lines: [
        { productId: 'p_ac_500', qty: 5, lineTotal: 1086.16 },
        { productId: 'p_wt_900', qty: 500, lineTotal: 100000 },
        { productId: 'p_rice_1k', qty: 25, lineTotal: 10000 },
      ],
    },
    // Non-Retail wholesale orders attributed to salesRepId (`srep_1`) with new_1 (rate1=10%) and new_2 (rate2=5%)
    {
      id: 'W1',
      invoiceDate: '2026-11-08',
      clientId: 'c_whs',
      branchId: 'br_1', // region المعادي -> Zone B
      fulfillmentStatus: 'delivered',
      salesRepId: 'srep_1',
      salesRep: 'محمود سعيد',
      salesRepAcquisitionTag: 'new_1',
      lines: [{ productId: 'p_wt_900', qty: 50, lineTotal: 10000 }],
    },
    {
      id: 'W2',
      invoiceDate: '2026-11-18',
      clientId: 'c_whs',
      branchId: 'br_1', // Zone B
      fulfillmentStatus: 'delivered',
      salesRepId: 'srep_1',
      salesRep: 'محمود سعيد',
      salesRepAcquisitionTag: 'new_2',
      lines: [{ productId: 'p_wt_900', qty: 30, lineTotal: 6000 }],
    },
  ];

  // 1) Retail Route rep
  const retSc = computeSalesRepScorecard({
    repId: 'rep_1',
    repName: 'أحمد خالد',
    orders,
    clients: CLIENTS,
    segments: SEGMENTS,
    finishedProducts: FINISHED_PRODUCTS,
    categories: CATEGORIES,
    zones: DEFAULT_COMMISSIONS_CONFIG.zones,
    scorecardConfig,
    workingDaysOverride: { expectedDays: 25, actualDaysA: 20, actualDaysB: 0 },
  });

  const apple = retSc.lines.find((l) => l.ruleId === 'rule_ret_a_apple');
  assert.equal(apple.proratedTarget, 3600);
  assert.equal(apple.grossCommission, 27.15);
  assert.equal(apple.penalty, 1256.92);
  assert.equal(apple.netCommission, -1229.77);

  const wt = retSc.lines.find((l) => l.ruleId === 'rule_ret_a_wt');
  assert.equal(wt.proratedTarget, 1248);
  assert.equal(wt.grossCommission, 2500);
  assert.equal(wt.penalty, 2500);
  assert.equal(wt.netCommission, 0);

  const rice = retSc.lines.find((l) => l.ruleId === 'rule_ret_a_rice');
  assert.equal(rice.proratedTarget, 18);
  assert.equal(rice.isBoostApplied, true);
  assert.equal(rice.grossCommission, 400);
  assert.equal(rice.penalty, 0);
  assert.equal(rice.netCommission, 400);

  // 2) Non-Retail sales rep (rate1 = 10% on 10,000 = 1,000; rate2 = 5% on 6,000 = 300)
  const salesSc = computeSalesRepScorecard({
    repId: 'srep_1',
    repName: 'محمود سعيد',
    orders,
    clients: CLIENTS,
    segments: SEGMENTS,
    finishedProducts: FINISHED_PRODUCTS,
    categories: CATEGORIES,
    zones: DEFAULT_COMMISSIONS_CONFIG.zones,
    scorecardConfig,
    workingDaysOverride: { expectedDays: 25, actualDaysA: 0, actualDaysB: 10 },
  });

  assert.equal(salesSc.lines.length, 1);
  assert.equal(salesSc.lines[0].grossCommission, 1300);
  assert.equal(salesSc.lines[0].netCommission, 1300);

  // 3) End-to-end computeMonthlyCommissions picks up BOTH reps (including srep_1 with no driver/deliveryRep!)
  const report = computeMonthlyCommissions({
    monthKey: '2026-11',
    orders,
    clients: CLIENTS,
    segments: SEGMENTS,
    finishedProducts: FINISHED_PRODUCTS,
    categories: CATEGORIES,
    employees: EMPLOYEES,
    vehicles: VEHICLES,
    config: {
      periods: [
        {
          id: 'p_2026',
          effectiveFrom: '2026-01-01',
          zones: DEFAULT_COMMISSIONS_CONFIG.zones,
          repScorecard: scorecardConfig,
        },
      ],
    },
    workingDaysOverrides: {
      rep_1: { expectedDays: 25, actualDaysA: 20, actualDaysB: 0 },
      srep_1: { expectedDays: 25, actualDaysA: 0, actualDaysB: 10 },
    },
  });

  assert.equal(report.repScorecards.length, 2);
  const srepRow = report.summaryRows.find((r) => r.employeeId === 'srep_1');
  assert.ok(srepRow);
  assert.equal(srepRow.repRetail, 1300);
  assert.equal(srepRow.totalCommission, 1300);
});

test('independent deliveryPeriods & salesPeriods keep driver commissions strictly under deliverySummaryRows', () => {
  const splitConfig = {
    deliveryPeriods: upsertDeliveryPeriod(
      [{ id: 'dp_1', effectiveFrom: '2026-01-01', wholesaleRate: 0.005, retailZoneARatePerQty: 1.0, retailZoneBRatePerQty: 1.5 }],
      { id: 'dp_2', effectiveFrom: '2026-11-15', wholesaleRate: 0.01, retailZoneARatePerQty: 2.0, retailZoneBRatePerQty: 3.0 }
    ),
    salesPeriods: upsertSalesPeriod(
      [{ id: 'sp_1', effectiveFrom: '2026-01-01', repScorecard: { expectedWorkingDays: 25, rules: [] } }],
      {
        id: 'sp_2',
        effectiveFrom: '2026-06-01',
        repScorecard: {
          expectedWorkingDays: 25,
          rules: [
            {
              id: 'rule_s1',
              zoneClass: 'A',
              segmentId: 'seg_retail',
              clientStatus: 'all',
              categoryIds: ['cat_rice'],
              metric: 'QTY',
              target: 0,
              rate1: 0.05,
              rate2: 0.05,
              overAchieveThreshold: null,
              overAchieveRate: null,
              penaltyTiers: [],
            },
          ],
        },
      }
    ),
  };

  assert.equal(splitConfig.deliveryPeriods[0].effectiveTo, '2026-11-14');
  assert.equal(splitConfig.salesPeriods[0].effectiveTo, '2026-05-31');
  assert.equal(resolveDeliveryConfigForDate(splitConfig, '2026-11-10').retailZoneARatePerQty, 1.0);
  assert.equal(resolveDeliveryConfigForDate(splitConfig, '2026-11-20').retailZoneARatePerQty, 2.0);
  assert.equal(resolveSalesConfigForDate(splitConfig, '2026-05-31').repScorecard.rules.length, 0);
  assert.equal(resolveSalesConfigForDate(splitConfig, '2026-06-01').repScorecard.rules.length, 1);

  const report = computeMonthlyCommissions({
    monthKey: '2026-11',
    orders: [
      {
        id: 'RR-1',
        invoiceDate: '2026-11-20',
        clientId: 'c_ret',
        isRetailRouteOrder: true,
        retailSettlementStatus: 'settled',
        assignedDriverId: 'drv_2',
        assignedDeliveryRepId: 'rep_1',
        lines: [{ productId: 'p_rice_1k', qty: 10, lineTotal: 5000 }],
      },
    ],
    clients: CLIENTS,
    segments: SEGMENTS,
    finishedProducts: FINISHED_PRODUCTS,
    categories: CATEGORIES,
    employees: EMPLOYEES,
    vehicles: VEHICLES,
    config: splitConfig,
  });

  // Driver on Retail Route MUST appear strictly under deliverySummaryRows (10 * 2.0 = 20)
  const delDrv = report.deliverySummaryRows.find((r) => r.employeeId === 'drv_2');
  assert.ok(delDrv);
  assert.equal(delDrv.totalCommission, 20);
  assert.equal(report.salesSummaryRows.some((r) => r.employeeId === 'drv_2'), false);

  // Sales rep appears strictly under salesSummaryRows (5000 * 5% = 250)
  const slsRep = report.salesSummaryRows.find((r) => r.employeeId === 'rep_1');
  assert.ok(slsRep);
  assert.equal(slsRep.totalCommission, 250);
  assert.equal(report.deliverySummaryRows.some((r) => r.employeeId === 'rep_1'), false);

  // Delete helpers still work cleanly
  assert.equal(deleteDeliveryPeriod(splitConfig.deliveryPeriods, 'dp_2').length, 1);
  assert.equal(deleteSalesPeriod(splitConfig.salesPeriods, 'sp_2').length, 1);
});
