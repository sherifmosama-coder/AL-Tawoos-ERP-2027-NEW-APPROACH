import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBreakdownWithNotes,
  buildBreakdownDisplayRows,
  formatBreakdownSummary,
} from '../src/utils/multiplierCountHelpers.js';

test('formatBreakdownWithNotes preserves Bay/location notes in Arabic and English', () => {
  const breakdown = {
    pairs: [
      { count: 10, unitsPerGroup: 70, note: 'رصة أ' },
      { count: 3, unitsPerGroup: 25, note: 'Bay B' },
      { count: 0, unitsPerGroup: 12, note: 'ignored empty' },
    ],
    looseQty: 5,
    total: 780,
  };

  assert.equal(
    formatBreakdownWithNotes(breakdown, { isAr: true }),
    '10×70 (رصة أ) + 3×25 (Bay B) + 5 فرط = 780'
  );
  assert.equal(
    formatBreakdownWithNotes(breakdown, { isAr: false }),
    '10×70 (رصة أ) + 3×25 (Bay B) + 5 loose = 780'
  );
  assert.equal(
    formatBreakdownSummary(breakdown, { isAr: false }),
    '10×70 + 3×25 + 5 = 780'
  );
});

test('buildBreakdownDisplayRows computes subtotals and filters empty rows', () => {
  const result = buildBreakdownDisplayRows({
    pairs: [
      { count: 4, unitsPerGroup: 50, note: 'Rack 1' },
      { count: '', unitsPerGroup: 20, note: '' },
      { count: 2, unitsPerGroup: 15, note: 'Rack 2' },
    ],
    looseQty: 7,
  });

  assert.equal(result.hasBreakdown, true);
  assert.equal(result.pairs.length, 2);
  assert.deepEqual(result.pairs[0], {
    count: 4,
    unitsPerGroup: 50,
    subtotal: 200,
    note: 'Rack 1',
  });
  assert.deepEqual(result.pairs[1], {
    count: 2,
    unitsPerGroup: 15,
    subtotal: 30,
    note: 'Rack 2',
  });
  assert.equal(result.looseQty, 7);
  assert.equal(result.pairsTotal, 230);
  assert.equal(result.total, 237);
});

test('buildBreakdownDisplayRows handles null and empty objects safely', () => {
  const empty = buildBreakdownDisplayRows(null);
  assert.equal(empty.hasBreakdown, false);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.pairs, []);

  assert.equal(formatBreakdownWithNotes(null), '');
  assert.equal(formatBreakdownWithNotes({ pairs: [], looseQty: 0 }), '');
});
