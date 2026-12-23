import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeVesselVolumePure } from '../functions/inventory/liquidTanksEngine.js';

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('computeVesselVolumePure sums active tank remaining volumes cleanly', () => {
  assert.equal(computeVesselVolumePure([]), 0);
  assert.equal(
    computeVesselVolumePure([
      { remainingVolume: 1200.5 },
      { remainingVolume: 799.25 },
      { remainingVolume: -10 },
    ]),
    1999.75
  );
});

test('Zero direct client writes remain for liquid_tanks or shift_handovers', () => {
  const writeRe =
    /(?:setDoc|addDoc|updateDoc|deleteDoc|batch\.set|batch\.update|batch\.delete)\s*\(\s*(?:doc|collection)\s*\(\s*db\s*,\s*["'`](liquid_tanks|shift_handovers)["'`]/g;
  const violations = [];
  for (const file of walkSrc('src')) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(writeRe)) {
      violations.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(violations, [], `Found forbidden client writes: ${violations.join(', ')}`);

  const floorSrc = fs.readFileSync('src/components/FloorLiquidStorage.jsx', 'utf8');
  assert.equal(/\bsetDoc\s*\(/.test(floorSrc), false, 'FloorLiquidStorage.jsx must not call setDoc directly');
  const tanksSrc = fs.readFileSync('src/components/LiquidTanksMaster.jsx', 'utf8');
  assert.equal(
    /batch\.set\s*\(\s*vRef/.test(tanksSrc),
    false,
    'LiquidTanksMaster.jsx must not write floor_liquid_vessels directly'
  );
});

test('firestore.rules locks liquid_tanks and shift_handovers to server-only create/update', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  for (const col of ['liquid_tanks', 'shift_handovers']) {
    const re = new RegExp(`match\\s+\\/${col}\\/\\{docId\\}\\s*\\{[^}]*allow\\s+create,\\s*update:\\s*if\\s+false;`);
    assert.match(rules, re, `Expected ${col} to deny client create and update in firestore.rules`);
  }
});
