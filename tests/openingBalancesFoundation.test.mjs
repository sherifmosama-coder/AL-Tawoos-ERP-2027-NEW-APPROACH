import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeMultiplierTotal,
  normalizeCountBreakdown,
  sanitizeBreakdownForSave,
  formatBreakdownSummary,
  createEmptyPair,
} from '../src/utils/multiplierCountHelpers.js';
import {
  OPENING_SUSPENSE_ACCOUNT_CODE,
  OPENING_BALANCE_TABS,
  OPENING_ROUTE_TAB_IDS,
  toOpeningRouteTabId,
  fromOpeningRouteTabId,
  isOpeningRouteTab,
  getAssignedOpeningTabs,
  canAccessOpeningBalancesModule,
  computeOpeningHubRollup,
} from '../src/utils/openingBalancesSchema.js';
import { UPLOADED_CHART_OF_ACCOUNTS_ROWS } from '../src/utils/preconfiguredChartOfAccounts.js';
import { buildCanonicalHash, parseHashLocation } from '../src/utils/urlRouting.js';
import { resolveScannedQrRoute } from '../src/utils/qrNavigationHelpers.js';

test('multiplierCountHelpers: computes multi-pair totals with loose qty', () => {
  const total = computeMultiplierTotal(
    [
      { count: 10, unitsPerGroup: 70, note: 'Bay A' },
      { count: 3, unitsPerGroup: 25, note: 'Bay B' },
    ],
    5
  );
  assert.equal(total, 780);
});

test('multiplierCountHelpers: ignores blank/negative entries safely', () => {
  assert.equal(
    computeMultiplierTotal(
      [
        createEmptyPair(70),
        { count: -4, unitsPerGroup: 10 },
        { count: 2, unitsPerGroup: 12.5 },
      ],
      ''
    ),
    25
  );
  const sanitized = sanitizeBreakdownForSave({ pairs: [createEmptyPair('')], looseQty: '' });
  assert.equal(sanitized, null);
});

test('multiplierCountHelpers: normalizes legacy scalar and formats bilingual summary', () => {
  const norm = normalizeCountBreakdown(120, 70);
  assert.equal(norm.total, 120);
  assert.equal(norm.looseQty, 120);
  assert.equal(norm.hasBreakdown, false);

  const summaryEn = formatBreakdownSummary(
    { pairs: [{ count: 10, unitsPerGroup: 70 }, { count: 2, unitsPerGroup: 15 }], looseQty: 4 },
    { isAr: false }
  );
  assert.equal(summaryEn, '10×70 + 2×15 + 4 = 734');

  const summaryAr = formatBreakdownSummary(
    { pairs: [{ count: 10, unitsPerGroup: 70 }], looseQty: 5 },
    { isAr: true }
  );
  assert.equal(summaryAr, '10×70 + 5 فرط = 705');
});

test('COA includes Suspense account 20105 under Equity (201)', () => {
  const row = UPLOADED_CHART_OF_ACCOUNTS_ROWS.find((r) => r[0] === OPENING_SUSPENSE_ACCOUNT_CODE);
  assert.ok(row, 'Account 20105 must exist in UPLOADED_CHART_OF_ACCOUNTS_ROWS');
  assert.equal(row[5], '201');
  assert.equal(row[6], 'balance_sheet');
  assert.equal(row[7], 'equity');
  assert.equal(row[9], 'credit');
});

test('openingBalancesSchema: enforces strict fail-closed access & per-tab delegation', () => {
  const adminUser = { id: 'usr_admin', uid: 'auth_admin', isGeneralAdmin: true, role: 'general_admin' };
  const whLead = { id: 'usr_wh', uid: 'auth_wh', isGeneralAdmin: false, role: 'warehouse_manager' };
  const randomUser = { id: 'usr_other', uid: 'auth_other', isGeneralAdmin: false, role: 'sales_rep' };

  // Null config fails closed for non-admins, open for General Admin
  assert.equal(canAccessOpeningBalancesModule(null, adminUser), true);
  assert.equal(getAssignedOpeningTabs(null, adminUser).length, OPENING_BALANCE_TABS.length);
  assert.equal(canAccessOpeningBalancesModule(null, whLead), false);

  // Switch OFF hides module from assigned users too
  const offConfig = {
    delegatedAccessEnabled: false,
    tabAssignments: { raw_materials: ['auth_wh'], finished_goods: ['usr_wh'] },
  };
  assert.equal(canAccessOpeningBalancesModule(offConfig, whLead), false);
  assert.deepEqual(getAssignedOpeningTabs(offConfig, whLead), []);
  assert.equal(canAccessOpeningBalancesModule(offConfig, adminUser), true);

  // Switch ON grants ONLY explicitly assigned tabs (matches auth UID or ERP doc ID)
  const onConfig = {
    delegatedAccessEnabled: true,
    tabAssignments: {
      raw_materials: ['auth_wh'],
      finished_goods: ['usr_wh'],
      safes: ['usr_treasury'],
    },
  };
  assert.equal(canAccessOpeningBalancesModule(onConfig, whLead), true);
  assert.deepEqual(getAssignedOpeningTabs(onConfig, whLead), ['raw_materials', 'finished_goods']);
  assert.equal(canAccessOpeningBalancesModule(onConfig, randomUser), false);
  assert.deepEqual(getAssignedOpeningTabs(onConfig, randomUser), []);
});

test('openingBalancesSchema: computeOpeningHubRollup computes DR, CR, and Suspense 20105 delta', () => {
  const rollup = computeOpeningHubRollup({
    safes: { status: 'posted_locked', totalDebitEgp: 100000, totalCreditEgp: 0, completedItems: 3, totalItems: 3 },
    finished_goods: { status: 'posted_locked', totalDebitEgp: 250000.5, totalCreditEgp: 0, completedItems: 10, totalItems: 10 },
    balance_sheet: { status: 'ready_for_review', totalDebitEgp: 0, totalCreditEgp: 350000.5, completedItems: 5, totalItems: 5 },
  });
  assert.equal(rollup.totalDebit, 350000.5);
  assert.equal(rollup.totalCredit, 350000.5);
  assert.equal(rollup.suspenseBalance20105, 0);
  assert.equal(rollup.isBalanced, true);
  assert.equal(rollup.postedTabsCount, 2);
  assert.equal(rollup.readyTabsCount, 1);
  assert.equal(rollup.totalRecordsCompleted, 18);
  assert.equal(rollup.totalRecordsExpected, 18);

  const partial = computeOpeningHubRollup({
    safes: { status: 'posted_locked', totalDebitEgp: 50000, totalCreditEgp: 0, completedItems: 2, totalItems: 2 },
  });
  assert.equal(partial.suspenseBalance20105, 50000);
  assert.equal(partial.isBalanced, false);
});

test('routing: #ob_* sidebar tabs and legacy #opening_balances hash round-trip cleanly', () => {
  assert.equal(OPENING_ROUTE_TAB_IDS.length, OPENING_BALANCE_TABS.length);
  assert.equal(toOpeningRouteTabId('finished_goods'), 'ob_finished_goods');
  assert.equal(toOpeningRouteTabId('ob_safes'), 'ob_safes');
  assert.equal(toOpeningRouteTabId('unknown_tab'), '');
  assert.equal(fromOpeningRouteTabId('ob_finished_goods'), 'finished_goods');
  assert.equal(fromOpeningRouteTabId('safes'), 'safes');
  assert.equal(fromOpeningRouteTabId('ob_nope'), null);
  assert.equal(isOpeningRouteTab('ob_safes'), true);
  assert.equal(isOpeningRouteTab('opening_balances'), true);
  assert.equal(isOpeningRouteTab('cash_safes'), false);

  const obParams = new URLSearchParams({ mobileCount: '1' });
  const obHash = buildCanonicalHash('ob_finished_goods', 'opening_balances', obParams);
  assert.equal(obHash, '#ob_finished_goods?module=opening_balances&mobileCount=1');

  const obQr = resolveScannedQrRoute(
    `https://al-tawoos-erp.web.app/${obHash}`,
    'https://al-tawoos-erp.web.app'
  );
  assert.equal(obQr.kind, 'internal_route');
  assert.equal(obQr.tabId, 'ob_finished_goods');
  assert.equal(obQr.moduleId, 'opening_balances');

  const params = new URLSearchParams({ subTab: 'finished_goods', mobileCount: '1' });
  const hash = buildCanonicalHash('opening_balances', 'opening_balances', params);
  assert.equal(hash, '#opening_balances?module=opening_balances&subTab=finished_goods&mobileCount=1');

  const parsed = parseHashLocation(hash);
  assert.equal(parsed.tab, 'opening_balances');
  assert.equal(parsed.params.get('subTab'), 'finished_goods');
  assert.equal(parsed.params.get('mobileCount'), '1');

  const qr = resolveScannedQrRoute(
    `https://al-tawoos-erp.web.app/${hash}`,
    'https://al-tawoos-erp.web.app'
  );
  assert.equal(qr.kind, 'internal_route');
  assert.equal(qr.tabId, 'opening_balances');
  assert.equal(qr.moduleId, 'opening_balances');
  assert.equal(qr.params.get('subTab'), 'finished_goods');
});
