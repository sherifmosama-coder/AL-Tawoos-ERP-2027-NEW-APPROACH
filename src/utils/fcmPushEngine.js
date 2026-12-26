/**
 * Native Firebase Cloud Messaging (FCM) Web Push Engine for Al-Tawoos ERP.
 * Replaces legacy OneSignal client-side REST API engine (zero exposed secrets).
 */
import { getToken, onMessage, deleteToken } from 'firebase/messaging';
import { doc, getDoc, updateDoc, arrayUnion } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, getFirebaseMessaging } from '../firebase';

export const FIREBASE_VAPID_KEY =
  (typeof import.meta !== 'undefined' && import.meta?.env?.VITE_FIREBASE_VAPID_KEY) ||
  'BEmuc7THAsSP5Ux-5yOCxctCuQlaBSo1CB085Vl6sW4lxDuDh7wAcs9xUVUPwpXLrfw5UFMoMfexb1mP1XaUtYE';

const SW_PATH = '/firebase-messaging-sw.js';
const MAX_DEVICES_PER_USER = 5;

let swRegistrationPromise = null;
let foregroundListenerBound = false;
let currentFcmTokenCache = null;

export function detectClientDeviceType() {
  if (typeof navigator === 'undefined') return 'Desktop';
  const ua = navigator.userAgent || '';
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || isIPadOS;
  const isStandalone =
    (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    navigator.standalone === true;

  if (isIOS) return isStandalone ? 'iOS PWA' : 'iOS Safari';
  if (/Android/i.test(ua)) return isStandalone ? 'Android PWA' : 'Android';
  if (/Macintosh|Mac OS/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Desktop';
}

function detectBrowserName() {
  if (typeof navigator === 'undefined') return 'Unknown';
  const ua = navigator.userAgent || '';
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  return 'Browser';
}

export function isFcmConfigured() {
  return Boolean(FIREBASE_VAPID_KEY && !FIREBASE_VAPID_KEY.includes('PLACEHOLDER'));
}

export async function registerFcmServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (swRegistrationPromise) return swRegistrationPromise;

  swRegistrationPromise = (async () => {
    try {
      // Unregister legacy conflicting service workers if present
      const existingRegs = await navigator.serviceWorker.getRegistrations();
      for (const reg of existingRegs) {
        const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
        if (
          scriptUrl.includes('OneSignalSDKWorker') ||
          scriptUrl.includes('OneSignalSDK.sw') ||
          scriptUrl.endsWith('/service-worker.js')
        ) {
          reg.unregister().catch(() => {});
        }
      }

      const registration = await navigator.serviceWorker.register(SW_PATH, { scope: '/' });
      await navigator.serviceWorker.ready;
      return registration;
    } catch (err) {
      swRegistrationPromise = null;
      console.debug('[FCM] Service worker registration failed:', err?.message || err);
      return null;
    }
  })();

  return swRegistrationPromise;
}

export async function initFcmPush(onForegroundMessage = null) {
  if (typeof window === 'undefined') return null;
  const reg = await registerFcmServiceWorker();
  const messaging = await getFirebaseMessaging();
  if (!messaging) return reg;

  if (!foregroundListenerBound) {
    foregroundListenerBound = true;
    try {
      onMessage(messaging, (payload) => {
        if (typeof onForegroundMessage === 'function') {
          onForegroundMessage(payload);
        } else {
          window.dispatchEvent(new CustomEvent('fcm_foreground_message', { detail: payload }));
        }
      });
    } catch (err) {
      foregroundListenerBound = false;
      console.debug('[FCM] onMessage bind error:', err?.message || err);
    }
  }

  return reg;
}

export async function getCurrentFcmToken() {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return null;
  if (Notification.permission !== 'granted') return null;
  if (!isFcmConfigured()) return null;

  try {
    const registration = await registerFcmServiceWorker();
    const messaging = await getFirebaseMessaging();
    if (!messaging || !registration) return null;

    const token = await getToken(messaging, {
      vapidKey: FIREBASE_VAPID_KEY,
      serviceWorkerRegistration: registration,
    });
    if (token) currentFcmTokenCache = token;
    return token || null;
  } catch (err) {
    console.debug('[FCM] getToken note:', err?.message || err);
    return null;
  }
}

export async function syncFcmUserDevice(currentUser) {
  if (!currentUser?.id || typeof window === 'undefined') return { synced: false, reason: 'no_user' };
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return { synced: false, reason: 'permission_not_granted' };
  }

  try {
    const token = await getCurrentFcmToken();
    if (!token) return { synced: false, reason: 'no_token' };

    const deviceType = detectClientDeviceType();
    const browser = detectBrowserName();
    const nowIso = new Date().toISOString();
    const userRef = doc(db, 'users', currentUser.id);

    let existingDevices = [];
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        existingDevices = Array.isArray(snap.data()?.fcmDevices) ? snap.data().fcmDevices : [];
      }
    } catch (_) {}

    const filtered = existingDevices.filter((d) => d && d.token && d.token !== token);
    const updatedDevices = [
      { token, deviceType, browser, lastActive: nowIso },
      ...filtered,
    ].slice(0, MAX_DEVICES_PER_USER);

    const updatedTokens = Array.from(
      new Set(updatedDevices.map((d) => d.token).filter(Boolean))
    ).slice(0, MAX_DEVICES_PER_USER);

    await updateDoc(userRef, {
      fcmTokens: updatedTokens.length > 0 ? updatedTokens : arrayUnion(token),
      fcmDevices: updatedDevices,
      pushEnabled: true,
      deviceType,
      deviceLastActive: nowIso,
      lastPushTokenRefresh: nowIso,
    });

    return { synced: true, token, deviceType, browser, devicesCount: updatedDevices.length };
  } catch (err) {
    console.warn('[FCM] syncFcmUserDevice error:', err?.message || err);
    return { synced: false, reason: err?.message || 'sync_error' };
  }
}

export async function requestFcmPushPermission(currentUser = null) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return { success: false, permission: 'unsupported', reason: 'unsupported' };
  }

  try {
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return { success: false, permission, reason: permission === 'denied' ? 'denied' : 'dismissed' };
    }

    await initFcmPush();
    const syncRes = currentUser?.id
      ? await syncFcmUserDevice(currentUser)
      : { synced: true, token: await getCurrentFcmToken() };

    return {
      success: Boolean(syncRes?.token),
      permission,
      token: syncRes?.token || null,
      deviceType: syncRes?.deviceType || detectClientDeviceType(),
      devicesCount: syncRes?.devicesCount || (syncRes?.token ? 1 : 0),
      reason: syncRes?.token ? null : syncRes?.reason || 'token_unavailable',
    };
  } catch (err) {
    console.warn('[FCM] requestFcmPushPermission error:', err?.message || err);
    return { success: false, permission: Notification.permission, reason: err?.message || 'error' };
  }
}

export async function unregisterCurrentFcmDevice() {
  try {
    const messaging = await getFirebaseMessaging();
    if (messaging) {
      await deleteToken(messaging);
    }
    currentFcmTokenCache = null;
    return true;
  } catch (_) {
    return false;
  }
}

export function getCachedFcmToken() {
  return currentFcmTokenCache;
}

/**
 * Inspects live browser Notification support, Service Worker state, and iOS PWA mode.
 */
export async function getFcmClientDiagnostics() {
  const deviceType = detectClientDeviceType();
  const isIosNonPwa = deviceType === 'iOS Safari';
  const supported =
    typeof window !== 'undefined' &&
    typeof Notification !== 'undefined' &&
    'serviceWorker' in navigator;

  if (!supported) {
    return {
      supported: false,
      vapidConfigured: isFcmConfigured(),
      permission: 'unsupported',
      swState: 'unsupported',
      swScriptUrl: '',
      deviceType,
      isIosNonPwa,
    };
  }

  let swState = 'unregistered';
  let swScriptUrl = '';
  try {
    let reg = await navigator.serviceWorker.getRegistration(SW_PATH);
    if (!reg) {
      const allRegs = await navigator.serviceWorker.getRegistrations();
      reg = allRegs.find((r) => {
        const url = r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL || '';
        return url.includes('firebase-messaging-sw.js');
      });
    }
    if (reg) {
      if (reg.active) {
        swState = 'active';
        swScriptUrl = reg.active.scriptURL || SW_PATH;
      } else if (reg.waiting) {
        swState = 'waiting';
        swScriptUrl = reg.waiting.scriptURL || SW_PATH;
      } else if (reg.installing) {
        swState = 'installing';
        swScriptUrl = reg.installing.scriptURL || SW_PATH;
      }
    }
  } catch (_) {
    swState = 'unregistered';
  }

  return {
    supported: true,
    vapidConfigured: isFcmConfigured(),
    permission: Notification.permission,
    swState,
    swScriptUrl,
    deviceType,
    isIosNonPwa,
  };
}

/**
 * Removes a specific FCM token from a user's `fcmDevices` and `fcmTokens` arrays in Firestore.
 */
export async function revokeUserFcmToken(userId, tokenToRemove) {
  const cleanUid = String(userId || '').trim();
  const cleanToken = String(tokenToRemove || '').trim();
  if (!cleanUid || !cleanToken) {
    return { removed: false, remainingCount: 0 };
  }

  const userRef = doc(db, 'users', cleanUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) {
    return { removed: false, remainingCount: 0 };
  }

  const data = snap.data() || {};
  const nextDevices = (Array.isArray(data.fcmDevices) ? data.fcmDevices : []).filter(
    (d) => d && typeof d.token === 'string' && d.token.trim() !== cleanToken
  );
  const nextTokens = (Array.isArray(data.fcmTokens) ? data.fcmTokens : []).filter(
    (t) => typeof t === 'string' && t.trim() !== cleanToken
  );

  await updateDoc(userRef, {
    fcmDevices: nextDevices,
    fcmTokens: nextTokens,
    pushEnabled: nextTokens.length > 0,
  });

  if (currentFcmTokenCache === cleanToken) {
    currentFcmTokenCache = null;
  }

  return { removed: true, remainingCount: nextTokens.length };
}

/**
 * Unlinks the current browser/device: deletes the FCM token and removes it from Firestore.
 */
export async function unlinkCurrentFcmDevice(currentUser) {
  let token = currentFcmTokenCache;
  if (!token) {
    try {
      token = await getCurrentFcmToken();
    } catch (_) {
      token = null;
    }
  }

  await unregisterCurrentFcmDevice();

  if (currentUser?.id && token) {
    await revokeUserFcmToken(currentUser.id, token);
  }

  return { unlinked: true, token };
}

/**
 * Invokes `systemRunNotificationCleanupNow` callable (General Admin only).
 */
export async function runNotificationCleanupViaServer() {
  const fn = httpsCallable(functions, 'systemRunNotificationCleanupNow');
  const result = await fn({});
  return result?.data || { deletedNotifications: 0, markedOverdue: 0 };
}

/**
 * Triggers server-side evaluation of instant `record_activity` custom events for an audit log entry.
 */
export async function evaluateCustomEventAuditViaServer(auditLogId = null) {
  const fn = httpsCallable(functions, 'systemEvaluateCustomEventAudit');
  const result = await fn(auditLogId ? { auditLogId: String(auditLogId) } : {});
  return result?.data || { evaluated: 0, fired: 0 };
}

/**
 * Runs a Dry-Run preview or Live Test for any custom event rule (General Admin only).
 */
export async function testCustomEventViaServer({
  eventDef,
  routingOverride = {},
  mode = 'dry_run',
  sampleRecord = null,
} = {}) {
  const fn = httpsCallable(functions, 'systemTestCustomEvent');
  const result = await fn({
    eventDef,
    routingOverride,
    mode,
    sampleRecord,
  });
  return result?.data || null;
}

/**
 * Refreshes the single-document Landing Page Smart Watchers snapshot on demand.
 */
export async function refreshSmartWatchersViaServer({ force = false } = {}) {
  const fn = httpsCallable(functions, 'systemRefreshSmartWatchers');
  const result = await fn({ force: Boolean(force) });
  return result?.data || null;
}

/**
 * Dispatches Web Push via the authenticated Cloud Function `systemSendPushNotification`.
 * Zero secret keys ever leave the server.
 */
export async function sendFcmPushViaServer({
  targetUserIds = [],
  targetRoles = [],
  targetDepartmentIds = [],
  includeGeneralAdmins = false,
  excludeUserId = '',
  title = '',
  body = '',
  url = '',
  targetModule = '',
  targetTab = '',
  subTab = '',
  highlightId = '',
  commentThreadId = '',
  actionType = '',
  priority = 'normal',
  tag = '',
} = {}) {
  const cleanIds = Array.from(
    new Set((Array.isArray(targetUserIds) ? targetUserIds : []).map((id) => String(id || '').trim()).filter(Boolean))
  );
  const cleanRoles = Array.from(
    new Set((Array.isArray(targetRoles) ? targetRoles : []).map((r) => String(r || '').trim()).filter(Boolean))
  );
  const cleanDepts = Array.from(
    new Set((Array.isArray(targetDepartmentIds) ? targetDepartmentIds : []).map((d) => String(d || '').trim()).filter(Boolean))
  );
  const wantsDynamicAudience =
    cleanRoles.length > 0 || cleanDepts.length > 0 || includeGeneralAdmins === true;

  if ((cleanIds.length === 0 && !wantsDynamicAudience) || !String(title || '').trim()) {
    return { sentCount: 0, failedCount: 0, prunedCount: 0, skipped: true };
  }

  try {
    const fn = httpsCallable(functions, 'systemSendPushNotification');
    const result = await fn({
      targetUserIds: cleanIds.slice(0, 100),
      targetRoles: cleanRoles,
      targetDepartmentIds: cleanDepts,
      includeGeneralAdmins: includeGeneralAdmins === true,
      excludeUserId: String(excludeUserId || '').trim(),
      title: String(title).trim(),
      body: String(body || '').trim(),
      url: String(url || '').trim(),
      targetModule: String(targetModule || '').trim(),
      targetTab: String(targetTab || '').trim(),
      subTab: String(subTab || '').trim(),
      highlightId: String(highlightId || '').trim(),
      commentThreadId: String(commentThreadId || '').trim(),
      actionType: String(actionType || '').trim(),
      priority: String(priority || 'normal').trim(),
      tag: String(tag || '').trim(),
    });
    return result?.data || { sentCount: 0, failedCount: 0, prunedCount: 0 };
  } catch (err) {
    console.warn('[FCM] systemSendPushNotification error:', err?.message || err);
    return { sentCount: 0, failedCount: 0, prunedCount: 0, error: err?.message || 'call_failed' };
  }
}
