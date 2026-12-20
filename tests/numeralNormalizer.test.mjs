import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeArabicNumerals } from '../src/utils/numeralNormalizer.js';

test('converts Arabic-Indic digits (٠-٩) to ASCII (0-9)', () => {
  assert.equal(normalizeArabicNumerals('١٢٣٤٥٦٧٨٩٠'), '1234567890');
});

test('converts Persian / Extended Arabic-Indic digits (۰-۹) to ASCII (0-9)', () => {
  assert.equal(normalizeArabicNumerals('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
});

test('converts Arabic decimal mark (٫) to dot and strips thousands separator (٬)', () => {
  assert.equal(normalizeArabicNumerals('١٬٢٣٤٬٥٦٧٫٨٩'), '1234567.89');
});

test('preserves Arabic letters and ASCII characters while normalizing digits', () => {
  assert.equal(normalizeArabicNumerals('فاتورة رقم ٢٠٢٦-٠٤٥ بمبلغ ١٢٥٠٫٥٠ ج.م'), 'فاتورة رقم 2026-045 بمبلغ 1250.50 ج.م');
  assert.equal(normalizeArabicNumerals('INV-2026-045'), 'INV-2026-045');
  assert.equal(normalizeArabicNumerals(''), '');
  assert.equal(normalizeArabicNumerals(null), null);
});
