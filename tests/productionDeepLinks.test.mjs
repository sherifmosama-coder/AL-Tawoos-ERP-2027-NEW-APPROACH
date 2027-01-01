import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TAB_ALLOWED_PARAMS, buildCanonicalHash } from '../src/utils/urlRouting.js';
import {
  parseWorkOrdersHash,
  parseLiquidTanksHash,
  parseLiquidStorageHash,
  parseFaultyFgHash,
  parseFgInwardHash,
  parseFgBalancesHash,
  parseProductionReportsHash,
  setOrDeleteParam,
  sanitizeEnum,
  sanitizeIsoDate,
  sanitizeIsoMonth,
} from '../src/utils/productionDeepLinkHelpers.js';
import {
  buildRecentTabEntry,
  resolveRecentTabDeepLabels,
  isRecentTabEntryActive,
} from '../src/utils/hrDeepLinkHelpers.js';

test('TAB_ALLOWED_PARAMS covers all 7 Production tabs and strips unknown params', () => {
  const wo = buildCanonicalHash(
    'work_orders',
    'production',
    new URLSearchParams('subTab=quality_log&month=2026-12&dayFilter=production&overrideDate=2026-12-28&modal=audit&orderId=WO-9&evil=1')
  );
  assert.equal(
    wo,
    '#work_orders?module=production&subTab=quality_log&month=2026-12&dayFilter=production&overrideDate=2026-12-28&orderId=WO-9&modal=audit'
  );

  const tanks = buildCanonicalHash(
    'liquid_tanks',
    'production',
    new URLSearchParams('status=pending_qa&from=2026-12-01&to=2026-12-31&tankId=TNK-104&modal=qa&junk=x')
  );
  assert.equal(
    tanks,
    '#liquid_tanks?module=production&status=pending_qa&from=2026-12-01&to=2026-12-31&tankId=TNK-104&modal=qa'
  );

  const storage = buildCanonicalHash(
    'liquid_storage',
    'production',
    new URLSearchParams('subTab=R-301&view=active&tankId=TNK-099&modal=details&nope=1')
  );
  assert.equal(
    storage,
    '#liquid_storage?module=production&subTab=R-301&view=active&tankId=TNK-099&modal=details'
  );

  const faulty = buildCanonicalHash(
    'faulty_fg',
    'production',
    new URLSearchParams('status=pending_acceptance&source=sales_return&print=unprinted&recordId=RET-012&modal=details&bad=1')
  );
  assert.equal(
    faulty,
    '#faulty_fg?module=production&status=pending_acceptance&source=sales_return&print=unprinted&recordId=RET-012&modal=details'
  );

  const inward = buildCanonicalHash(
    'fg_inward',
    'production',
    new URLSearchParams('mobileGate=1&wh=WH-02&product=FG-101&palletId=PL-42&modal=passport&extra=y')
  );
  assert.equal(
    inward,
    '#fg_inward?module=production&palletId=PL-42&mobileGate=1&wh=WH-02&product=FG-101&modal=passport'
  );

  const fgBal = buildCanonicalHash(
    'fg_balances',
    'production',
    new URLSearchParams('subTab=balances&line=white_o&brand=own_brand&health=low&sku=FG-101&modal=kardex&kardexType=FG_INWARD&bad=z')
  );
  assert.equal(
    fgBal,
    '#fg_balances?module=production&subTab=balances&line=white_o&brand=own_brand&health=low&sku=FG-101&kardexType=FG_INWARD&modal=kardex'
  );

  const reports = buildCanonicalHash(
    'production_reports',
    'production',
    new URLSearchParams('preset=custom&from=2026-12-01&to=2026-12-31&product=FG-101&filters=1&tableFilters=1&x=1')
  );
  assert.equal(
    reports,
    '#production_reports?module=production&preset=custom&from=2026-12-01&to=2026-12-31&product=FG-101&filters=1&tableFilters=1'
  );

  for (const tabId of [
    'work_orders',
    'liquid_tanks',
    'liquid_storage',
    'faulty_fg',
    'fg_inward',
    'fg_balances',
    'production_reports',
  ]) {
    assert.ok(Array.isArray(TAB_ALLOWED_PARAMS[tabId]), `missing allowlist for ${tabId}`);
  }
});

test('Production parsers strictly validate enums, ISO dates/months, and reject invalid/stale values', () => {
  assert.equal(sanitizeEnum('active', ['all', 'active'], 'all'), 'active');
  assert.equal(sanitizeEnum('bogus', ['all', 'active'], 'all'), 'all');
  assert.equal(sanitizeIsoDate('2026-12-31'), '2026-12-31');
  assert.equal(sanitizeIsoDate('31-12-2026'), '');
  assert.equal(sanitizeIsoMonth('2026-12'), '2026-12');
  assert.equal(sanitizeIsoMonth('2026-12-01'), '');

  const wo = parseWorkOrdersHash('#work_orders?subTab=shift_analytics&date=2026-12-30&line=white_o&modal=audit&orderId=WO-1&palletIdx=2');
  assert.equal(wo.subTab, 'shift_analytics');
  assert.equal(wo.date, '2026-12-30');
  assert.equal(wo.line, 'white_o');
  assert.equal(wo.modal, 'audit');
  assert.equal(wo.orderId, 'WO-1');
  assert.equal(wo.palletIdx, 2);

  const woInvalid = parseWorkOrdersHash('#work_orders?subTab=nope&date=bad&month=bad&modal=evil&status=hack&palletIdx=-3');
  assert.equal(woInvalid.subTab, 'plan');
  assert.equal(woInvalid.date, '');
  assert.equal(woInvalid.month, '');
  assert.equal(woInvalid.modal, '');
  assert.equal(woInvalid.status, 'all');
  assert.equal(woInvalid.palletIdx, null);

  // Stale hash from another tab returns defaults
  const woStale = parseWorkOrdersHash('#liquid_tanks?subTab=quality_log&modal=qa');
  assert.equal(woStale.subTab, 'plan');
  assert.equal(woStale.modal, '');

  const tank = parseLiquidTanksHash('#liquid_tanks?status=pumping&tankId=T1&modal=qa&filters=1');
  assert.equal(tank.status, 'pumping');
  assert.equal(tank.tankId, 'T1');
  assert.equal(tank.modal, 'qa');
  assert.equal(tank.filters, true);

  const storage = parseLiquidStorageHash('#liquid_storage?subTab=R-301&view=history&tankId=T9&modal=details');
  assert.equal(storage.subTab, 'R-301');
  assert.equal(storage.view, 'history');
  assert.equal(storage.tankId, 'T9');
  assert.equal(storage.modal, 'details');

  const faulty = parseFaultyFgHash('#faulty_fg?status=reworked&source=fg_warehouse&print=printed&recordId=R-5&modal=resolve');
  assert.equal(faulty.status, 'reworked');
  assert.equal(faulty.source, 'fg_warehouse');
  assert.equal(faulty.print, 'printed');
  assert.equal(faulty.recordId, 'R-5');
  assert.equal(faulty.modal, 'resolve');

  const inward = parseFgInwardHash('#fg_inward?mobileGate=1&wh=WH-1&product=FG-9&palletId=P-7');
  assert.equal(inward.mobileGate, true);
  assert.equal(inward.wh, 'WH-1');
  assert.equal(inward.product, 'FG-9');
  assert.equal(inward.palletId, 'P-7');

  const bal = parseFgBalancesHash('#fg_balances?stocktakeDate=2026-12-29&status=discrepant&mobileStocktake=1');
  assert.equal(bal.subTab, 'stocktake');
  assert.equal(bal.stocktakeDate, '2026-12-29');
  assert.equal(bal.status, 'discrepant');
  assert.equal(bal.mobileStocktake, true);

  const balKardex = parseFgBalancesHash('#fg_balances?sku=FG-101');
  assert.equal(balKardex.subTab, 'balances');
  assert.equal(balKardex.modal, 'kardex');
  assert.equal(balKardex.sku, 'FG-101');

  const rep = parseProductionReportsHash('#production_reports?preset=month&product=FG-3&filters=1');
  assert.equal(rep.preset, 'month');
  assert.equal(rep.product, 'FG-3');
  assert.equal(rep.filters, true);
});

test('setOrDeleteParam omits empty/default values and writes non-defaults', () => {
  const sp = new URLSearchParams();
  setOrDeleteParam(sp, 'status', 'all', 'all');
  setOrDeleteParam(sp, 'filters', false);
  setOrDeleteParam(sp, 'modal', '');
  assert.equal(sp.toString(), '');

  setOrDeleteParam(sp, 'status', 'pumping', 'all');
  setOrDeleteParam(sp, 'filters', true);
  assert.equal(sp.toString(), 'status=pumping&filters=1');

  setOrDeleteParam(sp, 'status', 'all', 'all');
  setOrDeleteParam(sp, 'filters', false);
  assert.equal(sp.toString(), '');
});

test('Recent Tabs support Production deep breadcrumbs, subSubTab keys, and active matching', () => {
  const woQuality = buildRecentTabEntry({
    tabId: 'work_orders',
    moduleId: 'production',
    hash: '#work_orders?module=production&subTab=quality_log&month=2026-12&dayFilter=production',
  });
  assert.equal(woQuality.key, 'work_orders::quality_log::production');
  assert.deepEqual(resolveRecentTabDeepLabels(woQuality), {
    subLabelAr: 'جودة الإنتاج · أيام الإنتاج',
    subLabelEn: 'Quality Log · Prod Days',
  });
  assert.equal(
    isRecentTabEntryActive(woQuality, 'work_orders', '#work_orders?module=production&subTab=quality_log&dayFilter=production'),
    true
  );
  assert.equal(
    isRecentTabEntryActive(woQuality, 'work_orders', '#work_orders?module=production&subTab=plan'),
    false
  );

  const storageActive = buildRecentTabEntry({
    tabId: 'liquid_storage',
    moduleId: 'production',
    hash: '#liquid_storage?module=production&subTab=R-301&view=active',
  });
  const storageHistory = buildRecentTabEntry({
    tabId: 'liquid_storage',
    moduleId: 'production',
    hash: '#liquid_storage?module=production&subTab=R-301&view=history',
  });
  assert.notEqual(storageActive.key, storageHistory.key);
  assert.deepEqual(resolveRecentTabDeepLabels(storageActive), {
    subLabelAr: 'R-301 · نشطة',
    subLabelEn: 'R-301 · Active',
  });

  const stocktake = buildRecentTabEntry({
    tabId: 'fg_balances',
    moduleId: 'production',
    hash: '#fg_balances?module=production&subTab=stocktake&status=discrepant',
  });
  assert.deepEqual(resolveRecentTabDeepLabels(stocktake), {
    subLabelAr: 'الجرد اليومي · الفروقات',
    subLabelEn: 'Daily Stocktake · Discrepant',
  });
});

test('All 7 Production components wire bidirectional hashchange listeners and GlobalCommandPalette is removed', () => {
  const files = [
    '../src/components/WorkOrdersMaster.jsx',
    '../src/components/workOrders/WorkOrdersQualityLogSubTab.jsx',
    '../src/components/LiquidTanksMaster.jsx',
    '../src/components/FloorLiquidStorage.jsx',
    '../src/components/FaultyFGReturnMaster.jsx',
    '../src/components/FinishedGoodsInward.jsx',
    '../src/components/FgBalancesMaster.jsx',
    '../src/components/FgDailyStocktakePanel.jsx',
    '../src/components/ProductionPerformanceReports.jsx',
  ];
  for (const rel of files) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(src, /syncTabHashParams/, `${rel} must call syncTabHashParams`);
    assert.match(src, /addEventListener\('hashchange'/, `${rel} must listen to hashchange`);
  }

  assert.equal(fs.existsSync(new URL('../src/components/GlobalCommandPalette.jsx', import.meta.url)), false);
  const appSrc = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.equal(/GlobalCommandPalette/.test(appSrc), false);
  const navSrc = fs.readFileSync(new URL('../src/components/TopNavbar.jsx', import.meta.url), 'utf8');
  assert.equal(/onOpenCommandPalette/.test(navSrc), false);
});
