import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  isUsableWarehouse,
  getQuarantineWarehouses,
  getRawStorageWarehouses,
} from '../src/utils/warehouseClassifier.js';

import {
  validateThresholdOrder,
  evaluateStockSeverity,
  splitUsableAndExcludedBalances,
  evaluateItemLowStock,
  evaluateAllItemsLowStock,
  computeLowStockTransitions,
  toDisplayThreshold,
  toStoredSmallThreshold,
} from '../src/utils/lowStockThresholds.js';

const READ = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

const SAMPLE_WAREHOUSES = [
  { id: 'WH-01', code: 'WH-01', nameAr: 'الخامات الرئيسي', nameEn: 'Main Raw', classification: 'raw_materials' },
  { id: 'WH-02', code: 'WH-02', nameAr: 'صالة الإنتاج', nameEn: 'Factory Floor', classification: 'factory_floor' },
  { id: 'WH-03', code: 'WH-03', nameAr: 'مرتجع وهالك', nameEn: 'Quarantine & Scrap', classification: 'quarantine_scrap' },
  { id: 'WH-04', code: 'WH-04', nameAr: 'تالف للمورد', nameEn: 'Return to Supplier', classification: 'raw_materials', excludeFromCompanyBalance: true },
];

test('isUsableWarehouse excludes quarantine_scrap and excludeFromCompanyBalance warehouses', () => {
  assert.equal(isUsableWarehouse(SAMPLE_WAREHOUSES[0]), true);
  assert.equal(isUsableWarehouse(SAMPLE_WAREHOUSES[1]), true);
  assert.equal(isUsableWarehouse(SAMPLE_WAREHOUSES[2]), false);
  assert.equal(isUsableWarehouse(SAMPLE_WAREHOUSES[3]), false);

  const quarantined = getQuarantineWarehouses(SAMPLE_WAREHOUSES);
  assert.deepEqual(quarantined.map((w) => w.id), ['WH-03', 'WH-04']);

  const rawStorage = getRawStorageWarehouses(SAMPLE_WAREHOUSES);
  assert.deepEqual(rawStorage.map((w) => w.id), ['WH-01']);
});

test('splitUsableAndExcludedBalances ignores useless/return warehouses from company-wide usable stock', () => {
  const res = splitUsableAndExcludedBalances(
    { 'WH-01': 100, 'WH-02': 50, 'WH-03': 999, 'WH-04': 500 },
    SAMPLE_WAREHOUSES
  );
  assert.equal(res.usableQty, 150);
  assert.equal(res.excludedQty, 1499);
});

test('validateThresholdOrder enforces watch >= reorder >= critical > 0', () => {
  assert.equal(validateThresholdOrder({ watch: 1000, reorder: 500, critical: 200 }).valid, true);
  assert.equal(validateThresholdOrder({ watch: null, reorder: 500, critical: null }).valid, true);
  assert.equal(validateThresholdOrder({ watch: 300, reorder: 500, critical: 200 }).valid, false);
  assert.equal(validateThresholdOrder({ watch: 1000, reorder: 100, critical: 200 }).valid, false);
  assert.equal(validateThresholdOrder({ watch: 100, reorder: null, critical: 200 }).valid, false);
});

test('evaluateStockSeverity covers unconfigured, healthy, watch, reorder, critical, and out_of_stock', () => {
  assert.equal(evaluateStockSeverity(0, { watch: null, reorder: null, critical: null }), 'healthy');
  const t = { watch: 1000, reorder: 500, critical: 200 };
  assert.equal(evaluateStockSeverity(1500, t), 'healthy');
  assert.equal(evaluateStockSeverity(800, t), 'watch');
  assert.equal(evaluateStockSeverity(500, t), 'reorder');
  assert.equal(evaluateStockSeverity(150, t), 'critical');
  assert.equal(evaluateStockSeverity(0, t), 'out_of_stock');
  assert.equal(evaluateStockSeverity(-5, t), 'out_of_stock');
});

test('evaluateItemLowStock supports combined vs per_variation and separate warehouse replenishment alerts', () => {
  const itemCombined = {
    code: 'F-101',
    nameAr: 'زجاجة 1 لتر',
    nameEn: '1L Bottle',
    smallUnit: 'عبوة',
    lowStockEvalMode: 'combined',
    lowStockThresholds: { watch: 1000, reorder: 600, critical: 200 },
    variations: [{ suffix: 'A' }, { suffix: 'B' }],
    warehouseThresholds: {
      'WH-02': { watch: 300, reorder: 150, critical: 50 },
    },
  };

  // Usable total = 300 + 50 + 200 = 550 (<= 600 reorder); WH-03 5000 excluded!
  const varMap = {
    'F-101_F-101-A': { byWarehouse: { 'WH-01': 300, 'WH-02': 50, 'WH-03': 5000 } },
    'F-101_F-101-B': { byWarehouse: { 'WH-01': 200 } },
  };

  const evalCombined = evaluateItemLowStock(itemCombined, { varMap, warehouses: SAMPLE_WAREHOUSES });
  assert.equal(evalCombined.usableTotalQty, 550);
  assert.equal(evalCombined.excludedTotalQty, 5000);
  assert.equal(evalCombined.severity, 'reorder');
  assert.equal(evalCombined.warehouseAlerts.length, 1);
  assert.equal(evalCombined.warehouseAlerts[0].warehouseId, 'WH-02');
  assert.equal(evalCombined.warehouseAlerts[0].severity, 'critical');
  assert.equal(evalCombined.warehouseAlerts[0].suggestedTransferQty, 250);

  // Switch to per_variation mode
  const itemPerVar = {
    ...itemCombined,
    lowStockEvalMode: 'per_variation',
    variations: [
      { suffix: 'A', lowStockThresholds: { watch: 500, reorder: 400, critical: 100 } },
      { suffix: 'B', lowStockThresholds: { watch: 100, reorder: 50, critical: 10 } },
    ],
  };
  const evalPerVar = evaluateItemLowStock(itemPerVar, { varMap, warehouses: SAMPLE_WAREHOUSES });
  assert.equal(evalPerVar.variationResults[0].severity, 'reorder'); // 350 <= 400
  assert.equal(evalPerVar.variationResults[1].severity, 'healthy'); // 200 > 100
  assert.equal(evalPerVar.severity, 'reorder');
});

test('computeLowStockTransitions fires only on worsening transitions and auto-resolves on recovery', () => {
  const item = {
    code: 'F-201',
    nameAr: 'غطاء',
    smallUnit: 'عبوة',
    lowStockEvalMode: 'combined',
    lowStockThresholds: { watch: 1000, reorder: 500, critical: 200 },
    variations: [{ suffix: '' }],
  };

  const e1 = evaluateAllItemsLowStock([item], { varMap: { 'F-201_F-201': { byWarehouse: { 'WH-01': 800 } } }, warehouses: SAMPLE_WAREHOUSES });
  const t1 = computeLowStockTransitions(e1, {});
  assert.equal(t1.toTrigger.length, 1);
  assert.equal(t1.toTrigger[0].severity, 'watch');

  // Same level again => zero spam
  const t2 = computeLowStockTransitions(e1, t1.nextStateMap);
  assert.equal(t2.toTrigger.length, 0);
  assert.equal(t2.toResolve.length, 0);

  // Worse level => fires once
  const e2 = evaluateAllItemsLowStock([item], { varMap: { 'F-201_F-201': { byWarehouse: { 'WH-01': 150 } } }, warehouses: SAMPLE_WAREHOUSES });
  const t3 = computeLowStockTransitions(e2, t2.nextStateMap);
  assert.equal(t3.toTrigger.length, 1);
  assert.equal(t3.toTrigger[0].severity, 'critical');

  // Recovered => auto-resolves
  const e3 = evaluateAllItemsLowStock([item], { varMap: { 'F-201_F-201': { byWarehouse: { 'WH-01': 1500 } } }, warehouses: SAMPLE_WAREHOUSES });
  const t4 = computeLowStockTransitions(e3, t3.nextStateMap);
  assert.equal(t4.toTrigger.length, 0);
  assert.equal(t4.toResolve.length, 1);
});

test('Unit conversion helpers convert cleanly between Small and Large units', () => {
  assert.equal(toDisplayThreshold(1200, 12, true, false), '100');
  assert.equal(toStoredSmallThreshold('100', 12, true, false), 1200);
  assert.equal(toDisplayThreshold(null, 12, true, false), '');
  assert.equal(toStoredSmallThreshold('', 12, true, false), null);
});

test('Architecture, Notification routing, Warehouse exclusion, and StockBalances wiring are intact', () => {
  const routing = READ('../src/utils/routingEngine.js');
  for (const key of [
    'stock_level_watch',
    'stock_level_reorder',
    'stock_level_critical',
    'stock_level_out_of_stock',
    'warehouse_replenishment_needed',
  ]) {
    assert.match(routing, new RegExp(`key:\\s*'${key}'`), `Missing event ${key} in routingEngine.js`);
  }

  const arch = READ('../src/config/appArchitecture.js');
  assert.match(arch, /canManageThresholds/);

  const stockBalances = READ('../src/components/StockBalances.jsx');
  assert.match(stockBalances, /StockThresholdsTab/);
  assert.match(stockBalances, /thresholds/);

  const whMaster = READ('../src/components/WarehouseMaster.jsx');
  assert.match(whMaster, /excludeFromCompanyBalance/);

  const itemMaster = READ('../src/components/ItemMaster.jsx');
  assert.match(itemMaster, /subTab=thresholds/);
});
