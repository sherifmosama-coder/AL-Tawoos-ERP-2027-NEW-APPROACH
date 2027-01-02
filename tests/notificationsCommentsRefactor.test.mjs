import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isManuallyCompletableActionType,
  applySsotOverrideToServerAudience,
} from '../functions/system/pushNotificationEngine.js';
import { buildCanonicalHash } from '../src/utils/urlRouting.js';

// Pure helper unit tests + static verification of refactored client engines
// (avoids importing browser-only firebase modules directly in Node).

test('isManuallyCompletableActionType allows only comment tasks, low-stock, and custom alerts', () => {
  // Allowed manually from header "Done" button
  assert.equal(isManuallyCompletableActionType('comment_task'), true);
  assert.equal(isManuallyCompletableActionType('stock_level_reorder'), true);
  assert.equal(isManuallyCompletableActionType('stock_level_critical'), true);
  assert.equal(isManuallyCompletableActionType('stock_level_out_of_stock'), true);
  assert.equal(isManuallyCompletableActionType('warehouse_replenishment_needed'), true);
  assert.equal(isManuallyCompletableActionType('custom_late_shipment'), true);
  assert.equal(isManuallyCompletableActionType('record_activity'), true);

  // Blocked — MUST be resolved inside source ERP document
  assert.equal(isManuallyCompletableActionType('po_approval'), false);
  assert.equal(isManuallyCompletableActionType('po_pending_approval'), false);
  assert.equal(isManuallyCompletableActionType('fg_inward_verification'), false);
  assert.equal(isManuallyCompletableActionType('stock_transfer_verification'), false);
  assert.equal(isManuallyCompletableActionType('hr_payroll_pending_approval'), false);
  assert.equal(isManuallyCompletableActionType('approve_cash_voucher'), false);
  assert.equal(isManuallyCompletableActionType('hr_leave_pending_approval'), false);
  assert.equal(isManuallyCompletableActionType(''), false);
});

test('applySsotOverrideToServerAudience keeps sole approver with allowCreatorAction: true', () => {
  const users = [
    { id: 'u_admin', role: 'general_admin', isGeneralAdmin: true, status: 'active', isActive: true },
    { id: 'u_staff', role: 'standard', isGeneralAdmin: false, status: 'active', isActive: true },
  ];

  // Sole admin creates payroll approval targeting general_admin
  const soleDefault = applySsotOverrideToServerAudience(users, null, {
    fallbackRoles: ['general_admin'],
    fallbackIncludeGeneralAdmins: true,
    excludeUserId: 'u_admin',
  });
  assert.equal(soleDefault.enabled, true);
  assert.equal(soleDefault.allowCreatorAction, true);
  assert.deepEqual(soleDefault.targetUserIds, ['u_admin']);

  // Custom mode targeting ONLY creator
  const soleCustom = applySsotOverrideToServerAudience(
    users,
    { enabled: true, mode: 'custom', userIds: ['u_admin'], includeGeneralAdmins: false },
    { excludeUserId: 'u_admin' }
  );
  assert.equal(soleCustom.allowCreatorAction, true);
  assert.deepEqual(soleCustom.targetUserIds, ['u_admin']);

  // Multiple admins: creator IS excluded and allowCreatorAction is false
  const multiUsers = [
    ...users,
    { id: 'u_admin2', role: 'general_admin', isGeneralAdmin: true, status: 'active', isActive: true },
  ];
  const multiRes = applySsotOverrideToServerAudience(multiUsers, null, {
    fallbackRoles: ['general_admin'],
    fallbackIncludeGeneralAdmins: true,
    excludeUserId: 'u_admin',
  });
  assert.equal(multiRes.allowCreatorAction, false);
  assert.deepEqual(multiRes.targetUserIds, ['u_admin2']);
});

test('buildCanonicalHash preserves highlight and commentThread across custom and default tabs', () => {
  const p = new URLSearchParams({ highlight: 'SO-0003', commentThread: 'th_sales_orders_SO-0003_1', bogus: 'drop_me' });

  const salesHash = buildCanonicalHash('sales_orders', 'sales', p);
  assert.ok(salesHash.includes('highlight=SO-0003'), `Expected highlight in ${salesHash}`);
  assert.ok(salesHash.includes('commentThread=th_sales_orders_SO-0003_1'), `Expected commentThread in ${salesHash}`);
  assert.ok(!salesHash.includes('bogus='), `Unexpected bogus param in ${salesHash}`);

  const cashHash = buildCanonicalHash('cash_safes', 'finance', p);
  assert.ok(cashHash.includes('highlight=SO-0003'), `Expected highlight in ${cashHash}`);
  assert.ok(cashHash.includes('commentThread=th_sales_orders_SO-0003_1'), `Expected commentThread in ${cashHash}`);
});

test('notification & comment engines satisfy structural contracts (data-only FCM, no comment bell dupes, strict device binding)', () => {
  const pushSrc = readFileSync(new URL('../functions/system/pushNotificationEngine.js', import.meta.url), 'utf8');
  assert.ok(!pushSrc.includes('webpush: {\n        notification:'), 'FCM must be data-only (no duplicate webpush.notification)');
  assert.ok(pushSrc.includes('export const systemRegisterFcmToken'));
  assert.ok(pushSrc.includes('export const systemUnregisterFcmToken'));
  assert.ok(pushSrc.includes('export const systemReconcilePendingActions'));

  const appSrc = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('syncFcmUserDevice(authenticatedErpUser)'), 'FCM must bind strictly to authenticatedErpUser');
  assert.ok(!appSrc.includes('syncFcmUserDevice(currentUser)'), 'FCM must NEVER bind to dev persona currentUser');
  assert.ok(appSrc.includes('unlinkCurrentFcmDevice()'), 'Sign-out must unlink FCM token');
  assert.ok(appSrc.includes("msg.type !== 'NOTIFICATION_CLICK'"), 'App.jsx must handle SW NOTIFICATION_CLICK');

  const topSrc = readFileSync(new URL('../src/components/TopNavbar.jsx', import.meta.url), 'utf8');
  assert.ok(topSrc.includes('commentStats?.unreadMessagesCount'), 'Comments badge must use unreadMessagesCount only');
  assert.ok(topSrc.includes('isManuallyCompletableAction(act.actionType)'), 'Manual Done button must be gated');
  assert.ok(topSrc.includes("setNotifFilterTab('unread')"), 'Notifications dropdown must have Unread/All tabs');

  const commentEngineSrc = readFileSync(new URL('../src/utils/commentEngine.js', import.meta.url), 'utf8');
  assert.ok(commentEngineSrc.includes('export function canUserWriteOnTab'));
  assert.ok(commentEngineSrc.includes('export function isCommentMessageUnreadForUser'));
  assert.ok(!commentEngineSrc.includes("type: 'comment_added'"), 'comment_added must NOT write to system_notifications');
  assert.ok(!commentEngineSrc.includes("type: 'comment_reply'"), 'comment_reply must NOT write to system_notifications');
  assert.ok(commentEngineSrc.includes('replaceTargetUserIds: true'), 'comment tasks must replace assignees instead of re-merging completed users');

  const stocktakeSrc = readFileSync(new URL('../functions/inventory/fgStocktakeEngine.js', import.meta.url), 'utf8');
  assert.ok(!stocktakeSrc.includes('queueRef, { status: "resolved"'), 'fgStocktakeEngine must not write invalid status "resolved" to user_actions_queue');

  const swSrc = readFileSync(new URL('../public/firebase-messaging-sw.js', import.meta.url), 'utf8');
  assert.ok(swSrc.includes('data.title || notif.title'), 'SW must prefer data-only payload fields');
});
