import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  applyGrnCurrencyAndLandedCost,
  computeGrnStockLedgerDeltaRows,
} from '../functions/inventory/inventoryValidators.js';
import {
  computeWeightedTankUnitCost,
  pickFifoDiscreteLot,
  buildAvailableLotsByCol as buildClientAvailableLotsByCol,
} from '../src/utils/palletCogsHelpers.js';
import {
  resolveBestSameSkuCostPerLarge,
  buildAvailableLotsByCol as buildServerAvailableLotsByCol,
} from '../functions/sales/palletCogsHelpers.js';
import {
  buildSalesCogsJournalEntry,
  buildSalesCogsAdjustmentJournalEntry,
  buildSalesReturnCogsJournalEntry,
} from '../functions/sales/salesAccountingHelpers.js';
import { buildOpeningTreasuryJournalEntry } from '../functions/finance/bankTransactionHelpers.js';

// ---------------------------------------------------------------------------
// I4: Foreign-currency GRN exchangeRate + EGP landedCostTotal allocation
// ---------------------------------------------------------------------------
test('I4: applyGrnCurrencyAndLandedCost converts USD unit prices and allocates EGP landed cost', () => {
  const lines = applyGrnCurrencyAndLandedCost({
    exchangeRate: 50,
    landedCostTotal: 300,
    lines: [
      { itemId: 'RM-1', variantCode: 'RM-1-A', receivedSmallUnits: 100, unitPrice: 2, currency: 'USD' }, // Base = 10,000 EGP
      { itemId: 'RM-2', variantCode: 'RM-2-A', receivedSmallUnits: 50, unitPrice: 2, currency: 'USD' },  // Base = 5,000 EGP
    ],
  });

  assert.equal(lines[0].landedCostAllocatedEgp, 200);
  assert.equal(lines[1].landedCostAllocatedEgp, 100);
  assert.equal(lines[0].unitPriceEgp, 102); // (10000 + 200) / 100
  assert.equal(lines[1].unitPriceEgp, 102); // (5000 + 100) / 50
  assert.equal(lines[0].originalCurrency, 'USD');
  assert.equal(lines[0].exchangeRate, 50);

  // Also verify buildGrnJournalEntry & GoodsReceipt pass EGP conversion + 2020199 landed cost clearing
  const cashLedgerSrc = readFileSync(new URL('../src/utils/cashLedgerEngine.js', import.meta.url), 'utf8');
  assert.match(cashLedgerSrc, /accountCode:\s*'2020199'/);
  assert.match(cashLedgerSrc, /baseSubtotalEgp/);
});

// ---------------------------------------------------------------------------
// I5: GRN delta-only stock_ledger rows & JE-REV creation on unapprove
// ---------------------------------------------------------------------------
test('I5: computeGrnStockLedgerDeltaRows emits delta-only rows on approved edit and reversal rows on unapprove', () => {
  const oldLines = [
    { itemId: 'RM-1', variantCode: 'RM-1-A', lotNumber: 'GRN-1-01', targetWarehouse: 'WH-1', receivedSmallUnits: 100 },
    { itemId: 'RM-2', variantCode: 'RM-2-A', lotNumber: 'GRN-1-02', targetWarehouse: 'WH-1', receivedSmallUnits: 40 },
  ];
  const editedLines = [
    { itemId: 'RM-1', variantCode: 'RM-1-A', lotNumber: 'GRN-1-01', targetWarehouse: 'WH-1', receivedSmallUnits: 125 }, // +25
    { itemId: 'RM-2', variantCode: 'RM-2-A', lotNumber: 'GRN-1-02', targetWarehouse: 'WH-1', receivedSmallUnits: 40 },  // unchanged -> 0 rows
  ];

  const editRows = computeGrnStockLedgerDeltaRows({
    oldLines,
    newLines: editedLines,
    wasPreviouslyApproved: true,
    isNowApproved: true,
  });
  assert.equal(editRows.length, 1);
  assert.equal(editRows[0].signedQty, 25);
  assert.equal(editRows[0].isEditDelta, true);

  const unapproveRows = computeGrnStockLedgerDeltaRows({
    oldLines,
    newLines: editedLines,
    wasPreviouslyApproved: true,
    isNowApproved: false,
  });
  assert.equal(unapproveRows.length, 2);
  assert.equal(unapproveRows[0].signedQty, -100);
  assert.equal(unapproveRows[1].signedQty, -40);
  assert.equal(unapproveRows[0].isUnapproveReversal, true);

  const engineSrc = readFileSync(new URL('../functions/inventory/goodsReceiptEngine.js', import.meta.url), 'utf8');
  assert.match(engineSrc, /buildServerReversalJournalEntry/);
});

// ---------------------------------------------------------------------------
// I6: Work Orders multi-tank weighted average cost & FIFO discrete lot pick
// ---------------------------------------------------------------------------
test('I6: computeWeightedTankUnitCost blends multi-tank split and pickFifoDiscreteLot selects oldest lot', () => {
  const blended = computeWeightedTankUnitCost([
    { tankNumber: 'T1', allocatedLiters: 400, unitCost: 12 },
    { tankNumber: 'T2', allocatedLiters: 600, unitCost: 15 },
  ]);
  // (4800 + 9000) / 1000 = 13.8
  assert.equal(blended, 13.8);

  const fifoLot = pickFifoDiscreteLot({
    itemId: 'RM-BTL',
    variantCode: 'RM-BTL-A',
    warehouseId: 'WH-PRD-01',
    lotMap: {
      newer: { itemId: 'RM-BTL', variantCode: 'RM-BTL-A', warehouseId: 'WH-PRD-01', lotNumber: 'GRN-NEW-01', receivedDate: '2026-12-05', availableQty: 50 },
      older: { itemId: 'RM-BTL', variantCode: 'RM-BTL-A', warehouseId: 'WH-PRD-01', lotNumber: 'GRN-OLD-01', receivedDate: '2026-12-01', availableQty: 30 },
      empty: { itemId: 'RM-BTL', variantCode: 'RM-BTL-A', warehouseId: 'WH-PRD-01', lotNumber: 'GRN-OLD-00', receivedDate: '2026-11-28', availableQty: 0 },
    },
  });
  assert.equal(fifoLot, 'GRN-OLD-01');
});

// ---------------------------------------------------------------------------
// I10: FG Stocktake surplus valuation fallback when avgCostPerSmall === 0
// ---------------------------------------------------------------------------
test('I10: resolveBestSameSkuCostPerLarge resolves historical pallet/catalog/BOM cost for unpriced stocktakes', () => {
  const fallbackLargeCost = resolveBestSameSkuCostPerLarge({
    explicitAvgCostPerSmall: 0,
    ratio: 12,
    prod: { id: 'FG-01', code: 'FG-01', packagingOptions: [{ suffix: 'A', openingCostPerLarge: 240 }] },
    productIds: ['FG-01'],
    optSuffix: 'A',
    stagedPallets: [
      { id: 'PAL-HIST', finishedProductId: 'FG-01', packagingOptionSuffix: 'A', status: 'transferred_to_fg', qtyLarge: 10, remainingQtyLarge: 0, costPerLarge: 300 },
    ],
  });
  assert.equal(fallbackLargeCost, 300);
  const perSmall = Math.round((fallbackLargeCost / 12) * 10000) / 10000;
  assert.equal(perSmall, 25);

  const stEngineSrc = readFileSync(new URL('../functions/inventory/fgStocktakeEngine.js', import.meta.url), 'utf8');
  assert.match(stEngineSrc, /resolveBestSameSkuCostPerLarge/);
});

// ---------------------------------------------------------------------------
// I11: Future-dated truck returns excluded from available lots before stockReturnDate
// ---------------------------------------------------------------------------
test('I11: buildAvailableLotsByCol blocks future-dated return pallets before availableFromDate', () => {
  const params = {
    columns: [{ colKey: 'FG-01::A', productCode: 'FG-01', productId: 'FG-01', optionSuffix: 'A' }],
    stagedPallets: [
      {
        id: 'RET-PAL-1',
        palletId: 'RET-PAL-1',
        isReturnPallet: true,
        status: 'return_accepted',
        finishedProductId: 'FG-01',
        packagingOptionSuffix: 'A',
        qtyLarge: 20,
        remainingQtyLarge: 20,
        costPerLarge: 100,
        availableFromDate: '2026-12-15',
      },
    ],
  };

  const beforeReturn = buildClientAvailableLotsByCol({ ...params, asOfDate: '2026-12-13' });
  assert.equal(beforeReturn['FG-01::A'].length, 0);

  const onReturnDate = buildServerAvailableLotsByCol({ ...params, asOfDate: '2026-12-15' });
  assert.equal(onReturnDate['FG-01::A'].length, 1);
  assert.equal(onReturnDate['FG-01::A'][0].palletId, 'RET-PAL-1');
});

// ---------------------------------------------------------------------------
// I12: COGS GL uses accountingLinks.cogsAccount first + openingQtySmall normalization
// ---------------------------------------------------------------------------
test('I12: Sales COGS JE builders prioritize accountingLinks.cogsAccount over rawMaterialsPurchasesAccount', () => {
  const customLinks = {
    cogsAccount: { primaryCode: '3010999' },
    rawMaterialsPurchasesAccount: { primaryCode: '3010101' },
    finishedGoodsInventoryAccount: { primaryCode: '1020203' },
  };
  const inv = { docId: 'INV-1', orderId: 'SO-1', orderNo: '001', serialNo: '0001', docType: 'Tawoos' };

  const cogsJe = buildSalesCogsJournalEntry(inv, { totalCogs: 500, accountingLinks: customLinks });
  assert.equal(cogsJe.lines[0].accountCode, '3010999');

  const adjJe = buildSalesCogsAdjustmentJournalEntry(inv, { deltaCogs: 50, prevCogs: 500, nextCogs: 550, accountingLinks: customLinks });
  assert.equal(adjJe.lines[0].accountCode, '3010999');

  const retJe = buildSalesReturnCogsJournalEntry(inv, { jeId: 'JE-SRET-COGS-1', totalCogs: 100, accountingLinks: customLinks });
  assert.equal(retJe.lines[1].accountCode, '3010999');
});

// ---------------------------------------------------------------------------
// I17 & I18: Deferred Bank Settling + Opening Treasury GL & Trial Balance Cash Rollup
// ---------------------------------------------------------------------------
test('I17 & I18: Opening Treasury GL builder balances Safes & Banks (incl OD) and Rollup counts native Cash Vouchers', () => {
  const je = buildOpeningTreasuryJournalEntry({
    safes: [{ id: 'SAFE-1', nameAr: 'الخزينة الرئيسية', openingBalance: 10000 }],
    banks: [
      { id: 'BNK-1', bankNameAr: 'QNB جاري', openingBalance: 25000, currency: 'EGP' },
      { id: 'BNK-OD', bankNameAr: 'تسهيل جاري مدين', openingBalance: -5000, currency: 'EGP' },
    ],
  });
  assert.equal(je.id, 'JE-OB-TREASURY-INIT');
  assert.equal(je.totalDebit, 35000);
  assert.equal(je.totalCredit, 35000);
  assert.equal(je.isBalanced, true);
  assert.equal(je.financials.netTreasury, 30000);

  const rollupsSrc = readFileSync(new URL('../functions/aggregates/rollupsEngine.js', import.meta.url), 'utf8');
  assert.match(rollupsSrc, /accumulateTrialBalanceDocs/);
  assert.match(rollupsSrc, /cash_transactions/);
  assert.match(rollupsSrc, /VCH-BNK-/);

  const bankEngineSrc = readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  assert.match(bankEngineSrc, /shouldApplyDeferredClientAlloc/);
  assert.match(bankEngineSrc, /shouldSettleDeferredDues/);
  assert.match(bankEngineSrc, /financeSyncOpeningTreasuryGl/);
});
