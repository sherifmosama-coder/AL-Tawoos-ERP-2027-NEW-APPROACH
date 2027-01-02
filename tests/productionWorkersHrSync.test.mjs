import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildProductionWorkerPool,
  isEmployeeEligibleForProduction,
  isEmployeeQualityEligible,
  resolveProductionWorkerFromPool,
} from '../src/utils/personnelDirectory.js';

const SAMPLE_HR = [
  { id: 'EMP-001', employeeCode: 'EMP-001', nameAr: 'شريف', status: 'active', departmentIds: ['DEPT-EXEC'], operationalTags: ['admin'], isSystemUser: true, linkedUserId: 'USR-001' },
  { id: 'EMP-003', employeeCode: 'EMP-003', nameAr: 'اسلام عادل', status: 'active', departmentIds: ['DEPT-PROD', 'DEPT-MAINT'], operationalTags: ['admin', 'supervisor'], isSystemUser: true, linkedUserId: 'USR-003' },
  { id: 'EMP-005', employeeCode: 'EMP-005', nameAr: 'فريد شوقي', status: 'active', departmentIds: ['DEPT-FIN'], operationalTags: ['accounting', 'admin'], isSystemUser: true, linkedUserId: 'USR-005' },
  { id: 'EMP-006', employeeCode: 'EMP-006', nameAr: 'عرفة', status: 'active', departmentIds: ['DEPT-PROD'], operationalTags: ['operator', 'supervisor'], isSystemUser: true, linkedUserId: 'USR-006' },
  { id: 'EMP-007', employeeCode: 'EMP-007', nameAr: 'نورا', status: 'active', departmentIds: ['DEPT-QC', 'DEPT-PROD'], operationalTags: ['quality', 'admin'], isSystemUser: true, linkedUserId: 'USR-007' },
  { id: 'EMP-008', employeeCode: 'EMP-008', nameAr: 'باسم جلال', status: 'active', departmentIds: ['DEPT-WH'], operationalTags: ['supervisor'], isSystemUser: true, linkedUserId: 'USR-008' },
  { id: 'EMP-009', employeeCode: 'EMP-009', nameAr: 'فاطمة ثابت', status: 'active', departmentIds: ['DEPT-PROD'], operationalTags: ['operator'], jobTitle: 'عامل تشغيل', isSystemUser: false },
  { id: 'EMP-018', employeeCode: 'EMP-018', nameAr: 'ابراهيم سائق', status: 'active', departmentIds: ['DEPT-SALES'], operationalTags: ['driver'], isSystemUser: false },
  { id: 'EMP-023', employeeCode: 'EMP-023', nameAr: 'شريك', status: 'active', departmentIds: ['DEPT-EXEC'], operationalTags: ['accounting'], isSystemUser: false },
  { id: 'EMP-099', employeeCode: 'EMP-099', nameAr: 'موظف غير نشط', status: 'inactive', isActive: false, departmentIds: ['DEPT-PROD'], operationalTags: ['operator'] },
  { id: 'RENTAL-DRIVER-DEFAULT', nameAr: 'سائق إيجار', status: 'active', isRentalPlaceholder: true, departmentIds: ['DEPT-PROD'], operationalTags: ['operator'] },
];

test('buildProductionWorkerPool filters strictly to eligible active non-placeholder HR staff', () => {
  const pool = buildProductionWorkerPool({ employees: SAMPLE_HR, isAr: true });
  const ids = pool.map((w) => w.id).sort();

  assert.deepEqual(ids, ['EMP-003', 'EMP-006', 'EMP-007', 'EMP-008', 'EMP-009']);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'EMP-001')), false);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'EMP-005')), false);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'EMP-018')), false);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'EMP-023')), false);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'EMP-099')), false);
  assert.equal(isEmployeeEligibleForProduction(SAMPLE_HR.find((e) => e.id === 'RENTAL-DRIVER-DEFAULT')), false);

  // Deduplication: passing the same employee twice yields a single entry
  const deduped = buildProductionWorkerPool({ employees: [...SAMPLE_HR, SAMPLE_HR[1]], isAr: true });
  assert.equal(deduped.filter((w) => w.id === 'EMP-003').length, 1);

  // Real HR subtitle (never temp/manual)
  const fatma = pool.find((w) => w.id === 'EMP-009');
  assert.ok(fatma.role && !fatma.role.includes('عامل مؤقت') && !fatma.role.includes('Manual'));

  // QC eligibility
  assert.equal(isEmployeeQualityEligible(SAMPLE_HR.find((e) => e.id === 'EMP-007')), true);
  assert.equal(pool.find((w) => w.id === 'EMP-007').isQuality, true);
  assert.equal(pool.find((w) => w.id === 'EMP-009').isQuality, false);

  // Legacy USR-* -> EMP-* resolution
  assert.equal(resolveProductionWorkerFromPool('USR-003', pool)?.id, 'EMP-003');
  assert.equal(resolveProductionWorkerFromPool('EMP-009', pool)?.id, 'EMP-009');
  assert.equal(resolveProductionWorkerFromPool('wrk_manual_12345', pool), null);
});

test('WorkOrdersMaster and ProductionProcessesMaster enforce HR SSOT with no temp/manual worker CRUD', () => {
  const woSrc = readFileSync(new URL('../src/components/WorkOrdersMaster.jsx', import.meta.url), 'utf8');
  assert.ok(woSrc.includes('buildProductionWorkerPool'), 'WorkOrdersMaster must use buildProductionWorkerPool');
  assert.ok(woSrc.includes('resolveProductionWorkerFromPool'), 'WorkOrdersMaster must use resolveProductionWorkerFromPool');
  assert.ok(!woSrc.includes('عامل مؤقت'), 'WorkOrdersMaster must not label HR workers as عامل مؤقت');
  assert.ok(!woSrc.includes('Quick Add Manual Worker'), 'WorkOrdersMaster must remove Quick Add Manual Worker modal');
  assert.ok(!woSrc.includes('handleQuickAddManualWorker'), 'WorkOrdersMaster must remove handleQuickAddManualWorker');

  const ppSrc = readFileSync(new URL('../src/components/ProductionProcessesMaster.jsx', import.meta.url), 'utf8');
  assert.ok(ppSrc.includes('buildProductionWorkerPool'), 'ProductionProcessesMaster must use buildProductionWorkerPool');
  assert.ok(ppSrc.includes('#employees?module=hr'), 'ProductionProcessesMaster roster drawer must link to #employees?module=hr');
  assert.ok(!ppSrc.includes('handleAddManualWorker'), 'ProductionProcessesMaster must not add workers directly');
  assert.ok(!ppSrc.includes('handleDeleteWorker'), 'ProductionProcessesMaster must not delete workers directly');
});
