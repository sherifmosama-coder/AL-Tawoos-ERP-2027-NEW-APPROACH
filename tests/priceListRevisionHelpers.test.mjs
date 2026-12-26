import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  sanitizePriceListItems,
  diffPriceListItems,
  isSalesOrderFulfilledOrLocked,
  analyzeAffectedOrdersForPriceEdit,
  computeSmartRevisionDates,
  repriceOrderLinesForPeriod,
} from '../src/utils/priceListRevisionHelpers.js';

const READ_SRC = (relPath) => fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');

test('sanitizePriceListItems and diffPriceListItems treat 0/empty as removed', () => {
  assert.deepEqual(sanitizePriceListItems({ p1: 100, p2: 0, p3: '', p4: null }), { p1: 100 });

  const diff = diffPriceListItems(
    { p1: 100, p2: 50, p3: 75 },
    { p1: 120, p2: 0, p4: 40, p3: 75 }
  );
  assert.deepEqual(diff.modifiedProductIds, ['p1']);
  assert.deepEqual(diff.removedProductIds, ['p2']);
  assert.deepEqual(diff.addedProductIds, ['p4']);
  assert.deepEqual(diff.changedProductIds.sort(), ['p1', 'p2']);
});

test('isSalesOrderFulfilledOrLocked locks starting at shipped/out_for_delivery or issued docs', () => {
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'not_yet' }), false);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'prepare' }), false);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'shipped' }), true);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'out_for_delivery' }), true);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'delivered' }), true);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'paid' }), true);
  assert.equal(isSalesOrderFulfilledOrLocked({ fulfillmentStatus: 'prepare', issuedDocs: [{ id: 'INV-1' }] }), true);
  assert.equal(isSalesOrderFulfilledOrLocked({ confirmationStatus: 'canceled', fulfillmentStatus: 'delivered' }), false);
});

test('analyzeAffectedOrdersForPriceEdit classifies none, unfulfilled_only, and has_fulfilled', () => {
  const period = {
    id: 'PL-1001',
    strategyId: 'special_pricing',
    isSpecialPricing: true,
    clientId: 'CLI-1',
    allBranches: true,
    startDate: '2026-12-01',
    endDate: null,
  };

  assert.equal(
    analyzeAffectedOrdersForPriceEdit(
      [{ id: 'SO-1', clientId: 'CLI-1', invoiceDate: '2026-12-10', fulfillmentStatus: 'not_yet', lines: [{ productId: 'p9', qty: 5 }] }],
      period,
      ['p1']
    ).mode,
    'none'
  );

  const unfulfilledOnly = analyzeAffectedOrdersForPriceEdit(
    [
      { id: 'SO-2', clientId: 'CLI-1', invoiceDate: '2026-12-10', fulfillmentStatus: 'prepare', lines: [{ productId: 'p1', qty: 5 }] },
      { id: 'SO-3', clientId: 'CLI-1', invoiceDate: '2026-12-11', confirmationStatus: 'canceled', fulfillmentStatus: 'delivered', lines: [{ productId: 'p1', qty: 5 }] },
    ],
    period,
    ['p1']
  );
  assert.equal(unfulfilledOnly.mode, 'unfulfilled_only');
  assert.equal(unfulfilledOnly.unfulfilledOrders.length, 1);

  const hasFulfilled = analyzeAffectedOrdersForPriceEdit(
    [
      { id: 'SO-4', clientId: 'CLI-1', invoiceDate: '2026-12-12', fulfillmentStatus: 'prepare', lines: [{ productId: 'p1', qty: 5 }] },
      { id: 'SO-5', clientId: 'CLI-1', invoiceDate: '2026-12-15', fulfillmentStatus: 'shipped', lines: [{ productId: 'p1', qty: 2 }] },
    ],
    period,
    ['p1']
  );
  assert.equal(hasFulfilled.mode, 'has_fulfilled');
  assert.equal(hasFulfilled.latestLockedOrderDate, '2026-12-15');
});

test('computeSmartRevisionDates picks max(today, latestLocked + 1d) and closes old period the day before', () => {
  assert.deepEqual(
    computeSmartRevisionDates({
      todayStr: '2026-12-19',
      oldStartDate: '2026-12-01',
      latestLockedOrderDate: '2026-12-15',
    }),
    { suggestedNewStartDate: '2026-12-19', suggestedOldEndDate: '2026-12-18' }
  );

  assert.deepEqual(
    computeSmartRevisionDates({
      todayStr: '2026-12-19',
      oldStartDate: '2026-12-01',
      latestLockedOrderDate: '2026-12-22',
    }),
    { suggestedNewStartDate: '2026-12-23', suggestedOldEndDate: '2026-12-22' }
  );
});

test('repriceOrderLinesForPeriod updates changed prices & totals while preserving unaffected lines', () => {
  const order = {
    id: 'SO-10',
    lines: [
      { productId: 'p1', qty: 10, baseUnitPrice: 100, unitPrice: 100, vatRate: 14 },
      { productId: 'p2', qty: 2, baseUnitPrice: 50, unitPrice: 50, grossLineTotal: 100, netAmount: 100, vatRate: 0 },
    ],
  };

  const patched = repriceOrderLinesForPeriod(order, { p1: 120, p2: 50 }, []);
  assert.equal(patched.lines[0].unitPrice, 120);
  assert.equal(patched.lines[0].grossLineTotal, 1200);
  assert.equal(patched.lines[0].vatAmount, 168);
  assert.equal(patched.lines[1].netAmount, 100);
  assert.equal(patched.netSubtotal, 1300);
  assert.equal(patched.vatTotal, 168);
  assert.equal(patched.grandTotal, 1468);
});

test('PriceListsMaster replaces items via update(), hides Activate on active edits, and wires impact modal', () => {
  const src = READ_SRC('../src/components/PriceListsMaster.jsx');
  assert.match(src, /type:\s*'update',\s*id:\s*formData\.id,\s*data:\s*payload/);
  assert.match(src, /if \(valStr === '' \|\| isNaN\(parsed\) \|\| parsed <= 0\)/);
  assert.match(src, /isEditingActive \?/);
  assert.match(src, /'Save'|'Save Changes'/);
  assert.match(src, /handleConfirmSaveAsNewPeriod/);
  assert.match(src, /handleConfirmOverwriteAndReprice/);
});
