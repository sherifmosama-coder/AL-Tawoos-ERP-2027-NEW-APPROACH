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
