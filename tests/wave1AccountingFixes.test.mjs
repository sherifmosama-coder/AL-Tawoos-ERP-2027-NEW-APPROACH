import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { computeUnifiedCashFlow } from '../src/utils/cashFlowHelpers.js';

const require = createRequire(import.meta.url);
const { buildBankJournalEntryPayload } = require('../functions/finance/bankTransactionHelpers.js');

function loadResolveCashTransactionPostingLegs() {
  const src = readFileSync(new URL('../src/utils/cashLedgerEngine.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function resolveCashTransactionPostingLegs(');
  const nextExport = src.indexOf('\nexport ', start + 10);
  const fnCode = src.slice(start, nextExport).replace('export function ', 'function ');
  const context = { Map };
  vm.runInNewContext(`${fnCode}\nthis.resolveFn = resolveCashTransactionPostingLegs;`, context);
  return context.resolveFn;
}

const resolveCashTransactionPostingLegs = loadResolveCashTransactionPostingLegs();

// ---------------------------------------------------------------------------
// I13: useNotesTransit clearing must keep TRANSIT JE posted when status -> done
// ---------------------------------------------------------------------------
test('I13: useNotesTransit cheque clearance clears Notes Receivable/Payable cleanly across TRANSIT + CLEARED JEs', () => {
  const pendingCheque = {
    id: 'BNK-001',
    bankAccountId: 'CIB-MAIN',
    tranxType: 'cheque_out',
    status: 'not_yet',
    useNotesTransit: true,
    debit: 0,
    credit: 25000,
    postingDate: '2026-12-01',
    clearedDate: null,
    partnerType: 'supplier',
    partnerId: 'SUP-01',
    partnerName: 'Delta Chemical',
    counterAccountCode: '2020101',
    description: 'Chq #4412 to Delta Chemical',
  };
  const bankDoc = {
    id: 'CIB-MAIN',
    bankNameAr: 'CIB الحساب الرئيسي',
    glAccountCode: '1020102',
  };

  // Step 1: Pending -> TRANSIT JE credits Notes Payable (2020103), CLEARED is null
  const transitJe = buildBankJournalEntryPayload({
    txDoc: pendingCheque,
    accountDoc: bankDoc,
    mode: 'notes_transit',
    nowIso: '2026-12-01T10:00:00Z',
  });
  assert.ok(transitJe);
  assert.equal(transitJe.id, 'JE-BNK-BNK-001-TRANSIT');
  assert.equal(transitJe.lines[0].accountCode, '2020101');
  assert.equal(transitJe.lines[0].debit, 25000);
  assert.equal(transitJe.lines[1].accountCode, '2020103');
  assert.equal(transitJe.lines[1].credit, 25000);

  // Step 2: Cleared -> CLEARED JE debits Notes Payable (2020103) and credits Bank (1020102)
  const clearedCheque = { ...pendingCheque, status: 'done', clearedDate: '2026-12-10' };
  const clearedJe = buildBankJournalEntryPayload({
    txDoc: clearedCheque,
    accountDoc: bankDoc,
    mode: 'cleared',
    nowIso: '2026-12-10T12:00:00Z',
  });
  assert.ok(clearedJe);
  assert.equal(clearedJe.id, 'JE-BNK-BNK-001');
  assert.equal(clearedJe.lines[0].accountCode, '2020103');
  assert.equal(clearedJe.lines[0].debit, 25000);
  assert.equal(clearedJe.lines[1].accountCode, '1020102');
  assert.equal(clearedJe.lines[1].credit, 25000);

  // When both JEs remain posted, net on 2020103 = 25000 - 25000 = 0
  const allLines = [...transitJe.lines, ...clearedJe.lines];
  const notesPayableNet = allLines
    .filter((l) => l.accountCode === '2020103')
    .reduce((acc, l) => acc + l.debit - l.credit, 0);
  assert.equal(notesPayableNet, 0);

  // Regression guard in bankTransactionsEngine: TRANSIT JE is only reversed when status !== 'done'
  const engineSrc = readFileSync(
    new URL('../functions/finance/bankTransactionsEngine.js', import.meta.url),
    'utf8'
  );
  assert.match(engineSrc, /else if \(jeTransitSnap\.exists && updatedDoc\.status !== "done"\)/);
});

// ---------------------------------------------------------------------------
// I14: Cash Flow integrates Bank JEs and excludes change_exchange (zero_sum)
// ---------------------------------------------------------------------------
test('I14: computeUnifiedCashFlow includes Bank JEs, skips cash_voucher JEs & internal transfers, and ignores zero_sum change_exchange', () => {
  const hierarchyMap = new Map([
    ['1020301', { code: '1020301', nameAr: 'العملاء', cashFlowCategory: 'operating' }],
    ['3020302', { code: '3020302', nameAr: 'مصروف فوائد', cashFlowCategory: 'operating' }],
    ['20204', { code: '20204', nameAr: 'قروض وتسهيلات', cashFlowCategory: 'financing' }],
    ['1020103', { code: '1020103', nameAr: 'صناديق الاستثمار', cashFlowCategory: 'investing' }],
  ]);

  const priorCashTxs = [
    { id: 'CS-0', resolvedLegs: { isTransfer: false, mainAccountCode: '1020301' }, resolvedAmount: 10000, resolvedIsOut: false, resolvedDate: '2026-11-20' },
    // Zero-sum coin/note exchange must NOT inflate opening cash
    { id: 'CS-EX-0', type: 'change_exchange', direction: 'zero_sum', resolvedLegs: { isTransfer: false, mainAccountCode: '1020101' }, resolvedAmount: 5000, resolvedIsOut: false, resolvedDate: '2026-11-25' },
  ];

  const priorJournalEntries = [
    {
      id: 'JE-BNK-OLD',
      status: 'posted',
      sourceModule: 'banks',
      entryDate: '2026-11-28',
      lines: [
        { accountCode: '1020102', debit: 40000, credit: 0, subledgerName: 'CIB Main' },
        { accountCode: '1020301', debit: 0, credit: 40000 },
      ],
    },
  ];

  const periodCashTxs = [
    // Zero-sum coin exchange inside period must be ignored
    { id: 'CS-EX-1', type: 'change_exchange', direction: 'zero_sum', resolvedLegs: { isTransfer: false, mainAccountCode: '1020101' }, resolvedAmount: 3000, resolvedIsOut: false, resolvedDate: '2026-12-03' },
    // Valid cash voucher sale/collection
    { id: 'CS-1', type: 'collection', direction: 'in', resolvedLegs: { isTransfer: false, mainAccountCode: '1020301' }, resolvedAmount: 5000, resolvedIsOut: false, resolvedDate: '2026-12-04', safeName: 'Main Safe' },
  ];

  const periodJournalEntries = [
    // Should be included: Bank JE paying Fund subscription (investing outflow)
    {
      id: 'JE-BNK-FUND',
      status: 'posted',
      sourceModule: 'banks',
      entryDate: '2026-12-05',
      descriptionAr: 'شراء وثائق صندوق أصول',
      lines: [
        { accountCode: '1020103', debit: 20000, credit: 0 },
        { accountCode: '1020102', debit: 0, credit: 20000, subledgerName: 'CIB Main' },
      ],
    },
    // Should be included: Bank Loan principal (financing inflow)
    {
      id: 'JE-BNK-LOAN',
      status: 'posted',
      sourceModule: 'banks',
      entryDate: '2026-12-06',
      descriptionAr: 'سحب من التسهيل',
      lines: [
        { accountCode: '1020102', debit: 30000, credit: 0, subledgerName: 'NBE OD' },
        { accountCode: '20204', debit: 0, credit: 30000 },
      ],
    },
    // Should be SKIPPED: Pure bank-to-safe internal transfer (1020101 <-> 1020102)
    {
      id: 'JE-BNK-XFER',
      status: 'posted',
      sourceModule: 'banks',
      entryDate: '2026-12-07',
      lines: [
        { accountCode: '1020101', debit: 7000, credit: 0 },
        { accountCode: '1020102', debit: 0, credit: 7000 },
      ],
    },
    // Should be SKIPPED: Cash voucher mirror JE (already counted in periodCashTxs)
    {
      id: 'JE-CV-1',
      status: 'posted',
      sourceDocType: 'cash_voucher',
      entryDate: '2026-12-04',
      lines: [
        { accountCode: '1020102', debit: 5000, credit: 0 },
        { accountCode: '1020301', debit: 0, credit: 5000 },
      ],
    },
  ];

  const cf = computeUnifiedCashFlow({
    priorCashTxs,
    periodCashTxs,
    priorJournalEntries,
    periodJournalEntries,
    hierarchyMap,
    bankGlCodes: ['1020102'],
    cashSafeGlCodes: ['1020101'],
  });

  // Beginning cash = 10000 (CS-0) + 40000 (JE-BNK-OLD) = 50000 (CS-EX-0 skipped)
  assert.equal(cf.beginningCash, 50000);
  // Operating = +5000 (CS-1)
  assert.equal(cf.operatingInflows, 5000);
  assert.equal(cf.operatingOutflows, 0);
  assert.equal(cf.netOperatingCash, 5000);
  // Investing = -20000 (JE-BNK-FUND)
  assert.equal(cf.investingOutflows, 20000);
  assert.equal(cf.netInvestingCash, -20000);
  // Financing = +30000 (JE-BNK-LOAN)
  assert.equal(cf.financingInflows, 30000);
  assert.equal(cf.netFinancingCash, 30000);
  // Net change = +5000 - 20000 + 30000 = +15000 -> Ending = 65000
  assert.equal(cf.netChangeInCash, 15000);
  assert.equal(cf.endingCash, 65000);
});

// ---------------------------------------------------------------------------
// I15: Scheduled loan installment splits Principal (20204), Interest (3020302), Fees (3020301)
// ---------------------------------------------------------------------------
test('I15: Scheduled loan installment posts 3-way split JE when cleared to done', () => {
  const installmentTx = {
    id: 'BNK-INST-01',
    bankAccountId: 'NBE-CURR',
    toOwnAccountId: 'NBE-LOAN-1',
    facilityAccountId: 'NBE-LOAN-1',
    tranxType: 'installment',
    status: 'done',
    debit: 0,
    credit: 112500,
    clearedDate: '2026-12-15',
    facilityPrincipalAmount: 100000,
    facilityInterestAmount: 12000,
    facilityFeeAmount: 500,
    counterAccountCode: '20204',
    description: 'Loan Installment #3',
  };
  const currBank = { id: 'NBE-CURR', bankNameAr: 'الأهلي الجاري', glAccountCode: '1020102' };
  const loanBank = { id: 'NBE-LOAN-1', bankNameAr: 'قرض مبادرة 5%', glAccountCode: '20204' };

  const je = buildBankJournalEntryPayload({
    txDoc: installmentTx,
    accountDoc: currBank,
    targetAccountDoc: loanBank,
    mode: 'cleared',
    nowIso: '2026-12-15T10:00:00Z',
  });

  assert.ok(je);
  assert.equal(je.lines.length, 4);
  const byCode = Object.fromEntries(je.lines.map((l) => [l.accountCode, l]));
  assert.equal(byCode['20204'].debit, 100000);
  assert.equal(byCode['3020302'].debit, 12000);
  assert.equal(byCode['3020301'].debit, 500);
  assert.equal(byCode['1020102'].credit, 112500);

  const totalDebit = je.lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = je.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(totalDebit, totalCredit);
});

// ---------------------------------------------------------------------------
// I16: COA resolves isBank cash vouchers to 1020102 (matching FinancialStatementsMaster)
// ---------------------------------------------------------------------------
test('I16: resolveCashTransactionPostingLegs routes isBank vouchers to 1020102 instead of 1020101', () => {
  const accountsMap = new Map([
    ['1020101', { code: '1020101', nameAr: 'الخزينة الرئيسية' }],
    ['1020102', { code: '1020102', nameAr: 'البنوك' }],
    ['1020301', { code: '1020301', nameAr: 'العملاء' }],
  ]);

  const bankSafeVoucher = {
    id: 'CV-BANK-01',
    safeId: 'BANK-CIB-01',
    isBank: true,
    type: 'collection',
    direction: 'in',
    mainAccount: '1020301',
  };
  const legs = resolveCashTransactionPostingLegs(bankSafeVoucher, {}, accountsMap);
  assert.equal(legs.counterAccountCode, '1020102');
  assert.equal(legs.mainAccountCode, '1020301');

  const physicalSafeVoucher = {
    id: 'CV-SAFE-01',
    safeId: 'SAFE-MAIN',
    isBank: false,
    type: 'collection',
    direction: 'in',
    mainAccount: '1020301',
  };
  const safeLegs = resolveCashTransactionPostingLegs(physicalSafeVoucher, {}, accountsMap);
  assert.equal(safeLegs.counterAccountCode, '1020101');

  const coaSrc = readFileSync(
    new URL('../src/components/ChartOfAccountsMaster.jsx', import.meta.url),
    'utf8'
  );
  assert.match(coaSrc, /resolveCashTransactionPostingLegs/);
  assert.match(coaSrc, /v\.direction === 'zero_sum' \|\| v\.type === 'change_exchange'/);

  const fsSrc = readFileSync(
    new URL('../src/components/FinancialStatementsMaster.jsx', import.meta.url),
    'utf8'
  );
  assert.match(fsSrc, /computeUnifiedCashFlow/);
  assert.match(fsSrc, /tx\.direction === 'zero_sum' \|\| tx\.type === 'change_exchange'/);
});
