import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeBankTxStatus,
  assertValidBankTxDraftLifecycleServer,
  computeBankTxClearedEffect,
  buildBankJournalEntryPayload,
} from '../functions/finance/bankTransactionHelpers.js';
import { buildAccountWaterfall } from '../src/utils/bankWaterfallEngine.js';
import {
  computeSupplierPaymentPools,
  computeClientReceiptPools,
  buildSupplierPaymentsFeed,
  buildClientReceiptsFeed,
} from '../src/utils/duesSyncHelpers.js';
import { buildPartnerStatementData } from '../src/utils/partyStatementHelpers.js';
import { BANK_TX_STATUSES } from '../src/utils/bankEngine.js';

test('Bank status defaults to draft on client and server helpers', () => {
  assert.equal(BANK_TX_STATUSES[0]?.id, 'draft');
  assert.equal(BANK_TX_STATUSES[0]?.isDraft, true);
  assert.equal(BANK_TX_STATUSES[0]?.isPending, false);
  assert.equal(BANK_TX_STATUSES[0]?.isCleared, false);

  assert.equal(normalizeBankTxStatus(), 'draft');
  assert.equal(normalizeBankTxStatus(''), 'draft');
  assert.equal(normalizeBankTxStatus('unknown_val'), 'draft');
  assert.equal(normalizeBankTxStatus('not yet'), 'not_yet');
  assert.equal(normalizeBankTxStatus('not_yet'), 'not_yet');
  assert.equal(normalizeBankTxStatus('expected'), 'expected');
  assert.equal(normalizeBankTxStatus('done'), 'done');
});

test('Draft lifecycle validator enforces Ref/Cheque # on promotion and blocks reverting finalized rows to Draft', () => {
  // Editing while staying in draft without refNumber -> allowed
  assert.doesNotThrow(() =>
    assertValidBankTxDraftLifecycleServer({
      prevStatus: 'draft',
      nextStatus: 'draft',
      bankAccountId: 'BANK-QNB-1',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      refNumber: '',
      chequeSerial: '',
    })
  );

  // Promoting draft -> not_yet / done WITHOUT ref or chequeSerial -> blocked
  for (const target of ['not_yet', 'done']) {
    assert.throws(
      () =>
        assertValidBankTxDraftLifecycleServer({
          prevStatus: 'draft',
          nextStatus: target,
          bankAccountId: 'BANK-QNB-1',
          partnerType: 'supplier',
          partnerId: 'SUP-1',
          refNumber: '',
          chequeSerial: '',
        }),
      /Reference # or Cheque Serial # is required/
    );
  }

  // Promoting draft -> expected WITHOUT ref or chequeSerial -> allowed (non-binding forecast)
  assert.doesNotThrow(() =>
    assertValidBankTxDraftLifecycleServer({
      prevStatus: 'draft',
      nextStatus: 'expected',
      bankAccountId: 'BANK-QNB-1',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      refNumber: '',
      chequeSerial: '',
    })
  );

  // Committing expected -> not_yet / done WITHOUT ref or chequeSerial -> blocked
  for (const target of ['not_yet', 'done']) {
    assert.throws(
      () =>
        assertValidBankTxDraftLifecycleServer({
          prevStatus: 'expected',
          nextStatus: target,
          bankAccountId: 'BANK-QNB-1',
          partnerType: 'supplier',
          partnerId: 'SUP-1',
          refNumber: '',
          chequeSerial: '',
        }),
      /Reference # or Cheque Serial # is required/
    );
  }

  // Promoting draft -> not_yet / expected / done WITH refNumber or chequeSerial -> allowed
  assert.doesNotThrow(() =>
    assertValidBankTxDraftLifecycleServer({
      prevStatus: 'draft',
      nextStatus: 'not_yet',
      bankAccountId: 'BANK-QNB-1',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      refNumber: 'CHQ-99881',
      chequeSerial: 'CHQ-99881',
    })
  );

  // Reverting finalized (not_yet / expected / done) back into draft -> blocked
  for (const finalized of ['not_yet', 'expected', 'done']) {
    assert.throws(
      () =>
        assertValidBankTxDraftLifecycleServer({
          prevStatus: finalized,
          nextStatus: 'draft',
          bankAccountId: 'BANK-QNB-1',
          refNumber: 'CHQ-99881',
        }),
      /Cannot move a finalized bank transaction back into 'Draft'/
    );
  }
});

test('Draft bank transactions produce zero Book Balance, zero GL/Transit JE, zero Waterfall, zero Pool, zero Statement impact', () => {
  const draftSupplierTx = {
    id: 'BNK-20261215-001',
    bankAccountId: 'BANK-QNB-1',
    tranxType: 'cheque_out',
    status: 'draft',
    postingDate: '2026-12-15',
    chequeDueDate: '2027-02-15',
    expectedValueDate: '2027-02-15',
    credit: 71336.9,
    debit: 0,
    useNotesTransit: true,
    partnerType: 'supplier',
    partnerId: 'SUP-1',
    partnerName: 'Al Iman Supplier',
    counterAccountCode: '2020101',
    duesBatchId: 'PAY-20261215-001',
    allocatedAmount: 71336.9,
    unallocatedAmount: 0,
  };
  const draftClientTx = {
    id: 'BNK-20261215-002',
    bankAccountId: 'BANK-QNB-1',
    tranxType: 'cheque_in',
    status: 'draft',
    postingDate: '2026-12-15',
    expectedValueDate: '2026-12-20',
    debit: 25000,
    credit: 0,
    useNotesTransit: true,
    partnerType: 'client',
    partnerId: 'CLI-1',
    partnerName: 'Client Alpha',
    counterAccountCode: '1020301',
    duesBatchId: 'COL-PREP-20261215-001',
    allocatedAmount: 0,
    unallocatedAmount: 25000,
  };
  const account = {
    id: 'BANK-QNB-1',
    bankNameAr: 'بنك قطر الوطني',
    openingBalance: 100000,
    openingBalanceDate: '2026-12-01',
    currentBalance: 100000,
  };

  // Zero cleared effect & zero cleared/transit GL JE
  assert.equal(computeBankTxClearedEffect(draftSupplierTx), 0);
  assert.equal(buildBankJournalEntryPayload({ txDoc: draftSupplierTx, accountDoc: account, mode: 'cleared' }), null);
  assert.equal(buildBankJournalEntryPayload({ txDoc: draftSupplierTx, accountDoc: account, mode: 'notes_transit' }), null);

  // Zero Waterfall impact in DONE, UPCOMING, ALL
  const txs = [draftSupplierTx, draftClientTx];
  for (const mode of ['DONE', 'UPCOMING', 'ALL']) {
    const wf = buildAccountWaterfall({ account, transactions: txs, mode, todayStr: '2026-12-15' });
    assert.equal(wf.rows.length, 0);
    assert.equal(wf.closingDoneBalance, 100000);
    assert.equal(wf.closingNotYetBalance, 100000);
    assert.equal(wf.closingExpectedBalance, 100000);
  }

  // Zero pool impact in duesSyncHelpers, while feed shows allocationState = 'draft'
  const supPools = computeSupplierPaymentPools({ bankTransactions: txs, suppliers: [{ id: 'SUP-1' }] });
  assert.equal(supPools.totals.totalReadyUnallocated, 0);
  assert.equal(supPools.totals.totalPendingAll, 0);
  const supFeed = buildSupplierPaymentsFeed({ bankTransactions: txs, suppliers: [{ id: 'SUP-1', name: 'Al Iman' }] });
  assert.equal(supFeed.length, 1);
  assert.equal(supFeed[0].allocationState, 'draft');

  const cliPools = computeClientReceiptPools({ bankTransactions: txs, clients: [{ id: 'CLI-1' }] });
  assert.equal(cliPools.totals.totalReadyUnallocated, 0);
  assert.equal(cliPools.totals.totalPendingReceipts, 0);
  const cliFeed = buildClientReceiptsFeed({ bankTransactions: txs, clients: [{ id: 'CLI-1', name: 'Client Alpha' }] });
  assert.equal(cliFeed.length, 1);
  assert.equal(cliFeed[0].allocationState, 'draft');

  // Zero Partner Statements impact
  const supStmt = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    bankTransactions: [draftSupplierTx],
  });
  assert.equal(supStmt.transactions.length, 0);
  assert.equal(supStmt.pendingItems.length, 0);

  const cliStmt = buildPartnerStatementData({
    partyType: 'client',
    partyId: 'CLI-1',
    bankTransactions: [draftClientTx],
  });
  assert.equal(cliStmt.transactions.length, 0);
  assert.equal(cliStmt.pendingItems.length, 0);
});

test('Backend engines fix allocatedAmount Not Yet guard bug & create auto-placed bank records as Draft', () => {
  const bankEngineSrc = fs.readFileSync(new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url), 'utf8');
  assert.match(bankEngineSrc, /if \(existing\.status === "done" && nextStatus !== "done"\)/);
  assert.match(bankEngineSrc, /assertValidBankTxDraftLifecycleServer\(/);

  const duesEngineSrc = fs.readFileSync(new URL('../functions/finance/duesSettlementEngine.js', import.meta.url), 'utf8');
  assert.match(duesEngineSrc, /executionStatus: isDirectBankDraft \? "draft_in_bank" : "prepared_for_treasury"/);
  assert.match(duesEngineSrc, /status: "draft"/);
});
