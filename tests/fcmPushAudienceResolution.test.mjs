import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFcmAudienceUserIds } from '../functions/system/pushNotificationEngine.js';

const USERS = [
  { id: 'u_admin', role: 'general_admin', isGeneralAdmin: true, status: 'active', departmentId: 'DEPT-MGMT' },
  { id: 'u_admin2', role: 'standard', isGeneralAdmin: true, isActive: true, departmentIds: ['DEPT-MGMT', 'DEPT-FIN'] },
  { id: 'u_purch', role: 'purchasing_manager', status: 'active', departmentId: 'DEPT-PUR' },
  { id: 'u_purch_adm', role: 'standard', isPurchasingAdmin: true, status: 'active', departmentIds: ['DEPT-PUR'] },
  { id: 'u_wh', role: 'warehouse_keeper', status: 'active', departmentId: 'DEPT-WH' },
  { id: 'u_fin', role: 'finance_manager', status: 'active', departmentIds: ['DEPT-FIN'] },
  { id: 'u_inactive', role: 'warehouse_keeper', status: 'inactive', departmentId: 'DEPT-WH' },
  { id: 'u_disabled', role: 'general_admin', isGeneralAdmin: true, isActive: false, departmentId: 'DEPT-MGMT' },
];

test('resolveFcmAudienceUserIds honors explicit targetUserIds and excludes initiator', () => {
  const ids = resolveFcmAudienceUserIds(USERS, {
    targetUserIds: ['u_wh', 'u_purch'],
    includeGeneralAdmins: false,
    excludeUserId: 'u_wh',
  });
  assert.deepEqual(ids, ['u_purch']);
});

test('resolveFcmAudienceUserIds falls back to targetRoles incl. isPurchasingAdmin and skips inactive users', () => {
  const ids = resolveFcmAudienceUserIds(USERS, {
    targetRoles: ['purchasing_manager', 'warehouse_keeper'],
    includeGeneralAdmins: false,
    excludeUserId: '',
  });
  assert.deepEqual(new Set(ids), new Set(['u_purch', 'u_purch_adm', 'u_wh']));
});

test('resolveFcmAudienceUserIds supports role "all" across all active users', () => {
  const ids = resolveFcmAudienceUserIds(USERS, {
    targetRoles: ['all'],
    excludeUserId: 'u_admin',
  });
  assert.deepEqual(
    new Set(ids),
    new Set(['u_admin2', 'u_purch', 'u_purch_adm', 'u_wh', 'u_fin'])
  );
});

test('resolveFcmAudienceUserIds resolves departmentId and departmentIds[] intersections', () => {
  const ids = resolveFcmAudienceUserIds(USERS, {
    targetDepartmentIds: ['DEPT-FIN'],
    includeGeneralAdmins: false,
  });
  assert.deepEqual(new Set(ids), new Set(['u_admin2', 'u_fin']));
});

test('resolveFcmAudienceUserIds includes General Admins when requested and isolates comment_task when false', () => {
  const withAdmins = resolveFcmAudienceUserIds(USERS, {
    targetUserIds: ['u_wh'],
    includeGeneralAdmins: true,
    excludeUserId: 'u_admin',
  });
  assert.deepEqual(new Set(withAdmins), new Set(['u_wh', 'u_admin2']));

  const isolatedCommentTask = resolveFcmAudienceUserIds(USERS, {
    targetUserIds: ['u_wh'],
    targetRoles: ['purchasing_manager'],
    includeGeneralAdmins: false,
    excludeUserId: 'u_purch',
  });
  assert.deepEqual(isolatedCommentTask, ['u_wh']);
});
