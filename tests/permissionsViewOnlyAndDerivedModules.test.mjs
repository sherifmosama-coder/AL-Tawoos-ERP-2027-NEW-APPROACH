import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROLE_PERMISSIONS,
  resolveEffectivePermissions,
  canAccessAction,
  canAccessField,
  isTabReadOnly,
  getTabAccessMode,
  getPermittedModuleIds,
  getPermissionCellMeta,
} from '../src/config/appArchitecture.js';
import { hasServerModuleAction } from '../functions/shared/serverAuthAndAudit.js';

const stdUser = {
  id: 'u_test',
  name: 'Test User',
  role: 'standard',
  isGeneralAdmin: false,
  departmentIds: ['DEPT-A'],
  allowedModules: ['purchases'], // legacy stale field — must be ignored!
};

const adminUser = {
  id: 'u_admin',
  name: 'Admin',
  role: 'general_admin',
  isGeneralAdmin: true,
};

test('getPermittedModuleIds ignores stale allowedModules and derives strictly from permitted tabs', () => {
  // User has legacy allowedModules: ['purchases'], but has 1 HR tab enabled and all purchases tabs off
  const eff = resolveEffectivePermissions({
    user: stdUser,
    departmentOverrides: {
      'DEPT-A': {
        modules: {
          purchase_orders: false,
          goods_receipts: false,
          transfers: false,
          stock: false,
          stock_count: false,
          spare_parts_issue: false,
          tolling: false,
          items: false,
          suppliers: false,
          clients: false,
          client_segments: false,
          categories: false,
          finished_products: false,
          finished_product_categories: false,
          bom: false,
          intermediate_bom: false,
          production_processes: false,
          warehouses: false,
          safes: false,
          bank_accounts: false,
          vehicles: false,
          departments: false,
          system_config: false,
          work_orders: false,
          liquid_tanks: false,
          liquid_storage: false,
          faulty_fg: false,
          fg_inward: false,
          fg_balances: false,
          production_reports: false,
          cash_safes: false,
          banks: false,
          dues_tracking: false,
          party_statements: false,
          accounts: false,
          financial_statements: false,
          gl_routing: false,
          sales_orders: false,
          loading_plan: false,
          truck_dispatch: false,
          sales_invoicing: false,
          price_lists: false,
          client_contracts: false,
          employees: false,
          hr_org: false,
          hr_insurance: false,
          hr_attendance: false,
          hr_payroll: false,
          hr_commissions: true,
          hr_config: false,
        },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });

  const derived = getPermittedModuleIds({ user: stdUser, effectivePermissions: eff });
  assert.deepEqual(derived, ['hr']);
});

test('getPermittedModuleIds grants general admin all modules (plus opening_balances when enabled)', () => {
  const withoutOb = getPermittedModuleIds({ user: adminUser, canSeeOpeningBalances: false });
  assert.ok(!withoutOb.includes('opening_balances'));
  assert.deepEqual(withoutOb.sort(), ['finance', 'hr', 'master_data', 'production', 'purchases', 'sales']);

  const withOb = getPermittedModuleIds({ user: adminUser, canSeeOpeningBalances: true });
  assert.ok(withOb.includes('opening_balances'));
});

test('Strict View Only mode allows navigating tab, blocks all actions (including future/unlisted keys), and keeps sensitive fields independent', () => {
  const eff = resolveEffectivePermissions({
    user: stdUser,
    userOverrides: {
      u_test: {
        modules: { purchase_orders: true },
        readOnlyTabs: { purchase_orders: true },
        fields: { 'purchase_orders.unitPrice': false },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });

  assert.equal(eff.modules.purchase_orders, true);
  assert.equal(isTabReadOnly(eff, 'purchase_orders', stdUser), true);
  assert.equal(getTabAccessMode(eff.modules.purchase_orders, eff.readOnlyTabs.purchase_orders), 'view_only');

  // Known and future/unlisted actions must all be blocked
  assert.equal(canAccessAction(eff, 'purchase_orders', 'canCreate', stdUser), false);
  assert.equal(canAccessAction(eff, 'purchase_orders', 'canApprove', stdUser), false);
  assert.equal(canAccessAction(eff, 'purchase_orders', 'someFutureBrandNewAction', stdUser), false);

  // Sensitive fields remain independently controllable
  assert.equal(canAccessField(eff, 'purchase_orders', 'unitPrice', stdUser), false);
  assert.equal(canAccessField(eff, 'purchase_orders', 'totalAmount', stdUser), true);

  // General Admin is never read-only
  assert.equal(isTabReadOnly(eff, 'purchase_orders', adminUser), false);
  assert.equal(canAccessAction(eff, 'purchase_orders', 'canCreate', adminUser), true);
});

test('Multi-department union: View Only + Editable gives Editable; View Only + View Only stays View Only', () => {
  const multiDeptUser = {
    id: 'u_multi',
    role: 'standard',
    isGeneralAdmin: false,
    departmentIds: ['DEPT-RO', 'DEPT-EDIT'],
  };

  // One dept is View Only, another dept is Full/Editable -> Union is Editable
  const effMixed = resolveEffectivePermissions({
    user: multiDeptUser,
    departmentOverrides: {
      'DEPT-RO': {
        modules: { sales_orders: true },
        readOnlyTabs: { sales_orders: true },
        actions: { 'sales_orders.canCreate': false },
      },
      'DEPT-EDIT': {
        modules: { sales_orders: true },
        readOnlyTabs: { sales_orders: false },
        actions: { 'sales_orders.canCreate': true },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  assert.equal(isTabReadOnly(effMixed, 'sales_orders', multiDeptUser), false);
  assert.equal(canAccessAction(effMixed, 'sales_orders', 'canCreate', multiDeptUser), true);

  // Both granting depts are View Only -> Union stays View Only
  const effAllRo = resolveEffectivePermissions({
    user: multiDeptUser,
    departmentOverrides: {
      'DEPT-RO': {
        modules: { sales_orders: true },
        readOnlyTabs: { sales_orders: true },
      },
      'DEPT-EDIT': {
        modules: { sales_orders: true },
        readOnlyTabs: { sales_orders: true },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  assert.equal(isTabReadOnly(effAllRo, 'sales_orders', multiDeptUser), true);
  assert.equal(canAccessAction(effAllRo, 'sales_orders', 'canCreate', multiDeptUser), false);

  // One dept hides the tab (Off), the other gives View Only -> Union gives View Only
  const effOffAndRo = resolveEffectivePermissions({
    user: multiDeptUser,
    departmentOverrides: {
      'DEPT-RO': {
        modules: { sales_orders: false },
      },
      'DEPT-EDIT': {
        modules: { sales_orders: true },
        readOnlyTabs: { sales_orders: true },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  assert.equal(effOffAndRo.modules.sales_orders, true);
  assert.equal(isTabReadOnly(effOffAndRo, 'sales_orders', multiDeptUser), true);
  assert.equal(canAccessAction(effOffAndRo, 'sales_orders', 'canCreate', multiDeptUser), false);
});

test('User override can promote View Only dept to Full or demote Full dept to View Only', () => {
  const promoted = resolveEffectivePermissions({
    user: stdUser,
    departmentOverrides: {
      'DEPT-A': {
        modules: { goods_receipts: true },
        readOnlyTabs: { goods_receipts: true },
      },
    },
    userOverrides: {
      u_test: {
        modules: { goods_receipts: true },
        readOnlyTabs: { goods_receipts: false },
        actions: { 'goods_receipts.canCreate': true },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  assert.equal(isTabReadOnly(promoted, 'goods_receipts', stdUser), false);
  assert.equal(canAccessAction(promoted, 'goods_receipts', 'canCreate', stdUser), true);

  const meta = getPermissionCellMeta({
    user: stdUser,
    departmentOverrides: {
      'DEPT-A': { readOnlyTabs: { goods_receipts: true } },
    },
    userOverrides: {
      u_test: { readOnlyTabs: { goods_receipts: false } },
    },
    kind: 'readOnlyTabs',
    key: 'goods_receipts',
  });
  assert.equal(meta.source, 'user_override');
  assert.equal(meta.deptValue, true);
  assert.equal(meta.effectiveValue, false);
});

test('Disabling a tab clears readOnlyTabs and cascades all child actions and fields to false', () => {
  const eff = resolveEffectivePermissions({
    user: stdUser,
    userOverrides: {
      u_test: {
        modules: { price_lists: false },
        readOnlyTabs: { price_lists: true },
      },
    },
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  assert.equal(eff.modules.price_lists, false);
  assert.equal(eff.readOnlyTabs.price_lists, false);
  assert.equal(isTabReadOnly(eff, 'price_lists', stdUser), false);
  assert.equal(canAccessAction(eff, 'price_lists', 'canCreate', stdUser), false);
  assert.equal(canAccessField(eff, 'price_lists', 'unitPrice', stdUser), false);
});

test('hasServerModuleAction enforces strict View Only and multi-dept union rules', () => {
  const caller = { erpUserId: 'u_srv', departmentIds: ['DEPT-RO', 'DEPT-EDIT'] };
  assert.equal(
    hasServerModuleAction(
      {
        departmentOverrides: {
          'DEPT-RO': { modules: { hr_payroll: true }, readOnlyTabs: { hr_payroll: true }, actions: { 'hr_payroll.canRunPayroll': true } },
          'DEPT-EDIT': { modules: { hr_payroll: true }, readOnlyTabs: { hr_payroll: true }, actions: { 'hr_payroll.canRunPayroll': true } },
        },
      },
      caller,
      'hr_payroll',
      ['canRunPayroll']
    ),
    false
  );
  assert.equal(
    hasServerModuleAction(
      {
        departmentOverrides: {
          'DEPT-RO': { modules: { hr_payroll: true }, readOnlyTabs: { hr_payroll: true }, actions: { 'hr_payroll.canRunPayroll': true } },
          'DEPT-EDIT': { modules: { hr_payroll: true }, readOnlyTabs: { hr_payroll: false }, actions: { 'hr_payroll.canRunPayroll': true } },
        },
      },
      caller,
      'hr_payroll',
      ['canRunPayroll']
    ),
    true
  );
  assert.equal(
    hasServerModuleAction(
      {
        departmentOverrides: {
          'DEPT-RO': { modules: { hr_payroll: true }, actions: { 'hr_payroll.canRunPayroll': true } },
        },
        userOverrides: {
          u_srv: { readOnlyTabs: { hr_payroll: true } },
        },
      },
      { erpUserId: 'u_srv', departmentIds: ['DEPT-RO'] },
      'hr_payroll',
      ['canRunPayroll']
    ),
    false
  );
});
