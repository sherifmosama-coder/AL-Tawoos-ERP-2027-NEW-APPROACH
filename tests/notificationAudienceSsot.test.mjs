import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_EVENT_CATALOG,
  WORKFLOW_EVENTS_BY_KEY,
  WORKFLOW_MODULE_GROUPS,
  canonicalizeEventKey,
  getEventAliases,
  getEventTriggerDescription,
  getEffectiveEventKind,
  getRecordScopeMeta,
  isStrictlyRecordScopedEvent,
  isEventRuleCustomized,
  resolveTargetUsers,
} from '../src/utils/routingEngine.js';
import {
  canonicalizeServerEventKey,
  applySsotOverrideToServerAudience,
} from '../functions/system/pushNotificationEngine.js';

const DEPARTMENTS = [
  { id: 'DEPT-MGMT', code: 'MGMT', nameAr: 'الإدارة' },
  { id: 'DEPT-PUR', code: 'PUR', nameAr: 'المشتريات' },
  { id: 'DEPT-WH', code: 'WH', nameAr: 'المخازن' },
  { id: 'DEPT-FIN', code: 'FIN', nameAr: 'المالية' },
];

const USERS = [
  { id: 'u_admin', role: 'general_admin', isGeneralAdmin: true, status: 'active', departmentId: 'DEPT-MGMT', name: 'Admin' },
  { id: 'u_purch', role: 'purchasing_manager', status: 'active', departmentId: 'DEPT-PUR', name: 'Purch Mgr' },
  { id: 'u_wh', role: 'warehouse_keeper', status: 'active', departmentId: 'DEPT-WH', name: 'WH Keeper' },
  { id: 'u_fin', role: 'finance_manager', status: 'active', departmentId: 'DEPT-FIN', name: 'Fin Mgr' },
  { id: 'u_acct', role: 'accountant', status: 'active', departmentId: 'DEPT-FIN', name: 'Accountant' },
];

test('canonical catalog includes all previously missing live workflow events and opening_balances group', () => {
  assert.ok(WORKFLOW_MODULE_GROUPS.some((g) => g.id === 'opening_balances'));
  for (const key of [
    'truck_dispatch_exception_approval',
    'liquid_tank_qa',
    'confirm_inter_safe_transfer',
    'dues_cash_payment_finalize',
    'opening_balance_ready_for_review',
  ]) {
    assert.ok(WORKFLOW_EVENTS_BY_KEY[key], `Missing catalog event: ${key}`);
  }
  assert.ok(WORKFLOW_EVENT_CATALOG.length >= 45);
});

test('client and server alias maps match identically', () => {
  const aliases = [
    ['po_approval', 'po_pending_approval'],
    ['stock_transfer_verification', 'stock_transfer_pending_receive'],
    ['fg_inward_verification', 'fg_inward_pending_receipt'],
    ['faulty_fg_floor_confirm', 'faulty_fg_return_logged'],
    ['approve_cash_voucher', 'cash_voucher_pending_approval'],
    ['truck_return_wh_confirm', 'trip_return_expected_warehouse'],
    ['truck_return_accountant_review', 'trip_return_variance_accounting'],
  ];
  for (const [legacy, canonical] of aliases) {
    assert.equal(canonicalizeEventKey(legacy), canonical);
    assert.equal(canonicalizeServerEventKey(legacy), canonical);
  }
  assert.deepEqual(getEventAliases('po_pending_approval'), ['po_approval']);
});

test('isEventRuleCustomized detects 3-Layer defaults vs customized or disabled rules', () => {
  const ev = WORKFLOW_EVENTS_BY_KEY.po_pending_approval;
  assert.equal(isEventRuleCustomized(undefined, ev), false);
  assert.equal(isEventRuleCustomized({ mode: 'auto_permission', enabled: true }, ev), false);
  assert.equal(isEventRuleCustomized({ mode: 'auto_permission', enabled: true, includeGeneralAdmins: true }, ev), false);
  assert.equal(isEventRuleCustomized({ enabled: false }, ev), true);
  assert.equal(isEventRuleCustomized({ mode: 'custom', userIds: ['u_fin'] }, ev), true);
  assert.equal(isEventRuleCustomized({ mode: 'auto_permission', ccUserIds: ['u_wh'] }, ev), true);
  assert.equal(isEventRuleCustomized({ mode: 'auto_permission', departmentIds: ['DEPT-FIN'] }, ev), true);
  assert.equal(isEventRuleCustomized({ mode: 'auto_permission', includeGeneralAdmins: false }, ev), true);
});

test('resolveTargetUsers obeys custom userIds-only mode and alias lookup', () => {
  const res = resolveTargetUsers({
    eventKey: 'po_approval', // legacy alias -> po_pending_approval
    users: USERS,
    departments: DEPARTMENTS,
    eventRoutingOverrides: {
      po_pending_approval: {
        enabled: true,
        mode: 'custom',
        userIds: ['u_fin'],
        departmentIds: [],
        includeGeneralAdmins: false,
      },
    },
  });
  assert.equal(res.enabled, true);
  assert.deepEqual(res.targetUserIds, ['u_fin']);
});

test('resolveTargetUsers treats ccUserIds and departmentIds as additive in 3-Layer mode', () => {
  const departmentOverrides = {
    'DEPT-WH': { actions: { 'purchase_orders.canApprove': false } },
    'DEPT-FIN': { actions: { 'purchase_orders.canApprove': false } },
  };
  const baseline = resolveTargetUsers({
    eventKey: 'po_pending_approval',
    users: USERS,
    departments: DEPARTMENTS,
    departmentOverrides,
    eventRoutingOverrides: {},
  });
  assert.ok(baseline.targetUserIds.includes('u_admin'));
  assert.ok(baseline.targetUserIds.includes('u_purch'));
  assert.ok(!baseline.targetUserIds.includes('u_wh'));
  assert.ok(!baseline.targetUserIds.includes('u_acct'));

  const withExtras = resolveTargetUsers({
    eventKey: 'po_pending_approval',
    users: USERS,
    departments: DEPARTMENTS,
    departmentOverrides,
    eventRoutingOverrides: {
      po_pending_approval: {
        enabled: true,
        mode: 'auto_permission',
        ccUserIds: ['u_wh'],
        departmentIds: ['DEPT-FIN'],
      },
    },
  });
  assert.ok(withExtras.targetUserIds.includes('u_admin'));
  assert.ok(withExtras.targetUserIds.includes('u_purch'));
  assert.ok(withExtras.targetUserIds.includes('u_wh'));
  assert.ok(withExtras.targetUserIds.includes('u_fin'));
  assert.ok(withExtras.targetUserIds.includes('u_acct'));
});

test('resolveTargetUsers suppresses all recipients when event is disabled in SSOT', () => {
  const res = resolveTargetUsers({
    eventKey: 'truck_dispatch_exception_approval',
    users: USERS,
    departments: DEPARTMENTS,
    eventRoutingOverrides: {
      truck_dispatch_exception_approval: { enabled: false },
    },
  });
  assert.equal(res.enabled, false);
  assert.deepEqual(res.targetUserIds, []);
});

test('applySsotOverrideToServerAudience supports default, disabled, custom userIds, and additive ccUserIds', () => {
  const def = applySsotOverrideToServerAudience(USERS, null, {
    fallbackRoles: ['finance_manager'],
    fallbackIncludeGeneralAdmins: true,
    excludeUserId: '',
  });
  assert.equal(def.enabled, true);
  assert.equal(def.customized, false);
  assert.deepEqual(new Set(def.targetUserIds), new Set(['u_admin', 'u_fin']));

  const disabled = applySsotOverrideToServerAudience(USERS, { enabled: false }, {
    fallbackRoles: ['general_admin'],
  });
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.targetUserIds, []);

  const customOnly = applySsotOverrideToServerAudience(
    USERS,
    { enabled: true, mode: 'custom', userIds: ['u_wh', 'u_acct'], includeGeneralAdmins: false },
    { fallbackRoles: ['general_admin'], excludeUserId: 'u_wh' }
  );
  assert.equal(customOnly.enabled, true);
  assert.equal(customOnly.customized, true);
  assert.deepEqual(customOnly.targetUserIds, ['u_acct']);

  const additive = applySsotOverrideToServerAudience(
    USERS,
    { enabled: true, mode: 'auto_permission', ccUserIds: ['u_wh'], includeGeneralAdmins: false },
    { fallbackRoles: ['finance_manager'], fallbackIncludeGeneralAdmins: true }
  );
  assert.equal(additive.enabled, true);
  assert.equal(additive.customized, true);
  assert.deepEqual(new Set(additive.targetUserIds), new Set(['u_fin', 'u_wh']));
});

test('every catalog event has a non-empty AR and EN single-line trigger description', () => {
  for (const ev of WORKFLOW_EVENT_CATALOG) {
    const ar = getEventTriggerDescription(ev, true);
    const en = getEventTriggerDescription(ev, false);
    assert.ok(ar && ar.trim().length > 10, `Missing AR trigger for ${ev.key}`);
    assert.ok(en && en.trim().length > 10, `Missing EN trigger for ${ev.key}`);
  }
  const customDesc = getEventTriggerDescription(
    { isCustom: true, triggerType: 'scheduled_condition', scheduleHour: 8, collection: 'purchase_orders' },
    false
  );
  assert.match(customDesc, /08:00/);
  assert.match(customDesc, /purchase_orders/);
});

test('excludedUserIds removes default users (including General Admin) on both client and server', () => {
  const ev = WORKFLOW_EVENTS_BY_KEY.po_pending_approval;
  const rule = { mode: 'auto_permission', enabled: true, excludedUserIds: ['u_admin', 'u_purch'] };
  assert.equal(isEventRuleCustomized(rule, ev), true);

  const clientRes = resolveTargetUsers({
    eventKey: 'po_pending_approval',
    users: USERS,
    departments: DEPARTMENTS,
    eventRoutingOverrides: { po_pending_approval: rule },
  });
  assert.ok(!clientRes.targetUserIds.includes('u_admin'));
  assert.ok(!clientRes.targetUserIds.includes('u_purch'));

  const serverRes = applySsotOverrideToServerAudience(USERS, rule, {
    fallbackRoles: ['purchasing_manager', 'finance_manager'],
    fallbackIncludeGeneralAdmins: true,
  });
  assert.equal(serverRes.customized, true);
  assert.equal(serverRes.includeGeneralAdmins, false);
  assert.deepEqual(serverRes.targetRoles, []);
  assert.deepEqual(serverRes.targetDepartmentIds, []);
  assert.deepEqual(serverRes.targetUserIds, ['u_fin']);
});

test('kindOverride switches between action_required and notification cleanly on client and server', () => {
  const poEv = WORKFLOW_EVENTS_BY_KEY.po_pending_approval; // default: action_required
  assert.equal(getEffectiveEventKind(poEv, null), 'action_required');
  assert.equal(getEffectiveEventKind(poEv, { kindOverride: 'action_required' }), 'action_required');
  assert.equal(isEventRuleCustomized({ kindOverride: 'action_required' }, poEv), false);

  const switchedRule = { mode: 'auto_permission', enabled: true, kindOverride: 'notification' };
  assert.equal(getEffectiveEventKind(poEv, switchedRule), 'notification');
  assert.equal(isEventRuleCustomized(switchedRule, poEv), true);

  const serverSwitched = applySsotOverrideToServerAudience(USERS, switchedRule, {
    fallbackRoles: ['purchasing_manager'],
    fallbackIncludeGeneralAdmins: true,
  });
  assert.equal(serverSwitched.kindOverride, 'notification');
  assert.equal(serverSwitched.customized, true);
  assert.equal(serverSwitched.enabled, true);

  const notifEv = WORKFLOW_EVENTS_BY_KEY.sales_order_approved; // default: notification
  assert.equal(getEffectiveEventKind(notifEv, { kindOverride: 'action_required' }), 'action_required');
  assert.equal(isEventRuleCustomized({ kindOverride: 'action_required' }, notifEv), true);
});

test('record-scoped events are classified accurately and onlyExplicitUsers honors admin GM CC opt-in', () => {
  for (const key of [
    'hr_leave_decision',
    'hr_kpi_published',
    'hr_adjustment_rejected',
    'comment_added',
    'comment_reply',
    'comment_task',
  ]) {
    assert.equal(isStrictlyRecordScopedEvent(key), true, `${key} should be strictly record-scoped`);
    const meta = getRecordScopeMeta(key);
    assert.ok(meta?.shortAr && meta?.shortEn && meta?.detailAr && meta?.detailEn);
  }

  for (const key of [
    'stock_transfer_pending_receive',
    'confirm_inter_safe_transfer',
    'trip_return_order_settlement_task',
  ]) {
    assert.equal(isStrictlyRecordScopedEvent(key), false, `${key} should be hint-only`);
    assert.equal(getRecordScopeMeta(key)?.hintOnly, true);
  }

  // Runtime leave decision strictly targets requester unless admin opts into GM / CC
  const onlyOwner = resolveTargetUsers({
    eventKey: 'hr_leave_decision',
    explicitUserIds: ['u_acct'],
    onlyExplicitUsers: true,
    users: USERS,
    departments: DEPARTMENTS,
    eventRoutingOverrides: {},
  });
  assert.deepEqual(onlyOwner.targetUserIds, ['u_acct']);

  const withGmAndCc = resolveTargetUsers({
    eventKey: 'hr_leave_decision',
    explicitUserIds: ['u_acct'],
    onlyExplicitUsers: true,
    users: USERS,
    departments: DEPARTMENTS,
    eventRoutingOverrides: {
      hr_leave_decision: {
        mode: 'auto_permission',
        includeGeneralAdmins: true,
        ccUserIds: ['u_fin'],
      },
    },
  });
  assert.deepEqual(new Set(withGmAndCc.targetUserIds), new Set(['u_acct', 'u_admin', 'u_fin']));
});
