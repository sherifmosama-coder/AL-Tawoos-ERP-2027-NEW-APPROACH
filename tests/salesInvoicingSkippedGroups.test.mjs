import test from 'node:test';
import assert from 'node:assert/strict';

import { formatSkippedSerialGroups } from '../src/utils/salesInvoicingEngine.js';

test('formatSkippedSerialGroups keeps <= 5 skipped serials individual even when sequential', () => {
  const res = formatSkippedSerialGroups({
    missingNumbers: [10, 11, 12, 15],
    prefix: '',
    groupThreshold: 5,
  });

  assert.equal(res.length, 4);
  assert.deepEqual(
    res.map((r) => r.label),
    ['#10', '#11', '#12', '#15']
  );
  assert.equal(res.every((r) => r.isRange === false && r.count === 1), true);
});

test('formatSkippedSerialGroups groups sequential runs when total skipped > 5', () => {
  const res = formatSkippedSerialGroups({
    missingNumbers: [10, 11, 12, 13, 18, 25, 26],
    prefix: 'INV-',
    groupThreshold: 5,
  });

  assert.deepEqual(res, [
    {
      key: 'r-10-13',
      start: 10,
      end: 13,
      count: 4,
      label: '#INV-10 – #INV-13',
      copyValue: 'INV-10-INV-13',
      isRange: true,
    },
    {
      key: 's-18',
      start: 18,
      end: 18,
      count: 1,
      label: '#INV-18',
      copyValue: 'INV-18',
      isRange: false,
    },
    {
      key: 'r-25-26',
      start: 25,
      end: 26,
      count: 2,
      label: '#INV-25 – #INV-26',
      copyValue: 'INV-25-INV-26',
      isRange: true,
    },
  ]);
});

test('formatSkippedSerialGroups merges adjacent gaps and handles > 200 skipped serials via gaps', () => {
  const res = formatSkippedSerialGroups({
    gaps: [
      { from: 5, to: 10, count: 6 },
      { from: 11, to: 12, count: 2 },
      { from: 50, to: 50, count: 1 },
    ],
    prefix: 'DN',
  });

  assert.equal(res.length, 2);
  assert.equal(res[0].label, '#DN5 – #DN12');
  assert.equal(res[0].count, 8);
  assert.equal(res[1].label, '#DN50');
  assert.equal(res[1].count, 1);
});
