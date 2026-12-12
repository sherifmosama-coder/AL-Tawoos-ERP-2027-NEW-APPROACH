import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_ARCHITECTURE,
  DEFAULT_ROLE_PERMISSIONS,
  canAccessAction,
  canAccessField,
  resolveEffectivePermissions,
} from '../src/config/appArchitecture.js';

test('Every banks tab feature action is registered in APP_ARCHITECTURE and presets', () => {
  const banksTab = APP_ARCHITECTURE.modules.finance.tabs.banks;
  assert.ok(banksTab);
  const actionKeys = (banksTab.actions || []).map((a) => a.key);
  assert.ok(actionKeys.length >= 23);
  assert.ok(actionKeys.includes('canSignOffBankStatements'));
  assert.ok(actionKeys.includes('canUploadChequeCopy'));

  const subtabIds = (banksTab.subtabs || []).map((s) => s.id);
  assert.deepEqual(subtabIds, [
    'overview',
    'facilities',
    'journal',
    'statements',
    'cheques',
    'configuration',
  ]);

  // General Admin has every explicit bank key
  for (const key of actionKeys) {
    if (key === 'canView') continue;
    assert.equal(
      DEFAULT_ROLE_PERMISSIONS.general_admin.actions[key],
      true,
      `general_admin missing ${key}`
    );
    assert.notEqual(
      DEFAULT_ROLE_PERMISSIONS.standard.actions[key],
      undefined,
      `standard role missing explicit default for ${key}`
    );
  }
});

test('canAccessAction respects 3-layer override precedence for granular banks permissions', () => {
  const user = { id: 'usr_fin_1', role: 'standard', departmentIds: ['dept_fin'] };
  const perms = resolveEffectivePermissions({
    user,
    departmentOverrides: {
      dept_fin: {
        actions: {
          'banks.canIssueCheque': true,
          'banks.canCalibrateChequeTemplates': true,
        },
      },
    },
    userOverrides: {
      usr_fin_1: {
        actions: {
          'banks.canPrintCheque': false,
        },
      },
    },
  });

  assert.equal(canAccessAction(perms, 'banks', 'canCalibrateChequeTemplates', user), true);
  assert.equal(canAccessAction(perms, 'banks', 'canPrintCheque', user), false);
  assert.equal(canAccessAction(perms, 'banks', 'canReorderBankAccounts', user), false);
  assert.equal(canAccessAction(perms, 'banks', 'canConfigureBanks', user), false);
  assert.equal(canAccessField(perms, 'banks', 'creditLimit', user), true);
});
