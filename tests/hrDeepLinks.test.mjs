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
    new URLSearchParams('subTab=commissions&view=scorecard&month=2026-11&foo=bar')
  );
  assert.equal(pay, '#hr_payroll?module=hr&subTab=commissions&view=scorecard&month=2026-11');

  const cfg = buildCanonicalHash(
    'hr_config',
    'hr',
    new URLSearchParams('subTab=insurance_rates&nope=1')
  );
  assert.equal(cfg, '#hr_config?module=hr&subTab=insurance_rates');
});

test('buildRecentTabEntry produces distinct deduplication keys per subTab/view and ignores stale hashes', () => {
  const commScorecard = buildRecentTabEntry({
    tabId: 'hr_payroll',
    moduleId: 'hr',
    hash: '#hr_payroll?module=hr&subTab=commissions&view=scorecard&month=2026-11',
  });
  const payrollRun = buildRecentTabEntry({
    tabId: 'hr_payroll',
    moduleId: 'hr',
    hash: '#hr_payroll?module=hr&subTab=run&month=2026-11',
  });
  const staleSwitch = buildRecentTabEntry({
    tabId: 'hr_config',
    moduleId: 'hr',
    hash: '#hr_payroll?module=hr&subTab=commissions&view=scorecard',
  });

  assert.equal(commScorecard.key, 'hr_payroll::commissions::scorecard');
  assert.equal(payrollRun.key, 'hr_payroll::run');
  assert.notEqual(commScorecard.key, payrollRun.key);
  assert.equal(commScorecard.subTab, 'commissions');
  assert.equal(commScorecard.view, 'scorecard');
  assert.equal(commScorecard.hash, '#hr_payroll?module=hr&subTab=commissions&view=scorecard&month=2026-11');

  // Stale hash from another tab must NOT leak subTab/view into hr_config
  assert.equal(staleSwitch.key, 'hr_config');
  assert.equal(staleSwitch.subTab, '');
  assert.equal(staleSwitch.view, '');
  assert.equal(staleSwitch.hash, '#hr_config?module=hr');
});

test('resolveRecentTabDeepLabels formats bilingual labels for HR subtabs and nested views', () => {
  const commLabels = resolveRecentTabDeepLabels({
    id: 'hr_payroll',
    subTab: 'commissions',
    view: 'scorecard',
  });
  assert.equal(commLabels.subLabelAr, 'العمولات · تقييم المندوب');
  assert.equal(commLabels.subLabelEn, 'Commissions · Rep Scorecard');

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
  const scorecardEntry = { id: 'hr_payroll', subTab: 'commissions', view: 'scorecard' };
  const settingsEntry = { id: 'hr_payroll', subTab: 'commissions', view: 'settings' };
  const plainPayroll = { id: 'hr_payroll', subTab: '', view: '' };

  const activeHash = '#hr_payroll?module=hr&subTab=commissions&view=scorecard&month=2026-11';
  assert.equal(parseHashLocation(activeHash).params.get('view'), 'scorecard');

  assert.equal(isRecentTabEntryActive(scorecardEntry, 'hr_payroll', activeHash), true);
  assert.equal(isRecentTabEntryActive(settingsEntry, 'hr_payroll', activeHash), false);
  assert.equal(isRecentTabEntryActive(plainPayroll, 'hr_payroll', activeHash), true);
  assert.equal(isRecentTabEntryActive(scorecardEntry, 'hr_config', activeHash), false);
});
