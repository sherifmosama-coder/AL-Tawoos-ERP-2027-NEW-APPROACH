import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRecordDeepUrl, TAB_ALLOWED_PARAMS } from '../src/utils/urlRouting.js';

const OB_TAB_FILES = [
  'OpeningRawMaterialsTab.jsx',
  'OpeningFinishedGoodsTab.jsx',
  'OpeningWipLiquidsTab.jsx',
  'OpeningSafesTab.jsx',
  'OpeningBanksTab.jsx',
  'OpeningChequesTab.jsx',
  'OpeningClientsTab.jsx',
  'OpeningSuppliersTab.jsx',
  'OpeningStaffCustodiesTab.jsx',
  'OpeningStaffLeavesTab.jsx',
  'OpeningBalanceSheetTab.jsx',
];

test('buildRecordDeepUrl produces canonical recordId deep links for all 11 Opening Balances tabs', () => {
  const obTabs = [
    'ob_safes',
    'ob_banks',
    'ob_cheques',
    'ob_raw_materials',
    'ob_wip_liquids',
    'ob_finished_goods',
    'ob_clients',
    'ob_suppliers',
    'ob_staff_custodies',
    'ob_staff_leaves',
    'ob_balance_sheet',
  ];

  for (const tab of obTabs) {
    assert.ok(TAB_ALLOWED_PARAMS[tab], `Missing TAB_ALLOWED_PARAMS entry for ${tab}`);
    const url = buildRecordDeepUrl({
      tab,
      module: 'opening_balances',
      recordId: 'OBREC-test-123',
      commentThreadId: 'th_test_456',
      subTab: tab === 'ob_balance_sheet' ? 'equity' : '',
    });
    assert.ok(url.startsWith(`#${tab}?`), `Expected #${tab}? prefix, got ${url}`);
    assert.ok(url.includes('module=opening_balances'), `Missing module in ${url}`);
    assert.ok(url.includes('recordId=OBREC-test-123'), `Missing recordId in ${url}`);
    assert.ok(url.includes('commentThread=th_test_456'), `Missing commentThread in ${url}`);
    if (tab === 'ob_balance_sheet') {
      assert.ok(url.includes('subTab=equity'), `Missing subTab in ${url}`);
    }
  }

  // Non-OB tabs use `highlight` instead of `recordId`
  const poUrl = buildRecordDeepUrl({
    tab: 'orders',
    module: 'purchases',
    recordId: 'PO-0099',
    commentThreadId: 'th_orders_PO-0099',
  });
  assert.ok(poUrl.includes('highlight=PO-0099'), `Expected highlight param in ${poUrl}`);
  assert.ok(poUrl.includes('commentThread=th_orders_PO-0099'), `Expected commentThread in ${poUrl}`);
});

test('All 11 Opening Balances tabs wire anchors, deep-link hook, open-in-new-tab icon, and valid RowCommentButton props', () => {
  for (const file of OB_TAB_FILES) {
    const src = readFileSync(
      new URL(`../src/components/openingBalances/${file}`, import.meta.url),
      'utf8'
    );
    assert.ok(src.includes('useOpeningDeepLinkTarget'), `${file} must use useOpeningDeepLinkTarget`);
    assert.ok(src.includes('data-comment-doc='), `${file} must render data-comment-doc row anchor`);
    assert.ok(src.includes('data-highlight-id='), `${file} must render data-highlight-id row anchor`);
    assert.ok(src.includes('OpenRecordInNewTabButton'), `${file} must render OpenRecordInNewTabButton`);
    assert.ok(src.includes('<RowCommentButton'), `${file} must render RowCommentButton`);
    assert.ok(!src.includes('collectionName={OPENING_RECORDS_COLLECTION}'), `${file} still passes legacy collectionName prop to RowCommentButton`);
  }

  const sessionBarSrc = readFileSync(
    new URL('../src/components/openingBalances/OpeningSessionBar.jsx', import.meta.url),
    'utf8'
  );
  assert.ok(sessionBarSrc.includes('data-comment-doc={`OB-SESSION-${tab.id}`}'));
  assert.ok(sessionBarSrc.includes('highlightId: `OB-SESSION-${tab.id}`'));
});

test('App.jsx protects cold-boot Opening Balances deep links and reads recordId', () => {
  const appSrc = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('openingConfigLoaded'), 'App.jsx must guard OB redirect with openingConfigLoaded');
  assert.ok(appSrc.includes("getParam('recordId') || getParam('highlight')"), 'App.jsx must read recordId or highlight');
  assert.ok(appSrc.includes('buildRecordDeepUrl('), 'App.jsx must build canonical deep URLs');

  const topSrc = readFileSync(new URL('../src/components/TopNavbar.jsx', import.meta.url), 'utf8');
  assert.ok(topSrc.includes('buildRecordDeepUrl('), 'TopNavbar must build canonical deep URLs');
  assert.ok(topSrc.includes('target="_blank"'), 'TopNavbar must render open-in-new-tab links');

  const popoverSrc = readFileSync(new URL('../src/components/comments/CommentThreadPopover.jsx', import.meta.url), 'utf8');
  assert.ok(popoverSrc.includes('buildRecordDeepUrl('), 'CommentThreadPopover must render open-in-new-tab icon');

  const drawerSrc = readFileSync(new URL('../src/components/comments/GlobalCommentsDrawer.jsx', import.meta.url), 'utf8');
  assert.ok(drawerSrc.includes('buildRecordDeepUrl('), 'GlobalCommentsDrawer must render open-in-new-tab icon');
});
