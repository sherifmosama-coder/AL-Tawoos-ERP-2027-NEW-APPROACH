import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_ARCHITECTURE,
  getMasterCollectionsRegistry,
} from '../src/config/appArchitecture.js';
import { OPERATIONAL_COLLECTIONS_COMPLETE } from '../src/utils/systemRestoreScopeCatalog.js';
import { detectOrgHierarchyCycle } from '../functions/hr/hrEmployeeEngine.js';
import { validateOrderBatchOps } from '../functions/sales/salesOrdersEngine.js';
import { validatePricingOps } from '../functions/sales/pricingAndContractsEngine.js';
import { validateFloorOps } from '../functions/inventory/productionFloorEngine.js';
import { computeVesselVolumePure } from '../functions/inventory/liquidTanksEngine.js';
import { validateStockCountAction } from '../functions/inventory/inventoryOpsEngine.js';
import {
  applyCustodyMutationPure,
  replaySafeLedgerPure,
} from '../functions/finance/custodyLedgerEngine.js';
import { assertNotGenericCustodyGl } from '../functions/finance/cashSafesEngine.js';
import { resolveServerBankGlCode } from '../functions/finance/bankTransactionHelpers.js';
import {
  validateRestoreCollectionName,
  hydrateRestoreValueServer,
} from '../functions/system/systemRestoreCallable.js';

const ROOT = process.cwd();

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== 'dist') walkFiles(full, out);
    } else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

test('Audit 1: Every httpsCallable in src/ is exported in functions/index.js', () => {
  const fnIndex = fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8');
  const missing = [];
  const seen = new Set();
  for (const f of walkFiles(path.join(ROOT, 'src'))) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/httpsCallable\(\s*[^,]+,\s*['"]([^'"]+)['"]\s*\)/g)) {
      const name = m[1];
      if (seen.has(name)) continue;
      seen.add(name);
      if (!new RegExp(`\\b${name}\\b`).test(fnIndex)) {
        missing.push(`${name} (${path.relative(ROOT, f)})`);
      }
    }
  }
  assert.ok(seen.size >= 100, `Expected >= 100 unique callables, found ${seen.size}`);
  assert.deepEqual(missing, [], `Callables missing from functions/index.js: ${missing.join(', ')}`);
});

test('Audit 2: Zero direct client Firestore writes target any locked collection in firestore.rules', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  const lockedCols = new Set();
  for (const m of rules.matchAll(/match\s+\/([a-zA-Z0-9_]+)\/\{[^}]+\}\s*\{([\s\S]*?)\n\s*\}/g)) {
    if (/allow\s+create,\s*update(?:\s*,\s*delete)?\s*:\s*if\s+false\s*;/.test(m[2])) {
      lockedCols.add(m[1]);
    }
  }
  assert.ok(lockedCols.size >= 40, `Expected >= 40 locked collections, found ${lockedCols.size}`);

  const violations = [];
  for (const f of walkFiles(path.join(ROOT, 'src'))) {
    const txt = fs.readFileSync(f, 'utf8');
    const lines = txt.split('\n');
    for (const col of lockedCols) {
      const directRe = new RegExp(
        `(?:setDoc|addDoc|updateDoc|deleteDoc|batch\\.(?:set|update|delete))\\s*\\([\\s\\S]{0,120}(?:doc|collection)\\s*\\(\\s*db\\s*,\\s*['"]${col}['"]`,
        'g'
      );
      let match;
      while ((match = directRe.exec(txt)) !== null) {
        const lineNo = txt.slice(0, match.index).split('\n').length;
        violations.push(`${path.relative(ROOT, f)}:${lineNo} -> ${col}`);
      }
      for (let i = 0; i < lines.length; i++) {
        const refM = lines[i].match(
          new RegExp(`const\\s+(\\w+)\\s*=\\s*(?:doc|collection)\\s*\\(\\s*db\\s*,\\s*['"]${col}['"]`)
        );
        if (refM) {
          const windowTxt = lines.slice(i + 1, Math.min(lines.length, i + 25)).join('\n');
          if (
            new RegExp(`(?:setDoc|addDoc|updateDoc|deleteDoc|batch\\.(?:set|update|delete))\\s*\\(\\s*${refM[1]}\\b`).test(
              windowTxt
            )
          ) {
            violations.push(`${path.relative(ROOT, f)}:${i + 1} -> ${col} (via ${refM[1]})`);
          }
        }
      }
    }
  }
  assert.deepEqual(violations, [], `Forbidden client writes to locked collections: ${violations.join(', ')}`);
});

test('Audit 3: Every server hasServerModuleAction tabId & action key matches APP_ARCHITECTURE', () => {
  const mods = Object.values(APP_ARCHITECTURE.modules || {});
  const tabActionsMap = new Map();
  for (const mod of mods) {
    const tabs = Array.isArray(mod.tabs) ? mod.tabs : Object.values(mod.tabs || {});
    for (const tab of tabs) {
      const acts = Array.isArray(tab.actions) ? tab.actions : Object.keys(tab.actions || {});
      tabActionsMap.set(
        tab.id,
        new Set(acts.map((a) => (typeof a === 'string' ? a : a.key || a.id)))
      );
    }
  }
  const mismatches = [];
  for (const f of walkFiles(path.join(ROOT, 'functions'))) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const m of txt.matchAll(
      /hasServerModuleAction\([\s\S]{0,120}?,\s*['"]([a-z0-9_]+)['"]\s*,\s*\[([\s\S]{0,200}?)\]/g
    )) {
      const tabId = m[1];
      const acts = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
      if (!tabActionsMap.has(tabId)) {
        mismatches.push(`${path.relative(ROOT, f)}: unknown tabId "${tabId}"`);
      } else {
        const known = tabActionsMap.get(tabId);
        const missing = acts.filter((a) => !known.has(a));
        if (missing.length > 0) {
          mismatches.push(`${path.relative(ROOT, f)}: tab "${tabId}" unknown actions [${missing.join(', ')}]`);
        }
      }
    }
  }
  assert.deepEqual(mismatches, [], `Server RBAC action mismatches: ${mismatches.join('; ')}`);
});

test('Audit 4: Master vs Operational collection isolation, tab wiring, and HR LandingPage status', () => {
  const masterList = getMasterCollectionsRegistry(APP_ARCHITECTURE);
  const masterSet = new Set(masterList);
  const overlap = OPERATIONAL_COLLECTIONS_COMPLETE.filter((c) => masterSet.has(c));
  assert.deepEqual(overlap, [], `Collections duplicated in master & operational registries: ${overlap.join(', ')}`);
  assert.ok(masterSet.has('employees'), 'employees must remain in MASTER_COLLECTIONS_REGISTRY (survives operational wipe)');
  for (const sysCol of ['system_restore_points', 'system_restore_blobs', 'system_restore_config', 'system_restore_logs']) {
    assert.ok(!OPERATIONAL_COLLECTIONS_COMPLETE.includes(sysCol), `${sysCol} must not be in operational wipe registry`);
  }

  const appTxt = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  const mods = Object.values(APP_ARCHITECTURE.modules || {});
  const unrendered = [];
  for (const mod of mods) {
    const tabs = Array.isArray(mod.tabs) ? mod.tabs : Object.values(mod.tabs || {});
    for (const tab of tabs) {
      if (!new RegExp(`['"]${tab.id}['"]`).test(appTxt)) {
        unrendered.push(`${mod.id}.${tab.id}`);
      }
    }
  }
  assert.deepEqual(unrendered, [], `Tabs in APP_ARCHITECTURE not wired in App.jsx: ${unrendered.join(', ')}`);

  const landing = fs.readFileSync(path.join(ROOT, 'src/components/LandingPage.jsx'), 'utf8');
  assert.doesNotMatch(landing, /id:\s*['"]hr['"][\s\S]{0,150}comingSoon:\s*true/, 'HR module must not be marked comingSoon on LandingPage');
});

test('Audit 5: Cross-module pure/validator engine checks (HR, Sales, Production, Inventory, Finance, Restore)', () => {
  // HR org cycle detection (multi-manager)
  assert.equal(detectOrgHierarchyCycle('A', ['B'], { A: {}, B: { managerIds: ['C'] }, C: { managerIds: ['A'] } }), true);
  assert.equal(detectOrgHierarchyCycle('A', ['B'], { A: {}, B: { managerIds: ['C'] }, C: { managerIds: [] } }), false);

  // Sales orders & pricing validators
  assert.equal(validateOrderBatchOps({ orderUpdates: [{ id: 'SO-1', patch: { status: 'confirmed' } }] }).opCount, 1);
  assert.throws(() => validateOrderBatchOps({ orderUpdates: [] }));
  assert.equal(validatePricingOps([{ type: 'update', id: 'PL-1001', data: { status: 'active' } }]).valid, true);

  // Production floor, liquid tanks, and inventory stock count
  assert.equal(validateFloorOps([{ op: 'set', col: 'work_orders', id: 'WO-1', data: { status: 'in_progress' } }]).length, 1);
  assert.throws(() => validateFloorOps([{ op: 'set', col: 'users', id: 'U-1', data: {} }]));
  assert.equal(computeVesselVolumePure([{ remainingVolume: 1000 }, { remainingVolume: 250.5 }]), 1250.5);
  assert.equal(validateStockCountAction('create', { sessionId: 'SC-1', session: { status: 'pending' } }).sessionId, 'SC-1');
  assert.throws(() => validateStockCountAction('invalid_action', { sessionId: 'SC-1' }));

  // Finance custody & safe ledger replay
  const issued = applyCustodyMutationPure(
    null,
    null,
    { workerId: 'EMP-001', workerName: 'Test', voucherId: 'CST-1', type: 'custody_issue', amount: 1000, safeId: 'SAFE-1' },
    '2026-12-24T00:00:00.000Z'
  );
  assert.equal(issued.ledger.currentCustodyBalance, 1000);
  const safeRes = replaySafeLedgerPure({ openingBalance: 1000 }, [
    { status: 'posted', direction: 'in', amount: 500, createdAt: '2026-12-24T01:00:00Z' },
    { status: 'posted', direction: 'out', amount: 200, createdAt: '2026-12-24T02:00:00Z' },
    { status: 'draft', direction: 'out', amount: 999, createdAt: '2026-12-24T03:00:00Z' },
  ], 'SAFE-1');
  assert.equal(safeRes.balance, 1300);

  // System restore guards & hydration
  assert.equal(validateRestoreCollectionName('system_restore_points').valid, false);
  assert.equal(validateRestoreCollectionName('employees').valid, true);
  class FakeTs {
    constructor(s, n) {
      this.seconds = s;
      this.nanoseconds = n;
    }
  }
  const hydrated = hydrateRestoreValueServer({ d: { _type: 'firestore_timestamp', _seconds: 123, _nanoseconds: 4 } }, FakeTs);
  assert.equal(hydrated.d.seconds, 123);
  assert.equal(hydrated.d.nanoseconds, 4);
});

test('Audit 6: No function in refactored components uses undeclared currentUser', () => {
  const issues = [];
  for (const f of walkFiles(path.join(ROOT, 'src/components'))) {
    const txt = fs.readFileSync(f, 'utf8');
    if (!txt.includes('currentUser ?') && !txt.includes('currentUser.id')) continue;
    const lines = txt.split('\n');
    const funcs = [];
    lines.forEach((l, i) => {
      const m = l.match(/^(?:export\s+(?:default\s+)?)?function\s+(\w+)\s*\(/);
      if (m) funcs.push({ name: m[1], start: i });
    });
    funcs.forEach((fn, idx) => {
      const end = idx + 1 < funcs.length ? funcs[idx + 1].start : lines.length;
      const body = lines.slice(fn.start, end).join('\n');
      const sig = lines.slice(fn.start, Math.min(end, fn.start + 30)).join('\n');
      if (body.includes('currentUser ?') || body.includes('currentUser.id')) {
        const hasCU =
          /\bcurrentUser\b/.test(sig.split(')')[0] || '') ||
          /(?:const|let)\s+(?:\{[^}]*\bcurrentUser\b|currentUser\s*=)/.test(body);
        if (!hasCU) {
          issues.push(`${path.relative(ROOT, f)} -> ${fn.name}()`);
        }
      }
    });
  }
  assert.deepEqual(issues, [], `Functions using undeclared currentUser: ${issues.join(', ')}`);
});

test('Audit 7: No Cloud Function references undefined actor.id or actor.name', () => {
  const issues = [];
  for (const f of walkFiles(path.join(ROOT, 'functions'))) {
    const txt = fs.readFileSync(f, 'utf8');
    if (/\bactor\.(?:id|name)\b/.test(txt)) {
      issues.push(path.relative(ROOT, f));
    }
  }
  assert.deepEqual(issues, [], `Cloud Functions must use actor.effectiveUserId / actor.effectiveUserName: ${issues.join(', ')}`);
});

test('Audit 8: Pre-launch fixes (GL 1020401 guard, bank GL explicit override, HR Blob viewer, Custodies portals)', () => {
  // 1. Generic disbursement blocked on GL 1020401 (and configured custody/advance GL), allowed on custody_issue
  assert.throws(() => assertNotGenericCustodyGl('disbursement', '1020401', '', null));
  assert.throws(() => assertNotGenericCustodyGl('supplier_payment', '1020401-01', '1020401', null));
  assert.throws(() =>
    assertNotGenericCustodyGl('disbursement', '1020999', '', { custodiesAccount: { primaryCode: '1020999' } })
  );
  assert.doesNotThrow(() => assertNotGenericCustodyGl('custody_issue', '1020401', '', null));
  assert.doesNotThrow(() => assertNotGenericCustodyGl('disbursement', '2020101', '', null));

  // 2. Bank GL routing honors explicit accountDoc.glAccountCode before accountingLinks & default
  assert.equal(resolveServerBankGlCode({ accountType: 'current', glAccountCode: '1020102' }, {}), '1020102');
  assert.equal(
    resolveServerBankGlCode({ accountType: 'current' }, { corporateBanksAccount: { primaryCode: '1020102' } }),
    '1020102'
  );
  assert.equal(resolveServerBankGlCode({ accountType: 'current' }, {}), '1020103');

  // 3. No raw data-URL anchor tags remain in src/components/hr/
  for (const f of walkFiles(path.join(ROOT, 'src/components/hr'))) {
    const txt = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(
      txt,
      /<a\b[^>]*href=\{[^}]*fileDataUrl/,
      `${path.relative(ROOT, f)} must open base64 attachments via openBase64Document (Blob URL), not <a href>`
    );
  }

  // 4. All 4 CustodiesAdvancesMaster dialogs use createPortal at z-[100]
  const custTxt = fs.readFileSync(path.join(ROOT, 'src/components/CustodiesAdvancesMaster.jsx'), 'utf8');
  assert.match(custTxt, /import\s*\{\s*createPortal\s*\}\s*from\s*['"]react-dom['"]/);
  const dialogMatches = custTxt.match(/role="dialog"/g) || [];
  const portalZ100Matches = custTxt.match(/createPortal\(\s*<div role="dialog"[^>]*z-\[100\]/g) || [];
  assert.equal(portalZ100Matches.length, dialogMatches.length, 'Every CustodiesAdvancesMaster dialog must use createPortal at z-[100]');
});
