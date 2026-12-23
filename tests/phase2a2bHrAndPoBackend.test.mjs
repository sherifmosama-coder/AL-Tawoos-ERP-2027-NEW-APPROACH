import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { detectOrgHierarchyCycle } from '../functions/hr/hrEmployeeEngine.js';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('detectOrgHierarchyCycle catches self, direct, and transitive cycles while allowing valid multi-manager DAGs', () => {
  const org = {
    CEO: { managerIds: [] },
    VP1: { managerIds: ['CEO'] },
    VP2: { managerIds: ['CEO'] },
    MGR: { managerIds: ['VP1', 'VP2'] },
    EMP: { managerIds: ['MGR'] },
  };
  // Self reference
  assert.equal(detectOrgHierarchyCycle('MGR', ['MGR'], org), true);
  // Direct 2-node cycle
  assert.equal(detectOrgHierarchyCycle('VP1', ['MGR'], org), true);
  // Transitive 3-node cycle
  assert.equal(detectOrgHierarchyCycle('CEO', ['EMP'], org), true);
  // Valid diamond multi-manager assignment
  assert.equal(detectOrgHierarchyCycle('EMP', ['VP1', 'VP2', 'MGR'], org), false);
});

test('Zero direct client writes remain for employees or purchase_orders', () => {
  const writeRe =
    /(?:setDoc|addDoc|updateDoc|deleteDoc|batch\.set|batch\.update|batch\.delete)\s*\(\s*(?:doc|collection)\s*\(\s*db\s*,\s*["'`](employees|purchase_orders)["'`]/g;
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(writeRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);
});

test('firestore.rules locks employees and purchase_orders to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ['employees', 'purchase_orders']) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
});
