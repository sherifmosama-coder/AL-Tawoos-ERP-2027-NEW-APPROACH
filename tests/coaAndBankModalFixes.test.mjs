import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyLoanMaturityTerm,
  resolveServerBankGlCode,
  buildBankJournalEntryPayload,
  buildOpeningTreasuryJournalEntry,
  assertValidDoneValueDate,
} from '../functions/finance/bankTransactionHelpers.js';
import {
  classifyLoanMaturityTerm as clientClassifyLoanMaturityTerm,
  resolveBankAccountGlCode,
  isFutureDoneValueDate,
  resolveDefaultDoneValueDate,
} from '../src/utils/bankEngine.js';
import {
  inferParentCodeFromHierarchy,
  resolveHierarchyPlacements,
  detectMisplacedHierarchyAccounts,
  computeAutoCollapsedCodesForLevel,
  buildHierarchicalTrialBalanceRows,
  recordAccountSubledgerLeg,
  attachSubledgersToTrialBalanceMap,
} from '../src/utils/coaHierarchyHelpers.js';
import { computeUnifiedCashFlow } from '../src/utils/cashFlowHelpers.js';
import { UPLOADED_CHART_OF_ACCOUNTS_ROWS } from '../src/utils/preconfiguredChartOfAccounts.js';

// ---------------------------------------------------------------------------
// 1. I13 Sub-Ledger Isolation on TRANSIT & CLEARED Bank Cheque JEs
// ---------------------------------------------------------------------------
test('I13: notes_transit and cleared cheque JEs never duplicate Partner/Bank subledger onto 2020103 / 1020302', () => {
  const bankDoc = {
    id: 'BNK-QNB-EGP',
    bankNameAr: 'بنك قطر - ج جاري',
    accountType: 'current',
  };
  const baseOutCheque = {
    id: 'BNK-20261213-001',
    bankAccountId: 'BNK-QNB-EGP',
    bankAccountNameAr: 'بنك قطر - ج جاري',
    tranxType: 'cheque_out',
    status: 'not_yet',
    useNotesTransit: true,
    postingDate: '2026-12-13',
    expectedValueDate: '2026-12-20',
    debit: 0,
    credit: 25000,
    partnerType: 'supplier',
    partnerId: 'SUP-15',
    partnerName: 'بولي بت للعبوات',
    chequeSerial: '68018881',
    refNumber: '68018881',
    counterAccountCode: '2020101',
    counterAccountNameAr: 'موردين خامات',
    description: 'تجربة',
  };

  // Stage 1: TRANSIT JE -> Supplier sub-ledger ONLY on 2020101; 2020103 gets notes_payable
  const transitJe = buildBankJournalEntryPayload({
    txDoc: baseOutCheque,
    accountDoc: bankDoc,
    mode: 'notes_transit',
  });
  assert.ok(transitJe);
  const apLeg = transitJe.lines.find((l) => l.accountCode === '2020101');
  const npTransitLeg = transitJe.lines.find((l) => l.accountCode === '2020103');
  assert.equal(apLeg.subledgerType, 'supplier');
  assert.equal(apLeg.subledgerId, 'SUP-15');
  assert.equal(npTransitLeg.subledgerType, 'notes_payable');
  assert.equal(npTransitLeg.subledgerId, '68018881');
  assert.notEqual(npTransitLeg.subledgerId, 'SUP-15');

  // Stage 2: CLEARED JE -> Bank sub-ledger ONLY on 1020103; 2020103 gets notes_payable
  const clearedJe = buildBankJournalEntryPayload({
    txDoc: { ...baseOutCheque, status: 'done', valueDate: '2026-12-14' },
    accountDoc: bankDoc,
    mode: 'cleared',
  });
  assert.ok(clearedJe);
  const bankLeg = clearedJe.lines.find((l) => l.accountCode === '1020103');
  const npClearedLeg = clearedJe.lines.find((l) => l.accountCode === '2020103');
  assert.equal(bankLeg.subledgerType, 'bank');
  assert.equal(bankLeg.subledgerId, 'BNK-QNB-EGP');
  assert.equal(npClearedLeg.subledgerType, 'notes_payable');
  assert.equal(npClearedLeg.subledgerId, '68018881');
  assert.notEqual(npClearedLeg.subledgerId, 'BNK-QNB-EGP');

  // Also test incoming client cheque (cheque_in -> 1020302 vs 1020301 -> 1020103)
  const inCheque = {
    id: 'BNK-20261214-002',
    bankAccountId: 'BNK-QNB-EGP',
    tranxType: 'cheque_in',
    status: 'not_yet',
    useNotesTransit: true,
    postingDate: '2026-12-14',
    debit: 15000,
    credit: 0,
    partnerType: 'client',
    partnerId: 'CLI-09',
    partnerName: 'شركة النيل',
    chequeSerial: '991122',
    counterAccountCode: '1020301',
    counterAccountNameAr: 'العملاء',
  };
  const inTransit = buildBankJournalEntryPayload({ txDoc: inCheque, accountDoc: bankDoc, mode: 'notes_transit' });
  const nrLeg = inTransit.lines.find((l) => l.accountCode === '1020302');
  const cliLeg = inTransit.lines.find((l) => l.accountCode === '1020301');
  assert.equal(nrLeg.subledgerType, 'notes_receivable');
  assert.equal(nrLeg.subledgerId, '991122');
  assert.equal(cliLeg.subledgerType, 'client');
  assert.equal(cliLeg.subledgerId, 'CLI-09');
});

// ---------------------------------------------------------------------------
// 2. Nature-Based GL Routing & Loan Maturity Auto-Detection (<=12m vs >12m)
// ---------------------------------------------------------------------------
test('Bank & Facility GL routing classifies Current (1020103), Fund (1020104), OD (2020401), Short Loan (2020402), Long Loan (20301)', () => {
  const refDate = '2026-12-14';
  const currentBank = { id: 'B1', accountType: 'current' };
  const savingBank = { id: 'B2', accountType: 'saving' };
  const fundAcc = { id: 'F1', accountType: 'investment_fund', isInvestmentFund: true };
  const odAcc = { id: 'OD1', accountType: 'overdraft' };
  const shortLoan = { id: 'L-SHORT', accountType: 'loan', loanProgram: { endDate: '2027-06-30', tenorMonths: 24 } };
  const longLoan = { id: 'L-LONG', accountType: 'loan', loanProgram: { endDate: '2029-06-30', tenorMonths: 36 } };

  assert.equal(resolveServerBankGlCode(currentBank, {}, refDate), '1020103');
  assert.equal(resolveServerBankGlCode(savingBank, {}, refDate), '1020103');
  assert.equal(resolveServerBankGlCode(fundAcc, {}, refDate), '1020104');
  assert.equal(resolveServerBankGlCode(odAcc, {}, refDate), '2020401');
  assert.equal(classifyLoanMaturityTerm(shortLoan, refDate), 'short_term');
  assert.equal(resolveServerBankGlCode(shortLoan, {}, refDate), '2020402');
  assert.equal(classifyLoanMaturityTerm(longLoan, refDate), 'long_term');
  assert.equal(resolveServerBankGlCode(longLoan, {}, refDate), '20301');

  // Client resolver matches server identically and honors custom accounting_links
  const customLinks = {
    corporateBanksAccount: { primaryCode: '1020190' },
    investmentFundsAccount: { primaryCode: '1020191' },
    bankOverdraftsAccount: { primaryCode: '2020491' },
    shortTermLoansAccount: { primaryCode: '2020492' },
    longTermLoansAccount: { primaryCode: '20309' },
  };
  assert.equal(clientClassifyLoanMaturityTerm(longLoan, refDate), 'long_term');
  assert.equal(resolveBankAccountGlCode(currentBank, customLinks, [], refDate), '1020190');
  assert.equal(resolveBankAccountGlCode(fundAcc, customLinks, [], refDate), '1020191');
  assert.equal(resolveBankAccountGlCode(odAcc, customLinks, [], refDate), '2020491');
  assert.equal(resolveBankAccountGlCode(shortLoan, customLinks, [], refDate), '2020492');
  assert.equal(resolveBankAccountGlCode(longLoan, customLinks, [], refDate), '20309');
});

// ---------------------------------------------------------------------------
// 3. Opening Treasury GL Sync across Safes, Banks, Funds & Split Loans
// ---------------------------------------------------------------------------
test('buildOpeningTreasuryJournalEntry routes Safes (1020101), Banks (1020103), Funds (1020104), OD (2020401), and Split Loans (2020402 / 20301)', () => {
  const je = buildOpeningTreasuryJournalEntry({
    accountingLinks: {
      cashSafesAccount: { primaryCode: '1020101', nameAr: 'النقدية بالصندوق' },
      corporateBanksAccount: { primaryCode: '1020103', nameAr: 'النقدية بالبنوك' },
      investmentFundsAccount: { primaryCode: '1020104', nameAr: 'صناديق استثمار' },
      bankOverdraftsAccount: { primaryCode: '2020401', nameAr: 'تسهيلات جاري مدين' },
      shortTermLoansAccount: { primaryCode: '2020402', nameAr: 'قروض قصيرة الأجل' },
      longTermLoansAccount: { primaryCode: '20301', nameAr: 'قروض طويلة الأجل' },
      retainedEarningsAccount: { primaryCode: '20102', nameAr: 'أرباح مرحلة' },
    },
    safes: [{ id: 'SAFE-1', nameAr: 'الخزينة الرئيسية', openingBalance: 10000 }],
    banks: [
      { id: 'BNK-QNB', bankNameAr: 'QNB جاري', accountType: 'current', openingBalance: 50000, currency: 'EGP' },
      { id: 'FUND-CIB', bankNameAr: 'صندوق أصول CIB', accountType: 'investment_fund', isInvestmentFund: true, openingUnits: 100, openingNav: 200, currency: 'EGP' },
      { id: 'OD-NBE', bankNameAr: 'الأهلي جاري مدين', accountType: 'overdraft', openingBalance: -15000, currency: 'EGP' },
      {
        id: 'LOAN-CIB',
        bankNameAr: 'قرض CIB',
        accountType: 'loan',
        openingBalance: -30000,
        currency: 'EGP',
        installmentSchedule: [
          { dueDate: '2027-03-01', principalAmount: 10000, isPaid: false },
          { dueDate: '2028-06-01', principalAmount: 20000, isPaid: false },
        ],
      },
    ],
    nowIso: '2026-12-14T09:00:00.000Z',
  });

  assert.equal(je.isBalanced, true);
  assert.equal(je.totalDebit, je.totalCredit);
  const byCode = Object.fromEntries(je.lines.map((l) => [l.accountCode, l]));
  assert.equal(byCode['1020101'].debit, 10000);
  assert.equal(byCode['1020103'].debit, 50000);
  assert.equal(byCode['1020104'].debit, 20000); // 100 units * 200 NAV
  assert.equal(byCode['2020401'].credit, 15000);
  assert.equal(byCode['2020402'].credit, 10000);
  assert.equal(byCode['20301'].credit, 20000);
  assert.equal(byCode['20102'].credit, 35000); // 10k + 50k + 20k - 15k - 10k - 20k = 35k
});

// ---------------------------------------------------------------------------
// 4. Unified Cash Flow (1020103 Bank vs 1020104 Investing) & Complete Preconfigured COA
// ---------------------------------------------------------------------------
test('computeUnifiedCashFlow uses 1020103 for Cash at Banks and classifies 1020104 as Investing', () => {
  const hierarchyMap = new Map([
    ['1020103', { code: '1020103', cashFlowCategory: 'cash_equivalent' }],
    ['1020104', { code: '1020104', cashFlowCategory: 'investing' }],
    ['20301', { code: '20301', cashFlowCategory: 'financing' }],
  ]);

  const res = computeUnifiedCashFlow({
    hierarchyMap,
    bankGlCodes: ['1020103'],
    investmentGlCodes: ['1020104'],
    periodJournalEntries: [
      {
        id: 'JE-FUND-BUY',
        status: 'posted',
        entryDate: '2026-12-14',
        lines: [
          { accountCode: '1020104', debit: 20000, credit: 0 },
          { accountCode: '1020103', debit: 0, credit: 20000, subledgerName: 'QNB Current' },
        ],
      },
      {
        id: 'JE-LT-LOAN',
        status: 'posted',
        entryDate: '2026-12-14',
        lines: [
          { accountCode: '1020103', debit: 100000, credit: 0, subledgerName: 'QNB Current' },
          { accountCode: '20301', debit: 0, credit: 100000 },
        ],
      },
    ],
  });

  assert.equal(res.investingOutflows, 20000);
  assert.equal(res.financingInflows, 100000);
  assert.equal(res.endingCash, 80000);

  // Verify preconfigured COA catalog contains all new & previously missing system codes
  const codes = new Set(UPLOADED_CHART_OF_ACCOUNTS_ROWS.map((r) => r[0]));
  for (const requiredCode of ['1020103', '1020104', '2020199', '2020401', '2020402', '203', '20301', '3020210', '3020213', '4010102', '4010205']) {
    assert.ok(codes.has(requiredCode), `Missing required COA code: ${requiredCode}`);
  }
});

// ---------------------------------------------------------------------------
// 5. Done Transaction Value Date Future Guard & COA Misplaced L1 Rescue
// ---------------------------------------------------------------------------
test('Done transaction Value Date cannot be in the future (server + client helpers)', () => {
  const refToday = '2026-12-14';
  const futureDate = '2026-12-15';
  const pastDate = '2026-12-10';

  // Server validation
  assert.throws(
    () => assertValidDoneValueDate('done', futureDate, refToday),
    /cannot be in the future/
  );
  assert.throws(
    () => assertValidDoneValueDate('done', '', refToday),
    /Value Date is required/
  );
  assert.doesNotThrow(() => assertValidDoneValueDate('done', refToday, refToday));
  assert.doesNotThrow(() => assertValidDoneValueDate('done', pastDate, refToday));
  assert.doesNotThrow(() => assertValidDoneValueDate('not_yet', futureDate, refToday));
  assert.doesNotThrow(() => assertValidDoneValueDate('expected', futureDate, refToday));

  // Client helpers
  assert.equal(isFutureDoneValueDate('done', futureDate, refToday), true);
  assert.equal(isFutureDoneValueDate('done', refToday, refToday), false);
  assert.equal(isFutureDoneValueDate('not_yet', futureDate, refToday), false);

  // Transitioning from future expected cheque to Done clamps default valueDate to today
  assert.equal(
    resolveDefaultDoneValueDate({ postingDate: '2026-12-12', expectedValueDate: futureDate }, refToday),
    '2026-12-12'
  );
  assert.equal(
    resolveDefaultDoneValueDate({ postingDate: futureDate, expectedValueDate: futureDate }, refToday),
    refToday
  );
});

test('COA hierarchy auto-links misplaced Level 1 accounts (e.g. 1020101, 1020103, custom sub-accounts) under parent hierarchy', () => {
  const corruptedDocs = [
    { code: '1', nameAr: 'الأصول', level: 1, parentCode: '' },
    { code: '102', nameAr: 'الأصول المتداولة', level: 2, parentCode: '1' },
    { code: '10201', nameAr: 'النقدية وما في حكمها', level: 3, parentCode: '102' },
    // Corrupted docs persisted as L1 with blank parentCode:
    { code: '1020101', nameAr: 'النقدية بالصندوق بالجنيه', level: 1, parentCode: '' },
    { code: '1020103', nameAr: 'النقدية بالبنوك', level: 1, parentCode: '' },
    { code: '1020109', nameAr: 'حساب فرعي مخصص', level: 1, parentCode: '' },
  ];

  const resolvedMap = resolveHierarchyPlacements(corruptedDocs);
  assert.equal(resolvedMap.get('1020101').parentCode, '10201');
  assert.equal(resolvedMap.get('1020101').level, 4);
  assert.equal(resolvedMap.get('1020101').nameAr, 'النقدية بالصندوق بالجنيه');
  assert.equal(resolvedMap.get('1020103').parentCode, '10201');
  assert.equal(resolvedMap.get('1020103').level, 4);
  assert.equal(resolvedMap.get('1020109').parentCode, '10201');
  assert.equal(resolvedMap.get('1020109').level, 4);
  assert.deepEqual(resolvedMap.get('10201').childrenCodes.sort(), ['1020101', '1020103', '1020109']);

  assert.equal(inferParentCodeFromHierarchy('20301'), '203');
  const misplaced = detectMisplacedHierarchyAccounts(corruptedDocs);
  assert.deepEqual(
    misplaced.map((m) => ({ code: m.code, expectedParentCode: m.expectedParentCode, expectedLevel: m.expectedLevel })),
    [
      { code: '1020101', expectedParentCode: '10201', expectedLevel: 4 },
      { code: '1020103', expectedParentCode: '10201', expectedLevel: 4 },
      { code: '1020109', expectedParentCode: '10201', expectedLevel: 4 },
    ]
  );
});

// ---------------------------------------------------------------------------
// 6. Trial Balance Tree Rollup Expand/Collapse & Leaf Sub-Ledger Chips
// ---------------------------------------------------------------------------
test('Trial Balance Tree Rollup auto-collapses below selected level, expands dynamically, and aggregates leaf subledgers', () => {
  const nodesMap = {
    '1': { code: '1', level: 1, parentCode: '', hasChildren: true, nature: 'debit' },
    '102': { code: '102', level: 2, parentCode: '1', hasChildren: true, nature: 'debit' },
    '10201': { code: '10201', level: 3, parentCode: '102', hasChildren: true, nature: 'debit' },
    '1020103': { code: '1020103', level: 4, parentCode: '10201', hasChildren: false, nature: 'debit' },
    '2': { code: '2', level: 1, parentCode: '', hasChildren: false, nature: 'credit' },
  };
  const childrenByParent = new Map([
    ['1', ['102']],
    ['102', ['10201']],
    ['10201', ['1020103']],
  ]);
  const allMatched = new Set(['1', '102', '10201', '1020103', '2']);

  // Level 'all' or '4' => full expanded
  assert.equal(computeAutoCollapsedCodesForLevel(nodesMap, 'all').size, 0);
  assert.equal(computeAutoCollapsedCodesForLevel(nodesMap, '4').size, 0);
  assert.deepEqual(
    buildHierarchicalTrialBalanceRows(nodesMap, {
      matchedCodesSet: allMatched,
      childrenByParent,
      collapsedCodes: computeAutoCollapsedCodesForLevel(nodesMap, '4'),
      viewMode: 'hierarchy',
    }).map((r) => r.code),
    ['1', '102', '10201', '1020103', '2']
  );

  // Level '2' => Level 1 expanded, Level 2+ collapsed
  const collapsedL2 = computeAutoCollapsedCodesForLevel(nodesMap, '2');
  assert.deepEqual(
    buildHierarchicalTrialBalanceRows(nodesMap, {
      matchedCodesSet: allMatched,
      childrenByParent,
      collapsedCodes: collapsedL2,
      viewMode: 'hierarchy',
    }).map((r) => r.code),
    ['1', '102', '2']
  );

  // Dynamically expand '102' while '10201' stays collapsed
  collapsedL2.delete('102');
  assert.deepEqual(
    buildHierarchicalTrialBalanceRows(nodesMap, {
      matchedCodesSet: allMatched,
      childrenByParent,
      collapsedCodes: collapsedL2,
      viewMode: 'hierarchy',
    }).map((r) => r.code),
    ['1', '102', '10201', '2']
  );

  // Aggregate subledger balances onto leaf account '1020103' only (not parent '10201')
  const subMaps = new Map();
  recordAccountSubledgerLeg(subMaps, '1020103', { id: 'BNK-QNB', name: 'QNB Current', type: 'bank', debit: 50000, credit: 30000 });
  recordAccountSubledgerLeg(subMaps, '1020103', { id: 'BNK-CIB', name: 'CIB Current', type: 'bank', debit: 10000, credit: 25000 });
  attachSubledgersToTrialBalanceMap(subMaps, nodesMap);

  assert.equal(nodesMap['10201'].subledgerCount, 0);
  assert.equal(nodesMap['1020103'].subledgerCount, 2);
  assert.equal(nodesMap['1020103'].subledgers[0].id, 'BNK-QNB');
  assert.equal(nodesMap['1020103'].subledgers[0].netBalance, 20000);
  assert.equal(nodesMap['1020103'].subledgers[1].id, 'BNK-CIB');
  assert.equal(nodesMap['1020103'].subledgers[1].netBalance, -15000);
});

// ---------------------------------------------------------------------------
// 7. Custody Bank Transfer Release & JE Header Counterparty / Subaccount
// ---------------------------------------------------------------------------
test('buildBankJournalEntryPayload populates counterparty/subaccount header fields for bank custody transfer and cheque JEs', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const bankDoc = {
    id: 'BNK-QNB-EGP',
    bankNameAr: 'بنك قطر - ج جاري',
    accountType: 'current',
  };

  // Outgoing cheque (notes_transit)
  const transitJe = buildBankJournalEntryPayload({
    txDoc: {
      id: 'BNK-20261226-001',
      bankAccountId: 'BNK-QNB-EGP',
      bankAccountNameAr: 'بنك قطر - ج جاري',
      tranxType: 'cheque_out',
      status: 'not_yet',
      useNotesTransit: true,
      postingDate: '2026-12-26',
      expectedValueDate: '2026-12-26',
      debit: 0,
      credit: 233,
      partnerType: 'worker',
      partnerId: 'EMP-007',
      partnerName: 'أحمد محمود',
      payeeDisplayName: 'أحمد محمود',
      chequeSerial: '2322233',
      refNumber: '2322233',
      counterAccountCode: '1020401',
      counterAccountNameAr: 'العهد',
      description: 'شراء خامة',
    },
    accountDoc: bankDoc,
    mode: 'notes_transit',
  });
  assert.ok(transitJe);
  assert.equal(transitJe.subAccountName, 'أحمد محمود');
  assert.equal(transitJe.subAccountId, 'EMP-007');
  assert.equal(transitJe.subAccountType, 'worker');
  assert.equal(transitJe.partnerName, 'أحمد محمود');
  // Ensure I13 transit line isolation stays intact
  const npLeg = transitJe.lines.find((l) => l.accountCode === '2020103');
  assert.equal(npLeg.subledgerType, 'notes_payable');
  assert.equal(npLeg.subledgerId, '2322233');

  // Outgoing bank transfer (cleared)
  const transferJe = buildBankJournalEntryPayload({
    txDoc: {
      id: 'BNK-20261226-002',
      bankAccountId: 'BNK-QNB-EGP',
      bankAccountNameAr: 'بنك قطر - ج جاري',
      tranxType: 'transfer_out',
      status: 'done',
      postingDate: '2026-12-26',
      valueDate: '2026-12-26',
      debit: 0,
      credit: 1500,
      partnerType: 'worker',
      partnerId: 'EMP-012',
      partnerName: 'محمد علي',
      payeeDisplayName: 'محمد علي',
      refNumber: 'TRX-8899',
      counterAccountCode: '1020401',
      counterAccountNameAr: 'العهد',
      description: 'عهدة صيانة',
    },
    accountDoc: bankDoc,
    mode: 'cleared',
  });
  assert.ok(transferJe);
  assert.equal(transferJe.subAccountName, 'محمد علي');
  assert.equal(transferJe.subAccountId, 'EMP-012');
  assert.equal(transferJe.subAccountType, 'worker');
  assert.equal(transferJe.partnerName, 'محمد علي');

  // Confirm backend & UI wiring for transfer_out custody releases
  const cashSafesSrc = fs.readFileSync(path.resolve('functions/finance/cashSafesEngine.js'), 'utf8');
  assert.match(cashSafesSrc, /const isTransfer = !isCustodySettleBank && bankReleaseMethod === "transfer_out";/);
  assert.match(cashSafesSrc, /\?\s*"transfer_out"/);

  const custodiesSrc = fs.readFileSync(path.resolve('src/components/CustodiesAdvancesMaster.jsx'), 'utf8');
  assert.match(custodiesSrc, /setBankReleaseMethod\('transfer_out'\)/);
  assert.match(custodiesSrc, /تحويل بنكي \(منفذ فوراً\)/);

  const coaSrc = fs.readFileSync(path.resolve('src/components/ChartOfAccountsMaster.jsx'), 'utf8');
  assert.match(coaSrc, /function resolveJournalCounterpartyDisplay\(entry\)/);
  assert.match(coaSrc, /resolveJournalCounterpartyDisplay\(entry\)/);
});
