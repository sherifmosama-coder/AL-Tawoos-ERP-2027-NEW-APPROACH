import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateOrderBatchOps } from '../functions/sales/salesOrdersEngine.js';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('validateOrderBatchOps validates non-empty ops, IDs, and 400-op cap', () => {
  const ok = validateOrderBatchOps({
    orderDeletes: ['SO-OLD-1'],
    orderSets: [{ id: 'SO-1', data: { serial: '1' } }],
    orderUpdates: [{ id: 'SO-2', patch: { fulfillmentStatus: 'shipped' } }],
    dispatchUpdates: [{ id: 'TD-1', patch: { hasShippedOut: true } }],
  });
  assert.equal(ok.opCount, 4);

  assert.throws(() => validateOrderBatchOps({}));
  assert.throws(() => validateOrderBatchOps({ orderDeletes: [''] }));
  assert.throws(() => validateOrderBatchOps({ orderUpdates: [{ id: '', patch: {} }] }));
  assert.throws(() =>
    validateOrderBatchOps({
      orderUpdates: Array.from({ length: 401 }, (_, i) => ({ id: `SO-${i}`, patch: {} })),
    })
  );
});

test('Zero direct client writes remain for sales_orders or truck_dispatches', () => {
  const directRe =
    /(?:setDoc|addDoc|updateDoc|deleteDoc|batch\.set|batch\.update|batch\.delete)\s*\(\s*(?:doc|collection)\s*\(\s*db\s*,\s*["'`](sales_orders|truck_dispatches)["'`]/g;
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(directRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);

  // Ensure SalesOrderEditorModal, SalesOrdersMaster, SalesLoadingPlanMaster no longer call setDoc/update on orderRef/dispRef
  for (const f of [
    'src/components/salesOrders/SalesOrderEditorModal.jsx',
    'src/components/SalesOrdersMaster.jsx',
    'src/components/SalesLoadingPlanMaster.jsx',
  ]) {
    const txt = fs.readFileSync(f, 'utf8');
    assert.equal(
      /(?:setDoc|batch\.update|batch\.set)\s*\(\s*(?:orderRef|dispRef)/.test(txt),
      false,
      `${f} must not write orderRef/dispRef client-side`
    );
  }
});

test('firestore.rules locks sales_orders and truck_dispatches to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ['sales_orders', 'truck_dispatches']) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
});
