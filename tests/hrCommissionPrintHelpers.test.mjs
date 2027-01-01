import test from 'node:test';
import assert from 'node:assert/strict';

import {
  groupRepRules,
  computeSalesRepScorecard,
} from '../src/utils/hrRepScorecardHelpers.js';
import {
  formatRuleBulletsAr,
  buildDailyDeliveryBreakdown,
} from '../src/utils/hrCommissionPrintHelpers.js';

const CATEGORIES = [
  { id: 'white_t', nameAr: 'خل أبيض طبيعي', nameEn: 'White Vinegar', sortOrder: 1 },
  { id: 'white_o', nameAr: 'خل أورجانو', nameEn: 'Organo Vinegar', sortOrder: 2 },
  { id: 'tahini', nameAr: 'طحينة', nameEn: 'Tahini', sortOrder: 3 },
  { id: 'rice', nameAr: 'أرز', nameEn: 'Rice', sortOrder: 4 },
  { id: 'others', nameAr: 'أخرى', nameEn: 'Others', sortOrder: 5 },
];

const SEGMENTS = [
  { id: 'seg_retail', nameAr: 'تجزئة', nameEn: 'Retail' },
  { id: 'seg_wholesalers', nameAr: 'جملة', nameEn: 'Wholesalers' },
];

test('groupRepRules(..., "category") repeats multi-category rules under every individual category in sortOrder', () => {
  const rules = [
    { id: 'r_multi', categoryIds: ['others', 'tahini'], zoneClass: 'A', segmentId: 'seg_retail' },
    { id: 'r_rice', categoryIds: ['rice'], zoneClass: 'A', segmentId: 'seg_retail' },
    { id: 'r_all', categoryIds: [], zoneClass: 'B', segmentId: 'seg_retail' },
  ];

  const grouped = groupRepRules(rules, 'category', CATEGORIES);
  assert.deepEqual(
    grouped.map((g) => g.key),
    ['tahini', 'rice', 'others', '__all__']
  );

  // r_multi MUST appear under BOTH `tahini` and `others`
  assert.deepEqual(grouped.find((g) => g.key === 'tahini').items.map((r) => r.id), ['r_multi']);
  assert.deepEqual(grouped.find((g) => g.key === 'others').items.map((r) => r.id), ['r_multi']);
  assert.deepEqual(grouped.find((g) => g.key === 'rice').items.map((r) => r.id), ['r_rice']);
  assert.deepEqual(grouped.find((g) => g.key === '__all__').items.map((r) => r.id), ['r_all']);
});

test('formatRuleBulletsAr formats single rate, dual rate1/rate2, boost, target-only, and all 4 penalty modes', () => {
  const segmentsById = new Map(SEGMENTS.map((s) => [s.id, s]));
  const categoriesById = new Map(CATEGORIES.map((c) => [c.id, c]));

  const riceRes = formatRuleBulletsAr({
    rule: {
      zoneClass: 'A',
      segmentId: 'seg_retail',
      clientStatus: 'all',
      categoryIds: ['rice'],
      metric: 'QTY',
      target: 22,
      rate1: 0.025,
      rate2: 0.025,
      overAchieveThreshold: 1.1,
      overAchieveRate: 0.04,
      penaltyTiers: [
        { minPct: 0, maxPct: 0.49, mode: 'fixed_egp', value: 1000 },
        { minPct: 0.5, maxPct: 0.79, mode: 'pct_of_achieved', value: 0.015 },
      ],
    },
    segmentsById,
    categoriesById,
    expectedWorkingDays: 25,
  });

  assert.match(riceRes.bullets[0], /22 كرتونة/);
  assert.match(riceRes.bullets[1], /2\.5%/);
  assert.match(riceRes.bullets[2], /4%.*110%/);
  assert.match(riceRes.bullets[3], /مبلغ ثابت.*1,000/);
  assert.match(riceRes.bullets[4], /1\.5% من قيمة المبيعات المحققة/);

  const whsRes = formatRuleBulletsAr({
    rule: {
      zoneClass: 'B',
      segmentId: 'seg_wholesalers',
      clientStatus: 'new',
      categoryIds: ['white_t', 'tahini'],
      metric: 'QTY',
      target: 50,
      rate1: 0.1,
      rate2: 0.05,
      overAchieveThreshold: null,
      overAchieveRate: null,
      penaltyTiers: [
        { minPct: 0, maxPct: 0.7, mode: 'per_shortfall_qty', value: 10 },
      ],
    },
    segmentsById,
    categoriesById,
    expectedWorkingDays: 25,
  });

  assert.match(whsRes.bullets[1], /10% على الطلب الأول.*5% على الطلب الثاني/);
  assert.match(whsRes.bullets[2], /10 ج\.م عن كل كرتونة عجز/);

  const targetOnlyRes = formatRuleBulletsAr({
    rule: {
      zoneClass: 'B',
      segmentId: 'seg_retail',
      clientStatus: 'all',
      categoryIds: ['others', 'tahini'],
      metric: 'VALUE',
      target: 3500,
      rate1: 0,
      rate2: 0,
      penaltyTiers: [
        { minPct: 0, maxPct: 0.7, mode: 'per_shortfall_value', value: 0.5 },
      ],
    },
    segmentsById,
    categoriesById,
    expectedWorkingDays: 25,
  });

  assert.match(targetOnlyRes.bullets[1], /قاعدة تارجت وخصم فقط/);
  assert.match(targetOnlyRes.bullets[2], /0\.5 ج\.م عن كل جنيه عجز/);
});

test('buildDailyDeliveryBreakdown groups orders chronologically, computes daily subtotals, and excludes rental drivers', () => {
  const orderLines = [
    {
      orderId: 'O1',
      serial: '101',
      date: '2026-11-05',
      clientName: 'جملة النور',
      channel: 'wholesale',
      isRetailRoute: false,
      zoneClass: '',
      driverId: 'drv_1',
      driverName: 'إبراهيم',
      isRentalDriver: false,
      repId: 'rep_1',
      repName: 'أحمد',
      totalQty: 20,
      orderValue: 10000,
      driverTotal: 50,
      repWholesale: 50,
    },
    {
      orderId: 'O2',
      serial: '102',
      date: '2026-11-02',
      clientName: 'تجزئة الهرم',
      channel: 'retail_route',
      isRetailRoute: true,
      zoneClass: 'A',
      driverId: 'drv_1',
      driverName: 'إبراهيم',
      isRentalDriver: false,
      repId: 'rep_1',
      repName: 'أحمد',
      totalQty: 30,
      orderValue: 6000,
      driverTotal: 45,
      repWholesale: 0,
    },
    {
      orderId: 'O3',
      serial: '103',
      date: '2026-11-05',
      clientName: 'عميل 2',
      channel: 'wholesale',
      isRetailRoute: false,
      zoneClass: '',
      driverId: 'drv_1',
      driverName: 'إبراهيم',
      isRentalDriver: true, // excluded!
      repId: '',
      repName: '',
      totalQty: 10,
      orderValue: 5000,
      driverTotal: 0,
      repWholesale: 0,
    },
  ];

  const days = buildDailyDeliveryBreakdown({
    orderLines,
    employeeId: 'drv_1',
    employeeName: 'إبراهيم',
  });

  assert.equal(days.length, 2);
  assert.equal(days[0].date, '2026-11-02');
  assert.equal(days[0].dayCommission, 45);
  assert.equal(days[1].date, '2026-11-05');
  assert.equal(days[1].orderCount, 1); // rental order excluded
  assert.equal(days[1].dayCommission, 50);
});

test('computeSalesRepScorecard returns chronological dailyBreakdown without double-counting totals', () => {
  const sc = computeSalesRepScorecard({
    repId: 'rep_1',
    repName: 'أحمد',
    orders: [
      {
        id: 'SO-2',
        serial: '2002',
        invoiceDate: '2026-11-12',
        clientId: 'c_ret',
        isRetailRouteOrder: true,
        retailSettlementStatus: 'settled',
        assignedDeliveryRepId: 'rep_1',
        lines: [{ productId: 'p_rice', qty: 10, lineTotal: 4000 }],
      },
      {
        id: 'SO-1',
        serial: '2001',
        invoiceDate: '2026-11-03',
        clientId: 'c_ret',
        isRetailRouteOrder: true,
        retailSettlementStatus: 'settled',
        assignedDeliveryRepId: 'rep_1',
        lines: [
          { productId: 'p_rice', qty: 5, lineTotal: 2000 },
          { productId: 'p_tah', qty: 4, lineTotal: 1000 },
        ],
      },
    ],
    clients: [{ id: 'c_ret', nameAr: 'تجزئة', segmentId: 'seg_retail', region: 'فيصل' }],
    segments: SEGMENTS,
    finishedProducts: [
      { id: 'p_rice', productionLine: 'rice' },
      { id: 'p_tah', productionLine: 'tahini' },
    ],
    categories: CATEGORIES,
    zones: [{ name: 'فيصل', zoneClass: 'A' }],
    scorecardConfig: {
      expectedWorkingDays: 25,
      rules: [
        {
          id: 'rule_multi',
          zoneClass: 'A',
          segmentId: 'seg_retail',
          clientStatus: 'all',
          categoryIds: ['rice', 'tahini'],
          metric: 'VALUE',
          target: 0,
          rate1: 0.05,
          rate2: 0.05,
          penaltyTiers: [],
        },
      ],
    },
  });

  assert.equal(sc.dailyBreakdown.length, 2);
  assert.equal(sc.dailyBreakdown[0].date, '2026-11-03');
  assert.equal(sc.dailyBreakdown[0].dayQty, 9);
  assert.equal(sc.dailyBreakdown[0].dayValue, 3000);
  assert.equal(sc.dailyBreakdown[1].date, '2026-11-12');
  assert.equal(sc.dailyBreakdown[1].dayQty, 10);
  assert.equal(sc.dailyBreakdown[1].dayValue, 4000);
  // Grand total summed once across unique rules (7000 * 5% = 350)
  assert.equal(sc.grossTotal, 350);
  assert.equal(sc.netTotal, 350);

  // Per-order & per-category commission breakdown reconciles identically with grossTotal
  assert.equal(sc.dailyBreakdown[0].dayGrossCommission, 150);
  assert.equal(sc.dailyBreakdown[1].dayGrossCommission, 200);
  const so1 = sc.dailyBreakdown[0].orders[0];
  assert.equal(so1.grossCommission, 150);
  assert.equal(so1.categoryBreakdown.length, 2);
  const riceCat = so1.categoryBreakdown.find((c) => c.categoryId === 'rice');
  const tahiniCat = so1.categoryBreakdown.find((c) => c.categoryId === 'tahini');
  assert.equal(riceCat.commission, 100);
  assert.match(riceCat.formulaAr, /5% × 2,000\.00/);
  assert.equal(tahiniCat.commission, 50);
  assert.match(tahiniCat.formulaAr, /5% × 1,000\.00/);
});
