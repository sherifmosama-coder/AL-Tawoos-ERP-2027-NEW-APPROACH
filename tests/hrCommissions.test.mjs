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
  resolveCommissionConfigForDate,
  computeOrderCommissionLine,
  computeMonthlyCommissions,
} from '../src/utils/hrCommissionsHelpers.js';

const CLIENTS = [
  { id: 'c_whs', nameAr: 'جملة الماسة', segmentId: 'wholesale', region: 'فيصل' },
  { id: 'c_ret', nameAr: 'تجزئة المهندسين', segmentId: 'retail', region: 'المهندسين' },
  { id: 'c_ret_b', nameAr: 'تجزئة المعادي', segmentId: 'retail', region: 'المعادي' },
  { id: 'c_ret_unknown', nameAr: 'تجزئة جديدة', segmentId: 'retail', region: 'منطقة غير مسجلة' },
];

const SEGMENTS = [
  { id: 'wholesale', nameAr: 'جملة', nameEn: 'Wholesale' },
  { id: 'retail', nameAr: 'تجزئة', nameEn: 'Retail' },
];

const EMPLOYEES = [
  { id: 'drv_1', employeeCode: 'EMP-01', nameAr: 'إبراهيم', nameEn: 'Ibrahim' },
  { id: 'drv_2', employeeCode: 'EMP-02', nameAr: 'عاطف عطية', nameEn: 'Atef' },
  { id: 'rep_1', employeeCode: 'EMP-03', nameAr: 'أحمد خالد', nameEn: 'Ahmed Khaled' },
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

test('retail route driver commission uses Zone A (1.0/qty), Zone B (1.5/qty), defaults unmapped to A, and adds special products bonus / split', () => {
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
      items: [
        { nameAr: 'خل الطاووس ( 900 مللي )', qty: 38, lineTotal: 6000 },
        { nameAr: 'خل تفاح الطاووس ( 500 مللي )', qty: 10, lineTotal: 2000 },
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
  assert.equal(zoneALine.driverRetailQty, 48); // 48 * 1.0
  // Special product: 2000 * 2.5% = 50, split / 2 = 25
  assert.equal(zoneALine.driverSpecialProducts, 25);
  assert.equal(zoneALine.driverTotal, 73);
  assert.equal(zoneALine.repTotal, 0); // Part 2 slot

  const zoneBLine = computeOrderCommissionLine({
    order: {
      id: 'ORD-RB',
      serial: '1850',
      invoiceDate: '2026-11-10',
      clientId: 'c_ret_b',
      isRetailRouteOrder: true,
      fulfillmentStatus: 'delivered',
      assignedDriverId: 'drv_2',
      items: [{ nameAr: 'خل الطاووس ( 900 مللي )', qty: 20, lineTotal: 3000 }],
    },
    clients: CLIENTS,
    segments: SEGMENTS,
    employeesById: empMap,
    vehiclesById: vehMap,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(zoneBLine.zoneClass, 'B');
  assert.equal(zoneBLine.driverRetailQty, 30); // 20 * 1.5
  assert.equal(zoneBLine.driverSpecialProducts, 0);
});

test('computeMonthlyCommissions aggregates across driver and rep roles and excludes rental driver from summary', () => {
  const report = computeMonthlyCommissions({
    monthKey: '2026-11',
    orders: [
      // drv_1 as driver solo: 50
      {
        id: 'O1',
        invoiceDate: '2026-11-01',
        clientId: 'c_whs',
        fulfillmentStatus: 'delivered',
        netPreTaxSubtotal: 10000,
        assignedDriverId: 'drv_1',
      },
      // drv_1 as rep with rental driver: 100 (rental excluded!)
      {
        id: 'O2',
        invoiceDate: '2026-11-02',
        clientId: 'c_whs',
        fulfillmentStatus: 'paid',
        netPreTaxSubtotal: 20000,
        assignedDriverId: RENTAL_DRIVER_ID,
        assignedDeliveryRepId: 'drv_1',
      },
      // Different month -> ignored
      {
        id: 'O3',
        invoiceDate: '2026-10-20',
        clientId: 'c_whs',
        fulfillmentStatus: 'delivered',
        netPreTaxSubtotal: 50000,
        assignedDriverId: 'drv_1',
      },
      // Special product on wholesale -> ignored (bonus is retail only)
      {
        id: 'O4',
        invoiceDate: '2026-11-15',
        clientId: 'c_whs',
        fulfillmentStatus: 'delivered',
        netPreTaxSubtotal: 10000,
        assignedDriverId: 'drv_2',
        items: [{ nameAr: 'خل تفاح الطاووس ( 500 مللي )', qty: 10, lineTotal: 10000 }],
      },
      // Cancelled -> ignored
      {
        id: 'O5',
        invoiceDate: '2026-11-16',
        clientId: 'c_whs',
        fulfillmentStatus: 'cancelled',
        netPreTaxSubtotal: 99999,
        assignedDriverId: 'drv_2',
      },
    ],
    clients: CLIENTS,
    segments: SEGMENTS,
    employees: EMPLOYEES,
    vehicles: VEHICLES,
    config: DEFAULT_COMMISSIONS_CONFIG,
  });

  assert.equal(report.totals.qualifyingOrders, 3);
  assert.equal(report.summaryRows.length, 2); // Rental driver excluded!
  const drv1 = report.summaryRows.find((r) => r.employeeId === 'drv_1');
  const drv2 = report.summaryRows.find((r) => r.employeeId === 'drv_2');
  assert.equal(drv1.driverWholesale, 50);
  assert.equal(drv1.repWholesale, 100);
  assert.equal(drv1.totalCommission, 150);
  assert.equal(drv1.description, 'عمولات عن شهر 11');
  assert.equal(drv2.driverWholesale, 50);
  assert.equal(drv2.driverSpecialProducts, 0);
  assert.equal(report.totals.grandTotal, 200);
});

test('subtractOneDayIso handles month, leap-year, non-leap-year, and year boundaries', () => {
  assert.equal(subtractOneDayIso('2026-03-01'), '2026-02-28');
  assert.equal(subtractOneDayIso('2024-03-01'), '2024-02-29');
  assert.equal(subtractOneDayIso('2027-01-01'), '2026-12-31');
  assert.equal(subtractOneDayIso('2026-07-01'), '2026-06-30');
});

test('upsertCommissionPeriod & deleteCommissionPeriod auto-stitch continuous bounds with latest open-ended', () => {
  let periods = [{ id: 'p1', effectiveFrom: '2026-01-01', wholesaleRate: 0.005 }];
  periods = upsertCommissionPeriod(periods, { id: 'p2', effectiveFrom: '2026-07-01', wholesaleRate: 0.01 });
  assert.equal(periods.length, 2);
  assert.equal(periods[0].effectiveTo, '2026-06-30');
  assert.equal(periods[1].effectiveTo, '');

  // Insert retroactive mid-period
  periods = upsertCommissionPeriod(periods, { id: 'pMid', effectiveFrom: '2026-04-01', wholesaleRate: 0.0075 });
  assert.equal(periods.length, 3);
  assert.deepEqual(
    periods.map((p) => [p.id, p.effectiveFrom, p.effectiveTo]),
    [
      ['p1', '2026-01-01', '2026-03-31'],
      ['pMid', '2026-04-01', '2026-06-30'],
      ['p2', '2026-07-01', ''],
    ]
  );

  // Deleting middle period re-stitches p1 back to 2026-06-30
  periods = deleteCommissionPeriod(periods, 'pMid');
  assert.equal(periods.length, 2);
  assert.equal(periods[0].effectiveTo, '2026-06-30');
  assert.equal(periods[1].effectiveTo, '');

  // Cannot delete last remaining period
  periods = deleteCommissionPeriod(periods, 'p2');
  assert.equal(periods.length, 1);
  periods = deleteCommissionPeriod(periods, 'p1');
  assert.equal(periods.length, 1);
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

  const early = report.orderLines.find((l) => l.orderId === 'EARLY');
  const late = report.orderLines.find((l) => l.orderId === 'LATE');
  assert.equal(early.driverWholesale, 50); // 0.5%
  assert.equal(early.appliedEffectiveFrom, '2026-01-01');
  assert.equal(late.driverWholesale, 100); // 1.0%
  assert.equal(late.appliedEffectiveFrom, '2026-11-15');
  assert.equal(report.totals.grandTotal, 150);
});
