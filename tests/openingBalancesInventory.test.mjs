import test from 'node:test';
import assert from 'node:assert/strict';

import {
  flattenItemVariations,
  flattenFinishedGoodsOptions,
  computeRawLotValue,
  computeWipEntryValue,
  computeFgOptionValue,
  summarizeRawRecords,
  summarizeWipRecords,
  summarizeFgRecords,
  buildInventoryOpeningJeLines,
  OPENING_SUSPENSE_CODE,
  isMissingOpeningCost,
  sanitizeLotSlug,
  generateUniqueOpeningLotCode,
  findDuplicateLotCodes,
  getWarehouseColor,
  mergeRemoteOpeningRawRecords,
  buildGroupedRawRows,
} from '../src/utils/openingBalancesInventoryHelpers.js';

test('flattenItemVariations skips utility/deleted items and falls back to suffix A', () => {
  const vars = flattenItemVariations([
    { id: 'RM-02', nameAr: 'خل خام', isStocklessUtility: false, variations: [{ suffix: 'A', smallUnit: 'لتر' }, { suffix: 'B', smallUnit: 'لتر' }] },
    { id: 'UTIL-01', nameAr: 'كهرباء', isStocklessUtility: true },
    { id: 'RM-01', nameAr: 'سكر', smallUnit: 'كجم' },
    { id: 'RM-DEL', nameAr: 'محذوف', isDeleted: true },
  ]);
  assert.equal(vars.length, 3);
  assert.equal(vars[0].variantKey, 'RM-01::A');
  assert.equal(vars[1].variantKey, 'RM-02::A');
  assert.equal(vars[2].variantKey, 'RM-02::B');
});

test('flattenFinishedGoodsOptions expands all packaging options', () => {
  const opts = flattenFinishedGoodsOptions([
    {
      id: 'FG-01',
      nameAr: 'خل أبيض',
      packagingOptions: [
        { suffix: 'A', nameAr: '1 لتر', packagingRatio: 12, cartonsPerPallet: 70 },
        { suffix: 'B', nameAr: '500 مل', packagingRatio: 24, cartonsPerPallet: 80 },
      ],
    },
    { id: 'FG-02', nameAr: 'خل تفاح', packagingRatio: 6 },
  ]);
  assert.equal(opts.length, 3);
  assert.equal(opts[0].hasMultiOptions, true);
  assert.equal(opts[0].cartonsPerPallet, 70);
  assert.equal(opts[2].optionKey, 'FG-02::A');
  assert.equal(opts[2].hasMultiOptions, false);
});

test('valuation and summaries ignore tab_attachment records cleanly', () => {
  const att = { id: 'OBATT-1', recordKind: 'tab_attachment', qtySmall: 9999, volumeLiters: 9999, qtyLarge: 9999, unitCost: 100, costPerLarge: 100 };

  assert.equal(computeRawLotValue(500, 4.5), 2250);
  assert.equal(computeWipEntryValue(1200, 3.25), 3900);
  assert.equal(computeFgOptionValue(780, 120), 93600);

  const rawSum = summarizeRawRecords(
    [{ variantKey: 'RM-01::A' }],
    [
      att,
      { variantKey: 'RM-01::A', qtySmall: 100, unitCost: 5 },
      { variantKey: 'RM-01::A', qtySmall: 50, unitCost: 6 },
    ]
  );
  assert.equal(rawSum.completedItems, 1);
  assert.equal(rawSum.activeLotsCount, 2);
  assert.equal(rawSum.totalDebitEgp, 800);

  const wipSum = summarizeWipRecords([
    att,
    { materialCode: 'M-01', volumeLiters: 1000, unitCost: 2.5 },
  ]);
  assert.equal(wipSum.totalItems, 1);
  assert.equal(wipSum.totalDebitEgp, 2500);

  const fgSum = summarizeFgRecords(
    [{ optionKey: 'FG-01::A' }],
    { 'FG-01::A': { qtyLarge: 10, costPerLarge: 150 } }
  );
  assert.equal(fgSum.completedItems, 1);
  assert.equal(fgSum.totalDebitEgp, 1500);
});

test('buildInventoryOpeningJeLines balances DR === CR against Suspense 20105', () => {
  const att = { recordKind: 'tab_attachment', qtySmall: 999, unitCost: 999 };

  const rawJe = buildInventoryOpeningJeLines({
    tabId: 'raw_materials',
    records: [att, { itemCode: 'RM-01', variantCode: 'RM-01-A', qtySmall: 100, unitCost: 12 }],
  });
  assert.equal(rawJe.totalDebit, rawJe.totalCredit);
  assert.equal(rawJe.totalDebit, 1200);
  assert.ok(rawJe.lines.some((l) => l.accountCode === '1020201' && l.debit === 1200));
  assert.ok(rawJe.lines.some((l) => l.accountCode === OPENING_SUSPENSE_CODE && l.credit === 1200));

  const wipJe = buildInventoryOpeningJeLines({
    tabId: 'wip_liquids',
    records: [att, { materialCode: 'M-01', volumeLiters: 500, unitCost: 4 }],
  });
  assert.equal(wipJe.totalDebit, wipJe.totalCredit);
  assert.ok(wipJe.lines.some((l) => l.accountCode === '1020202' && l.debit === 2000));

  const fgJe = buildInventoryOpeningJeLines({
    tabId: 'finished_goods',
    records: [att, { productCode: 'FG-01', optionCode: 'FG-01-A', qtyLarge: 50, costPerLarge: 200 }],
  });
  assert.equal(fgJe.totalDebit, fgJe.totalCredit);
  assert.ok(fgJe.lines.some((l) => l.accountCode === '1020203' && l.debit === 10000));
});

test('flattenItemVariations labels variations by specs, packing, and supplier (including IN_HOUSE and suppliersMap lookup)', () => {
  const result = flattenItemVariations(
    [
      {
        code: 'F-101',
        nameAr: 'زجاجة 1 لتر',
        nameEn: '1L Bottle',
        smallUnit: 'عبوة',
        largeUnitName: 'كرتونة',
        variations: [
          {
            suffix: 'A',
            packagingRatio: 100,
            supplierId: 'SUP-1',
            specs: [
              { label: 'اللون', value: 'أبيض', isIdentifier: false },
              { label: 'الوزن', value: '24 جم', isIdentifier: true },
            ],
          },
          {
            suffix: 'B',
            packagingRatio: 1,
            smallUnit: 'لتر',
            largeUnitName: 'لتر',
            supplierId: 'IN_HOUSE',
            specs: [],
          },
        ],
      },
    ],
    'WH-01',
    { 'SUP-1': { name: 'الأهرام للبلاستيك', nameEn: 'Al-Ahram Plastics' } }
  );

  assert.equal(result.length, 2);
  assert.equal(result[0].specsLabel, 'الوزن: 24 جم • اللون: أبيض');
  assert.equal(result[0].packingLabel, '100 عبوة / كرتونة');
  assert.equal(result[0].supplierNameAr, 'الأهرام للبلاستيك');
  assert.equal(result[0].supplierNameEn, 'Al-Ahram Plastics');
  assert.equal(result[0].isInHouse, false);

  assert.equal(result[1].specsLabel, '');
  assert.equal(result[1].packingLabel, 'لتر');
  assert.equal(result[1].supplierNameAr, 'إنتاج داخلي');
  assert.equal(result[1].supplierNameEn, 'In-House');
  assert.equal(result[1].isInHouse, true);
});

test('Opening LOT generator produces OB-LOT-<SHORT_NAME>-<SEQ> and avoids duplicates', () => {
  assert.equal(sanitizeLotSlug('Makka L24'), 'MAKKA-L24');
  assert.equal(sanitizeLotSlug('عربي فقط', 'F-106-A'), 'F-106-A');

  const existing = new Set(['OB-LOT-MAKKA-L24-01', 'OB-LOT-500']);
  const c1 = generateUniqueOpeningLotCode({ shortName: 'Makka L24', variantCode: 'F-101-A' }, existing);
  assert.equal(c1, 'OB-LOT-MAKKA-L24-02');
  existing.add(c1);

  const c2 = generateUniqueOpeningLotCode({ shortName: 'Makka L24', variantCode: 'F-101-A' }, existing);
  assert.equal(c2, 'OB-LOT-MAKKA-L24-03');

  const dups = findDuplicateLotCodes(['OB-LOT-500', 'ob-lot-500', 'OB-LOT-GAL11', '', '  ', 'OB-LOT-A-01']);
  assert.deepEqual([...dups], ['OB-LOT-500']);
});

test('isMissingOpeningCost and getWarehouseColor behave accurately', () => {
  assert.equal(isMissingOpeningCost(100, ''), true);
  assert.equal(isMissingOpeningCost(100, 0), true);
  assert.equal(isMissingOpeningCost(100, 3.5), false);
  assert.equal(isMissingOpeningCost(0, ''), false);

  const whs = [
    { id: 'WH-01', code: 'WH-01', color: '#059669' },
    { id: 'WH-02', code: 'WH-02', color: '#0d6cba' },
  ];
  assert.equal(getWarehouseColor(whs, 'WH-01'), '#059669');
  assert.equal(getWarehouseColor(whs, 'WH-02'), '#0d6cba');
  assert.equal(getWarehouseColor(whs, 'WH-99'), '#64748b');
});

test('flattenItemVariations attaches categoryId and bilingual category names', () => {
  const vars = flattenItemVariations(
    [{ code: 'RM-01', nameAr: 'سكر', categoryId: 2 }],
    'WH-01',
    {},
    { '2': { nameAr: 'مواد خام', nameEn: 'Raw Materials' } }
  );
  assert.equal(vars[0].categoryId, '2');
  assert.equal(vars[0].categoryNameAr, 'مواد خام');
  assert.equal(vars[0].categoryNameEn, 'Raw Materials');

  const uncat = flattenItemVariations([{ code: 'RM-02', nameAr: 'أخرى' }], 'WH-01', {}, {});
  assert.equal(uncat[0].categoryId, '');
  assert.equal(uncat[0].categoryNameAr, 'غير مصنف');
  assert.equal(uncat[0].categoryNameEn, 'Uncategorized');
});

test('mergeRemoteOpeningRawRecords preserves dirty local rows/extra lots and removed IDs while merging colleagues edits', () => {
  const flattenedVars = [
    { variantKey: 'RM-01::A', itemCode: 'RM-01', suffix: 'A', variantCode: 'RM-01-A', defaultWarehouse: 'WH-01', defaultUnitCost: 0 },
    { variantKey: 'RM-02::A', itemCode: 'RM-02', suffix: 'A', variantCode: 'RM-02-A', defaultWarehouse: 'WH-01', defaultUnitCost: 0 },
  ];
  const localRows = [
    { id: 'OBREC-raw_materials-RM-01__A_base', entityId: 'RM-01__A_base', variantKey: 'RM-01::A', qtySmall: '55', unitCost: '10', warehouse: 'WH-01', batchNo: '', notes: 'my edit' },
    { id: 'OBREC-raw_materials-RM-02__A_base', entityId: 'RM-02__A_base', variantKey: 'RM-02::A', qtySmall: '10', unitCost: '2', warehouse: 'WH-01', batchNo: '', notes: '' },
    { id: 'OBREC-raw_materials-RM-01__A_local_extra', entityId: 'RM-01__A_local_extra', variantKey: 'RM-01::A', qtySmall: '5', unitCost: '10', warehouse: 'WH-02', batchNo: 'LOCAL-1', isExtraLot: true },
  ];
  const remoteSavedRecords = [
    { id: 'OBREC-raw_materials-RM-01__A_base', entityId: 'RM-01__A_base', variantKey: 'RM-01::A', qtySmall: 99, unitCost: 12, warehouse: 'WH-01' },
    { id: 'OBREC-raw_materials-RM-02__A_base', entityId: 'RM-02__A_base', variantKey: 'RM-02::A', qtySmall: 40, unitCost: 3, warehouse: 'WH-02' },
    { id: 'OBREC-raw_materials-RM-02__A_colleague_extra', entityId: 'RM-02__A_colleague_extra', variantKey: 'RM-02::A', qtySmall: 7, unitCost: 3, warehouse: 'WH-02', isExtraLot: true },
    { id: 'OBREC-raw_materials-RM-02__A_deleted', entityId: 'RM-02__A_deleted', variantKey: 'RM-02::A', qtySmall: 1, unitCost: 1, warehouse: 'WH-01', isExtraLot: true },
  ];

  const { mergedRows, remoteChangedCount } = mergeRemoteOpeningRawRecords({
    localRows,
    remoteSavedRecords,
    flattenedVars,
    dirtyRowIds: new Set(['OBREC-raw_materials-RM-01__A_base', 'OBREC-raw_materials-RM-01__A_local_extra']),
    removedIds: ['OBREC-raw_materials-RM-02__A_deleted'],
  });

  // Dirty local edit kept
  assert.equal(mergedRows.find((r) => r.id === 'OBREC-raw_materials-RM-01__A_base').qtySmall, '55');
  // Dirty local extra lot kept
  assert.ok(mergedRows.some((r) => r.id === 'OBREC-raw_materials-RM-01__A_local_extra'));
  // Colleague update merged into untouched row
  assert.equal(mergedRows.find((r) => r.id === 'OBREC-raw_materials-RM-02__A_base').qtySmall, '40');
  // Colleague extra lot pulled in
  assert.ok(mergedRows.some((r) => r.id === 'OBREC-raw_materials-RM-02__A_colleague_extra'));
  // Locally removed row stays hidden
  assert.ok(!mergedRows.some((r) => r.id === 'OBREC-raw_materials-RM-02__A_deleted'));
  assert.ok(remoteChangedCount >= 2);
});

test('buildGroupedRawRows supports warehouse, category, and nested warehouse_category grouping with subtotals', () => {
  const rows = [
    { id: '1', warehouse: 'WH-01', categoryId: '10', qtySmall: '10', unitCost: '5' }, // 50
    { id: '2', warehouse: 'WH-01', categoryId: '20', qtySmall: '4', unitCost: '10' }, // 40
    { id: '3', warehouse: 'WH-02', categoryId: '10', qtySmall: '2', unitCost: '100' }, // 200
  ];
  const warehouses = [
    { id: 'WH-01', code: 'WH-01', nameAr: 'رئيسي', nameEn: 'Main', color: '#059669' },
    { id: 'WH-02', code: 'WH-02', nameAr: 'فرعي', nameEn: 'Sub', color: '#2563eb' },
  ];
  const categoriesMap = {
    '10': { nameAr: 'زجاجات', nameEn: 'Bottles' },
    '20': { nameAr: 'أغطية', nameEn: 'Caps' },
  };

  assert.equal(buildGroupedRawRows(rows, { groupMode: 'none' }), null);

  const byWh = buildGroupedRawRows(rows, { groupMode: 'warehouse', warehouses, categoriesMap, isAr: false });
  assert.equal(byWh.length, 2);
  assert.equal(byWh[0].label, 'Main');
  assert.equal(byWh[0].color, '#059669');
  assert.equal(byWh[0].count, 2);
  assert.equal(byWh[0].subtotalEgp, 90);
  assert.equal(byWh[1].subtotalEgp, 200);

  const byCat = buildGroupedRawRows(rows, { groupMode: 'category', warehouses, categoriesMap, isAr: false });
  assert.equal(byCat.length, 2);
  assert.equal(byCat[0].label, 'Bottles');
  assert.equal(byCat[0].subtotalEgp, 250);
  assert.equal(byCat[1].label, 'Caps');
  assert.equal(byCat[1].subtotalEgp, 40);

  const nested = buildGroupedRawRows(rows, { groupMode: 'warehouse_category', warehouses, categoriesMap, isAr: false });
  assert.equal(nested.length, 2);
  assert.equal(nested[0].subgroups.length, 2);
  assert.equal(nested[0].subtotalEgp, 90);
  assert.equal(nested[0].subgroups[0].subtotalEgp, 50);
  assert.equal(nested[0].subgroups[1].subtotalEgp, 40);
});
