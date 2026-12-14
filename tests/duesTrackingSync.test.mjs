import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  resolveTxUnallocatedAmount,
  isSupplierBankPayment,
  isSupplierCashPayment,
  isClientBankReceipt,
  isClientCashReceipt,
  isAdvanceGlPayment,
  computeSupplierPaymentPools,
  buildSupplierPaymentsFeed,
  computeClientReceiptPools,
  buildClientReceiptsFeed,
} from '../src/utils/duesSyncHelpers.js';

test('duesSyncHelpers classifies supplier & client payments from Banks and Cash Safes accurately', () => {
  const knownSuppliers = new Set(['SUP-1']);
  const knownClients = new Set(['CL-1']);

  // Cleared bank cheque out for supplier (direct from Banks)
  assert.equal(
    isSupplierBankPayment({ id: 'BNK-1', credit: 12000, status: 'done', partnerType: 'supplier', partnerId: 'SUP-1' }, knownSuppliers),
    true
  );
  // Child fee (.2) and mirror (.3) rows must be excluded
  assert.equal(
    isSupplierBankPayment({ id: 'BNK-1.2', parentTxId: 'BNK-1', credit: 150, status: 'done', counterAccountCode: '2020101' }, knownSuppliers),
    false
  );
  // Cancelled / reversed docs excluded
  assert.equal(
    isSupplierBankPayment({ id: 'BNK-2', credit: 5000, status: 'cancelled', partnerType: 'supplier', partnerId: 'SUP-1' }, knownSuppliers),
    false
  );

  // Cash voucher for supplier by GL 2020101 even if partner prefix differs
  assert.equal(
    isSupplierCashPayment({ id: 'VCH-1', direction: 'out', status: 'posted', mainAccount: '2020101', subAccountId: 'SUP-1' }, knownSuppliers),
    true
  );
  // Safe-to-bank deposit mirror voucher must be excluded
  assert.equal(
    isSupplierCashPayment({ id: 'VCH-BNK-1', direction: 'out', status: 'posted', linkedBankTxId: 'BNK-9', subAccountId: 'BANK-CIB' }, knownSuppliers),
    false
  );

  // Client cash_in (not only type==='collection') via GL 2020205 or 1020301
  assert.equal(
    isClientCashReceipt({ id: 'VCH-C1', direction: 'in', type: 'cash_in', status: 'posted', mainAccount: '1020301', subAccountId: 'CL-1' }, knownClients),
    true
  );
  assert.equal(
    isClientCashReceipt({ id: 'VCH-C2', direction: 'in', type: 'cash_in', status: 'pending_approval', mainAccount: '2020205', subAccountId: 'CL-1' }, knownClients),
    true
  );
  assert.equal(
    isClientBankReceipt({ id: 'BNK-C1', debit: 8000, status: 'done', partnerType: 'client', partnerId: 'CL-1' }, knownClients),
    true
  );
});

test('computeSupplierPaymentPools & buildSupplierPaymentsFeed aggregate cleared, cash, pending, and duesBatch links', () => {
  const suppliers = [{ id: 'SUP-1', name: 'Al Noor Pack' }];
  const bankTransactions = [
    // Direct cleared bank payment (completely unallocated -> ready 15,000)
    {
      id: 'BNK-101',
      tranxType: 'cheque_out',
      status: 'done',
      credit: 15000,
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      partnerName: 'Al Noor Pack',
      valueDate: '2026-12-10',
      chequeSerial: 'CHQ-77',
      bankAccountNameAr: 'QNB جاري',
    },
    // Partially allocated bank payment (20,000 gross, 6,000 already allocated -> ready 14,000)
    {
      id: 'BNK-102',
      tranxType: 'transfer_out',
      status: 'done',
      credit: 20000,
      allocatedAmount: 6000,
      unallocatedAmount: 14000,
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      valueDate: '2026-12-11',
      bankAccountNameAr: 'CIB جاري',
    },
    // Pre-allocated via Dues Batch (duesBatchId present -> allocatedAmount === 9000 -> unalloc 0), still awaiting clearing!
    {
      id: 'BNK-103',
      tranxType: 'cheque_out',
      status: 'not_yet',
      credit: 9000,
      allocatedAmount: 9000,
      unallocatedAmount: 0,
      duesBatchId: 'PAY-20261212-001',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      chequeDueDate: '2026-12-28',
      bankAccountNameAr: 'QNB جاري',
    },
    // Printed direct cheque not yet cleared (8,000)
    {
      id: 'BNK-104',
      tranxType: 'cheque_out',
      status: 'expected',
      credit: 8000,
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      chequeDueDate: '2026-12-20',
      bankAccountNameAr: 'NBE جاري',
    },
  ];
  const cashTransactions = [
    // Posted cash disbursement unallocated (5,000)
    {
      id: 'VCH-201',
      direction: 'out',
      type: 'disbursement',
      status: 'posted',
      amountInEGP: 5000,
      mainAccount: '2020101',
      subAccountId: 'SUP-1',
      date: '2026-12-09',
      safeNameAr: 'الخزينة الرئيسية',
    },
    // Pending approval cash disbursement (4,500)
    {
      id: 'VCH-202',
      direction: 'out',
      type: 'disbursement',
      status: 'pending_approval',
      amountInEGP: 4500,
      mainAccount: '2020101',
      subAccountId: 'SUP-1',
      date: '2026-12-12',
      safeNameAr: 'خزينة المبيعات',
    },
  ];

  const { bySupplier, totals } = computeSupplierPaymentPools({
    bankTransactions,
    cashTransactions,
    suppliers,
  });

  const supPool = bySupplier['SUP-1'];
  assert.equal(supPool.clearedBankUnalloc, 29000); // 15,000 + 14,000
  assert.equal(supPool.postedCashUnalloc, 5000);
  assert.equal(supPool.totalReadyToAllocate, 34000);
  assert.equal(supPool.awaitingClearingBank, 17000); // 9,000 + 8,000
  assert.equal(supPool.pendingApprovalCash, 4500);
  assert.equal(supPool.totalPending, 21500);
  assert.equal(totals.totalReadyUnallocated, 34000);
  assert.equal(totals.totalPendingAll, 21500);

  const feed = buildSupplierPaymentsFeed({ bankTransactions, cashTransactions, suppliers });
  assert.equal(feed.length, 6);
  const byId = Object.fromEntries(feed.map((r) => [r.sourceId, r]));
  assert.equal(byId['BNK-101'].allocationState, 'unallocated');
  assert.equal(byId['BNK-102'].allocationState, 'partial');
  assert.equal(byId['BNK-103'].allocationState, 'awaiting_execution');
  assert.equal(byId['VCH-201'].allocationState, 'unallocated');
  assert.equal(byId['VCH-202'].allocationState, 'awaiting_execution');
});

test('computeClientReceiptPools & buildClientReceiptsFeed handle collection, cash_in, pending_approval, bank & advances', () => {
  const clients = [{ id: 'CL-1', tradeNameAr: 'عميل الطاووس' }];
  const bankTransactions = [
    // Done bank tx with inline allocation of entire 10k -> 0 left
    {
      id: 'BNK-R1',
      status: 'done',
      debit: 10000,
      allocatedAmount: 10000,
      unallocatedAmount: 0,
      partnerType: 'client',
      partnerId: 'CL-1',
      valueDate: '2026-12-08',
    },
    // Done bank tx unallocated 7,500
    {
      id: 'BNK-R2',
      status: 'done',
      debit: 7500,
      partnerType: 'client',
      partnerId: 'CL-1',
      valueDate: '2026-12-10',
    },
    // Not yet cheque in 12,000
    {
      id: 'BNK-R3',
      status: 'not_yet',
      debit: 12000,
      partnerType: 'client',
      partnerId: 'CL-1',
      chequeDueDate: '2026-12-25',
    },
  ];
  const cashTransactions = [
    // Posted cash_in to 1020301 -> 3,000 unallocated
    {
      id: 'VCH-R1',
      direction: 'in',
      type: 'cash_in',
      status: 'posted',
      amountInEGP: 3000,
      mainAccount: '1020301',
      subAccountId: 'CL-1',
      date: '2026-12-11',
    },
    // Pending approval collection -> 2,200 pending
    {
      id: 'VCH-R2',
      direction: 'in',
      type: 'collection',
      status: 'pending_approval',
      amountInEGP: 2200,
      mainAccount: '1020301',
      subAccountId: 'CL-1',
      date: '2026-12-12',
    },
  ];
  const clientAdvances = [
    { id: 'ADV-1', clientId: 'CL-1', originalAmount: 5000, appliedAmount: 1500, remainingAmount: 3500, status: 'partial', date: '2026-12-05' },
  ];

  const { byClient, totals } = computeClientReceiptPools({
    bankTransactions,
    cashTransactions,
    clientAdvances,
    clients,
  });

  assert.equal(byClient['CL-1'].bankUnalloc, 7500);
  assert.equal(byClient['CL-1'].cashUnalloc, 3000);
  assert.equal(byClient['CL-1'].advOpen, 3500);
  assert.equal(byClient['CL-1'].totalReady, 14000);
  assert.equal(byClient['CL-1'].bankPending, 12000);
  assert.equal(byClient['CL-1'].cashPending, 2200);
  assert.equal(totals.totalReadyUnallocated, 14000);
  assert.equal(totals.totalPendingReceipts, 14200);

  const feed = buildClientReceiptsFeed({ bankTransactions, cashTransactions, clientAdvances, clients });
  assert.equal(feed.length, 6);
  const byId = Object.fromEntries(feed.map((r) => [r.sourceId, r]));
  assert.equal(byId['BNK-R1'].allocationState, 'allocated');
  assert.equal(byId['VCH-R1'].allocationState, 'unallocated');
  assert.equal(byId['VCH-R2'].allocationState, 'awaiting_approval');
});

test('Server finance engines update allocatedAmount & unallocatedAmount consistently and expose supplier M2M callables', () => {
  const cashEngine = readFileSync(new URL('../functions/finance/cashSafesEngine.js', import.meta.url), 'utf8');
  assert.match(cashEngine, /clientAllocatedEgp/);
  assert.match(cashEngine, /nextAllocatedEgp/);
  assert.match(cashEngine, /hasExternalM2mRefs/);

  const bankEngine = readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  assert.match(bankEngine, /computeAppliedAllocTotal/);
  assert.match(bankEngine, /nextGrossAmt \+ 0\.01 < prevAllocated/);
  assert.match(bankEngine, /hasExternalM2mRefs \|\| mainPreview\.duesSettled/);

  const clientM2m = readFileSync(new URL('../functions/finance/clientManyToManyEngine.js', import.meta.url), 'utf8');
  assert.match(clientM2m, /isValidClientCashInflow/);

  const duesEngine = readFileSync(new URL('../functions/finance/duesSettlementEngine.js', import.meta.url), 'utf8');
  assert.match(duesEngine, /export const financeAllocateSupplierPaymentsToDues/);
  assert.match(duesEngine, /export const financeReverseSupplierPaymentAllocation/);

  const fnIndex = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  assert.match(fnIndex, /financeAllocateSupplierPaymentsToDues/);
  assert.match(fnIndex, /financeReverseSupplierPaymentAllocation/);

  assert.equal(resolveTxUnallocatedAmount({ allocatedAmount: 300 }, 1000), 700);
  assert.equal(resolveTxUnallocatedAmount({ allocatedAmount: 1000, unallocatedAmount: 0 }, 1000), 0);
});

test('Prepared Vouchers & In-Advance GL (1020407 Supplier Advances / 2020205 Client Advances) contracts are aligned end-to-end', () => {
  // 1. 1020407 classification in duesSyncHelpers + COA registration
  assert.equal(
    isSupplierBankPayment({ id: 'BNK-ADV1', credit: 6000, status: 'done', counterAccountCode: '1020407' }),
    true
  );
  assert.equal(
    isSupplierCashPayment({ id: 'VCH-ADV1', direction: 'out', status: 'posted', mainAccount: '1020407' }),
    true
  );
  assert.equal(isAdvanceGlPayment({ counterAccountCode: '1020407' }, 'supplier'), true);
  assert.equal(isAdvanceGlPayment({ mainAccount: '2020101' }, 'supplier'), false);
  assert.equal(isAdvanceGlPayment({ counterAccountCode: '2020205' }, 'client'), true);

  const coaRaw = readFileSync(new URL('../src/utils/preconfiguredChartOfAccounts.js', import.meta.url), 'utf8');
  assert.match(coaRaw, /'1020407',\s*'دفعات مقدمة للموردين'/);

  const cashLedgerRaw = readFileSync(new URL('../src/utils/cashLedgerEngine.js', import.meta.url), 'utf8');
  assert.match(cashLedgerRaw, /supplierAdvancesAccount:\s*\{[\s\S]*?primaryCode:\s*'1020407'/);
  assert.match(cashLedgerRaw, /cleanId === '1020407'.*?'supplier'/);

  // 2. Server Prepared Vouchers, GRN-only supplier allocation, and 1020407/2020205 reclassification JEs
  const duesEngine = readFileSync(new URL('../functions/finance/duesSettlementEngine.js', import.meta.url), 'utf8');
  assert.match(duesEngine, /prepared_for_treasury/);
  assert.match(duesEngine, /export const financePrepareClientCollectionVoucher/);
  assert.match(duesEngine, /export const financeCancelPreparedDuesVoucher/);
  assert.match(duesEngine, /docType === "po_advance"/);
  assert.match(duesEngine, /JE-SUP-ALLOC-\$\{batchId\}/);

  const clientM2m = readFileSync(new URL('../functions/finance/clientManyToManyEngine.js', import.meta.url), 'utf8');
  assert.match(clientM2m, /directAdvanceReclassTotal/);
  assert.match(clientM2m, /totalAdvanceReclass/);

  const cashEngine = readFileSync(new URL('../functions/finance/cashSafesEngine.js', import.meta.url), 'utf8');
  assert.match(cashEngine, /preparedDuesBatchId/);
  assert.match(cashEngine, /ensureSupplierAdvancesCoaExists/);

  const bankEngine = readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  assert.match(bankEngine, /preparedDuesBatchId/);
  assert.match(bankEngine, /ensureSupplierAdvancesCoaExists/);

  const fnIndex = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  assert.match(fnIndex, /financePrepareClientCollectionVoucher/);
  assert.match(fnIndex, /financeCancelPreparedDuesVoucher/);

  // 3. Cash Safes, Banks, and Cheque modals forward Prepared Vouchers and default unlinked entries to In-Advance GLs
  const cashModal = readFileSync(new URL('../src/components/CashVoucherModal.jsx', import.meta.url), 'utf8');
  assert.match(cashModal, /selectedPreparedBatchId/);
  assert.match(cashModal, /1020407/);
  assert.doesNotMatch(cashModal, /supplierInvoices/);

  const bankModal = readFileSync(new URL('../src/components/banks/BankTransactionModal.jsx', import.meta.url), 'utf8');
  assert.match(bankModal, /selectedPreparedBatchId/);
  assert.match(bankModal, /defaultSupAdvCode/);
  assert.match(bankModal, /defaultCliAdvCode/);

  const chequesWs = readFileSync(new URL('../src/components/banks/BankChequesWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(chequesWs, /counterAccountCode:\s*issueForm\.partnerId\s*\?\s*'1020407'\s*:\s*''/);
});
