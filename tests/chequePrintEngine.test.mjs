import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHEQUE_PAGE_WIDTH_IN,
  CHEQUE_PAGE_HEIGHT_IN,
  CHEQUE_TEMPLATE_VERSION,
  resolveChequePrintTemplate,
  formatChequeDate,
  formatChequeNumericAmount,
  formatChequeArabicWords,
  buildBookSerialGrid,
} from '../src/utils/chequePrintEngine.js';

test('resolveChequePrintTemplate loads RTL QNB/CIB/UNB presets with large crossings and merges v2 overrides', () => {
  const qnb = resolveChequePrintTemplate('QNB');
  assert.equal(qnb.templateVersion, CHEQUE_TEMPLATE_VERSION);
  assert.equal(qnb.pageWidthIn, CHEQUE_PAGE_WIDTH_IN);
  assert.equal(qnb.pageHeightIn, CHEQUE_PAGE_HEIGHT_IN);
  assert.equal(qnb.dateFormat, 'qnb_d_mmm_yyyy');
  assert.equal(qnb.fields.crossing.fontSizePt, 64);
  assert.equal(qnb.fields.payee.dir, 'rtl');
  assert.equal(qnb.fields.payee.align, 'right');
  assert.equal(qnb.fields.amountWords.dir, 'rtl');
  assert.equal(qnb.fields.amountWords.align, 'right');
  assert.ok(qnb.fields.amountNum.xIn > qnb.fields.amountWords.xIn); // Numeric box on right edge in RTL sheet

  const cibCustom = resolveChequePrintTemplate('cib', {
    CIB: { templateVersion: CHEQUE_TEMPLATE_VERSION, offsetXMm: 2.5, fields: { payee: { xIn: 0.25 } } },
  });
  assert.equal(cibCustom.bankGroup, 'CIB');
  assert.equal(cibCustom.offsetXMm, 2.5);
  assert.equal(cibCustom.fields.payee.xIn, 0.25);
  assert.equal(cibCustom.fields.crossing.fontSizePt, 48);
});

test('formatChequeDate formats QNB, CIB digit boxes, UNB slash, and blanks undated cheques', () => {
  assert.equal(formatChequeDate('2027-02-02', 'qnb_d_mmm_yyyy').text, '2  Feb  2027');

  const cib = formatChequeDate('2026-11-10', 'cib_digit_boxes');
  assert.equal(cib.text, '1 0 | 1 1 | 2 0 2 6');
  assert.deepEqual(cib.digits, ['1', '0', '1', '1', '2', '0', '2', '6']);

  assert.equal(formatChequeDate('2026-12-01', 'iso_slash').text, '2026/12/01');
  assert.equal(formatChequeDate('2026-12-01', 'dd_mm_yyyy_slash').text, '01/12/2026');

  const undated = formatChequeDate('2026-12-01', 'qnb_d_mmm_yyyy', true);
  assert.equal(undated.text, '');
  assert.deepEqual(undated.digits, []);
});

test('formatChequeNumericAmount & formatChequeArabicWords wrap with # and integrate tafqeetArabic', () => {
  assert.equal(formatChequeNumericAmount(223472.37, '#'), '#223,472.37#');
  assert.equal(formatChequeNumericAmount(12483, '#'), '#12,483.00#');
  assert.equal(formatChequeNumericAmount(0, '#'), '');

  const words = formatChequeArabicWords(12483, 'EGP');
  assert.ok(words.includes('فقط وقدره'));
  assert.ok(words.includes('لا غير'));
  assert.equal(formatChequeArabicWords(12483, 'EGP', 'مبلغ مخصص'), 'مبلغ مخصص');
});

test('buildBookSerialGrid maps issued, voided, available, and next serial accurately', () => {
  const book = {
    id: 'CHQB-1',
    accountId: 'acc_qnb',
    fromSerial: '00101',
    toSerial: '00105',
    voidedSerials: [{ serial: '00102', reason: 'Printer jam' }],
  };
  const cheques = [
    { id: 'TX-1', bankAccountId: 'acc_qnb', chequeSerial: '00101', credit: 5000, status: 'done' },
  ];
  const grid = buildBookSerialGrid(book, cheques);
  assert.equal(grid.total, 5);
  assert.equal(grid.issuedCount, 1);
  assert.equal(grid.voidedCount, 1);
  assert.equal(grid.availableCount, 3);
  assert.equal(grid.nextAvailableSerial, '00103');
  assert.equal(grid.leaves[0].status, 'issued');
  assert.equal(grid.leaves[1].status, 'voided');
  assert.equal(grid.leaves[2].status, 'next');
  assert.equal(grid.leaves[3].status, 'available');
});
