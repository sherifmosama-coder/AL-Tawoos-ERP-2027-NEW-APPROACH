import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildRecordDeepUrl,
  readRecordDeepLinkParams,
  buildCanonicalHash,
} from '../src/utils/urlRouting.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const COMPONENTS_DIR = join(ROOT_DIR, 'src/components');

function walkJsxFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkJsxFiles(full));
    } else if (/\.(jsx|js)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

function withMockHash(hash, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: {
      hash,
      origin: 'https://al-tawoos-erp.web.app',
      pathname: '/',
    },
  };
  try {
    return fn();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
}

test('buildRecordDeepUrl produces canonical recordId deep links across non-OB tabs', () => {
  const cases = [
    { tab: 'banks', module: 'finance', recordId: 'BTX-101', subTab: 'journal', commentThreadId: 'th_1' },
    { tab: 'cash_safes', module: 'finance', recordId: 'CV-202', subTab: 'SAFE-01', commentThreadId: 'th_2' },
    { tab: 'sales_orders', module: 'sales', recordId: 'SO-303', commentThreadId: 'th_3' },
    { tab: 'sales_invoicing', module: 'sales', recordId: 'SO-404', subTab: 'eta_sync', commentThreadId: 'th_4' },
    { tab: 'orders', module: 'purchases', recordId: 'PO-505', commentThreadId: 'th_5' },
    { tab: 'receipts', module: 'purchases', recordId: 'GRN-606', commentThreadId: 'th_6' },
    { tab: 'stock', module: 'purchases', recordId: 'RM-707', subTab: 'consolidated', commentThreadId: 'th_7' },
    { tab: 'work_orders', module: 'production', recordId: 'WO-808', commentThreadId: 'th_8' },
    { tab: 'employees', module: 'hr', recordId: 'EMP-009', commentThreadId: 'th_9' },
    { tab: 'clients', module: 'master_data', recordId: 'CL-010', commentThreadId: 'th_10' },
    { tab: 'items', module: 'master_data', recordId: 'R-011', commentThreadId: 'th_11' },
  ];

  for (const c of cases) {
    const url = buildRecordDeepUrl(c);
    assert.ok(url.startsWith(`#${c.tab}?`), `Unexpected prefix for ${c.tab}: ${url}`);
    assert.ok(url.includes(`recordId=${c.recordId}`), `Missing recordId in ${url}`);
    assert.ok(url.includes(`commentThread=${c.commentThreadId}`), `Missing commentThread in ${url}`);
    if (c.subTab) {
      assert.ok(url.includes(`subTab=${c.subTab}`), `Missing subTab in ${url}`);
    }
    const parsedParams = new URLSearchParams(url.split('?')[1]);
    const canonical = buildCanonicalHash(c.tab, c.module, parsedParams);
    assert.ok(canonical.includes(`recordId=${c.recordId}`), `Canonical hash stripped recordId: ${canonical}`);
  }
});

test('readRecordDeepLinkParams supports recordId, legacy highlight, and extraIdParams', () => {
  const fromRecordId = withMockHash('#sales_invoicing?module=sales&subTab=eta_sync&recordId=SO-42&commentThread=th_42', () =>
    readRecordDeepLinkParams(['sales_invoicing'], ['orderId'])
  );
  assert.deepEqual(fromRecordId, {
    recordId: 'SO-42',
    commentThreadId: 'th_42',
    subTab: 'eta_sync',
  });

  const fromHighlight = withMockHash('#orders?module=purchases&highlight=PO-77', () =>
    readRecordDeepLinkParams(['orders'])
  );
  assert.equal(fromHighlight.recordId, 'PO-77');

  const fromOrderId = withMockHash('#sales_orders?module=sales&orderId=SO-99', () =>
    readRecordDeepLinkParams(['sales_orders'], ['orderId'])
  );
  assert.equal(fromOrderId.recordId, 'SO-99');

  const fromTripId = withMockHash('#truck_dispatch?module=sales&tripId=TRIP-5', () =>
    readRecordDeepLinkParams(['truck_dispatch'], ['tripId'])
  );
  assert.equal(fromTripId.recordId, 'TRIP-5');

  const fromEmpId = withMockHash('#employees?module=hr&empId=EMP-003', () =>
    readRecordDeepLinkParams(['employees'], ['empId'])
  );
  assert.equal(fromEmpId.recordId, 'EMP-003');

  // Wrong tab fails closed (no stale cross-tab leak)
  const wrongTab = withMockHash('#sales_orders?module=sales&recordId=SO-99', () =>
    readRecordDeepLinkParams(['banks'], ['id'])
  );
  assert.equal(wrongTab.recordId, '');
});

test('notificationEngine resolveModuleAndTab maps all legacy/alias tab IDs', () => {
  const src = readFileSync(join(ROOT_DIR, 'src/utils/notificationEngine.js'), 'utf8');
  assert.ok(src.includes("if (tab === 'stock_balances') tab = 'stock';"));
  assert.ok(src.includes("if (tab === 'spare_parts_issue') tab = 'spare_parts';"));
  assert.ok(src.includes("if (tab === 'po_creation' || tab === 'purchase_orders') tab = 'orders';"));
  assert.ok(src.includes("if (tab === 'grn' || tab === 'goods_receipts') tab = 'receipts';"));
  assert.ok(src.includes("if (tab === 'eta_sync') tab = 'sales_invoicing';"));
  assert.ok(src.includes("targetTab: String(targetTab || '')"));
});

test('Strict RBAC contracts in commentEngine, CommentThreadPopover, CommentContext, TopNavbar, and App.jsx', () => {
  const ce = readFileSync(join(ROOT_DIR, 'src/utils/commentEngine.js'), 'utf8');
  assert.ok(ce.includes('if (!targetTab) return false;'), 'isUserAuthorizedForTab must fail closed on empty targetTab');
  assert.ok(ce.includes("if (targetTab === 'admin_panel') return false;"), 'admin_panel must be admin-only');
  assert.ok(ce.includes('canAccessOpeningBalancesModule(openingBalancesConfig, user)'), 'OB delegated RBAC required');
  assert.ok(ce.includes("if (domId === 'balance_sheet' || targetTab === 'ob_balance_sheet')"), 'ob_balance_sheet write restricted to admins');
  assert.ok(ce.includes('openingBalancesConfig?.readOnlyTabs'), 'OB readOnlyTabs check required');
  assert.ok(ce.includes('hasSensitiveFieldPermission'), 'Sensitive check required in canUserWriteOnTab & audience filtering');
  assert.ok(ce.includes('subTab: cleanSubTab'), 'subTab must be persisted on record_comments');

  const pop = readFileSync(join(ROOT_DIR, 'src/components/comments/CommentThreadPopover.jsx'), 'utf8');
  assert.ok(pop.includes('if (!effTab) return [];'), 'Popover permittedUsers must fail closed if effTab missing');
  assert.ok(pop.includes('sanitizedAudience'), 'Popover must re-sanitize audience on submit');
  assert.ok(pop.includes('subTab: effSubTab || null'), 'Popover must persist subTab');

  const drawer = readFileSync(join(ROOT_DIR, 'src/components/comments/GlobalCommentsDrawer.jsx'), 'utf8');
  assert.ok(drawer.includes('openingBalancesConfig,'), 'Drawer must pass openingBalancesConfig into isUserAuthorizedForTab');
  assert.ok(drawer.includes("subTab: t.subTab || ''"), 'Drawer must pass subTab to jumpToTarget and Open-in-New-Tab');

  const ctx = readFileSync(join(ROOT_DIR, 'src/context/CommentContext.jsx'), 'utf8');
  assert.ok(ctx.includes('isUserAuthorizedForTab('), 'CommentContext must guard jumps with isUserAuthorizedForTab');
  assert.ok(ctx.includes('openingBalancesConfig,'), 'CommentContext must pass openingBalancesConfig');

  const nav = readFileSync(join(ROOT_DIR, 'src/components/TopNavbar.jsx'), 'utf8');
  assert.ok(nav.includes('canJumpToTab'), 'TopNavbar must gate jumps and ExternalLink icons via canJumpToTab');

  const app = readFileSync(join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  assert.ok(app.includes('isTabPermittedForUser('), 'App.jsx must guard navigation/deep-links with isTabPermittedForUser');
  assert.ok(app.includes('__pendingDeepLinkCheck'), 'App.jsx must defer cold-boot highlight until RBAC passes');
  assert.ok(app.includes('openingBalancesConfig={openingBalancesConfig}'), 'App.jsx must pass openingBalancesConfig to CommentProvider');
  assert.ok(app.includes('canJumpToTab={isTabPermittedForUser}'), 'App.jsx must pass canJumpToTab to TopNavbar');
});

test('Static audit: all RowCommentButton consumers wire anchors and deep-link hook; no non-OB row OpenRecordInNewTabButton', () => {
  const files = walkJsxFiles(COMPONENTS_DIR);
  const childExemptFromOwnHook = new Set([
    'src/components/invoicing/EtaSyncSubtab.jsx',
    'src/components/openingBalances/OpeningSessionBar.jsx',
    'src/components/comments/RowCommentButton.jsx',
    'src/components/comments/RowCommentMenuItem.jsx',
    'src/components/comments/index.js',
  ]);

  let checkedCount = 0;
  for (const file of files) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');

    // Requirement #1: NO non-Opening-Balances component imports OpenRecordInNewTabButton
    if (
      !rel.startsWith('src/components/openingBalances/') &&
      rel !== 'src/components/OpenRecordInNewTabButton.jsx'
    ) {
      assert.equal(
        src.includes('OpenRecordInNewTabButton'),
        false,
        `Non-OB component ${rel} must NOT import OpenRecordInNewTabButton`
      );
    }

    if (!src.includes('<RowCommentButton')) continue;
    checkedCount += 1;
    assert.ok(
      src.includes('data-comment-doc='),
      `${rel} renders <RowCommentButton> but is missing data-comment-doc`
    );
    if (!childExemptFromOwnHook.has(rel)) {
      assert.ok(
        src.includes('useRecordDeepLinkTarget') || src.includes('useOpeningDeepLinkTarget'),
        `${rel} renders <RowCommentButton> but is missing useRecordDeepLinkTarget/useOpeningDeepLinkTarget`
      );
    }
  }
  assert.ok(checkedCount >= 30, `Expected at least 30 RowCommentButton consumer files, found ${checkedCount}`);

  // Also ensure TruckDispatchMaster doesn't use the broken `recordId=` prop on RowCommentButton
  const td = readFileSync(join(ROOT_DIR, 'src/components/TruckDispatchMaster.jsx'), 'utf8');
  assert.ok(td.includes('docId={trip.id}'), 'TruckDispatchMaster RowCommentButton must pass docId={trip.id}');

  // Ensure StockBalances and StockTransfers use canonical tab/module props
  const sb = readFileSync(join(ROOT_DIR, 'src/components/StockBalances.jsx'), 'utf8');
  assert.ok(sb.includes('tab="stock"') && sb.includes('module="purchases"'), 'StockBalances must use tab="stock" module="purchases"');
  const st = readFileSync(join(ROOT_DIR, 'src/components/StockTransfers.jsx'), 'utf8');
  assert.ok(!st.includes('module="materials"'), 'StockTransfers must not use stale module="materials"');

  // TDZ regression guard: ensure `loading` / `enabled` vars passed to useRecordDeepLinkTarget are declared BEFORE the hook call
  for (const file of files) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');
    const hookIdx = src.indexOf('useRecordDeepLinkTarget({');
    if (hookIdx === -1) continue;
    const header = src.slice(hookIdx, hookIdx + 450).split(/onSubTabChange|onRevealRecord|onNotFound|hasRecord/)[0];
    const varsToCheck = [];
    const lm = header.match(/\bloading(?:\s*:\s*([a-zA-Z0-9_]+))?/);
    if (lm) {
      const v = lm[1] || 'loading';
      if (!['true', 'false'].includes(v)) varsToCheck.push(v);
    }
    const em = header.match(/\benabled\s*:\s*([a-zA-Z0-9_]+)/);
    if (em && !['true', 'false'].includes(em[1])) varsToCheck.push(em[1]);
    for (const v of varsToCheck) {
      const m = src.match(new RegExp(`\\b(?:const|let|var)\\s+(?:\\[\\s*)?${v}\\b`));
      if (m && m.index > hookIdx) {
        assert.fail(`TDZ bug in ${rel}: '${v}' passed to useRecordDeepLinkTarget before it is declared`);
      }
    }
  }
});
