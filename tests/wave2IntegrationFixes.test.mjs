import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildDirectRawAdjustmentJournalEntry,
  buildRawStockCountBatchJournalEntry,
} from '../functions/inventory/stockAdjustmentHelpers.js';
import {
  buildSalesInvoiceJournalEntry,
  buildSalesCogsAdjustmentJournalEntry,
  buildSalesReturnOrderCreditNoteJournalEntry,
  buildSalesReturnCogsJournalEntry,
  buildReturnWriteOffJournalEntry,
} from '../functions/sales/salesAccountingHelpers.js';

// ---------------------------------------------------------------------------
// I1: Normal pallet logging routes through inventoryRegisterWorkOrderPallet
// ---------------------------------------------------------------------------
test('I1: WorkOrdersMaster normal pallet save calls inventoryRegisterWorkOrderPallet with allowUpdate & workOrderPatch', () => {
  const woSrc = readFileSync(
    new URL('../src/components/WorkOrdersMaster.jsx', import.meta.url),
    'utf8'
  );
  // Both materialize AND handleSavePallet must invoke inventoryRegisterWorkOrderPallet
  const matches = woSrc.match(/httpsCallable\(functions,\s*'inventoryRegisterWorkOrderPallet'\)/g) || [];
  assert.ok(matches.length >= 2, `Expected >=2 calls to inventoryRegisterWorkOrderPallet, got ${matches.length}`);
  assert.match(woSrc, /allowUpdate:\s*editingPalletIndex !== null/);
  assert.match(woSrc, /workOrderPatch:/);

  const engineSrc = readFileSync(
    new URL('../functions/inventory/productionInventoryEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(engineSrc, /const allowUpdate = Boolean\(data\.allowUpdate\)/);
  assert.match(engineSrc, /sourceDocType = "work_order_pallet_reversal"/);
});

// ---------------------------------------------------------------------------
// I2: Direct raw stock adjustment & stock count batch reconciliation GL JEs
// ---------------------------------------------------------------------------
test('I2: buildDirectRawAdjustmentJournalEntry creates balanced JEs for Surplus, Deficit, and Supplier-linked adjustments', () => {
  // 1. Surplus (non-supplier)
  const jeSurplus = buildDirectRawAdjustmentJournalEntry({
    adjId: 'ADJ-RAW-001',
    receiptPayload: { receiptDate: '2026-12-10' },
    ledgerPayload: {
      variance: 50,
      unitPrice: 12,
      materialNameAr: 'سكر مكرر',
      lotNumber: 'LOT-99',
    },
    financialImpact: 600,
    affectSupplierBalance: false,
    actorName: 'Admin',
    nowIso: '2026-12-10T10:00:00Z',
  });
  assert.ok(jeSurplus);
  assert.equal(jeSurplus.totalDebit, 600);
  assert.equal(jeSurplus.totalCredit, 600);
  assert.equal(jeSurplus.lines[0].accountCode, '1020201');
  assert.equal(jeSurplus.lines[0].debit, 600);
  assert.equal(jeSurplus.lines[1].accountCode, '4010204');
  assert.equal(jeSurplus.lines[1].credit, 600);

  // 2. Deficit linked to supplier balance
  const jeDeficitSup = buildDirectRawAdjustmentJournalEntry({
    adjId: 'ADJ-RAW-002',
    receiptPayload: { receiptDate: '2026-12-10' },
    ledgerPayload: {
      variance: -20,
      unitPrice: 15,
      materialNameAr: 'خل مركز',
      lotNumber: 'LOT-100',
      supplierName: 'المورد الأول',
    },
    financialImpact: -300,
    affectSupplierBalance: true,
    supplierId: 'SUP-001',
    actorName: 'Admin',
    nowIso: '2026-12-10T11:00:00Z',
  });
  assert.ok(jeDeficitSup);
  assert.equal(jeDeficitSup.lines[0].accountCode, '2020101');
  assert.equal(jeDeficitSup.lines[0].debit, 300);
  assert.equal(jeDeficitSup.lines[0].subledgerId, 'SUP-001');
  assert.equal(jeDeficitSup.lines[1].accountCode, '1020201');
  assert.equal(jeDeficitSup.lines[1].credit, 300);
});

test('I2: buildRawStockCountBatchJournalEntry posts combined surplus and shortage JE accurately', () => {
  const batchJe = buildRawStockCountBatchJournalEntry({
    sessionId: 'SC-100',
    todayCompact: '20261213',
    todayStr: '2026-12-13',
    surplusTotal: 450,
    shortageTotal: 150,
    approvedCount: 3,
    nowIso: '2026-12-13T10:00:00Z',
  });
  assert.ok(batchJe);
  assert.equal(batchJe.totalDebit, 600);
  assert.equal(batchJe.totalCredit, 600);
  assert.equal(batchJe.lines.length, 4);
  assert.equal(batchJe.lines[0].accountCode, '1020201');
  assert.equal(batchJe.lines[0].debit, 450);
  assert.equal(batchJe.lines[1].accountCode, '4010204');
  assert.equal(batchJe.lines[1].credit, 450);
  assert.equal(batchJe.lines[2].accountCode, '3020209');
  assert.equal(batchJe.lines[2].debit, 150);
  assert.equal(batchJe.lines[3].accountCode, '1020201');
  assert.equal(batchJe.lines[3].credit, 150);
});

// ---------------------------------------------------------------------------
// I7: Deferred pallet assignment & pending stock reconciliation COGS deltas
// ---------------------------------------------------------------------------
test('I7: buildSalesCogsAdjustmentJournalEntry posts positive & negative COGS delta and dispatch engine triggers sync', () => {
  const invDoc = {
    id: 'INV-100',
    docType: 'Tawoos',
    serialNo: '100',
    orderNo: 'SO-100',
    clientId: 'CLI-1',
    clientName: 'Amaazon Egypt',
  };

  // Increase COGS (+350 EGP) -> DR 3010101 / CR 1020203
  const jeUp = buildSalesCogsAdjustmentJournalEntry(invDoc, {
    deltaCogs: 350,
    prevCogs: 4500,
    nextCogs: 4850,
    nowIso: '2026-12-13T12:00:00Z',
  });
  assert.ok(jeUp);
  assert.equal(jeUp.isTaxOfficial, true);
  assert.equal(jeUp.lines[0].accountCode, '3010101');
  assert.equal(jeUp.lines[0].debit, 350);
  assert.equal(jeUp.lines[1].accountCode, '1020203');
  assert.equal(jeUp.lines[1].credit, 350);

  // Decrease COGS (-200 EGP) -> DR 1020203 / CR 3010101
  const jeDown = buildSalesCogsAdjustmentJournalEntry(invDoc, {
    deltaCogs: -200,
    prevCogs: 4500,
    nextCogs: 4300,
    nowIso: '2026-12-13T12:05:00Z',
  });
  assert.ok(jeDown);
  assert.equal(jeDown.lines[0].accountCode, '1020203');
  assert.equal(jeDown.lines[0].debit, 200);
  assert.equal(jeDown.lines[1].accountCode, '3010101');
  assert.equal(jeDown.lines[1].credit, 200);

  // Dispatch engine calls syncOrderDeliveryGlCore on deferred pallets & pending stock reconciliation
  const dispatchSrc = readFileSync(
    new URL('../functions/sales/truckDispatchEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(dispatchSrc, /Post-assign-pallets COGS GL sync warn/);
  assert.match(dispatchSrc, /Post-reconcile-stock COGS GL sync warn/);
});

// ---------------------------------------------------------------------------
// I8: Return order credit note, COGS reversal, and admin return write-off JEs
// ---------------------------------------------------------------------------
test('I8: return_deduct credit note reverses Revenue/VAT/Clients and COGS restores FG Inventory', () => {
  const returnOrder = {
    id: 'SO-RET-01',
    serial: '0099',
    orderType: 'return_deduct',
    hasTax: true,
    clientId: 'CLI-2',
    clientName: 'Makaseb',
    loadingDate: '2026-12-13',
    totals: { netTotal: 1000, vatTotal: 140, whtTotal: 10, grandTotal: 1130 },
  };

  const creditNoteJe = buildSalesReturnOrderCreditNoteJournalEntry(returnOrder, {
    nowIso: '2026-12-13T09:00:00Z',
  });
  assert.ok(creditNoteJe);
  assert.equal(creditNoteJe.id, 'JE-SRET-ORD-SO-RET-01');
  assert.equal(creditNoteJe.totalDebit, 1140);
  assert.equal(creditNoteJe.totalCredit, 1140);
  const byAcc = Object.fromEntries(creditNoteJe.lines.map((l) => [l.accountCode, l]));
  assert.equal(byAcc['4010102'].debit, 1000);
  assert.equal(byAcc['2020201'].debit, 140);
  assert.equal(byAcc['1020301'].credit, 1130);
  assert.equal(byAcc['1020301'].subledgerId, 'CLI-2');
  assert.equal(byAcc['1020405'].credit, 10);

  // When invoiced credit note doc exists in sales_invoices, isReturnOrder produces identical reversed signs
  const invoicedCnJe = buildSalesInvoiceJournalEntry(
    {
      id: 'INV-RET-01',
      serialNo: '0099',
      docType: 'Tawoos',
      clientId: 'CLI-2',
      clientName: 'Makaseb',
      totals: { netTotal: 1000, vatTotal: 140, whtTotal: 0, grandTotal: 1140 },
    },
    { isReturnOrder: true, nowIso: '2026-12-13T09:00:00Z' }
  );
  assert.equal(invoicedCnJe.lines[0].accountCode, '4010102');
  assert.equal(invoicedCnJe.lines[0].debit, 1000);
  assert.equal(invoicedCnJe.lines[2].accountCode, '1020301');
  assert.equal(invoicedCnJe.lines[2].credit, 1140);

  // COGS reversal restores 1020203 FG Inventory and credits 3010101 COGS
  const retCogsJe = buildSalesReturnCogsJournalEntry(returnOrder, {
    totalCogs: 680,
    nowIso: '2026-12-13T09:00:00Z',
  });
  assert.ok(retCogsJe);
  assert.equal(retCogsJe.lines[0].accountCode, '1020203');
  assert.equal(retCogsJe.lines[0].debit, 680);
  assert.equal(retCogsJe.lines[1].accountCode, '3010101');
  assert.equal(retCogsJe.lines[1].credit, 680);
});

test('I8: buildReturnWriteOffJournalEntry posts shortage & surplus variance JEs cleanly', () => {
  const woJe = buildReturnWriteOffJournalEntry({
    tripId: 'TRIP-20261213-1',
    existing: {
      tripSkuCostsByCol: {
        'FG-01::A': { weightedCostPerLarge: 100 },
        'FG-02::A': { weightedCostPerLarge: 50 },
      },
    },
    payload: {
      loadingOrderNumber: 1,
      stockReturnDate: '2026-12-13',
      returnByCol: {
        // Expected 10, Received 7 -> shortage 3 * 100 = 300
        'FG-01::A': { expectedExtras: 10, expectedClientReturns: 0, whReceivedExtras: 7, whReceivedClientReturns: 0 },
        // Expected 2, Received 4 -> surplus 2 * 50 = 100
        'FG-02::A': { expectedExtras: 2, expectedClientReturns: 0, whReceivedExtras: 4, whReceivedClientReturns: 0 },
      },
    },
    reason: 'كمية مفقودة أثناء التحميل',
    nowIso: '2026-12-13T13:00:00Z',
  });
  assert.ok(woJe);
  assert.equal(woJe.id, 'JE-RET-WO-TRIP-20261213-1');
  assert.equal(woJe.totalDebit, 400);
  assert.equal(woJe.totalCredit, 400);
  assert.equal(woJe.lines[0].accountCode, '3020210');
  assert.equal(woJe.lines[0].debit, 300);
  assert.equal(woJe.lines[1].accountCode, '1020203');
  assert.equal(woJe.lines[1].credit, 300);
  assert.equal(woJe.lines[2].accountCode, '1020203');
  assert.equal(woJe.lines[2].debit, 100);
  assert.equal(woJe.lines[3].accountCode, '4010205');
  assert.equal(woJe.lines[3].credit, 100);
});
