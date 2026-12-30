import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  APP_ARCHITECTURE,
  DEFAULT_ROLE_PERMISSIONS,
  canAccessAction,
} from '../src/config/appArchitecture.js';

const EXPECTED_KEYS = [
  'canReadDelivery',
  'canConfigureDelivery',
  'canReadSales',
  'canConfigureSales',
  'canReadLoading',
  'canConfigureLoading',
  'canReadQuality',
  'canConfigureQuality',
];

test('hr_commissions permission matrix splits every subtab into Read and Edit Settings rows', () => {
  const actions = APP_ARCHITECTURE.modules.hr.tabs.hr_commissions.actions;
  assert.deepEqual(
    actions.map((a) => a.key),
    EXPECTED_KEYS
  );
  for (const key of EXPECTED_KEYS) {
    assert.equal(DEFAULT_ROLE_PERMISSIONS.general_admin.actions[key], true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS.standard.actions[key], false);
  }
});

test('canAccessAction enforces per-subtab hr_commissions overrides independently', () => {
  const perms = {
    modules: { hr_commissions: true },
    actions: {
      'hr_commissions.canReadDelivery': true,
      'hr_commissions.canConfigureDelivery': false,
      'hr_commissions.canReadSales': false,
      'hr_commissions.canConfigureSales': false,
      'hr_commissions.canReadLoading': false,
      'hr_commissions.canConfigureLoading': true,
      'hr_commissions.canReadQuality': false,
      'hr_commissions.canConfigureQuality': false,
    },
  };
  const stdUser = { role: 'standard', isGeneralAdmin: false };
  assert.equal(canAccessAction(perms, 'hr_commissions', 'canReadDelivery', stdUser), true);
  assert.equal(canAccessAction(perms, 'hr_commissions', 'canConfigureDelivery', stdUser), false);
  assert.equal(canAccessAction(perms, 'hr_commissions', 'canReadSales', stdUser), false);
  assert.equal(canAccessAction(perms, 'hr_commissions', 'canConfigureLoading', stdUser), true);
  assert.equal(canAccessAction(perms, 'hr_commissions', 'canReadQuality', stdUser), false);

  // General admin always has full access
  assert.equal(
    canAccessAction(perms, 'hr_commissions', 'canConfigureQuality', { isGeneralAdmin: true }),
    true
  );
});

test('hrCommissionsEngine validates scoped per-subtab permissions on server', () => {
  const src = fs.readFileSync(
    new URL('../functions/hr/hrCommissionsEngine.js', import.meta.url),
    'utf8'
  );
  for (const cfgKey of [
    'canConfigureDelivery',
    'canConfigureSales',
    'canConfigureLoading',
    'canConfigureQuality',
  ]) {
    assert.ok(src.includes(`"${cfgKey}"`), `Expected server check for ${cfgKey}`);
  }
});
