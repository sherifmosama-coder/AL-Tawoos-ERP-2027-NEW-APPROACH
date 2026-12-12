import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAccountWaterfall,
  computeTreasuryForecastAndAlerts,
} from '../src/utils/bankWaterfallEngine.js';

const SAMPLE_ACC = {
  id: 'BANK-01',
  bankGroup: 'QNB',
  bankNameAr: 'بنك QNB جاري',
  bankNameEn: 'QNB Current',
  accountType: 'current',
  currency: 'EGP',
  openingBalance: 1000,
  openingBalanceDate: '2026-01-01',
  currentBalance: 1300,
  isMainAccount: true,
};

const SAMPLE_TXS = [
  {
    id: 'TX-1',
    bankAccountId: 'BANK-01',
    status: 'done',
    postingDate: '2026-11-15',
    valueDate: '2026-11-15',
    debit: 500,
    credit: 0,
    description: 'Done receipt',
  },
  {
    id: 'TX-2',
    bankAccountId: 'BANK-01',
    status: 'done',
    postingDate: '2026-12-05',
    valueDate: '2026-12-05',
    debit: 0,
    credit: 200,
    description: 'Done expense',
  },
  {
    id: 'TX-3',
    bankAccountId: 'BANK-01',
    status: 'not_yet',
    postingDate: '2026-12-10',
    expectedValueDate: '2026-12-18',
    debit: 0,
    credit: 1000,
    description: 'Cheque out 1',
  },
  {
    id: 'TX-4',
    bankAccountId: 'BANK-01',
    status: 'expected',
    postingDate: '2026-12-11',
    expectedValueDate: '2026-12-22',
    debit: 0,
    credit: 500,
    description: 'Expected outflow triggers shortfall',
  },
];

test('buildAccountWaterfall DONE computes opening balance on fromDate - 1 and running balance', () => {
  const wf = buildAccountWaterfall({
    account: SAMPLE_ACC,
    transactions: SAMPLE_TXS,
    viewType: 'DONE',
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
    todayStr: '2026-12-12',
  });
  assert.equal(wf.anchorBalance, 1500);
  assert.equal(wf.rows.length, 1);
  assert.equal(wf.rows[0].doneBalance, 1300);
  assert.equal(wf.closingDoneBalance, 1300);
});

test('buildAccountWaterfall UPCOMING tracks Not Yet and cumulative Expected and flags shortfalls', () => {
  const wf = buildAccountWaterfall({
    account: SAMPLE_ACC,
    transactions: SAMPLE_TXS,
    viewType: 'UPCOMING',
    toDate: '2027-03-01',
    todayStr: '2026-12-12',
  });
  assert.equal(wf.anchorBalance, 1300);
  assert.equal(wf.rows.length, 2);
  assert.equal(wf.rows[0].notYetBalance, 300);
  assert.equal(wf.rows[0].expectedBalance, 300);
  assert.equal(wf.rows[0].isShortfall, false);

  assert.equal(wf.rows[1].notYetBalance, 300);
  assert.equal(wf.rows[1].expectedBalance, -200);
  assert.equal(wf.rows[1].isShortfall, true);
  assert.equal(wf.rows[1].deficitAmount, 200);
  assert.equal(wf.shortfallCount, 1);
});

test('buildAccountWaterfall ALL displays all 3 tracks chronologically', () => {
  const wf = buildAccountWaterfall({
    account: SAMPLE_ACC,
    transactions: SAMPLE_TXS,
    viewType: 'ALL',
    todayStr: '2026-12-12',
  });
  assert.equal(wf.anchorBalance, 1000);
  assert.equal(wf.rows.length, 4);
  assert.equal(wf.closingDoneBalance, 1300);
  assert.equal(wf.closingNotYetBalance, 300);
  assert.equal(wf.closingExpectedBalance, -200);
});

test('computeTreasuryForecastAndAlerts respects overdraft headroom and separates FX currencies', () => {
  const odAcc = {
    id: 'OD-1',
    bankGroup: 'NBE',
    bankNameEn: 'NBE Overdraft',
    accountType: 'overdraft',
    currency: 'EGP',
    currentBalance: -100000,
    creditLimit: 500000,
  };
  const usdAcc = {
    id: 'USD-1',
    bankGroup: 'CIB',
    bankNameEn: 'CIB USD',
    accountType: 'current',
    currency: 'USD',
    currentBalance: 25000,
  };
  const odTxs = [
    ...SAMPLE_TXS,
    {
      id: 'TX-OD-1',
      bankAccountId: 'OD-1',
      status: 'expected',
      expectedValueDate: '2026-12-20',
      debit: 0,
      credit: 50000,
      description: 'Monthly OD interest',
    },
  ];
  const res = computeTreasuryForecastAndAlerts({
    accounts: [SAMPLE_ACC, odAcc, usdAcc],
    transactions: odTxs,
    todayStr: '2026-12-12',
  });
  assert.equal(res.egpSummary.clearedOperating, 1300);
  assert.equal(res.egpSummary.overdraftHeadroom, 400000);
  assert.equal(res.fxSummaries.length, 1);
  assert.equal(res.fxSummaries[0].currency, 'USD');
  assert.equal(res.fxSummaries[0].clearedOperating, 25000);
  // Only BANK-01 is in shortfall; OD-1 stays within its 500k credit limit
  assert.equal(res.alerts.length, 1);
  assert.equal(res.alerts[0].accountId, 'BANK-01');
  assert.equal(res.alerts[0].severity, 'warning_30d');
});
