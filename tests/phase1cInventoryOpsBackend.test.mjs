import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateStockCountAction } from '../functions/inventory/inventoryOpsEngine.js';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('validateStockCountAction accepts valid actions and rejects invalid payloads', () => {
  assert.deepEqual(
    validateStockCountAction('create', { sessionId: 'SC-001', session: { status: 'pending' } }),
    { action: 'create', sessionId: 'SC-001' }
  );
  assert.deepEqual(
    validateStockCountAction('mark_exported', { sessionId: 'SC-001' }),
    { action: 'mark_exported', sessionId: 'SC-001' }
  );
  assert.deepEqual(
    validateStockCountAction('update_lines', { sessionId: 'SC-001', lines: [] }),
    { action: 'update_lines', sessionId: 'SC-001' }
  );
  assert.deepEqual(
    validateStockCountAction('update_attachments', { sessionId: 'SC-001', attachments: [] }),
    { action: 'update_attachments', sessionId: 'SC-001' }
  );
  assert.throws(() => validateStockCountAction('delete_all', { sessionId: 'SC-001' }));
  assert.throws(() => validateStockCountAction('submit', { sessionId: '' }));
  assert.throws(() => validateStockCountAction('create', { sessionId: 'SC-002' }));
  assert.throws(() => validateStockCountAction('import_lines', { sessionId: 'SC-002', lines: null }));
});

test('Zero direct client writes remain for Phase 1C locked collections', () => {
  const writeRe =
    /(?:setDoc|addDoc|updateDoc|deleteDoc|batch\.set|batch\.update|batch\.delete)\s*\(\s*(?:doc|collection)\s*\(\s*db\s*,\s*["'`](stock_ledger|goods_receipts|stock_counts)["'`]/g;
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(writeRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);

  const faultySrc = fs.readFileSync('src/components/FaultyFGReturnMaster.jsx', 'utf8');
  assert.equal(
    /(?:setDoc|updateDoc|batch\.update)\s*\([^)]*faulty_fg_returns/.test(faultySrc),
    false,
    'FaultyFGReturnMaster.jsx must route writes through inventoryManageFaultyFgReturn'
  );
  const transfersSrc = fs.readFileSync('src/components/StockTransfers.jsx', 'utf8');
  assert.equal(
    /inventoryReverseStockTransfer/.test(transfersSrc),
    true,
    'StockTransfers.jsx must use inventoryReverseStockTransfer'
  );
});

test('firestore.rules locks stock_ledger, goods_receipts, and stock_counts to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ['stock_ledger', 'goods_receipts', 'stock_counts']) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
  assert.equal(
    rules.includes('isValidWhtNoteDeliveryUpdate'),
    false,
    'Unused isValidWhtNoteDeliveryUpdate helper should be removed'
  );
});
