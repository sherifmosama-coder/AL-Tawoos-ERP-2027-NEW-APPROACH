import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCanonicalHash, parseHashLocation } from '../src/utils/urlRouting.js';
import {
  buildRecentTabEntry,
  resolveRecentTabDeepLabels,
  isRecentTabEntryActive,
} from '../src/utils/hrDeepLinkHelpers.js';

test('buildCanonicalHash preserves allowed HR deep-link params across all 6 HR tabs and strips unknown params', () => {
  const emp = buildCanonicalHash(
    'employees',
    'hr',
    new URLSearchParams('empId=EMP-42&view=profile&filter=active&evil=1')
  );
  assert.equal(emp, '#employees?module=hr&empId=EMP-42&view=profile&filter=active');

  const org = buildCanonicalHash(
    'hr_org',
    'hr',
    new URLSearchParams('subTab=org_chart&view=chart&extra=x')
  );
  assert.equal(org, '#hr_org?module=hr&subTab=org_chart&view=chart');

  const ins = buildCanonicalHash(
    'hr_insurance',
    'hr',
    new URLSearchParams('subTab=social&month=2026-12&empId=EMP-1&junk=y')
  );
  assert.equal(ins, '#hr_insurance?module=hr&subTab=social&month=2026-12&empId=EMP-1');

  const att = buildCanonicalHash(
    'hr_attendance',
    'hr',
    new URLSearchParams('subTab=leaves&view=balances&year=2026&emp=EMP-9&foo=bar')
  );
  assert.equal(att, '#hr_attendance?module=hr&subTab=leaves&view=balances&year=2026&emp=EMP-9');

  const pay = buildCanonicalHash(
    'hr_payroll',
    'hr',
    new URLSearchParams('subTab=run&month=2026-11&foo=bar')
  );
  assert.equal(pay, '#hr_payroll?module=hr&subTab=run&month=2026-11');

  const comm = buildCanonicalHash(
    'hr_commissions',
    'hr',
    new URLSearchParams('subTab=sales&view=settings&month=2026-11&foo=bar')
  );
  assert.equal(comm, '#hr_commissions?module=hr&subTab=sales&view=settings&month=2026-11');

  const cfg = buildCanonicalHash(
    'hr_config',
    'hr',
    new URLSearchParams('subTab=insurance_rates&nope=1')
  );
  assert.equal(cfg, '#hr_config?module=hr&subTab=insurance_rates');
});

test('buildRecentTabEntry produces distinct deduplication keys per subTab/view and ignores stale hashes', () => {
  const commSales = buildRecentTabEntry({
    tabId: 'hr_commissions',
    moduleId: 'hr',
    hash: '#hr_commissions?module=hr&subTab=sales&view=settings&month=2026-11',
  });
  const commDelivery = buildRecentTabEntry({
    tabId: 'hr_commissions',
    moduleId: 'hr',
    hash: '#hr_commissions?module=hr&subTab=delivery&view=overview&month=2026-11',
  });
  const staleSwitch = buildRecentTabEntry({
    tabId: 'hr_config',
    moduleId: 'hr',
    hash: '#hr_commissions?module=hr&subTab=sales&view=settings',
  });

  assert.equal(commSales.key, 'hr_commissions::sales::settings');
  assert.equal(commDelivery.key, 'hr_commissions::delivery::overview');
  assert.notEqual(commSales.key, commDelivery.key);
  assert.equal(commSales.subTab, 'sales');
  assert.equal(commSales.view, 'settings');
  assert.equal(commSales.hash, '#hr_commissions?module=hr&subTab=sales&view=settings&month=2026-11');

  // Stale hash from another tab must NOT leak subTab/view into hr_config
  assert.equal(staleSwitch.key, 'hr_config');
  assert.equal(staleSwitch.subTab, '');
  assert.equal(staleSwitch.view, '');
  assert.equal(staleSwitch.hash, '#hr_config?module=hr');
});

test('resolveRecentTabDeepLabels formats bilingual labels for HR subtabs and nested views', () => {
  const commLabels = resolveRecentTabDeepLabels({
    id: 'hr_commissions',
    subTab: 'sales',
    view: 'settings',
  });
  assert.equal(commLabels.subLabelAr, 'عمولات المبيعات · الإعدادات');
  assert.equal(commLabels.subLabelEn, 'Sales Commissions · Settings');

  const delLabels = resolveRecentTabDeepLabels({
    id: 'hr_commissions',
    subTab: 'delivery',
    view: 'overview',
  });
  assert.equal(delLabels.subLabelAr, 'عمولات التوصيل · نظرة عامة');
  assert.equal(delLabels.subLabelEn, 'Delivery Commissions · Overview');

  const leavesLabels = resolveRecentTabDeepLabels({
    id: 'hr_attendance',
    subTab: 'leaves',
    view: 'balances',
  });
  assert.equal(leavesLabels.subLabelAr, 'الإجازات · الأرصدة');
  assert.equal(leavesLabels.subLabelEn, 'Leaves · Balances');

  const cfgLabels = resolveRecentTabDeepLabels({
    id: 'hr_config',
    subTab: 'gl_links',
  });
  assert.equal(cfgLabels.subLabelAr, 'ربط الحسابات');
  assert.equal(cfgLabels.subLabelEn, 'GL Links');

  const topOnly = resolveRecentTabDeepLabels({ id: 'employees' });
  assert.equal(topOnly.subLabelAr, '');
  assert.equal(topOnly.subLabelEn, '');
});

test('isRecentTabEntryActive matches exact deep links and falls back cleanly for top-level entries', () => {
  const salesSettingsEntry = { id: 'hr_commissions', subTab: 'sales', view: 'settings' };
  const deliveryOverviewEntry = { id: 'hr_commissions', subTab: 'delivery', view: 'overview' };
  const plainComm = { id: 'hr_commissions', subTab: '', view: '' };

  const activeHash = '#hr_commissions?module=hr&subTab=sales&view=settings&month=2026-11';
  assert.equal(parseHashLocation(activeHash).params.get('view'), 'settings');

  assert.equal(isRecentTabEntryActive(salesSettingsEntry, 'hr_commissions', activeHash), true);
  assert.equal(isRecentTabEntryActive(deliveryOverviewEntry, 'hr_commissions', activeHash), false);
  assert.equal(isRecentTabEntryActive(plainComm, 'hr_commissions', activeHash), true);
  assert.equal(isRecentTabEntryActive(salesSettingsEntry, 'hr_payroll', activeHash), false);
});
