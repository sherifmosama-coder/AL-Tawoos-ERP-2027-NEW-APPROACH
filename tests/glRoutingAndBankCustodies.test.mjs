import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SUSPENSE_GL_CODE,
  EMPLOYEE_REIMBURSEMENT_GL_CODE,
  DEFAULT_COST_CENTERS,
  AUTO_ROUTED_CASH_TYPES,
  isEligibleCustodyBankAccount,
  resolveEffectiveAccountingDate,
  hasPeriodOverride,
  isTransactionUnclassified,
  buildCustodySettleQrUrl,
} from '../src/utils/glRoutingHelpers.js';
import { PRECONFIGURED_COA } from '../src/utils/preconfiguredChartOfAccounts.js';
import { applyCustodyMutationPure } from '../functions/finance/custodyLedgerEngine.js';

test('isEligibleCustodyBankAccount strictly allows active Current accounts only', () => {
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-01', accountType: 'current', isActive: true, isDeleted: false }),
    true
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-02', accountType: 'overdraft', isActive: true }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-03', accountType: 'investment', isActive: true }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-04', accountType: 'current', isInvestmentFund: true }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-05', accountType: 'loan', isActive: true }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-06', accountType: 'current', isActive: false }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-07', accountType: 'current', isDeleted: true }),
    false
  );
  assert.equal(
    isEligibleCustodyBankAccount({ id: 'BANK-08', accountType: 'current', accountCategory: 'fund' }),
    false
  );
});

test('resolveEffectiveAccountingDate handles same, earlier, later, and leap-year months', () => {
  assert.equal(resolveEffectiveAccountingDate('2026-12-25', '2026-12'), '2026-12-25');
  assert.equal(resolveEffectiveAccountingDate('2026-12-25', '2026-11'), '2026-11-30');
  assert.equal(resolveEffectiveAccountingDate('2026-12-25', '2027-01'), '2027-01-01');
  assert.equal(resolveEffectiveAccountingDate('2028-03-10', '2028-02'), '2028-02-29'); // leap year
  assert.equal(resolveEffectiveAccountingDate('2027-03-10', '2027-02'), '2027-02-28'); // non-leap year
  assert.equal(resolveEffectiveAccountingDate('2026-12-25', ''), '2026-12-25');
});

test('hasPeriodOverride detects shifted months accurately', () => {
  assert.equal(hasPeriodOverride('2026-12-25', '2026-12'), false);
  assert.equal(hasPeriodOverride('2026-12-25', '2026-11'), true);
  assert.equal(hasPeriodOverride('2026-12-25', '2027-01'), true);
  assert.equal(hasPeriodOverride('2026-12-25', ''), false);
});

test('isTransactionUnclassified catches Suspense 1020499 across Cash, Bank, and Custody lines', () => {
  assert.equal(isTransactionUnclassified({ glRoutingStatus: 'unclassified' }), true);
  assert.equal(isTransactionUnclassified({ mainAccount: SUSPENSE_GL_CODE }), true);
  assert.equal(isTransactionUnclassified({ counterAccountCode: SUSPENSE_GL_CODE }), true);
  assert.equal(
    isTransactionUnclassified({ items: [{ accountCode: '5010101' }, { accountCode: SUSPENSE_GL_CODE }] }),
    true
  );
  assert.equal(
    isTransactionUnclassified({ mainAccount: '5010101', glRoutingStatus: 'routed' }),
    false
  );
});

test('buildCustodySettleQrUrl emits canonical settle deep-link params', () => {
  const url = buildCustodySettleQrUrl({
    origin: 'https://al-tawoos-erp.web.app',
    recordId: 'CST-BANK01-261225-001',
    workerId: 'WRK-01',
    kind: 'custody',
  });
  assert.ok(url.startsWith('https://al-tawoos-erp.web.app/#cash_safes?'));
  assert.ok(url.includes('module=finance'));
  assert.ok(url.includes('subTab=custodies'));
  assert.ok(url.includes('action=settle'));
  assert.ok(url.includes('recordId=CST-BANK01-261225-001'));
  assert.ok(url.includes('workerId=WRK-01'));
  assert.ok(url.includes('kind=custody'));
});

test('PRECONFIGURED_COA includes Suspense GL 1020499 and auto-routed types are locked', () => {
  const suspense = PRECONFIGURED_COA.find((a) => String(a.code) === SUSPENSE_GL_CODE);
  assert.ok(suspense, 'Suspense GL 1020499 must exist in PRECONFIGURED_COA');
  assert.equal(AUTO_ROUTED_CASH_TYPES.has('supplier_payment'), true);
  assert.equal(AUTO_ROUTED_CASH_TYPES.has('collection'), true);
  assert.equal(AUTO_ROUTED_CASH_TYPES.has('custody_issue'), true);
  assert.equal(AUTO_ROUTED_CASH_TYPES.has('disbursement'), false);
});

test('static wiring: bankTransactionsEngine has no stray resolvedCounterCode outside financePostBankTransaction', () => {
  const src = fs.readFileSync('functions/finance/bankTransactionsEngine.js', 'utf8');
  const matches = src.match(/if \(resolvedCounterCode === SUSPENSE_GL_CODE\)/g) || [];
  assert.equal(matches.length, 1, `Expected 1 ensureSuspenseGlExists guard, found ${matches.length}`);
});

test('static wiring: zero double-count guard present in COA & Financial Statements & physicalDate in Cash Flow', () => {
  const coa = fs.readFileSync('src/components/ChartOfAccountsMaster.jsx', 'utf8');
  const fsComp = fs.readFileSync('src/components/FinancialStatementsMaster.jsx', 'utf8');
  const cf = fs.readFileSync('src/utils/cashFlowHelpers.js', 'utf8');
  assert.ok(coa.includes('tx.glHandledByBankTx !== true'));
  assert.ok(coa.includes('tx.glHandledByCustodyJe !== true'));
  assert.ok(fsComp.includes('tx.glHandledByBankTx === true || tx.glHandledByCustodyJe === true'));
  assert.ok(cf.includes('je.physicalDate || je.entryDate'));
});

test('EMPLOYEE_REIMBURSEMENT_GL_CODE (2020305) & DEFAULT_COST_CENTERS exist', () => {
  const reimb = PRECONFIGURED_COA.find((a) => String(a.code) === EMPLOYEE_REIMBURSEMENT_GL_CODE);
  assert.ok(reimb, '2020305 must exist in PRECONFIGURED_COA');
  assert.equal(reimb.parentCode, '20203');
  assert.ok(Array.isArray(DEFAULT_COST_CENTERS) && DEFAULT_COST_CENTERS.length >= 4);
});

test('applyCustodyMutationPure handles overspent custody with pay_later and pay_now cleanly', () => {
  const existingLedger = {
    workerId: 'W-1',
    currentCustodyBalance: 375,
    currentAdvanceBalance: 0,
    currentReimbursementDueBalance: 0,
    activeCustodies: {
      'CST-1': {
        id: 'CST-1',
        originalAmount: 375,
        settledAmount: 0,
        remainingAmount: 375,
        status: 'active',
        settlements: [],
      },
    },
  };

  // pay_later: 450 expenses on 375 custody -> closes custody to 0, books 75 due to employee
  const resLater = applyCustodyMutationPure(
    existingLedger,
    existingLedger.activeCustodies['CST-1'],
    {
      workerId: 'W-1',
      targetCustodyId: 'CST-1',
      type: 'settlement_expense',
      amount: 450,
      reimbursementMode: 'pay_later',
      description: 'Extra urgent parts',
      items: [{ description: 'Parts', amount: 450 }],
    },
    '2026-12-25T10:00:00.000Z'
  );
  assert.equal(resLater.ledger.currentCustodyBalance, 0);
  assert.equal(resLater.ledger.currentReimbursementDueBalance, 75);
  assert.equal(resLater.ssotUpdate.data.status, 'settled');
  assert.equal(resLater.ssotUpdate.data.remainingAmount, 0);
  assert.equal(resLater.ssotUpdate.data.reimbursementDueAmount, 75);
  assert.equal(resLater.ssotUpdate.data.settlements[0].custodyApplied, 375);
  assert.equal(resLater.ssotUpdate.data.settlements[0].overSpentAmount, 75);

  // pay_now: 450 expenses on 375 custody -> closes custody to 0, due stays 0, paid = 75
  const resNow = applyCustodyMutationPure(
    existingLedger,
    existingLedger.activeCustodies['CST-1'],
    {
      workerId: 'W-1',
      targetCustodyId: 'CST-1',
      type: 'settlement_expense',
      amount: 450,
      reimbursementMode: 'pay_now',
      reimbursementSourceId: 'SAFE-01',
      description: 'Extra urgent parts paid now',
      items: [{ description: 'Parts', amount: 450 }],
    },
    '2026-12-25T10:00:00.000Z'
  );
  assert.equal(resNow.ledger.currentCustodyBalance, 0);
  assert.equal(resNow.ledger.currentReimbursementDueBalance, 0);
  assert.equal(resNow.ssotUpdate.data.reimbursementPaidAmount, 75);
  assert.equal(resNow.ssotUpdate.data.reimbursementStatus, 'paid');
});

test('Settle Custody modal removes Category & Cost Center; GlRoutingHub manages Cost Center', () => {
  const custodies = fs.readFileSync('src/components/CustodiesAdvancesMaster.jsx', 'utf8');
  const glHub = fs.readFileSync('src/components/finance/GlRoutingHub.jsx', 'utf8');
  const glEngine = fs.readFileSync('functions/finance/glRoutingEngine.js', 'utf8');
  assert.ok(!custodies.includes('CUSTODY_EXPENSE_CATEGORIES.map'));
  assert.ok(!custodies.includes('COST_CENTERS_LIST.map'));
  assert.ok(glHub.includes('costCenterOptions'));
  assert.ok(glHub.includes('costCenterId: targetCostCenterId'));
  assert.ok(glEngine.includes('notes_transit'));
  assert.ok(!glEngine.includes('? "cleared" : "transit"'));
});

test('gl_routing is registered in LandingPage, TopNavbar, App and supports inline edit, audit trail & red negatives', () => {
  const landing = fs.readFileSync('src/components/LandingPage.jsx', 'utf8');
  const navbar = fs.readFileSync('src/components/TopNavbar.jsx', 'utf8');
  const app = fs.readFileSync('src/App.jsx', 'utf8');
  const glHub = fs.readFileSync('src/components/finance/GlRoutingHub.jsx', 'utf8');
  const glEngine = fs.readFileSync('functions/finance/glRoutingEngine.js', 'utf8');

  assert.ok(landing.includes("id: 'gl_routing'"));
  assert.ok(navbar.includes("id: 'gl_routing'"));
  assert.ok(app.includes("activeTab === 'gl_routing'"));
  assert.ok(glEngine.includes('glRoutingHistory'));
  assert.ok(glHub.includes('glRoutingHistory'));
  assert.ok(glHub.includes('handleInlineSave'));
  assert.ok(glHub.includes('text-rose-600'));
  assert.ok(glHub.includes('isUnlinkedLegacyBankTx'));
  const cf = fs.readFileSync('src/utils/cashFlowHelpers.js', 'utf8');
  assert.ok(cf.includes('glHandledByBankTx === true'));
  assert.ok(cf.includes('glHandledByCustodyJe === true'));
  assert.ok(glEngine.includes('s?.settlementId || s?.id || s?.voucherId'));
  const custodies = fs.readFileSync('src/components/CustodiesAdvancesMaster.jsx', 'utf8');
  assert.ok(custodies.includes('surplusCashDue > 0.005 && numCustodyCashAmount > surplusCashDue + 0.005'));
});
