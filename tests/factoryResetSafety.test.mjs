import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { APP_ARCHITECTURE, getMasterCollectionsRegistry } from '../src/config/appArchitecture.js';
import { OPERATIONAL_COLLECTIONS_COMPLETE } from '../src/utils/systemRestoreScopeCatalog.js';
import {
  MASTER_IMMUNE_COLLECTIONS,
  filterSafeOperationalCollections,
} from '../functions/system/factoryResetEngine.js';

const PROTECTED_MASTER_AND_CONFIG = [
  'corporate_banks',
  'bank_accounts',
  'system_config',
  'price_lists',
  'pricing_strategies',
  'client_contracts',
  'users',
  'user_overrides',
  'employees',
  'departments',
  'clients',
  'client_segments',
  'suppliers',
  'items',
  'finished_products',
  'chart_of_accounts',
  'cash_safes',
  'floor_liquid_vessels',
];

test('Factory Reset Immunity: bank accounts, banks config, price lists, client contracts, and users are 100% protected', () => {
  const masterSet = new Set(getMasterCollectionsRegistry(APP_ARCHITECTURE));
  const opSet = new Set(OPERATIONAL_COLLECTIONS_COMPLETE);

  for (const coll of PROTECTED_MASTER_AND_CONFIG) {
    assert.ok(masterSet.has(coll), `${coll} must be registered in getMasterCollectionsRegistry`);
    assert.ok(MASTER_IMMUNE_COLLECTIONS.has(coll), `${coll} must be in server MASTER_IMMUNE_COLLECTIONS`);
    assert.ok(!opSet.has(coll), `${coll} must NOT be in OPERATIONAL_COLLECTIONS_COMPLETE`);
  }

  // Attempting to pass master collections to filterSafeOperationalCollections strips them completely
  const filtered = filterSafeOperationalCollections([
    ...PROTECTED_MASTER_AND_CONFIG,
    'bank_transactions',
    'sales_orders',
    'goods_receipts',
  ]);
  assert.deepEqual(filtered, ['bank_transactions', 'sales_orders', 'goods_receipts']);
});

test('Operational Wipe Scope: includes all operational collections including advances, blobs, and aggregates', () => {
  const opSet = new Set(OPERATIONAL_COLLECTIONS_COMPLETE);
  for (const opColl of [
    'purchase_orders',
    'goods_receipts',
    'stock_ledger',
    'work_orders',
    'staged_floor_pallets',
    'cash_transactions',
    'bank_transactions',
    'bank_statements',
    'bank_statement_blobs',
    'journal_entries',
    'dues_settlements',
    'client_settlements',
    'client_advances',
    'sales_orders',
    'truck_dispatches',
    'sales_invoices',
    'hr_attendance_logs',
    'hr_leave_requests',
    'hr_salary_adjustments',
    'hr_leave_encashments',
    'hr_payroll_runs',
    'hr_payroll_chips',
    'eta_portal_documents',
    'eta_pdf_archives',
    'mobile_upload_sessions',
    'aggregates',
  ]) {
    assert.ok(opSet.has(opColl), `${opColl} must be in OPERATIONAL_COLLECTIONS_COMPLETE`);
  }

  // Insurance, KPIs, and salary change requests stay immune to general operational wipe
  for (const hrImmune of ['hr_insurance_records', 'hr_kpi_records', 'hr_salary_change_requests']) {
    assert.ok(MASTER_IMMUNE_COLLECTIONS.has(hrImmune), `${hrImmune} must be in MASTER_IMMUNE_COLLECTIONS`);
    assert.ok(!opSet.has(hrImmune), `${hrImmune} must NOT be in OPERATIONAL_COLLECTIONS_COMPLETE`);
  }

  // Server engine zeros item/raw material opening stock and resets safes/banks to openingBalance
  const engineSrc = readFileSync(new URL('../functions/system/factoryResetEngine.js', import.meta.url), 'utf8');
  assert.match(engineSrc, /caller\.isGeneralAdmin/);
  assert.match(engineSrc, /openingQtySmall:\s*0/);
  assert.match(engineSrc, /openingLotTracking:\s*\{\}/);
  assert.match(engineSrc, /baseSafeOpening/);
  assert.match(engineSrc, /shouldClearOpeningLeaveCarryover/);
  assert.match(engineSrc, /shouldZeroSafeAndBankOpeningBalances/);
  assert.match(engineSrc, /shouldUnlockOpeningBalancesConfig/);
  assert.match(engineSrc, /shouldResetEmployeeEncashmentCounters/);

  // Client FactoryResetHub invokes server callable instead of client batch deletes & removed broken Lot Audit patcher
  const hubSrc = readFileSync(new URL('../src/components/admin/FactoryResetHub.jsx', import.meta.url), 'utf8');
  assert.match(hubSrc, /systemExecuteFactoryReset/);
  assert.doesNotMatch(hubSrc, /batch\.delete\(/);
  assert.doesNotMatch(hubSrc, /handleAuditAndPatchHistoricalLots/);
});
