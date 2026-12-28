import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyCustodyMutationPure,
  replaySafeLedgerPure,
} from '../functions/finance/custodyLedgerEngine.js';

const NOW = '2026-12-24T00:00:00.000Z';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('applyCustodyMutationPure handles custody_issue & partial/full settlement', () => {
  const issued = applyCustodyMutationPure(
    null,
    null,
    {
      workerId: 'EMP-001',
      workerName: 'Ahmed',
      voucherId: 'CST-001',
      type: 'custody_issue',
      amount: 1000,
      safeId: 'SAFE-1',
      description: 'Field expenses',
    },
    NOW
  );
  assert.equal(issued.ledger.currentCustodyBalance, 1000);
  assert.equal(issued.ssotUpdate.id, 'CST-001');
  assert.equal(issued.ssotUpdate.data.status, 'active');

  const partial = applyCustodyMutationPure(
    issued.ledger,
    issued.ssotUpdate.data,
    {
      workerId: 'EMP-001',
      workerName: 'Ahmed',
      ssotId: 'SET-001',
      targetCustodyId: 'CST-001',
      type: 'settlement_expense',
      amount: 400,
      items: [{ desc: 'Fuel', amount: 400 }],
    },
    NOW
  );
  assert.equal(partial.ledger.currentCustodyBalance, 600);
  assert.equal(partial.ssotUpdate.data.status, 'partially_settled');
  assert.equal(partial.ssotUpdate.data.remainingAmount, 600);

  const full = applyCustodyMutationPure(
    partial.ledger,
    partial.ssotUpdate.data,
    {
      workerId: 'EMP-001',
      workerName: 'Ahmed',
      ssotId: 'SET-002',
      targetCustodyId: 'CST-001',
      type: 'custody_settle',
      amount: 600,
    },
    NOW
  );
  assert.equal(full.ledger.currentCustodyBalance, 0);
  assert.equal(full.ssotUpdate.data.status, 'settled');
  assert.equal(full.ssotUpdate.data.settlements.length, 2);
});

test('applyCustodyMutationPure handles salary_advance, payroll deduction & installment plan', () => {
  const issued = applyCustodyMutationPure(
    null,
    null,
    {
      workerId: 'EMP-002',
      workerName: 'Mona',
      voucherId: 'ADV-001',
      type: 'salary_advance',
      amount: 3000,
    },
    NOW
  );
  assert.equal(issued.ledger.currentAdvanceBalance, 3000);
  assert.equal(issued.ssotUpdate.data.status, 'active');

  const deducted = applyCustodyMutationPure(
    issued.ledger,
    issued.ssotUpdate.data,
    {
      workerId: 'EMP-002',
      workerName: 'Mona',
      ssotId: 'DED-001',
      targetAdvanceId: 'ADV-001',
      type: 'salary_deduction_month',
      amount: 1000,
      payrollMonth: '2026-12',
    },
    NOW
  );
  assert.equal(deducted.ledger.currentAdvanceBalance, 2000);
  assert.equal(deducted.ssotUpdate.data.settlementMethod, 'payroll_deduction');
  assert.equal(deducted.ssotUpdate.data.payrollMonth, '2026-12');

  const planned = applyCustodyMutationPure(
    deducted.ledger,
    deducted.ssotUpdate.data,
    {
      workerId: 'EMP-002',
      workerName: 'Mona',
      ssotId: 'PLAN-001',
      targetAdvanceId: 'ADV-001',
      type: 'advance_installments_plan',
      amount: 2000,
      installments: [
        { month: '2027-01', amount: 1000 },
        { month: '2027-02', amount: 1000 },
      ],
    },
    NOW
  );
  // Attaching an installment plan does NOT reduce remaining balance or prematurely settle the advance
  assert.equal(planned.ledger.currentAdvanceBalance, 2000);
  assert.equal(planned.ssotUpdate.data.remainingAmount, 2000);
  assert.equal(planned.ssotUpdate.data.status, 'partially_settled');
  assert.equal(planned.ssotUpdate.data.settlementMethod, 'installments');
  assert.equal(planned.ssotUpdate.data.installments.length, 2);
  assert.equal(planned.ssotUpdate.data.installments[0].status, 'scheduled');
  assert.equal(planned.ssotUpdate.data.installments[0].monthKey, '2027-01');
  assert.equal(planned.ssotUpdate.data.installments[0].plannedAmount, 1000);
});

test('applyCustodyMutationPure rejects invalid type, missing workerId, or non-positive amount', () => {
  assert.throws(() =>
    applyCustodyMutationPure(null, null, { workerId: '', type: 'custody_issue', amount: 100 }, NOW)
  );
  assert.throws(() =>
    applyCustodyMutationPure(null, null, { workerId: 'EMP-1', type: 'unknown', amount: 100 }, NOW)
  );
  assert.throws(() =>
    applyCustodyMutationPure(null, null, { workerId: 'EMP-1', type: 'custody_issue', amount: 0 }, NOW)
  );
});

test('replaySafeLedgerPure computes EGP balance, denominations & drifted balanceAfter patches', () => {
  const safe = {
    openingBalance: 1000,
    openingDenominations: { '200': 5 },
  };
  const txs = [
    {
      id: 'TX-1',
      type: 'income',
      direction: 'in',
      status: 'posted',
      amount: 400,
      denominations: { '200': 2 },
      balanceAfter: 999, // drifted
      createdAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'TX-2',
      type: 'expense',
      direction: 'out',
      status: 'posted',
      amount: 200,
      denominations: { '200': 1 },
      balanceAfter: 1200, // exact
      createdAt: '2026-12-01T11:00:00Z',
    },
    {
      id: 'TX-3',
      type: 'expense',
      direction: 'out',
      status: 'draft', // must be ignored
      amount: 500,
      createdAt: '2026-12-01T12:00:00Z',
    },
  ];
  const res = replaySafeLedgerPure(safe, txs, 'SAFE-1');
  assert.equal(res.balance, 1200);
  assert.equal(res.denominations['200'], 6);
  assert.equal(res.txPatches.length, 1);
  assert.equal(res.txPatches[0].id, 'TX-1');
  assert.equal(res.txPatches[0].patch.balanceAfter, 1400);
});

test('Zero direct client writes remain for Phase 1A locked collections & CashSafesMaster auto-repair removed', () => {
  const writeRe =
    /(?:setDoc|addDoc|updateDoc|deleteDoc|batch\.set|batch\.update|batch\.delete)\s*\(\s*(?:doc|collection)\s*\(\s*db\s*,\s*["'`](custody_ledger|custodies_and_advances|wht_notes)["'`]/g;
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(writeRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);

  const cashSafesSrc = fs.readFileSync('src/components/CashSafesMaster.jsx', 'utf8');
  assert.equal(
    /updateDoc\s*\(\s*doc\s*\(\s*db\s*,\s*['"]cash_(?:transactions|safes)['"]/.test(cashSafesSrc),
    false,
    'CashSafesMaster.jsx must not auto-repair cash_transactions or cash_safes client-side'
  );
});

test('firestore.rules locks custody_ledger, custodies_and_advances, and wht_notes to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ['custody_ledger', 'custodies_and_advances', 'wht_notes']) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
});
