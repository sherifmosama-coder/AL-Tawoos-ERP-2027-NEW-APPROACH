import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  buildCanonicalHash,
  parseHashLocation,
} from '../src/utils/urlRouting.js';
import {
  computeSupplierPaymentPools,
  computeClientReceiptPools,
  isSupplierCashPayment,
  isClientCashReceipt,
} from '../src/utils/duesSyncHelpers.js';
import {
  buildPartnerStatementData,
} from '../src/utils/partyStatementHelpers.js';

test('URL routing supports printVoucher deep-link parameter on cash_safes without stripping', () => {
  const params = new URLSearchParams('subTab=SAFE-01&voucherId=VCH-99&printVoucher=1');
  const built = buildCanonicalHash('cash_safes', 'finance', params);
  assert.equal(built, '#cash_safes?module=finance&subTab=SAFE-01&voucherId=VCH-99&printVoucher=1');

  const parsed = parseHashLocation(built);
  assert.equal(parsed.tab, 'cash_safes');
  assert.equal(parsed.params.get('voucherId'), 'VCH-99');
  assert.equal(parsed.params.get('printVoucher'), '1');
});

test('draft_pending_banknotes behaves as GL-active across Dues & Party Statements while future draft has zero impact', () => {
  const knownSuppliers = new Set(['SUP-1']);
  const knownClients = new Set(['CL-1']);

  assert.equal(
    isSupplierCashPayment({ id: 'VCH-1', direction: 'out', amount: 1000, mainAccount: '2020101', subAccountId: 'SUP-1', status: 'draft_pending_banknotes' }, knownSuppliers),
    true
  );
  assert.equal(
    isSupplierCashPayment({ id: 'VCH-2', direction: 'out', amount: 1000, mainAccount: '2020101', subAccountId: 'SUP-1', status: 'draft' }, knownSuppliers),
    false
  );
  assert.equal(
    isClientCashReceipt({ id: 'VCH-3', type: 'collection', direction: 'in', amount: 1000, mainAccount: '1020301', subAccountId: 'CL-1', status: 'draft' }, knownClients),
    false
  );

  const cashTxs = [
    // 1. Future Draft -> MUST NOT appear in dues or statements
    {
      id: 'VCH-DRAFT-FUTURE',
      type: 'disbursement',
      direction: 'out',
      amount: 5000,
      amountInEGP: 5000,
      mainAccount: '2020101',
      subAccountId: 'SUP-1',
      status: 'draft',
      draftKind: 'future_unposted',
      date: '2026-12-15',
      createdAt: '2026-12-15T10:00:00Z',
    },
    // 2. Final Transaction Pending Banknotes -> MUST count toward supplier payments / GL / statement
    {
      id: 'VCH-FINAL-PENDING-NOTES',
      type: 'disbursement',
      direction: 'out',
      amount: 3000,
      amountInEGP: 3000,
      mainAccount: '2020101',
      subAccountId: 'SUP-1',
      status: 'draft_pending_banknotes',
      draftKind: 'final_je_posted',
      date: '2026-12-15',
      createdAt: '2026-12-15T11:00:00Z',
    },
    // 3. Future Draft client receipt -> zero impact
    {
      id: 'VCH-CL-DRAFT',
      type: 'collection',
      direction: 'in',
      amount: 8000,
      amountInEGP: 8000,
      mainAccount: '1020301',
      subAccountId: 'CL-1',
      status: 'draft',
      date: '2026-12-15',
      createdAt: '2026-12-15T12:00:00Z',
    },
  ];

  const supPools = computeSupplierPaymentPools({
    bankTransactions: [],
    cashTransactions: cashTxs,
    suppliers: [{ id: 'SUP-1' }],
  });
  assert.equal(supPools.bySupplier['SUP-1']?.postedCashUnalloc, 3000);
  assert.equal(supPools.totals.totalReadyUnallocated, 3000);

  const clPools = computeClientReceiptPools({
    bankTransactions: [],
    cashTransactions: cashTxs,
    clients: [{ id: 'CL-1' }],
  });
  assert.equal(clPools.totals.totalReadyUnallocated, 0);

  const supStmt = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    partyName: 'Test Supplier',
    accountScope: 'combined',
    cashTransactions: cashTxs,
  });
  assert.equal(supStmt.transactions.some((r) => r.id === 'VCH-DRAFT-FUTURE'), false);
  assert.equal(supStmt.transactions.some((r) => r.id === 'VCH-FINAL-PENDING-NOTES'), true);

  const clStmt = buildPartnerStatementData({
    partyType: 'client',
    partyId: 'CL-1',
    partyName: 'Test Client',
    accountScope: 'combined',
    cashTransactions: cashTxs,
  });
  assert.equal(clStmt.transactions.some((r) => r.id === 'VCH-CL-DRAFT'), false);
});

test('Cash & Bank workflow guards and wiring are intact across backend and frontend', () => {
  const cfSrc = fs.readFileSync(new URL('../functions/finance/cashSafesEngine.js', import.meta.url), 'utf8');
  const idxSrc = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  const modalSrc = fs.readFileSync(new URL('../src/components/CashVoucherModal.jsx', import.meta.url), 'utf8');
  const masterSrc = fs.readFileSync(new URL('../src/components/CashSafesMaster.jsx', import.meta.url), 'utf8');
  const slipSrc = fs.readFileSync(new URL('../src/components/CashVoucherPrintSlip.jsx', import.meta.url), 'utf8');

  assert.match(cfSrc, /export const financeFinalizeCashDraft/);
  assert.match(cfSrc, /draft_pending_banknotes/);
  assert.match(idxSrc, /financeFinalizeCashDraft/);

  assert.match(modalSrc, /Final Transaction — Recorded in JE Now/);
  assert.match(modalSrc, /Future Draft — Deferred/);
  assert.match(modalSrc, /Save & Print Voucher/);

  assert.match(masterSrc, /finalizeCashDraft/);
  assert.match(masterSrc, /Align Notes & Finalize/);
  assert.match(masterSrc, /pendingPrintVoucherId/);

  assert.match(slipSrc, /MobileDeepLinkQrButton/);
  assert.match(slipSrc, /ChequeFrameCaptureModal/);
  assert.match(slipSrc, /recipient_id_front/);

  // Hook ordering & portal z-index stacking guards
  const btmSrc = fs.readFileSync(new URL('../src/components/banks/BankTransactionModal.jsx', import.meta.url), 'utf8');
  const earlyReturnIdx = btmSrc.indexOf('if (!isOpen) return null;');
  const submitRefIdx = btmSrc.indexOf('submitIntentRef = useRef');
  assert.ok(earlyReturnIdx > 0 && submitRefIdx > 0 && submitRefIdx < earlyReturnIdx);

  const captureSrc = fs.readFileSync(new URL('../src/components/banks/ChequeFrameCaptureModal.jsx', import.meta.url), 'utf8');
  assert.match(captureSrc, /z-\[100010\]/);

  const stmtsSrc = fs.readFileSync(new URL('../src/components/banks/BankStatementsWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(stmtsSrc, /isCalendarSidebarOpen.*createPortal/);
});
