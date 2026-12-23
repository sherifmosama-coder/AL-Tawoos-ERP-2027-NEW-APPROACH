import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validatePricingOps } from '../functions/sales/pricingAndContractsEngine.js';

const ROOT = process.cwd();

test('validatePricingOps enforces allowed types, valid IDs, and max batch size', () => {
  assert.equal(validatePricingOps([]).valid, false);
  assert.equal(validatePricingOps([{ type: 'bad', id: 'PL-1', data: {} }]).valid, false);
  assert.equal(validatePricingOps([{ type: 'set', id: 'a/b', data: {} }]).valid, false);
  assert.equal(validatePricingOps([{ type: 'set', id: 'PL-1', data: null }]).valid, false);
  assert.equal(
    validatePricingOps([
      { type: 'set', id: 'PL-1001', data: { status: 'active' } },
      { type: 'update', id: 'PL-1000', data: { endDate: '2026-12-31' } },
      { type: 'delete', id: 'PL-999' },
    ]).valid,
    true
  );
  const bigBatch = Array.from({ length: 101 }, (_, i) => ({
    type: 'update',
    id: `PL-${i}`,
    data: { serial: String(i) },
  }));
  assert.equal(validatePricingOps(bigBatch).valid, false);
});

test('Phase 2D Firestore rules lock price_lists, pricing_strategies, and client_contracts', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  for (const col of ['price_lists', 'pricing_strategies', 'client_contracts']) {
    const matchRe = new RegExp(`match\\s+/${col}/\\{docId\\}\\s*\\{[\\s\\S]*?allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, matchRe, `${col} must disallow client create/update`);
  }
});

test('Phase 2D frontend has zero direct client writes to price_lists, pricing_strategies, or client_contracts', () => {
  const srcDir = path.join(ROOT, 'src');
  const violations = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        for (const col of ['price_lists', 'pricing_strategies', 'client_contracts']) {
          const re = new RegExp(`(?:setDoc|addDoc|updateDoc|deleteDoc|batch\\.(?:set|update|delete))\\s*\\(\\s*(?:doc|collection)\\s*\\(\\s*db\\s*,\\s*['"]${col}['"]`, 'g');
          if (re.test(text)) {
            violations.push(`${path.relative(ROOT, full)}: ${col}`);
          }
        }
      }
    }
  };
  walk(srcDir);
  assert.deepEqual(violations, [], `Found forbidden Phase 2D client writes: ${violations.join(', ')}`);
});
