import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_FLOOR_COLLECTIONS,
  DELETABLE_FLOOR_COLLECTIONS,
  validateFloorOps,
} from '../functions/inventory/productionFloorEngine.js';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('validateFloorOps enforces allowlist, delete safety, and 400-op cap', () => {
  const valid = validateFloorOps([
    { op: 'set', col: 'work_orders', id: 'WO-1', data: { status: 'in_progress' } },
    { op: 'update', col: 'stock_transfers', id: 'TRN-1', data: { status: 'completed' } },
    { op: 'add', col: 'staged_floor_materials', data: { qty: 10 } },
    { op: 'delete', col: 'staged_floor_pallets', id: 'PAL-1' },
    { op: 'delete', col: 'production_shifts', id: 'SHIFT-1' },
  ]);
  assert.equal(valid.length, 5);

  // Disallowed collections
  assert.throws(() => validateFloorOps([{ op: 'set', col: 'users', id: 'u1', data: {} }]));
  assert.throws(() => validateFloorOps([{ op: 'update', col: 'cash_safes', id: 's1', data: {} }]));

  // Forbidden hard deletes on authoritative collections
  for (const col of ['work_orders', 'production_work_orders', 'stock_transfers', 'floor_liquid_vessels', 'faulty_fg_returns']) {
    assert.equal(DELETABLE_FLOOR_COLLECTIONS.has(col), false);
    assert.throws(() => validateFloorOps([{ op: 'delete', col, id: 'DOC-1' }]));
  }

  // Empty & >400 ops
  assert.throws(() => validateFloorOps([]));
  assert.throws(() =>
    validateFloorOps(
      Array.from({ length: 401 }, (_, i) => ({ op: 'update', col: 'work_orders', id: `WO-${i}`, data: {} }))
    )
  );
});

test('Zero direct client writes remain for all 10 production floor collections', () => {
  const cols = [...ALLOWED_FLOOR_COLLECTIONS].join('|');
  const writeRe = new RegExp(
    `(?:setDoc|addDoc|updateDoc|deleteDoc|batch\\.set|batch\\.update|batch\\.delete)\\s*\\(\\s*(?:doc|collection)\\s*\\(\\s*db\\s*,\\s*["'\`](${cols})["'\`]`,
    'g'
  );
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(writeRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);
});

test('firestore.rules locks all 10 production floor collections to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ALLOWED_FLOOR_COLLECTIONS) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
});
