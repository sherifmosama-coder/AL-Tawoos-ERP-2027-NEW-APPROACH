import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBankShortfallAlerts,
  computeDuesAlerts,
  computeStockApproachingMinAlerts,
  normalizeSmartWatcherParams,
} from '../src/utils/smartWatchersCore.js';

test('computeBankShortfallAlerts detects shortfalls chronologically with and without overdraft headroom', () => {
  const accounts = [
    { id: 'b1', name: 'QNB EGP', currency: 'EGP', currentBalance: 50000, overdraftLimit: 0, accountType: 'current' },
    { id: 'b2', name: 'CIB OD', currency: 'EGP', currentBalance: 10000, overdraftLimit: 30000, drawnAmount: 0, accountType: 'overdraft' },
    { id: 'b3', name: 'USD Acc', currency: 'USD', currentBalance: 5000, accountType: 'current' },
  ];
  const transactions = [
    // Inflow before cheque helps cover first outflow
    { id: 't1', bankAccountId: 'b1', type: 'cheque_in', status: 'not_yet', amount: 20000, chequeDueDate: '2026-12-28' },
    // Outflow pushes b1 to -10,000 shortfall
    { id: 't2', bankAccountId: 'b1', type: 'cheque_out', status: 'not_yet', amount: 80000, chequeNumber: 'CHQ-900', chequeDueDate: '2026-12-30' },
    // Outside 7-day window — ignored
    { id: 't3', bankAccountId: 'b1', type: 'cheque_out', status: 'not_yet', amount: 90000, chequeDueDate: '2027-01-20' },
    // Cleared tx — ignored
    { id: 't4', bankAccountId: 'b1', type: 'cheque_out', status: 'done', amount: 999999, chequeDueDate: '2026-12-27' },
    // OD account: 35,000 outflow covered by 10k + 30k OD headroom = 40k
    { id: 't5', bankAccountId: 'b2', type: 'loan_installment', status: 'expected', amount: 35000, expectedValueDate: '2026-12-29' },
  ];

  const withOd = computeBankShortfallAlerts({
    accounts,
    transactions,
    lookaheadDays: 7,
    includeOverdraftHeadroom: true,
    todayStr: '2026-12-26',
  });
  assert.equal(withOd.length, 1);
  assert.equal(withOd[0].bankAccountId, 'b1');
  assert.equal(withOd[0].chequeNumber, 'CHQ-900');
  assert.equal(withOd[0].shortfallAmount, 10000);

  const withoutOd = computeBankShortfallAlerts({
    accounts,
    transactions,
    lookaheadDays: 7,
    includeOverdraftHeadroom: false,
    todayStr: '2026-12-26',
  });
  assert.equal(withoutOd.length, 2);
  const b2Hit = withoutOd.find((h) => h.bankAccountId === 'b2');
  assert.equal(b2Hit.shortfallAmount, 25000);
});

test('computeDuesAlerts separates due_soon vs overdue and ignores settled/tiny balances', () => {
  const items = [
    { id: 'g1', docNumber: 'GRN-1', partnerName: 'Sup A', dueDate: '2026-12-29', remainingAmount: 15000, status: 'open' }, // +3d
    { id: 'g2', docNumber: 'GRN-2', partnerName: 'Sup B', dueDate: '2027-01-10', remainingAmount: 20000, status: 'open' }, // +15d
    { id: 'g3', docNumber: 'GRN-3', partnerName: 'Sup C', dueDate: '2026-12-22', remainingAmount: 9000, status: 'partial' }, // -4d
    { id: 'g4', docNumber: 'GRN-4', partnerName: 'Sup D', dueDate: '2026-12-28', remainingAmount: 0.001, status: 'open' }, // tiny
    { id: 'g5', docNumber: 'GRN-5', partnerName: 'Sup E', dueDate: '2026-12-20', remainingAmount: 5000, status: 'settled' }, // closed
  ];

  const dueSoon = computeDuesAlerts({ items, mode: 'due_soon', daysThreshold: 5, todayStr: '2026-12-26' });
  assert.equal(dueSoon.length, 1);
  assert.equal(dueSoon[0].docNumber, 'GRN-1');
  assert.equal(dueSoon[0].daysUntilDue, 3);

  const overdue = computeDuesAlerts({ items, mode: 'overdue', daysThreshold: 1, todayStr: '2026-12-26' });
  assert.equal(overdue.length, 1);
  assert.equal(overdue[0].docNumber, 'GRN-3');
  assert.equal(overdue[0].daysOverdue, 4);
});

test('computeStockApproachingMinAlerts evaluates raw & FG items with buffer % and sorts by severity', () => {
  const rawItems = [
    { id: 'r1', code: 'RM-1', nameEn: 'Resin', onHand: 0, lowStockThresholds: { reorder: 100 } }, // out_of_stock
    { id: 'r2', code: 'RM-2', nameEn: 'Pigment', onHand: 110, lowStockThresholds: { reorder: 100 } }, // approaching (+15% = 115)
    { id: 'r3', code: 'RM-3', nameEn: 'Solvent', onHand: 200, lowStockThresholds: { watch: 250, reorder: 100 } }, // watch
    { id: 'r4', code: 'RM-4', nameEn: 'Safe', onHand: 500, lowStockThresholds: { reorder: 100 } }, // healthy
  ];
  const fgItems = [
    { id: 'f1', sku: 'FG-1', nameEn: 'Paint 1L', onHand: 40, reorderLevel: 50 }, // reorder
    { id: 'f2', sku: 'FG-2', nameEn: 'Paint 4L', onHand: 56, reorderLevel: 50 }, // approaching (+15% = 57.5)
  ];

  const all = computeStockApproachingMinAlerts({
    rawItems,
    fgItems,
    scope: 'all',
    approachBufferPct: 15,
    includeWatchLevel: true,
  });
  assert.equal(all.length, 5);
  assert.equal(all[0].itemCode, 'RM-1');
  assert.equal(all[0].severity, 'out_of_stock');
  assert.equal(all[1].itemCode, 'FG-1');
  assert.equal(all[1].severity, 'reorder');
  assert.equal(all[4].itemCode, 'RM-3');
  assert.equal(all[4].severity, 'watch');

  const fgOnly = computeStockApproachingMinAlerts({ rawItems, fgItems, scope: 'fg', approachBufferPct: 15 });
  assert.equal(fgOnly.length, 2);
});

test('normalizeSmartWatcherParams clamps invalid values safely', () => {
  const p = normalizeSmartWatcherParams('stock_approaching_minimum', {
    scope: 'invalid',
    approachBufferPct: 500,
    scheduleHour: -5,
  });
  assert.equal(p.scope, 'all');
  assert.equal(p.approachBufferPct, 200);
  assert.equal(p.scheduleHour, 0);
});
