import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWorkbookBuffer,
  readXlsxBufferToRows,
} from '../src/utils/excelWorkbook.js';

test('excelWorkbook round-trips multi-sheet Arabic and English headers cleanly', async () => {
  const buffer = await buildWorkbookBuffer([
    {
      name: 'WH:01/Main?LongSheetNameExceeds31Chars',
      rtl: true,
      colWidths: [6, 26, 18],
      rows: [
        { م: 1, 'رقم اللوط / التشغيلة': 'LOT-001', 'إجمالي الفعلي (صغرى)': 120 },
        { م: 2, 'رقم اللوط / التشغيلة': 'LOT-002', 'إجمالي الفعلي (صغرى)': '' },
      ],
    },
    {
      name: 'WH:01/Main?LongSheetNameExceeds31Chars',
      rtl: false,
      rows: [
        { '#': 1, 'Lot Number': 'LOT-003', 'Actual Total (Small)': 45 },
      ],
    },
  ]);

  assert.ok(buffer && buffer.byteLength > 0);

  const parsedRows = await readXlsxBufferToRows(buffer);
  assert.equal(parsedRows.length, 3);

  assert.deepEqual(parsedRows[0], {
    م: 1,
    'رقم اللوط / التشغيلة': 'LOT-001',
    'إجمالي الفعلي (صغرى)': 120,
  });
  assert.deepEqual(parsedRows[1], {
    م: 2,
    'رقم اللوط / التشغيلة': 'LOT-002',
  });
  assert.deepEqual(parsedRows[2], {
    '#': 1,
    'Lot Number': 'LOT-003',
    'Actual Total (Small)': 45,
  });
});
