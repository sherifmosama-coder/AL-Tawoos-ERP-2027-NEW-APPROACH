import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeDenominationsMap,
  computeSafeDenominationTotal,
  classifyBankNature,
  computeBankOpeningBreakdown,
  summarizeSafesRecords,
  summarizeBanksRecords,
  summarizeChequesRecords,
  buildTreasuryOpeningJeLines,
  OPENING_SUSPENSE_CODE,
} from '../src/utils/openingBalancesTreasuryHelpers.js';
import { OPENING_BALANCE_TABS } from '../src/utils/openingBalancesSchema.js';

test('safes tab disables multiplier calculator per user preference', () => {
  const safesTab = OPENING_BALANCE_TABS.find((t) => t.id === 'safes');
  assert.ok(safesTab);
  assert.equal(safesTab.supportsMultiplier, false);
});

test('computeSafeDenominationTotal sums all 8 EGP denominations including 0.5', () => {
  const denoms = sanitizeDenominationsMap({
    200: 10,
    100: 5,
    50: 2,
    20: 3,
    10: 4,
    5: 6,
    1: 7,
    0.5: 3,
  });
  // 2000 + 500 + 100 + 60 + 40 + 30 + 7 + 1.5 = 2738.5
  assert.equal(computeSafeDenominationTotal(denoms), 2738.5);
});

test('computeBankOpeningBreakdown handles current (EGP & FX), fund, overdraft, and ST/LT loan split', () => {
  // Current EGP
  const curEgp = computeBankOpeningBreakdown(
    { id: 'b1', accountType: 'current', currency: 'EGP' },
    { openingBalance: 125000.5 }
  );
  assert.equal(curEgp.nature, 'bank');
  assert.equal(curEgp.debitEgp, 125000.5);
  assert.equal(curEgp.creditEgp, 0);

  // Current USD
  const curUsd = computeBankOpeningBreakdown(
    { id: 'b2', accountType: 'current', currency: 'USD' },
    { openingBalance: 1000, fxRate: 50 }
  );
  assert.equal(curUsd.totalEgp, 50000);
  assert.equal(curUsd.debitEgp, 50000);

  // Investment fund (units * NAV)
  const fund = computeBankOpeningBreakdown(
    { id: 'f1', accountType: 'investment_fund', currency: 'EGP' },
    { openingUnits: 250, openingNav: 120.4 }
  );
  assert.equal(classifyBankNature({ accountType: 'investment_fund' }), 'investment_fund');
  assert.equal(fund.debitEgp, 30100);

  // Overdraft entered as positive liability amount
  const od = computeBankOpeningBreakdown(
    { id: 'od1', accountType: 'overdraft', currency: 'EGP' },
    { openingBalance: 45000 }
  );
  assert.equal(od.creditEgp, 45000);
  assert.equal(od.rawAmount, -45000);

  // Loan split ST <= 12m & LT > 12m
  const loan = computeBankOpeningBreakdown(
    { id: 'l1', accountType: 'loan', currency: 'EGP' },
    { shortTermLoanEgp: 100000, longTermLoanEgp: 250000 }
  );
  assert.equal(loan.shortTermLoanEgp, 100000);
  assert.equal(loan.longTermLoanEgp, 250000);
  assert.equal(loan.creditEgp, 350000);
});

test('summarize helpers compute expected totals & completed counts', () => {
  const safesSum = summarizeSafesRecords(
    [{ id: 's1' }, { id: 's2' }],
    { s1: { denominations: { 200: 5 } } }
  );
  assert.equal(safesSum.totalItems, 2);
  assert.equal(safesSum.completedItems, 1);
  assert.equal(safesSum.totalDebitEgp, 1000);
  assert.equal(safesSum.netSuspenseDeltaEgp, 1000);

  const banksSum = summarizeBanksRecords(
    [
      { id: 'b1', accountType: 'current', currency: 'EGP' },
      { id: 'l1', accountType: 'loan', currency: 'EGP' },
    ],
    {
      b1: { openingBalance: 80000 },
      l1: { shortTermLoanEgp: 20000, longTermLoanEgp: 30000 },
    }
  );
  assert.equal(banksSum.totalDebitEgp, 80000);
  assert.equal(banksSum.totalCreditEgp, 50000);
  assert.equal(banksSum.netSuspenseDeltaEgp, 30000);

  const chqSum = summarizeChequesRecords([
    { direction: 'in', chequeSerial: '101', bankAccountId: 'b1', chequeDueDate: '2026-02-01', amount: 15000 },
    { direction: 'out', chequeSerial: '202', bankAccountId: 'b1', chequeDueDate: '2026-02-15', amount: 9000 },
  ]);
  assert.equal(chqSum.completedItems, 2);
  assert.equal(chqSum.clientTotal, 15000);
  assert.equal(chqSum.supplierTotal, 9000);
  assert.equal(chqSum.netSuspenseDeltaEgp, 6000);
});

test('buildTreasuryOpeningJeLines always balances DR === CR against Suspense 20105', () => {
  // Safes
  const safesJe = buildTreasuryOpeningJeLines({
    tabId: 'safes',
    safes: [{ id: 's1', nameAr: 'الخزنة الرئيسية' }],
    records: [{ entityId: 's1', denominations: { 200: 10 } }],
  });
  assert.equal(safesJe.totalDebit, safesJe.totalCredit);
  assert.equal(safesJe.totalDebit, 2000);
  assert.ok(safesJe.lines.some((l) => l.accountCode === '1020101' && l.subledgerId === 's1'));
  assert.ok(safesJe.lines.some((l) => l.accountCode === OPENING_SUSPENSE_CODE && l.credit === 2000));

  // Banks (current + fund + overdraft + ST/LT loan)
  const banksJe = buildTreasuryOpeningJeLines({
    tabId: 'banks',
    banks: [
      { id: 'b1', accountType: 'current', currency: 'EGP', bankNameAr: 'QNB' },
      { id: 'f1', accountType: 'investment_fund', currency: 'EGP', bankNameAr: 'Fund A' },
      { id: 'od1', accountType: 'overdraft', currency: 'EGP', bankNameAr: 'OD 1' },
      { id: 'l1', accountType: 'loan', currency: 'EGP', bankNameAr: 'Loan 1' },
    ],
    records: [
      { entityId: 'b1', openingBalance: 100000 },
      { entityId: 'f1', openingUnits: 100, openingNav: 250 },
      { entityId: 'od1', openingBalance: 15000 },
      { entityId: 'l1', shortTermLoanEgp: 20000, longTermLoanEgp: 30000 },
    ],
  });
  assert.equal(banksJe.totalDebit, banksJe.totalCredit);
  assert.equal(banksJe.suspenseDelta, 60000);
  assert.ok(banksJe.lines.some((l) => l.accountCode === '1020103' && l.debit === 100000));
  assert.ok(banksJe.lines.some((l) => l.accountCode === '1020104' && l.debit === 25000));
  assert.ok(banksJe.lines.some((l) => l.accountCode === '2020401' && l.credit === 15000));
  assert.ok(banksJe.lines.some((l) => l.accountCode === '2020402' && l.credit === 20000));
  assert.ok(banksJe.lines.some((l) => l.accountCode === '20301' && l.credit === 30000));
  assert.ok(banksJe.lines.some((l) => l.accountCode === OPENING_SUSPENSE_CODE && l.credit === 60000));

  // Cheques
  const chqJe = buildTreasuryOpeningJeLines({
    tabId: 'cheques',
    records: [
      { direction: 'in', chequeSerial: '101', partnerId: 'c1', partnerName: 'Client A', amount: 12000 },
      { direction: 'out', chequeSerial: '202', partnerId: 'sp1', partnerName: 'Supplier B', amount: 18000 },
    ],
  });
  assert.equal(chqJe.totalDebit, chqJe.totalCredit);
  assert.equal(chqJe.suspenseDelta, -6000);
  assert.ok(chqJe.lines.some((l) => l.accountCode === '1020302' && l.subledgerId === 'c1'));
  assert.ok(chqJe.lines.some((l) => l.accountCode === '2020103' && l.subledgerId === 'sp1'));
  assert.ok(chqJe.lines.some((l) => l.accountCode === OPENING_SUSPENSE_CODE && l.debit === 6000));
});
