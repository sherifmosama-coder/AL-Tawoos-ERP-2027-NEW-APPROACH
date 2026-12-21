import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildAvailableLotsByCol as buildClientAvailableLotsByCol } from '../src/utils/palletCogsHelpers.js';
import { buildAvailableLotsByCol as buildServerAvailableLotsByCol } from '../functions/sales/palletCogsHelpers.js';
import {
  evaluateDeliveryNoteTaxTransformation,
  computeOrderPaymentRollup,
  buildSalesInvoiceJournalEntry,
  buildSalesCogsJournalEntry,
} from '../functions/sales/salesAccountingHelpers.js';
import {
  buildSparePartsConsumptionJournalEntry,
  buildFloorCleanoutJournalEntry,
  buildFaultyFgScrapJournalEntry,
} from '../functions/inventory/stockAdjustmentHelpers.js';

// ---------------------------------------------------------------------------
// I9: Negative FG stocktakes & Faulty FG warehouse pulls sync into lot picking
// ---------------------------------------------------------------------------
test('I9: buildAvailableLotsByCol (client & server) deducts negative FG stocktakes and faulty warehouse pulls FIFO', () => {
  const columns = [
    { colKey: 'FG-01::A', productCode: 'FG-01', productId: 'FG-01', optionSuffix: 'A', totalDispatchedQty: 50 },
  ];
  const finishedProducts = [
    {
      id: 'FG-01',
      code: 'FG-01',
      packagingRatio: 12,
      packagingOptions: [{ suffix: 'A', optionCode: 'FG-01-A', openingQtyLarge: 40, openingCostPerLarge: 100 }],
    },
  ];
  const stagedPallets = [
    {
      id: 'PAL-1',
      palletId: 'PAL-1',
      finishedProductId: 'FG-01',
      packagingOptionSuffix: 'A',
      status: 'transferred_to_fg',
      qtyLarge: 30,
      remainingQtyLarge: 30,
      costPerLarge: 110,
      expDate: '2027-06-01',
    },
  ];
  // Negative stocktake of -15 ctn (with no prior positive stocktake) + Faulty FG pull of 10 ctn = 25 deducted from 70 total -> 45 remaining
  const fgStocktakes = [
    {
      id: 'FG-ST-2026-12-10',
      status: 'approved',
      stocktakeDate: '2026-12-10',
      lines: [{ skuCode: 'FG-01', optionSuffix: 'A', packagingRatio: 12, varianceLarge: -15, varianceSmall: -180 }],
    },
  ];
  const faultyReturns = [
    {
      id: 'RTN-FG-01',
      sourceType: 'fg_warehouse',
      status: 'confirmed_by_floor',
      items: [{ finishedProductId: 'FG-01', packagingOptionSuffix: 'A', packagingRatio: 12, qtyLarge: 10 }],
    },
    // Excluded: sales_return or cancelled should NOT deduct warehouse FG lots
    {
      id: 'RTN-SALES-01',
      sourceType: 'sales_return',
      status: 'confirmed_by_floor',
      items: [{ finishedProductId: 'FG-01', packagingOptionSuffix: 'A', packagingRatio: 12, qtyLarge: 99 }],
    },
  ];

  const clientLots = buildClientAvailableLotsByCol({
    columns,
    stagedPallets,
    finishedProducts,
    fgStocktakes,
    faultyReturns,
  })['FG-01::A'];

  const serverLots = buildServerAvailableLotsByCol({
    columns,
    stagedPallets,
    finishedProducts,
    fgStocktakes,
    faultyReturns,
  })['FG-01::A'];

  const clientTotalRem = clientLots.reduce((s, l) => s + l.remainingQtyLarge, 0);
  const serverTotalRem = serverLots.reduce((s, l) => s + l.remainingQtyLarge, 0);

  assert.equal(clientTotalRem, 45);
  assert.equal(serverTotalRem, 45);
});

// ---------------------------------------------------------------------------
// I19: JE-FGST isTaxOfficial=false & Partial Internal Tax Transformation
// ---------------------------------------------------------------------------
test('I19: evaluateDeliveryNoteTaxTransformation keeps residual DN active for partial tax conversion and JE-FGST sets isTaxOfficial=false', () => {
  const fgstSrc = readFileSync(
    new URL('../functions/inventory/fgStocktakeEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(fgstSrc, /sourceDocType:\s*"fg_daily_stocktake"[\s\S]*isTaxOfficial:\s*false/);

  const dnDoc = {
    id: 'DN-001',
    serialNo: '10',
    docType: 'DeliveryNote',
    status: 'issued',
    isLatestVersion: true,
    totals: { netTotal: 100000, vatTotal: 0, whtTotal: 0, grandTotal: 100000 },
    paidAmount: 0,
  };
  const partialTaxDoc = {
    id: 'INV-001',
    serialNo: '501',
    docType: 'Tawoos',
    status: 'issued',
    isLatestVersion: true,
    transformationMode: 'partial',
    totals: { netTotal: 26315.79, vatTotal: 3684.21, whtTotal: 0, grandTotal: 30000 },
    paidAmount: 0,
  };

  const info = evaluateDeliveryNoteTaxTransformation([dnDoc, partialTaxDoc]);
  assert.equal(info.isPartial, true);
  assert.equal(info.suppressFull, false);
  assert.equal(Number(info.residualScale.toFixed(4)), 0.7);
  assert.equal(info.residualAmount, 70000);

  // Payment rollup includes 30k Tax + 70k residual DN = 100k
  const rollup = computeOrderPaymentRollup([dnDoc, partialTaxDoc]);
  assert.equal(rollup.totalInvoicedAmount, 100000);

  // Scaled residual DN JE posts 70k unofficial revenue + AR
  const residualDnJe = buildSalesInvoiceJournalEntry(dnDoc, {
    residualScale: info.residualScale,
    nowIso: '2026-12-13T10:00:00Z',
  });
  assert.equal(residualDnJe.isTaxOfficial, false);
  assert.equal(residualDnJe.totalDebit, 70000);
  assert.equal(residualDnJe.totalCredit, 70000);
  assert.equal(residualDnJe.sourceDocType, 'sales_delivery_note_partial_residual');

  // Scaled residual DN COGS posts 70% of 60,000 = 42,000
  const residualCogsJe = buildSalesCogsJournalEntry(dnDoc, {
    totalCogs: 60000,
    residualScale: info.residualScale,
    nowIso: '2026-12-13T10:00:00Z',
  });
  assert.equal(residualCogsJe.isTaxOfficial, false);
  assert.equal(residualCogsJe.totalDebit, 42000);
});

// ---------------------------------------------------------------------------
// I20: isTaxOfficial propagation across Dues Settlement & Cash Safes
// ---------------------------------------------------------------------------
test('I20: duesSettlementEngine derives batchIsTaxOfficial instead of hardcoding true, and cashSafesEngine marks balance adjustments unofficial', () => {
  const duesSrc = readFileSync(
    new URL('../functions/finance/duesSettlementEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(duesSrc, /const batchIsTaxOfficial = batchHasTaxItem/);
  assert.doesNotMatch(duesSrc, /isTaxOfficial:\s*true/);

  const cashSrc = readFileSync(
    new URL('../functions/finance/cashSafesEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(cashSrc, /clientAllocHasTax/);
  assert.match(cashSrc, /type:\s*"balance_adjustment"[\s\S]*?isTaxOfficial:\s*false/);
});

// ---------------------------------------------------------------------------
// I3: Spare Parts (XISS), CIP Cleanout, and Faulty FG Scrap GL Journal Entries
// ---------------------------------------------------------------------------
test('I3: Spare parts issue, CIP vessel cleanout, and Faulty FG scrap build balanced GL entries', () => {
  const xissJe = buildSparePartsConsumptionJournalEntry({
    voucherId: 'XISS-20261213-01',
    processedLines: [
      { itemId: 'X-01', materialNameAr: 'رولمان بلي', qty: 4, unitCost: 250, issueDate: '2026-12-13' },
      { itemId: 'X-02', materialNameAr: 'سير ماكينة', qty: 2, unitCost: 150, issueDate: '2026-12-13' },
    ],
    nowIso: '2026-12-13T10:00:00Z',
  });
  assert.ok(xissJe);
  assert.equal(xissJe.id, 'JE-XISS-XISS-20261213-01');
  assert.equal(xissJe.totalDebit, 1300);
  assert.equal(xissJe.totalCredit, 1300);
  assert.equal(xissJe.lines[0].accountCode, '3010204');
  assert.equal(xissJe.lines[1].accountCode, '1020201');
  assert.equal(xissJe.isTaxOfficial, false);

  const cipJe = buildFloorCleanoutJournalEntry({
    cleanoutId: 'TRN-CIP-M01-123',
    materialCode: 'M-01',
    materialNameAr: 'خل خام مركز',
    retiredActiveTanks: [{ tankNumber: 2, remainingVolume: 500, unitCost: 8 }],
    scrappedVolume: 400,
    flushedVolume: 100,
    nowIso: '2026-12-13T11:00:00Z',
  });
  assert.ok(cipJe);
  assert.equal(cipJe.totalDebit, 4000);
  assert.equal(cipJe.totalCredit, 4000);
  assert.equal(cipJe.lines[0].accountCode, '3020209');
  assert.equal(cipJe.lines[1].accountCode, '1020202');

  const scrapJe = buildFaultyFgScrapJournalEntry({
    voucherId: 'RTN-FG-05',
    voucher: {
      sourceType: 'fg_warehouse',
      returnDate: '2026-12-13',
      items: [{ finishedProductId: 'FG-01', qtyLarge: 5, costPerLarge: 120 }],
    },
    nowIso: '2026-12-13T12:00:00Z',
  });
  assert.ok(scrapJe);
  assert.equal(scrapJe.id, 'JE-FLT-SCRAP-RTN-FG-05');
  assert.equal(scrapJe.totalDebit, 600);
  assert.equal(scrapJe.totalCredit, 600);
  assert.equal(scrapJe.lines[0].accountCode, '3020210');
  assert.equal(scrapJe.lines[1].accountCode, '1020203');
});
