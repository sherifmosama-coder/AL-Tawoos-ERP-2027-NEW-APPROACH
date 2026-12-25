import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SUSPENSE_GL_CODE,
  AUTO_ROUTED_CASH_TYPES,
  isEligibleCustodyBankAccount,
  resolveEffectiveAccountingDate,
  hasPeriodOverride,
  isTransactionUnclassified,
  buildCustodySettleQrUrl,
} from '../src/utils/glRoutingHelpers.js';
import { PRECONFIGURED_COA } from '../src/utils/preconfiguredChartOfAccounts.js';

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
  assert.ok(fsComp.includes('tx.glHandledByBankTx === true'));
  assert.ok(cf.includes('je.physicalDate || je.entryDate'));
});
