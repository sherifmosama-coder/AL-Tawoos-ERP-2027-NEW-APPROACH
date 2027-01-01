import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isStrategicItem,
  computeTollingSettlement,
  buildTollingReceiptJournalLines,
  getCustodyLegalClausesAr,
  round2,
} from '../src/utils/tollingHelpers.js';
import {
  computeTollingSettlement as serverComputeTollingSettlement,
  buildTollingReceiptJournalLines as serverBuildLines,
} from '../functions/inventory/tollingHelpers.js';
import { TAB_ALLOWED_PARAMS } from '../src/utils/urlRouting.js';

function assertBalanced(lines) {
  const debit = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const credit = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  assert.equal(debit, credit, `JE unbalanced: debit=${debit}, credit=${credit}`);
  return { debit, credit };
}

test('Worked Example Case A: FIFO default scrap deduction (10,000 sent, 9,800 good, 200 scrap, 0% allowed)', () => {
  const s = computeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 9800,
    conversionRatio: 1,
    reportedScrapQty: 200,
    allowedScrapPct: 0,
    fifoUnitCost: 1.5,
    marketUnitPrice: 2.2,
    blowingFeePerUnit: 0.5,
    scrapDeductionBasis: 'fifo_cost',
  });

  assert.equal(s.goodPreformsConsumed, 9800);
  assert.equal(s.allowedScrapQty, 0);
  assert.equal(s.excessScrapQty, 200);
  assert.equal(s.remainingQty, 0);
  assert.equal(s.bottleTotalInventoryValue, 19600);
  assert.equal(s.bottleUnitCost, 2);
  assert.equal(s.totalClearedFifoValue, 15000);
  assert.equal(s.scrapDeductionAmount, 300);
  assert.equal(s.scrapRecoveryVariance, 0);
  assert.equal(s.netSupplierPayable, 4600);
  assert.equal(s.hedgingSavings, 6860);

  const lines = buildTollingReceiptJournalLines(s, { docId: 'TRCP-1' });
  const { debit } = assertBalanced(lines);
  assert.equal(debit, 19600);
  assert.equal(lines.find((l) => l.accountCode === '1020201').debit, 19600);
  assert.equal(lines.find((l) => l.accountCode === '1020205').credit, 15000);
  assert.equal(lines.find((l) => l.accountCode === '2020101').credit, 4600);
  assert.equal(lines.find((l) => l.accountCode === '3020102'), undefined);

  // Server mirror parity
  const ss = serverComputeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 9800,
    conversionRatio: 1,
    reportedScrapQty: 200,
    allowedScrapPct: 0,
    fifoUnitCost: 1.5,
    marketUnitPrice: 2.2,
    blowingFeePerUnit: 0.5,
    scrapDeductionBasis: 'fifo_cost',
  });
  assert.deepEqual(ss, s);
  assert.deepEqual(serverBuildLines(ss, { docId: 'TRCP-1' }), lines);
});

test('Worked Example Case B: Market Price override (2.20) credits 3020102 variance 140', () => {
  const s = computeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 9800,
    conversionRatio: 1,
    reportedScrapQty: 200,
    allowedScrapPct: 0,
    fifoUnitCost: 1.5,
    marketUnitPrice: 2.2,
    blowingFeePerUnit: 0.5,
    scrapDeductionBasis: 'market_price',
  });

  assert.equal(s.scrapDeductionAmount, 440);
  assert.equal(s.scrapRecoveryVariance, 140);
  assert.equal(s.netSupplierPayable, 4460);

  const lines = buildTollingReceiptJournalLines(s, { docId: 'TRCP-2' });
  const { debit } = assertBalanced(lines);
  assert.equal(debit, 19600);
  assert.equal(lines.find((l) => l.accountCode === '3020102').credit, 140);
  assert.equal(lines.find((l) => l.accountCode === '2020101').credit, 4460);
});

test('Allowed Scrap > 0% is capitalized into 1020201 raising bottleUnitCost', () => {
  const s = computeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 9800,
    conversionRatio: 1,
    reportedScrapQty: 200,
    allowedScrapPct: 1, // 100 allowed, 100 excess
    fifoUnitCost: 1.5,
    marketUnitPrice: 2.2,
    blowingFeePerUnit: 0.5,
    scrapDeductionBasis: 'fifo_cost',
  });

  assert.equal(s.allowedScrapQty, 100);
  assert.equal(s.excessScrapQty, 100);
  assert.equal(s.allowedScrapFifoValue, 150);
  assert.equal(s.bottleTotalInventoryValue, 19750); // 14700 + 150 + 4900
  assert.equal(s.bottleUnitCost, 2.02);
  assert.equal(s.netSupplierPayable, 4750); // 4900 - 150

  const lines = buildTollingReceiptJournalLines(s, { docId: 'TRCP-3' });
  assertBalanced(lines);
});

test('VAT 14% and WHT 1% apply on GROSS blowing fee before scrap deduction', () => {
  const s = computeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 9800,
    conversionRatio: 1,
    reportedScrapQty: 200,
    allowedScrapPct: 0,
    fifoUnitCost: 1.5,
    marketUnitPrice: 2.2,
    blowingFeePerUnit: 0.5,
    scrapDeductionBasis: 'fifo_cost',
    vatRate: 14,
    whtRate: 1,
  });

  assert.equal(s.grossBlowingFee, 4900);
  assert.equal(s.vatAmount, 686);
  assert.equal(s.whtAmount, 49);
  assert.equal(s.netSupplierPayable, 5237); // 4900 + 686 - 49 - 300

  const lines = buildTollingReceiptJournalLines(s, { docId: 'TRCP-4' });
  assertBalanced(lines);
});

test('Partial delivery tracks remaining balance accurately', () => {
  const s = computeTollingSettlement({
    dispatchedQty: 10000,
    goodOutputQty: 4900,
    conversionRatio: 1,
    reportedScrapQty: 100,
    allowedScrapPct: 0,
    fifoUnitCost: 1.5,
    blowingFeePerUnit: 0.5,
  });
  assert.equal(s.totalClearedPreforms, 5000);
  assert.equal(s.remainingQty, 5000);
});

test('Custody legal Clause 2 matches exact approved Arabic wording', () => {
  const clausesZero = getCustodyLegalClausesAr(0);
  assert.equal(clausesZero.length, 4);
  assert.equal(
    `${clausesZero[1].title}: ${clausesZero[1].body}`,
    'الالتزام بالحفظ والتصنيع والمسؤولية عن الهالك: التعهد بالمحافظة على الخامات من التلف أو الفقد أو السرقة، وتحمل التكلفة عن أي عجز أو هالك.'
  );

  const clausesAllowed = getCustodyLegalClausesAr(0.5);
  assert.ok(clausesAllowed[1].body.includes('0.5%'));
});

test('Strategic item detection, COA defaults, and URL routing params are wired', () => {
  assert.equal(isStrategicItem({ code: 'S-1001', flags: ['S'] }), true);
  assert.equal(isStrategicItem({ code: 'S-1002' }), true);
  assert.equal(isStrategicItem({ code: 'F-101', flags: ['F'] }), false);

  const ledgerSrc = fs.readFileSync(new URL('../src/utils/cashLedgerEngine.js', import.meta.url), 'utf8');
  assert.ok(ledgerSrc.includes("strategicInventoryAccount"));
  assert.ok(ledgerSrc.includes("primaryCode: '1020204'"));
  assert.ok(ledgerSrc.includes("tollingSupplierCustodyAccount"));
  assert.ok(ledgerSrc.includes("primaryCode: '1020205'"));
  assert.ok(ledgerSrc.includes("tollingScrapRecoveryAccount"));
  assert.ok(ledgerSrc.includes("primaryCode: '3020102'"));
  assert.ok(Array.isArray(TAB_ALLOWED_PARAMS.tolling));
  assert.ok(TAB_ALLOWED_PARAMS.tolling.includes('subTab'));
});
