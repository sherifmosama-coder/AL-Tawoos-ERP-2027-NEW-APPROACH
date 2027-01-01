import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyGrnCurrencyAndLandedCost } from '../functions/inventory/inventoryValidators.js';

test('applyGrnCurrencyAndLandedCost capitalizes 14% VAT ONLY when isTaxOfficial AND nonDeductibleVatToCost are true', () => {
  const baseLine = {
    itemId: 'F-401',
    receivedSmallUnits: 1000,
    unitPrice: 10,
    currency: 'EGP',
    vatPercent: 14,
    nonDeductibleVatToCost: true,
  };

  // Case 1: GRN VAT checkbox ON -> 14% added to cost (11,400 / 1000 = 11.40)
  const [withVat] = applyGrnCurrencyAndLandedCost({
    lines: [baseLine],
    exchangeRate: 1,
    landedCostTotal: 0,
    isTaxOfficial: true,
  });
  assert.equal(withVat.nonDeductibleVatEgp, 1400);
  assert.equal(withVat.totalLineEgp, 11400);
  assert.equal(withVat.unitPriceEgp, 11.4);

  // Case 2: GRN VAT checkbox OFF -> ZERO VAT added (10,000 / 1000 = 10.00)
  const [withoutVat] = applyGrnCurrencyAndLandedCost({
    lines: [baseLine],
    exchangeRate: 1,
    landedCostTotal: 0,
    isTaxOfficial: false,
  });
  assert.equal(withoutVat.nonDeductibleVatEgp, 0);
  assert.equal(withoutVat.totalLineEgp, 10000);
  assert.equal(withoutVat.unitPriceEgp, 10);

  // Case 3: Mixed GRN (1 regular taxable + 1 exempt-FG packaging)
  const [normalLine, exemptPkgLine] = applyGrnCurrencyAndLandedCost({
    lines: [
      { itemId: 'F-101', receivedSmallUnits: 500, unitPrice: 10, currency: 'EGP', vatPercent: 14, nonDeductibleVatToCost: false },
      { itemId: 'F-401', receivedSmallUnits: 500, unitPrice: 10, currency: 'EGP', vatPercent: 14, nonDeductibleVatToCost: true },
    ],
    exchangeRate: 1,
    landedCostTotal: 0,
    isTaxOfficial: true,
  });
  assert.equal(normalLine.nonDeductibleVatEgp, 0);
  assert.equal(normalLine.totalLineEgp, 5000);
  assert.equal(normalLine.unitPriceEgp, 10);
  assert.equal(exemptPkgLine.nonDeductibleVatEgp, 700);
  assert.equal(exemptPkgLine.totalLineEgp, 5700);
  assert.equal(exemptPkgLine.unitPriceEgp, 11.4);
});

test('applyGrnCurrencyAndLandedCost does not add VAT when vatPercent is 0 even if checkbox is ON', () => {
  const [zeroRated] = applyGrnCurrencyAndLandedCost({
    lines: [
      { itemId: 'F-402', receivedSmallUnits: 200, unitPrice: 5, currency: 'EGP', vatPercent: 0, nonDeductibleVatToCost: true },
    ],
    isTaxOfficial: true,
  });
  assert.equal(zeroRated.nonDeductibleVatEgp, 0);
  assert.equal(zeroRated.totalLineEgp, 1000);
});

test('ItemMaster, GoodsReceipt, goodsReceiptEngine, and cashLedgerEngine wire nonDeductibleVatToCost end-to-end', () => {
  const itemSrc = fs.readFileSync(new URL('../src/components/ItemMaster.jsx', import.meta.url), 'utf8');
  const grnSrc = fs.readFileSync(new URL('../src/components/GoodsReceipt.jsx', import.meta.url), 'utf8');
  const engineSrc = fs.readFileSync(new URL('../functions/inventory/goodsReceiptEngine.js', import.meta.url), 'utf8');
  const ledgerSrc = fs.readFileSync(new URL('../src/utils/cashLedgerEngine.js', import.meta.url), 'utf8');

  assert.ok(itemSrc.includes('nonDeductibleVatToCost'));
  assert.ok(itemSrc.includes('VAT→Cost'));
  assert.ok(grnSrc.includes('nonDeductibleVatToCost'));
  assert.ok(grnSrc.includes('recoverableVat'));
  assert.ok(engineSrc.includes('isTaxOfficial: Boolean(grnPayload.isTaxOfficial)'));
  assert.ok(ledgerSrc.includes('nonDeductibleVatEgp'));
  assert.ok(ledgerSrc.includes('recoverableVat'));
});
