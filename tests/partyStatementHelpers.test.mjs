import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPartnerStatementData } from '../src/utils/partyStatementHelpers.js';

test('Supplier GRN deduplication & draft/pending exclusion', () => {
  const goodsReceipts = [
    // Approved GRN that already has JE-GRN-100 -> must NOT be counted twice
    {
      id: 'GRN-100',
      supplierId: 'SUP-1',
      supplierName: 'Alpha Pack',
      status: 'approved',
      receiptDate: '2026-12-01',
      financials: { totalNetWithTax: 11400 },
      taxInvoiceNumber: 'INV-100',
    },
    // Draft / pending inspection GRN -> must be excluded completely
    {
      id: 'GRN-DRAFT',
      supplierId: 'SUP-1',
      supplierName: 'Alpha Pack',
      status: 'pending_inspection',
      receiptDate: '2026-12-02',
      financials: { totalNetWithTax: 5000 },
    },
    // Legacy approved GRN without JE -> included once
    {
      id: 'GRN-LEGACY',
      supplierId: 'SUP-1',
      supplierName: 'Alpha Pack',
      status: 'approved',
      receiptDate: '2026-11-15',
      financials: { totalNetWithTax: 2000 },
    },
  ];

  const journalEntries = [
    {
      id: 'JE-GRN-100',
      sourceDocType: 'goods_receipt',
      sourceDocId: 'GRN-100',
      entryDate: '2026-12-01',
      status: 'posted',
      subLedgerId: 'SUP-1',
      lines: [
        { accountCode: '1020201', debit: 10000, credit: 0 },
        { accountCode: '1020403', debit: 1400, credit: 0 },
        { accountCode: '2020101', debit: 0, credit: 11400, subledgerId: 'SUP-1', subledgerName: 'Alpha Pack' },
      ],
    },
  ];

  const { transactions, pendingItems } = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    partyName: 'Alpha Pack',
    partyAliasSet: new Set(['Alpha Pack']),
    accountScope: 'combined',
    goodsReceipts,
    journalEntries,
  });

  assert.equal(pendingItems.length, 0);
  // Expect exactly 2 rows: GRN-LEGACY (2,000) and JE-GRN-100 (11,400), NOT GRN-100 again and NOT GRN-DRAFT
  assert.equal(transactions.length, 2);
  const totalCredit = transactions.reduce((s, tx) => s + tx.credit, 0);
  assert.equal(totalCredit, 13400);
});

test('Cash pending_approval & Bank not_yet go to pendingItems; rejected cash is marked reversed/excluded', () => {
  const cashTransactions = [
    {
      id: 'CV-POSTED',
      status: 'posted',
      direction: 'out',
      amountInEGP: 3000,
      date: '2026-12-05',
      subAccountId: 'SUP-1',
      mainAccount: '1020407',
      type: 'disbursement',
    },
    {
      id: 'CV-PEND',
      status: 'pending_approval',
      direction: 'out',
      amountInEGP: 4500,
      date: '2026-12-06',
      subAccountId: 'SUP-1',
      mainAccount: '2020101',
      type: 'disbursement',
    },
    {
      id: 'CV-REJ',
      status: 'rejected',
      direction: 'out',
      amountInEGP: 7000,
      date: '2026-12-07',
      subAccountId: 'SUP-1',
      mainAccount: '2020101',
      type: 'disbursement',
    },
    // Internal safe-to-bank mirror must be excluded from supplier ledger
    {
      id: 'CV-BANK-MIRROR',
      status: 'posted',
      direction: 'out',
      amountInEGP: 9999,
      date: '2026-12-07',
      subAccountId: 'BANK-CIB-1',
      linkedBankTxId: 'BNK-99',
      supplierId: 'SUP-1',
    },
  ];

  const bankTransactions = [
    // Pending transfer (no transit JE) -> pendingItems
    {
      id: 'BNK-PEND-1',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      status: 'not_yet',
      tranxType: 'transfer_out',
      credit: 6000,
      expectedValueDate: '2026-12-10',
      counterAccountCode: '2020101',
      useNotesTransit: false,
    },
    // Pending cheque WITH useNotesTransit -> represented by JE-BNK-...-TRANSIT in journal_entries, not duplicated in pendingItems
    {
      id: 'BNK-TRANSIT-1',
      partnerType: 'supplier',
      partnerId: 'SUP-1',
      status: 'not_yet',
      tranxType: 'cheque_out',
      credit: 8000,
      chequeDueDate: '2026-12-20',
      counterAccountCode: '2020101',
      useNotesTransit: true,
    },
  ];

  const journalEntries = [
    {
      id: 'JE-BNK-BNK-TRANSIT-1-TRANSIT',
      sourceDocType: 'bank_transaction',
      sourceDocId: 'BNK-TRANSIT-1',
      entryDate: '2026-12-08',
      status: 'posted',
      subLedgerId: 'SUP-1',
      lines: [
        { accountCode: '2020101', debit: 8000, credit: 0, subledgerId: 'SUP-1' },
        { accountCode: '2020103', debit: 0, credit: 8000 },
      ],
    },
  ];

  const { transactions, pendingItems } = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    partyName: 'Alpha Pack',
    accountScope: 'combined',
    cashTransactions,
    bankTransactions,
    journalEntries,
  });

  assert.equal(pendingItems.length, 2);
  assert.deepEqual(
    pendingItems.map((p) => p.id).sort(),
    ['BNK-PEND-1', 'CV-PEND']
  );

  // Active non-reversed transactions in ledger: CV-POSTED (3000) + JE-BNK-BNK-TRANSIT-1-TRANSIT (8000)
  const activeDebits = transactions.filter((t) => !t.isReversed).reduce((s, t) => s + t.debit, 0);
  assert.equal(activeDebits, 11000);
  const rejectedRow = transactions.find((t) => t.id === 'CV-REJ');
  assert.equal(rejectedRow?.isReversed, true);
});

test('Supplier JE line guard prevents other supplier lines with 2020101 from leaking', () => {
  const journalEntries = [
    {
      id: 'JE-SHARED-1',
      entryDate: '2026-12-03',
      status: 'posted',
      lines: [
        { accountCode: '2020101', debit: 0, credit: 1000, subledgerId: 'SUP-1', subledgerName: 'Supplier One' },
        { accountCode: '2020101', debit: 0, credit: 9000, subledgerId: 'SUP-2', subledgerName: 'Supplier Two' },
        { accountCode: '1020201', debit: 10000, credit: 0 },
      ],
    },
  ];

  const { transactions } = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    partyName: 'Supplier One',
    partyAliasSet: new Set(['Supplier One']),
    journalEntries,
  });

  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].credit, 1000);
});

test('Reclassification JEs are hidden in combined mode and surfaced per GL in control/advances scope', () => {
  // Supplier case: 10,000 advance paid + reclassed onto 10,000 GRN
  const supJes = [
    {
      id: 'JE-GRN-1',
      sourceDocType: 'goods_receipt',
      entryDate: '2026-12-01',
      status: 'posted',
      subLedgerId: 'SUP-1',
      lines: [
        { accountCode: '1020201', debit: 10000, credit: 0 },
        { accountCode: '2020101', debit: 0, credit: 10000, subledgerId: 'SUP-1' },
      ],
    },
    {
      id: 'JE-SUP-ALLOC-1',
      sourceDocType: 'dues_settlement',
      entryDate: '2026-12-03',
      status: 'posted',
      subLedgerId: 'SUP-1',
      lines: [
        { accountCode: '2020101', debit: 10000, credit: 0, subledgerId: 'SUP-1' },
        { accountCode: '1020407', debit: 0, credit: 10000, subledgerId: 'SUP-1' },
      ],
    },
  ];
  const supCash = [
    {
      id: 'CV-ADV-1',
      status: 'posted',
      direction: 'out',
      amountInEGP: 10000,
      date: '2026-12-02',
      subAccountId: 'SUP-1',
      mainAccount: '1020407',
      type: 'disbursement',
    },
  ];

  const supCombined = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    accountScope: 'combined',
    cashTransactions: supCash,
    journalEntries: supJes,
  });
  // Combined: 10k debit, 10k credit -> no 20k inflation
  assert.equal(supCombined.transactions.reduce((s, t) => s + t.debit, 0), 10000);
  assert.equal(supCombined.transactions.reduce((s, t) => s + t.credit, 0), 10000);

  const supAdvances = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    accountScope: 'advances',
    cashTransactions: supCash,
    journalEntries: supJes,
  });
  // Advances 1020407: 10k debit (paid advance), 10k credit (reclassed to AP) -> net 0
  assert.equal(supAdvances.transactions.reduce((s, t) => s + t.debit, 0), 10000);
  assert.equal(supAdvances.transactions.reduce((s, t) => s + t.credit, 0), 10000);

  const supControl = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-1',
    accountScope: 'control',
    cashTransactions: supCash,
    journalEntries: supJes,
  });
  // Control 2020101: 10k credit (GRN), 10k debit (reclassed from advance) -> net 0
  assert.equal(supControl.transactions.reduce((s, t) => s + t.debit, 0), 10000);
  assert.equal(supControl.transactions.reduce((s, t) => s + t.credit, 0), 10000);

  // Client mixed contract deduction (3020108 = 500) + advance settlement (2020205 = 1500) on 2000 invoice
  const cliJes = [
    {
      id: 'JE-INV-1',
      sourceDocType: 'sales_invoice',
      entryDate: '2026-12-01',
      status: 'posted',
      subLedgerId: 'CLI-1',
      lines: [
        { accountCode: '1020301', debit: 2000, credit: 0, subledgerId: 'CLI-1' },
        { accountCode: '4010101', debit: 0, credit: 2000 },
      ],
    },
    {
      id: 'JE-STL-MIXED',
      sourceDocType: 'client_settlement',
      entryDate: '2026-12-04',
      status: 'posted',
      subLedgerId: 'CLI-1',
      lines: [
        { accountCode: '3020108', debit: 500, credit: 0, subledgerId: 'CLI-1' },
        { accountCode: '2020205', debit: 1500, credit: 0, subledgerId: 'CLI-1' },
        { accountCode: '1020301', debit: 0, credit: 2000, subledgerId: 'CLI-1' },
      ],
    },
  ];

  const cliCombined = buildPartnerStatementData({
    partyType: 'client',
    partyId: 'CLI-1',
    accountScope: 'combined',
    journalEntries: cliJes,
  });
  // Combined credit for JE-STL-MIXED must ONLY reflect the 500 contract rebate, not 1500 advance reclass or 3020108 expense!
  const stlRow = cliCombined.transactions.find((t) => t.id === 'JE-STL-MIXED');
  assert.ok(stlRow);
  assert.equal(stlRow.debit, 0);
  assert.equal(stlRow.credit, 500);
});
