import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  validateRestoreCollectionName,
  hydrateRestoreValueServer,
} from '../functions/system/systemRestoreCallable.js';

const ROOT = process.cwd();

class FakeTimestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
}

test('validateRestoreCollectionName rejects empty, slash, and internal restore collections', () => {
  assert.equal(validateRestoreCollectionName('').valid, false);
  assert.equal(validateRestoreCollectionName('a/b').valid, false);
  assert.equal(validateRestoreCollectionName('system_restore_points').valid, false);
  assert.equal(validateRestoreCollectionName('system_restore_blobs').valid, false);
  assert.equal(validateRestoreCollectionName('system_restore_config').valid, false);
  assert.equal(validateRestoreCollectionName('system_restore_logs').valid, false);
  assert.equal(validateRestoreCollectionName('sales_orders').valid, true);
  assert.equal(validateRestoreCollectionName('employees').valid, true);
});

test('hydrateRestoreValueServer converts serialized timestamps and ISO dates recursively', () => {
  const input = {
    ts: { _type: 'firestore_timestamp', _seconds: 1700000000, _nanoseconds: 500 },
    dt: { _type: 'date_iso', _iso: '2026-01-02T03:04:05.000Z' },
    nested: [{ ok: true, ts: { _type: 'firestore_timestamp', _seconds: 42, _nanoseconds: 0 } }],
    drop: undefined,
  };
  const out = hydrateRestoreValueServer(input, FakeTimestamp);
  assert.ok(out.ts instanceof FakeTimestamp);
  assert.equal(out.ts.seconds, 1700000000);
  assert.equal(out.ts.nanoseconds, 500);
  assert.ok(out.dt instanceof Date);
  assert.equal(out.dt.toISOString(), '2026-01-02T03:04:05.000Z');
  assert.ok(out.nested[0].ts instanceof FakeTimestamp);
  assert.equal(out.nested[0].ts.seconds, 42);
  assert.equal('drop' in out, false);
});

test('Phase 2C Firestore rules lock all system_restore_* collections to server-only writes', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  for (const col of [
    'system_restore_points',
    'system_restore_blobs',
    'system_restore_config',
    'system_restore_logs',
  ]) {
    const matchRe = new RegExp(
      `match\\s+/${col}/\\{docId\\}\\s*\\{[\\s\\S]*?allow\\s+read:\\s*if\\s+isGeneralAdmin\\(\\);[\\s\\S]*?allow\\s+create,\\s*update,\\s*delete:\\s*if\\s+false;`
    );
    assert.match(rules, matchRe, `${col} must allow read only for General Admin and disallow client writes`);
  }
  assert.doesNotMatch(rules, /isValidSystemRestoreDoc/, 'Unused isValidSystemRestoreDoc helper should be removed');
});

test('Phase 2C client restore modules contain zero direct Firestore write calls', () => {
  for (const rel of [
    'src/utils/systemRestoreEngine.js',
    'src/components/admin/BackupRestoreHub.jsx',
  ]) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(
      text,
      /\b(setDoc|addDoc|updateDoc|deleteDoc|writeBatch)\s*\(/,
      `${rel} must not perform direct client Firestore writes`
    );
  }
});
