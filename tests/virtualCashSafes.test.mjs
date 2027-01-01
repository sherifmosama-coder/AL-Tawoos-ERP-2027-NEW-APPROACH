import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SAFE_TYPES,
  EWALLET_PROVIDERS,
  PROVIDER_FEE_PLACEHOLDERS,
  PROVIDER_LIMIT_PLACEHOLDERS,
  isVirtualSafe,
  getSafeTypeLabel,
  getWalletProviderLabel,
  createEmptyVirtualFeeRule,
  createEmptyVirtualFeeRules,
  createEmptyTransactionLimits,
  computeVirtualSafeFee,
  computeVirtualSafeLimitUsage,
  evaluateLimitWarnings,
} from '../src/utils/virtualSafeHelpers.js';

import { isVirtualSafeDoc, resolveVirtualSafeFeeGl } from '../functions/finance/cashSafesEngine.js';
import { computeUnifiedCashFlow } from '../src/utils/cashFlowHelpers.js';

test('isVirtualSafe and isVirtualSafeDoc correctly classify physical, e_wallet, instapay, and legacy safes', () => {
  assert.equal(isVirtualSafe(null), false);
  assert.equal(isVirtualSafe({ id: 'SAFE-01' }), false); // legacy safe without safeType
  assert.equal(isVirtualSafe({ id: 'SAFE-01', safeType: 'physical' }), false);
  assert.equal(isVirtualSafe({ id: 'SAFE-03', safeType: 'e_wallet', walletProvider: 'orange_cash' }), true);
  assert.equal(isVirtualSafe({ id: 'SAFE-04', safeType: 'instapay' }), true);
  assert.equal(isVirtualSafe({ id: 'SAFE-05', isVirtual: true }), true);

  assert.equal(isVirtualSafeDoc({ id: 'SAFE-01' }), false);
  assert.equal(isVirtualSafeDoc({ id: 'SAFE-01', safeType: 'physical' }), false);
  assert.equal(isVirtualSafeDoc({ id: 'SAFE-03', safeType: 'e_wallet' }), true);
  assert.equal(isVirtualSafeDoc({ id: 'SAFE-04', safeType: 'instapay' }), true);
  assert.equal(isVirtualSafeDoc({ id: 'SAFE-05', isVirtual: true }), true);
});

test('labels resolve properly for e-wallets, custom providers, and InstaPay', () => {
  assert.equal(SAFE_TYPES.length, 3);
  assert.ok(EWALLET_PROVIDERS.some((p) => p.id === 'orange_cash'));
  assert.equal(getSafeTypeLabel({ safeType: 'instapay' }, false), 'InstaPay Personal Account');
  assert.equal(getWalletProviderLabel({ safeType: 'e_wallet', walletProvider: 'orange_cash' }, false), 'Orange Cash');
  assert.equal(
    getWalletProviderLabel({ safeType: 'e_wallet', walletProvider: 'other', walletProviderCustomName: 'My Wallet' }, true),
    'My Wallet'
  );
  assert.equal(getWalletProviderLabel({ safeType: 'instapay' }, false), 'InstaPay');
});

test('placeholders exist for providers while empty factory helpers never pre-fill values', () => {
  assert.equal(PROVIDER_FEE_PLACEHOLDERS.instapay.outgoing.percentRate, '0.1');
  assert.equal(PROVIDER_FEE_PLACEHOLDERS.instapay.outgoing.minFee, '0.5');
  assert.equal(PROVIDER_FEE_PLACEHOLDERS.instapay.outgoing.maxFee, '20');
  assert.equal(PROVIDER_FEE_PLACEHOLDERS.e_wallet.withdrawal.percentRate, '1');
  assert.equal(PROVIDER_LIMIT_PLACEHOLDERS.instapay.daily, '120000');
  assert.equal(PROVIDER_LIMIT_PLACEHOLDERS.e_wallet.monthly, '200000');

  const emptyRule = createEmptyVirtualFeeRule();
  assert.deepEqual(emptyRule, {
    feeMode: 'none',
    fixedAmount: '',
    percentRate: '',
    minFee: '',
    maxFee: '',
  });
  const emptyRules = createEmptyVirtualFeeRules();
  assert.equal(emptyRules.outgoing.feeMode, 'none');
  assert.equal(emptyRules.withdrawal.percentRate, '');
  assert.equal(emptyRules.incoming.fixedAmount, '');

  const emptyLimits = createEmptyTransactionLimits();
  assert.deepEqual(emptyLimits, { perTransaction: '', daily: '', monthly: '' });
});

test('computeVirtualSafeFee supports none, fixed, percent (with min/max clamping), and fixed_plus_percent', () => {
  assert.equal(computeVirtualSafeFee(null, 1000), 0);
  assert.equal(computeVirtualSafeFee({ feeMode: 'none', fixedAmount: 5 }, 1000), 0);
  assert.equal(computeVirtualSafeFee({ feeMode: 'fixed', fixedAmount: 1 }, 1000), 1);
  assert.equal(computeVirtualSafeFee({ feeMode: 'fixed', fixedAmount: 2.5 }, 0), 0);

  // InstaPay formula: 0.1%, min 0.5, max 20
  const instapayRule = { feeMode: 'percent', percentRate: 0.1, minFee: 0.5, maxFee: 20 };
  assert.equal(computeVirtualSafeFee(instapayRule, 100), 0.5); // clamped to min
  assert.equal(computeVirtualSafeFee(instapayRule, 10000), 10); // exact
  assert.equal(computeVirtualSafeFee(instapayRule, 50000), 20); // clamped to max

  // Fixed + percent
  assert.equal(
    computeVirtualSafeFee({ feeMode: 'fixed_plus_percent', fixedAmount: 1.5, percentRate: 0.5, maxFee: 15 }, 1000),
    6.5
  );
  assert.equal(
    computeVirtualSafeFee({ feeMode: 'fixed_plus_percent', fixedAmount: 1.5, percentRate: 0.5, maxFee: 15 }, 5000),
    15
  );
});

test('computeVirtualSafeLimitUsage and evaluateLimitWarnings compute soft warnings accurately', () => {
  const txs = [
    { id: 'V1', safeId: 'SAFE-03', direction: 'out', status: 'posted', amount: 10000, date: '2027-01-15' },
    { id: 'V1.2', safeId: 'SAFE-03', direction: 'out', status: 'posted', isFeeChild: true, amount: 10, date: '2027-01-15' }, // excluded
    { id: 'V2', safeId: 'SAFE-03', direction: 'out', status: 'cancelled', amount: 50000, date: '2027-01-15' }, // excluded
    { id: 'V2R', safeId: 'SAFE-03', direction: 'out', status: 'reversed', amount: 25000, date: '2027-01-15' }, // excluded
    { id: 'V3', safeId: 'SAFE-03', direction: 'out', status: 'draft', amount: 20000, date: '2027-01-15' }, // excluded
    { id: 'V4', safeId: 'SAFE-03', direction: 'out', status: 'posted', amount: 30000, date: '2027-01-05' }, // same month, prior day
    { id: 'V5', safeId: 'SAFE-03', direction: 'in', status: 'posted', amount: 90000, date: '2027-01-15' }, // inflow excluded
    { id: 'V6', safeId: 'SAFE-04', direction: 'out', status: 'posted', amount: 15000, date: '2027-01-15' }, // other safe excluded
  ];

  const usage = computeVirtualSafeLimitUsage(txs, 'SAFE-03', '2027-01-15');
  assert.deepEqual(usage, { dailyUsed: 10000, monthlyUsed: 40000 });

  const warnings = evaluateLimitWarnings({
    amount: 55000,
    limits: { perTransaction: 50000, daily: 60000, monthly: 90000 },
    usage,
    isAr: false,
  });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /per-transaction/i);
  assert.match(warnings[1], /daily/i);
  assert.match(warnings[2], /monthly/i);

  // Within limits => zero warnings
  assert.equal(
    evaluateLimitWarnings({
      amount: 1000,
      limits: { perTransaction: 50000, daily: 60000, monthly: 90000 },
      usage,
      isAr: false,
    }).length,
    0
  );
});

test('resolveVirtualSafeFeeGl falls back to 3020301 when accounting_links is empty', () => {
  assert.equal(resolveVirtualSafeFeeGl(null).code, '3020301');
  assert.equal(
    resolveVirtualSafeFeeGl({ bankFeesAccount: { primaryCode: '3020999', nameAr: 'رسوم خاصة' } }).code,
    '3020999'
  );
});

test('computeUnifiedCashFlow skips bank_transfer handled by bank tx and counts .2 fee child row', () => {
  const res = computeUnifiedCashFlow({
    periodCashTxs: [
      {
        id: 'BTF-SAFE-03-20270102-1234',
        type: 'bank_transfer',
        glHandledByBankTx: true,
        resolvedIsOut: true,
        resolvedAmount: 200,
        resolvedLegs: { mainAccountCode: '1020101', isTransfer: false },
      },
      {
        id: 'BTF-SAFE-03-20270102-1234.2',
        type: 'disbursement',
        isFeeChild: true,
        resolvedIsOut: true,
        resolvedAmount: 0.5,
        resolvedLegs: { mainAccountCode: '3020301', isTransfer: false },
      },
    ],
  });
  assert.equal(res.operatingOutflows, 0.5);
  assert.equal(res.operatingItems.length, 1);
  assert.equal(res.operatingItems[0].id, 'BTF-SAFE-03-20270102-1234.2');
});
