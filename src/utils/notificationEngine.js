import { db, functions } from '../firebase';
import { httpsCallable } from 'firebase/functions';
import {
  sendFcmPushViaServer,
  requestFcmPushPermission,
  registerFcmServiceWorker,
  syncFcmUserDevice,
} from './fcmPushEngine';
import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
  arrayUnion
} from 'firebase/firestore';
import { resolveTargetUsers, WORKFLOW_EVENTS_BY_KEY, canonicalizeEventKey, getEffectiveEventKind } from './routingEngine';

// Lightweight 15-second cache for SSOT routing overrides so direct callers
// (createActionRequired / createNotification) obey General Admin SSOT rules
// with zero extra Firestore round-trips per burst.
let _ssotCache = { fetchedAt: 0, cfg: null, perms: null, users: null, employees: null, departments: null };
const SSOT_CACHE_TTL_MS = 15_000;

export function invalidateNotificationsSsotCache() {
  _ssotCache.fetchedAt = 0;
}

if (typeof window !== 'undefined') {
  window.addEventListener('app_notifications_ssot_updated', () => {
    invalidateNotificationsSsotCache();
  });
}

export const MANUALLY_COMPLETABLE_ACTION_TYPES = new Set([
  'comment_task',
  'stock_level_reorder',
  'stock_level_critical',
  'stock_level_out_of_stock',
  'warehouse_replenishment_needed',
]);

/**
 * Returns true ONLY for tasks/alerts that may be cleared via the header's manual "Done" button.
 * Business document approvals (PO, GRN, Transfer, FG Inward, Cash Voucher, Payroll, etc.)
 * MUST be acted on inside their source document.
 */
export function isManuallyCompletableAction(actionType) {
  const key = String(actionType || '').trim();
  if (!key) return false;
  if (MANUALLY_COMPLETABLE_ACTION_TYPES.has(key)) return true;
  if (key.startsWith('custom_') || key === 'record_activity') return true;
  return false;
}

let _lastServerReconcileMs = 0;
const RECONCILE_DEBOUNCE_MS = 60_000;

async function ensureSsotCacheLoaded() {
  const now = Date.now();
  if (!_ssotCache.cfg || now - _ssotCache.fetchedAt > SSOT_CACHE_TTL_MS) {
    const [notifCfgSnap, permsSnap, usersSnap, empsSnap, deptsSnap] = await Promise.all([
      getDoc(doc(db, 'system_config', 'notifications_config')),
      getDoc(doc(db, 'system_config', 'permissions')),
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'employees')),
      getDocs(collection(db, 'departments')),
    ]);
    _ssotCache = {
      fetchedAt: now,
      cfg: notifCfgSnap.exists() ? (notifCfgSnap.data() || {}) : {},
      perms: permsSnap.exists() ? (permsSnap.data() || {}) : {},
      users: usersSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      employees: empsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      departments: deptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  }
  return _ssotCache;
}

function expandAudienceToConcreteUserIds({
  users = [],
  explicitUserIds = [],
  targetDepartmentIds = [],
  targetRoles = [],
  includeGeneralAdmins = false,
  excludeActorId = '',
}) {
  const out = new Set((Array.isArray(explicitUserIds) ? explicitUserIds : []).map((v) => String(v || '').trim()).filter(Boolean));
  const cleanDepts = (Array.isArray(targetDepartmentIds) ? targetDepartmentIds : []).map((v) => String(v || '').trim()).filter(Boolean);
  const cleanRoles = (Array.isArray(targetRoles) ? targetRoles : []).map((v) => String(v || '').trim()).filter(Boolean);
  const hasAll = cleanRoles.includes('all');
  const excl = String(excludeActorId || '').trim();

  users.forEach((u) => {
    if (!u?.id) return;
    if (u.status === 'inactive' || u.isActive === false) return;
    if (cleanDepts.length > 0) {
      const uDepts = new Set([u.departmentId, ...(Array.isArray(u.departmentIds) ? u.departmentIds : [])].filter(Boolean));
      if (cleanDepts.some((d) => uDepts.has(d))) out.add(u.id);
    }
    if (includeGeneralAdmins && (u.isGeneralAdmin === true || u.role === 'general_admin')) {
      out.add(u.id);
    }
    if (hasAll || (cleanRoles.length > 0 && explicitUserIds.length === 0 && cleanDepts.length === 0)) {
      if (hasAll || cleanRoles.includes(u.role) || (u.isPurchasingAdmin && cleanRoles.includes('purchasing_manager'))) {
        out.add(u.id);
      }
    }
  });

  let allowCreatorAction = false;
  if (excl && excl !== 'system' && out.has(excl)) {
    const withoutCreator = Array.from(out).filter((id) => id !== excl);
    if (withoutCreator.length === 0) {
      // Sole eligible approver created the action — keep visible so workflow is never orphaned
      allowCreatorAction = true;
    } else {
      out.delete(excl);
    }
  }
  return { userIds: Array.from(out), allowCreatorAction };
}

async function resolveClientSsotOverride(rawEventKey, { excludeActorId = '', fallbackTargetUserIds = [], fallbackTargetDepartmentIds = [], fallbackTargetRoles = [], fallbackIncludeGeneralAdmins = true } = {}) {
  const canonicalKey = canonicalizeEventKey(rawEventKey);
  if (!canonicalKey) {
    return { applied: false, enabled: true };
  }
  try {
    const cache = await ensureSsotCacheLoaded();
    const overrides = cache.cfg?.eventRoutingOverrides || {};
    const rule = overrides[canonicalKey] || overrides[String(rawEventKey || '').trim()] || null;
    const isCatalogEvent = Boolean(WORKFLOW_EVENTS_BY_KEY[canonicalKey]);
    if (!rule && !isCatalogEvent) {
      return { applied: false, enabled: true };
    }

    if (rule?.enabled === false) {
      return { applied: true, enabled: false, targetUserIds: [], targetDepartmentIds: [], targetRoles: [], includeGeneralAdmins: false, allowCreatorAction: false };
    }

    const resolved = resolveTargetUsers({
      eventKey: canonicalKey,
      explicitUserIds: fallbackTargetUserIds,
      excludeActorId: excludeActorId && excludeActorId !== 'system' ? excludeActorId : null,
      users: cache.users || [],
      employees: cache.employees || [],
      departments: cache.departments || [],
      departmentOverrides: cache.perms?.departmentOverrides || {},
      userOverrides: cache.perms?.userOverrides || {},
      eventRoutingOverrides: overrides,
      customEvents: Array.isArray(cache.cfg?.customEvents) ? cache.cfg.customEvents : [],
    });

    // Sole-approver safety: if excluding the actor leaves 0 recipients, re-run without exclusion
    let finalUserIds = Array.isArray(resolved.targetUserIds) ? resolved.targetUserIds : [];
    let allowCreatorAction = false;
    if (finalUserIds.length === 0 && excludeActorId && excludeActorId !== 'system') {
      const preExcl = resolveTargetUsers({
        eventKey: canonicalKey,
        explicitUserIds: fallbackTargetUserIds,
        excludeActorId: null,
        users: cache.users || [],
        employees: cache.employees || [],
        departments: cache.departments || [],
        departmentOverrides: cache.perms?.departmentOverrides || {},
        userOverrides: cache.perms?.userOverrides || {},
        eventRoutingOverrides: overrides,
        customEvents: Array.isArray(cache.cfg?.customEvents) ? cache.cfg.customEvents : [],
      });
      if ((preExcl.targetUserIds || []).includes(excludeActorId)) {
        finalUserIds = preExcl.targetUserIds;
        allowCreatorAction = true;
      }
    }

    const isCustomMode = rule?.mode === 'custom';
    const hasExcludedUsers = Array.isArray(rule?.excludedUserIds) && rule.excludedUserIds.length > 0;
    const strictUserList = isCustomMode || hasExcludedUsers;
    const kindOverride =
      rule?.kindOverride === 'action_required' || rule?.kindOverride === 'notification'
        ? rule.kindOverride
        : null;
    return {
      applied: true,
      enabled: resolved.enabled,
      kindOverride,
      allowCreatorAction,
      targetUserIds: finalUserIds,
      targetDepartmentIds: hasExcludedUsers
        ? []
        : resolved.targetDepartmentIds.length > 0
        ? resolved.targetDepartmentIds
        : isCustomMode
        ? []
        : fallbackTargetDepartmentIds,
      targetRoles: strictUserList ? [] : (isCatalogEvent ? [] : fallbackTargetRoles),
      includeGeneralAdmins: hasExcludedUsers
        ? false
        : resolved.includeGeneralAdmins !== undefined
        ? resolved.includeGeneralAdmins
        : fallbackIncludeGeneralAdmins,
      routingMode: resolved.mode,
    };
  } catch (err) {
    console.debug('[SSOT] Fallback to caller audience for', canonicalKey, err?.message || err);
    return { applied: false, enabled: true };
  }
}
import { buildCanonicalHash } from './urlRouting';

// =========================================================================
// 1. SOUND & AUDIO ALERT (Web Audio API Synthesizer)
// =========================================================================

/**
 * Generates an elegant soft marimba chime using the browser's Web Audio API.
 * Requires 0 external audio files and works instantly across desktop and mobile browsers.
 */
export function playNotificationSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    // Dual-harmonic bell chime
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now); // D5
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.12); // A5

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(880, now + 0.12); // A5
    osc2.frequency.exponentialRampToValueAtTime(1174.66, now + 0.3); // D6

    gainNode.gain.setValueAtTime(0.001, now);
    gainNode.gain.linearRampToValueAtTime(0.2, now + 0.04);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now + 0.1);
    osc1.stop(now + 0.55);
    osc2.stop(now + 0.65);
  } catch (err) {
    // Graceful fallback if audio is blocked by user interaction policy
    console.debug('Notification audio playback notice:', err);
  }
}

/**
 * Universal Row Highlight Helper
 * Dispatches an event and locates the DOM element by ID or data-row-id,
 * smoothly scrolls it into view, and pulses an amber highlight ring.
 */
export function highlightTargetRow(
  highlightId,
  { commentThreadId = '', fieldKey = '', subTab = '', targetTab = '' } = {}
) {
  if (!highlightId && !commentThreadId) return;
  if (typeof window === 'undefined') return;

  window.dispatchEvent(
    new CustomEvent('app_highlight_row', {
      detail: {
        recordId: String(highlightId || ''),
        highlightId: String(highlightId || ''),
        commentThreadId: String(commentThreadId || ''),
        fieldKey: String(fieldKey || ''),
        subTab: String(subTab || ''),
        targetTab: String(targetTab || ''),
      },
    })
  );

  if (!highlightId) return;

  const findElement = () => {
    const raw = String(highlightId);
    const cleanId = raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return (
      document.getElementById(raw) ||
      document.getElementById(`row-${raw}`) ||
      document.getElementById(`po-row-${raw}`) ||
      document.getElementById(`grn-row-${raw}`) ||
      document.getElementById(`wo-row-${raw}`) ||
      document.getElementById(`sales-order-row-${raw}`) ||
      document.getElementById(`loading-plan-card-${raw}`) ||
      document.getElementById(`inv-order-card-${raw}`) ||
      document.getElementById(`item-row-${raw}`) ||
      document.querySelector(
        `[data-highlight-id="${cleanId}"], [data-row-id="${cleanId}"], [data-id="${cleanId}"], [data-comment-doc="${cleanId}"]`
      )
    );
  };

  const applyHighlight = (el) => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ring-4', 'ring-amber-400', 'bg-amber-50', 'transition-all', 'duration-500');
    setTimeout(() => {
      el.classList.remove('ring-4', 'ring-amber-400', 'bg-amber-50');
    }, 4000);
    if (commentThreadId) {
      const rect = el.getBoundingClientRect();
      window.dispatchEvent(
        new CustomEvent('app_open_comment_thread', {
          detail: { threadId: commentThreadId, docId: String(highlightId), fieldKey, rect },
        })
      );
    }
  };

  let done = false;
  let observer = null;
  let timeoutId = null;

  const tryMatch = () => {
    if (done) return true;
    const el = findElement();
    if (el) {
      done = true;
      if (observer) observer.disconnect();
      if (timeoutId) clearTimeout(timeoutId);
      applyHighlight(el);
      return true;
    }
    return false;
  };

  setTimeout(() => {
    if (tryMatch()) return;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver(() => {
        tryMatch();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timeoutId = setTimeout(() => {
        if (observer) observer.disconnect();
      }, 5000);
    }
  }, 180);
}

/**
 * Resolves module and tab, automatically translating any legacy or aliased tab names
 * and inferring the correct module if missing or incorrect.
 */
export function resolveModuleAndTab(targetModule, targetTab) {
  let mod = targetModule;
  let tab = targetTab;

  if (tab === 'landing') {
    return { module: 'landing', tab: 'landing' };
  }
  if (tab === 'admin_panel') {
    return { module: mod && mod !== 'landing' ? mod : 'landing', tab: 'admin_panel' };
  }

  // If targetModule is explicitly master_data, preserve master_data for safes, bank_accounts, and vehicles
  if (targetModule === 'master_data') {
    if (['safes', 'banks', 'bank_accounts', 'corporate_banks', 'vehicles', 'items', 'suppliers', 'clients', 'client_segments', 'categories', 'finished_products', 'finished_product_categories', 'bom', 'intermediate_bom', 'production_processes', 'warehouses', 'departments', 'employees', 'production_workers', 'users', 'system_config'].includes(tab)) {
      return { module: 'master_data', tab: (tab === 'banks' || tab === 'corporate_banks') ? 'bank_accounts' : tab };
    }
  }

  // Resolve known aliases & legacy identifiers
  if (tab === 'po_creation' || tab === 'purchase_orders' || tab === 'po') {
    mod = 'purchases';
    tab = 'orders';
  } else if (tab === 'faulty_fg_return' || tab === 'faulty_fg_returns') {
    mod = 'production';
    tab = 'faulty_fg';
  } else if (tab === 'finished_goods_inward' || tab === 'finished_goods_inwards' || tab === 'fg_inward' || tab === 'fg_inwards') {
    mod = 'production';
    tab = 'fg_inward';
  } else if (tab === 'fg_balances' || tab === 'fg_stock' || tab === 'finished_goods_stock') {
    mod = 'production';
    tab = 'fg_balances';
  } else if (tab === 'transfers' || tab === 'stock_transfers') {
    mod = 'purchases';
    tab = 'transfers';
  } else if (tab === 'receipts' || tab === 'goods_receipts') {
    mod = 'purchases';
    tab = 'receipts';
  } else if (tab === 'liquid_tanks' || tab === 'tanks') {
    mod = 'production';
    tab = 'liquid_tanks';
  } else if (tab === 'work_orders') {
    mod = 'production';
    tab = 'work_orders';
  } else if (tab === 'vehicles' || tab === 'fleet' || tab === 'trucks') {
    mod = 'master_data';
    tab = 'vehicles';
  } else if (tab === 'safes' || tab === 'safes_master' || tab === 'cash_safes_master') {
    mod = 'master_data';
    tab = 'safes';
  } else if (tab === 'bank_accounts' || tab === 'corporate_banks') {
    mod = 'master_data';
    tab = 'bank_accounts';
  } else if (tab === 'banks') {
    if (targetModule === 'master_data') {
      mod = 'master_data';
      tab = 'bank_accounts';
    } else {
      mod = 'finance';
      tab = 'banks';
    }
  } else if (tab === 'cash_safes' || tab === 'cash' || tab === 'cash_safes_hub') {
    mod = 'finance';
    tab = 'cash_safes';
  } else if (tab === 'custodies_advances' || tab === 'custodies' || tab === 'advances') {
    mod = 'finance';
    tab = 'cash_safes';
  } else if (tab === 'accounts' || tab === 'general_ledger') {
    mod = 'finance';
    tab = 'accounts';
  } else if (tab === 'financial_statements') {
    mod = 'finance';
    tab = 'financial_statements';
  } else if (tab === 'party_statements' || tab === 'partner_statements' || tab === 'statements') {
    mod = 'finance';
    tab = 'party_statements';
  } else if (tab === 'dues_tracking' || tab === 'dues') {
    mod = 'finance';
    tab = 'dues_tracking';
  } else if (tab === 'opening_balances' || (tab && tab.startsWith('ob_')) || mod === 'opening_balances') {
    mod = 'opening_balances';
    tab = tab && tab.startsWith('ob_') ? tab : 'opening_balances';
  } else if (tab === 'sales_orders' || (tab === 'orders' && targetModule === 'sales')) {
    mod = 'sales';
    tab = 'sales_orders';
  } else if (tab === 'loading_plan' || tab === 'delivery_plan' || tab === 'dispatch_plan') {
    mod = 'sales';
    tab = 'loading_plan';
  } else if (tab === 'truck_dispatch' || tab === 'truck_dispatches') {
    mod = 'sales';
    tab = 'truck_dispatch';
  } else if (tab === 'sales_invoicing' || tab === 'sales_invoices' || tab === 'invoicing') {
    mod = 'sales';
    tab = 'sales_invoicing';
  } else if (tab === 'price_lists' || tab === 'pricing_strategies') {
    mod = 'sales';
    tab = 'price_lists';
  } else if (tab === 'client_contracts' || tab === 'contracts') {
    mod = 'sales';
    tab = 'client_contracts';
  } else if (tab === 'clients' || tab === 'client_master' || tab === 'customers') {
    mod = 'master_data';
    tab = 'clients';
  } else if (tab === 'client_segments' || tab === 'segments' || tab === 'customer_segments') {
    mod = 'master_data';
    tab = 'client_segments';
  }

  // Always infer the canonical module for unambiguous tabs, even if a stale/wrong targetModule was passed
  if (tab === 'spare_parts_issue') tab = 'spare_parts';
  if (tab === 'stock_balances') tab = 'stock';
  if (tab === 'po_creation' || tab === 'purchase_orders') tab = 'orders';
  if (tab === 'grn' || tab === 'goods_receipts') tab = 'receipts';
  if (tab === 'eta_sync') tab = 'sales_invoicing';
  const purchasesTabs = ['orders', 'receipts', 'transfers', 'stock', 'stock_count', 'spare_parts'];
  const productionTabs = ['work_orders', 'liquid_tanks', 'liquid_storage', 'faulty_fg', 'fg_inward', 'fg_balances', 'production_reports'];
  const masterTabs = ['items', 'suppliers', 'clients', 'client_segments', 'categories', 'finished_products', 'finished_product_categories', 'bom', 'intermediate_bom', 'production_processes', 'warehouses', 'safes', 'bank_accounts', 'vehicles', 'departments', 'production_workers', 'users', 'system_config'];
  const financeTabs = ['cash_safes', 'cash_safes_hub', 'banks', 'custodies_advances', 'dues_tracking', 'accounts', 'party_statements', 'financial_statements', 'gl_routing'];
  const salesTabs = ['sales_orders', 'loading_plan', 'truck_dispatch', 'sales_invoicing', 'delivery_plan', 'dispatch_plan', 'price_lists', 'client_contracts', 'contracts'];
  const hrTabs = ['hr_org', 'hr_insurance', 'hr_attendance', 'hr_payroll', 'hr_commissions', 'hr_config'];

  if (tab === 'employees') {
    mod = targetModule === 'hr' ? 'hr' : 'master_data';
  } else if (hrTabs.includes(tab)) {
    mod = 'hr';
  } else if (purchasesTabs.includes(tab)) {
    mod = 'purchases';
  } else if (productionTabs.includes(tab)) {
    mod = 'production';
  } else if (masterTabs.includes(tab)) {
    mod = 'master_data';
  } else if (financeTabs.includes(tab)) {
    mod = 'finance';
  } else if (salesTabs.includes(tab)) {
    mod = 'sales';
    if (tab === 'contracts') tab = 'client_contracts';
  }

  return { module: mod || 'purchases', tab: tab || (mod ? '' : 'orders') };
}

// =========================================================================
// 2. DESKTOP & MOBILE WEB NOTIFICATIONS (Service Worker & Notifications API)
// =========================================================================

/**
 * Registers the background Service Worker for Push and offline notification handlers.
 */
export async function registerServiceWorker() {
  return registerFcmServiceWorker();
}

/**
 * Registers the current device's native FCM Web Push token in Firestore (`users/{userId}`).
 */
export async function registerFcmPushToken(userOrId) {
  const userObj = typeof userOrId === 'string' ? { id: userOrId } : userOrId;
  if (!userObj?.id) return null;
  const res = await syncFcmUserDevice(userObj);
  return res?.token || null;
}

/**
 * Diagnostic helper that checks if Push Notifications are supported on the current device.
 * Handles Apple iOS PWA rules and HTTPS security requirements.
 */
export function checkPushNotificationSupport() {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'no_window' };
  }

  const isIOS = /iPad|iPhone|iPod/.test(navigator?.userAgent || '') ||
    (navigator?.platform === 'MacIntel' && navigator?.maxTouchPoints > 1);

  const isSecure = window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  const isStandalone = window.navigator.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)')?.matches === true;

  if (!isSecure) {
    return {
      supported: false,
      reason: 'insecure_origin', // Not HTTPS - iOS & mobile browsers disable ServiceWorker & Notification
      isIOS,
      isStandalone
    };
  }

  if (isIOS && !isStandalone) {
    return {
      supported: false,
      reason: 'ios_not_homescreen', // Apple iOS strictly requires adding to Home Screen first
      isIOS,
      isStandalone
    };
  }

  if (!('Notification' in window)) {
    return {
      supported: false,
      reason: 'no_notification_api',
      isIOS,
      isStandalone
    };
  }

  return {
    supported: true,
    reason: 'supported',
    isIOS,
    isStandalone,
    permission: Notification.permission
  };
}

/**
 * Requests Notification permission from the browser.
 * Returns { success, permission, reason, support }.
 */
export async function requestNotificationPermission(userOrId = null) {
  const support = checkPushNotificationSupport();
  if (!support.supported) {
    console.debug('[Notifications] Push not supported:', support.reason);
    return { success: false, reason: support.reason, support };
  }

  const userObj = typeof userOrId === 'string' ? { id: userOrId } : userOrId;
  const fcmRes = await requestFcmPushPermission(userObj);
  if (fcmRes.success && fcmRes.permission === 'granted' && Notification.permission === 'granted') {
    showDesktopNotification({
      title: 'Al-Tawoos ERP | الطاووس',
      body: 'تم تفعيل إشعارات الجهاز بنجاح | Push notifications enabled',
    });
  }
  return {
    success: fcmRes.permission === 'granted',
    permission: fcmRes.permission,
    token: fcmRes.token || null,
    reason: fcmRes.reason || null,
    support,
  };
}

/**
 * Displays an OS-level notification outside or inside the ERP window.
 * HIGH COMPATIBILITY FOR MOBILE PHONES:
 * - Uses ServiceWorkerRegistration.showNotification() as primary method (mandatory on Android Chrome & mobile PWAs).
 * - Fallbacks to client postMessage to active Service Worker.
 * - Fallbacks to native Notification constructor for Mac/Windows desktop browsers.
 */
export async function showDesktopNotification({
  title,
  body,
  tag = 'tawoos_erp_alert',
  targetTab = '',
  highlightId = '',
  targetModule = '',
  onClick = null
}) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;

  if (Notification.permission !== 'granted') return;

  const resolvedDest = targetTab ? resolveModuleAndTab(targetModule, targetTab) : null;
  const targetParams = new URLSearchParams();
  if (highlightId) targetParams.set('highlight', String(highlightId));
  const targetUrl = resolvedDest?.tab
    ? buildCanonicalHash(resolvedDest.tab, resolvedDest.module, targetParams)
    : '#landing';

  const options = {
    body: body || '',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: tag || 'tawoos_erp_alert',
    renotify: true,
    vibrate: [200, 100, 200],
    data: {
      url: targetUrl,
      targetTab,
      highlightId,
      targetModule
    }
  };

  // 1. PRIMARY FOR MOBILE (Android Chrome / Mobile Browsers / PWA):
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title || 'Al-Tawoos ERP', options);
        return;
      }
    } catch (swErr) {
      console.debug('[Notifications] SW showNotification failed, trying postMessage fallback:', swErr);
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'SHOW_NOTIFICATION',
          payload: {
            title: title || 'Al-Tawoos ERP',
            options
          }
        });
        return;
      }
    }
  }

  // 2. DESKTOP FALLBACK (Standard Web Notification constructor for PC / Mac)
  try {
    const notification = new Notification(title || 'Al-Tawoos ERP', options);
    notification.onclick = (event) => {
      event.preventDefault();
      window.focus();
      if (typeof onClick === 'function') {
        onClick();
      } else if (targetTab) {
        const resolved = resolveModuleAndTab(targetModule, targetTab);
        const p = new URLSearchParams();
        if (highlightId) p.set('highlight', highlightId);
        window.location.hash = buildCanonicalHash(resolved.tab, resolved.module, p);
      }
      notification.close();
    };
  } catch (err) {
    console.debug('[Notifications] Desktop notification constructor error:', err);
  }
}

// =========================================================================
// 3. FIRESTORE ACTIONS QUEUE (user_actions_queue)
// =========================================================================

/**
 * Deterministically formats a static snapshot time for an action or notification.
 * Does NOT behave like an updating stopwatch; freezes the static trigger moment.
 * Displays "hh:mm A" for today's items (e.g. 10:45 AM / 10:45 ص),
 * or "DD/MM hh:mm A" if triggered on an earlier date.
 */
export function formatStaticTriggerTime(ts, isAr = false) {
  if (!ts) return '';
  let dateObj = null;

  try {
    if (ts?.toDate && typeof ts.toDate === 'function') {
      dateObj = ts.toDate();
    } else if (ts?.toMillis && typeof ts.toMillis === 'function') {
      dateObj = new Date(ts.toMillis());
    } else if (typeof ts === 'object' && ts?.seconds !== undefined) {
      dateObj = new Date(ts.seconds * 1000);
    } else if (typeof ts === 'number') {
      dateObj = new Date(ts);
    } else if (typeof ts === 'string') {
      dateObj = new Date(ts);
    } else if (ts instanceof Date) {
      dateObj = ts;
    }
  } catch (e) {
    console.debug('Error parsing static trigger time:', e);
    return '';
  }

  if (!dateObj || isNaN(dateObj.getTime())) return '';

  const now = new Date();
  const isSameDay =
    dateObj.getDate() === now.getDate() &&
    dateObj.getMonth() === now.getMonth() &&
    dateObj.getFullYear() === now.getFullYear();

  const timeStr = dateObj.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  if (isSameDay) {
    return timeStr;
  }

  const dateStr = dateObj.toLocaleDateString(isAr ? 'ar-EG' : 'en-US', {
    month: 'numeric',
    day: 'numeric'
  });
  return `${dateStr} ${timeStr}`;
}

/**
 * Creates an Action Required entry in `user_actions_queue`.
 * Uses a deterministic docId `${actionType}_${docId}` for idempotency.
 * HARDENED: Preserves original createdAt so static timestamp snapshot is never overwritten.
 */
export async function createActionRequired({
  actionType,
  docId,
  docNumber,
  title,
  titleEn = '',
  message,
  messageEn = '',
  targetTab,
  targetModule,
  subTab = '',
  highlightId,
  commentThreadId = '',
  createdBy,
  createdByName,
  targetUserId = null,
  targetUserIds = [],
  targetDepartmentIds = [],
  targetRoles = [],
  includeGeneralAdmins = true,
  createdAt = null,
  reopen = false,
  replaceTargetUserIds = false,
  allowCreatorAction = false,
  metadata = {}
}) {
  if (!actionType || !docId) {
    console.error('createActionRequired missing actionType or docId');
    return null;
  }

  const queueId = `${actionType}_${docId}`;
  const actionDocRef = doc(db, 'user_actions_queue', queueId);
  let resolvedIncomingUserIds = Array.isArray(targetUserIds) && targetUserIds.length > 0
    ? Array.from(new Set(targetUserIds.filter(Boolean)))
    : (targetUserId ? [targetUserId] : []);
  let effTargetDepartmentIds = Array.isArray(targetDepartmentIds) ? targetDepartmentIds : [];
  let effTargetRoles = Array.isArray(targetRoles) ? targetRoles : [];
  let effIncludeGeneralAdmins = includeGeneralAdmins !== false;
  let effAllowCreatorAction = Boolean(allowCreatorAction);

  // Enforce General Admin SSOT & 3-layer permission resolution (unless caller already resolved via dispatchWorkflowEvent)
  if (!metadata?.routingMode && actionType !== 'comment_task') {
    const ssot = await resolveClientSsotOverride(metadata?.eventKey || actionType, {
      excludeActorId: createdBy || '',
      fallbackTargetUserIds: resolvedIncomingUserIds,
      fallbackTargetDepartmentIds: effTargetDepartmentIds,
      fallbackTargetRoles: effTargetRoles,
      fallbackIncludeGeneralAdmins: effIncludeGeneralAdmins,
    });
    if (ssot.applied) {
      if (!ssot.enabled) {
        console.debug(`[ActionQueue] Suppressed by SSOT config: ${actionType}`);
        return null;
      }
      resolvedIncomingUserIds = ssot.targetUserIds;
      effTargetDepartmentIds = ssot.targetDepartmentIds;
      effTargetRoles = ssot.targetRoles;
      effIncludeGeneralAdmins = ssot.includeGeneralAdmins;
      if (ssot.allowCreatorAction) effAllowCreatorAction = true;
      // Admin switched this Action event to Notification-only in SSOT
      if (ssot.kindOverride === 'notification') {
        return createNotification({
          type: metadata?.eventKey || actionType,
          notificationType: metadata?.eventKey || actionType,
          title: title || 'إشعار جديد',
          titleEn: titleEn || title || 'New Notification',
          message: message || '',
          messageEn: messageEn || message || '',
          targetUserId: resolvedIncomingUserIds[0] || null,
          targetUserIds: resolvedIncomingUserIds,
          targetDepartmentIds: effTargetDepartmentIds,
          targetRoles: effTargetRoles,
          includeGeneralAdmins: effIncludeGeneralAdmins,
          targetTab,
          targetModule,
          subTab,
          highlightId: highlightId || docId,
          docId,
          docNumber: docNumber || docId,
          commentThreadId,
          createdBy,
          createdByName,
          metadata: { ...metadata, routingMode: ssot.routingMode || 'ssot_kind_override', convertedFrom: 'action_required' },
        });
      }
    }
  }

  // Always materialize concrete targetUserIds so dead legacy roles never orphan actions
  if (actionType !== 'comment_task' && resolvedIncomingUserIds.length === 0) {
    try {
      const cache = await ensureSsotCacheLoaded();
      const expanded = expandAudienceToConcreteUserIds({
        users: cache.users || [],
        explicitUserIds: resolvedIncomingUserIds,
        targetDepartmentIds: effTargetDepartmentIds,
        targetRoles: effTargetRoles,
        includeGeneralAdmins: effIncludeGeneralAdmins,
        excludeActorId: createdBy || '',
      });
      if (expanded.userIds.length > 0) {
        resolvedIncomingUserIds = expanded.userIds;
        effTargetRoles = [];
      }
      if (expanded.allowCreatorAction) effAllowCreatorAction = true;
    } catch (_) {}
  }
  const shouldReopen = Boolean(reopen || actionType === 'comment_task');
  const pushUrl = targetTab
    ? `/#${targetTab}?${new URLSearchParams({
        ...(targetModule ? { module: targetModule } : {}),
        ...(subTab ? { subTab } : {}),
        ...(highlightId || docId ? { highlight: String(highlightId || docId) } : {}),
        ...(commentThreadId || actionType === 'comment_task' ? { commentThread: String(commentThreadId || docId) } : {}),
      }).toString()}`
    : '/';

  try {
    const existingSnap = await getDoc(actionDocRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      const wasClosed = existingData.status === 'completed' || existingData.status === 'cancelled';

      if (wasClosed && !shouldReopen) {
        return queueId;
      }

      const prevUserIds = Array.isArray(existingData.targetUserIds) ? existingData.targetUserIds : [];
      const mergedUserIds = replaceTargetUserIds
        ? resolvedIncomingUserIds
        : Array.from(new Set([...prevUserIds, ...resolvedIncomingUserIds]));
      const newlyAddedUserIds = wasClosed || replaceTargetUserIds
        ? resolvedIncomingUserIds.filter((id) => wasClosed || !prevUserIds.includes(id))
        : resolvedIncomingUserIds.filter((id) => !prevUserIds.includes(id));

      await setDoc(
        actionDocRef,
        {
          ...(wasClosed ? { status: 'pending', completedBy: null, completedByName: null, completedAt: null, resolutionNote: null } : {}),
          title: title || existingData.title,
          titleEn: titleEn || existingData.titleEn,
          message: message || existingData.message,
          messageEn: messageEn || existingData.messageEn,
          targetTab: targetTab || existingData.targetTab,
          targetModule: targetModule || existingData.targetModule,
          ...(subTab ? { subTab } : {}),
          targetUserId: replaceTargetUserIds
            ? (resolvedIncomingUserIds[0] || null)
            : (targetUserId !== undefined ? targetUserId : existingData.targetUserId),
          targetUserIds: replaceTargetUserIds
            ? mergedUserIds
            : (mergedUserIds.length > 0 ? mergedUserIds : prevUserIds),
          targetDepartmentIds: Array.isArray(targetDepartmentIds) && targetDepartmentIds.length > 0
            ? targetDepartmentIds
            : (existingData.targetDepartmentIds || []),
          targetRoles: Array.isArray(targetRoles) && targetRoles.length > 0
            ? targetRoles
            : existingData.targetRoles,
          includeGeneralAdmins: includeGeneralAdmins !== undefined
            ? Boolean(includeGeneralAdmins)
            : (existingData.includeGeneralAdmins !== false),
          ...(effAllowCreatorAction ? { allowCreatorAction: true } : {}),
          metadata: { ...(existingData.metadata || {}), ...(metadata || {}) }
        },
        { merge: true }
      );

      // Push newly assigned users (or reopened assignees) via server FCM
      if (newlyAddedUserIds.length > 0) {
        sendFcmPushViaServer({
          targetUserIds: newlyAddedUserIds,
          includeGeneralAdmins: false,
          excludeUserId: createdBy || '',
          title: title || existingData.title || 'إجراء واعتماد مطلوب',
          body: message || existingData.message || `مطلوب اعتماد مستند: ${docNumber || docId}`,
          url: pushUrl,
          targetModule: targetModule || existingData.targetModule || '',
          targetTab: targetTab || existingData.targetTab || '',
          subTab,
          highlightId: String(highlightId || existingData.highlightId || docId),
          commentThreadId: String(commentThreadId || (actionType === 'comment_task' ? docId : '')),
          actionType,
          priority: 'high',
        }).catch(() => {});
      }
      return queueId;
    }

    // New action document: set the static snapshot createdAt once
    const payload = {
      id: queueId,
      actionType,
      docId,
      docNumber: docNumber || docId,
      title: title || 'إجراء مطلوب',
      titleEn: titleEn || 'Action Required',
      message: message || '',
      messageEn: messageEn || '',
      targetTab: targetTab || '',
      targetModule: targetModule || '',
      ...(subTab ? { subTab } : {}),
      highlightId: highlightId || docId,
      ...(commentThreadId ? { commentThreadId } : {}),
      createdBy: createdBy || 'system',
      createdByName: createdByName || 'System',
      targetUserId: targetUserId || (resolvedIncomingUserIds[0] || null),
      targetUserIds: resolvedIncomingUserIds,
      targetDepartmentIds: effTargetDepartmentIds,
      targetRoles: effTargetRoles,
      includeGeneralAdmins: effIncludeGeneralAdmins,
      ...(effAllowCreatorAction ? { allowCreatorAction: true } : {}),
      status: 'pending',
      createdAt: createdAt || serverTimestamp(),
      completedBy: null,
      completedByName: null,
      completedAt: null,
      resolutionNote: null,
      metadata: metadata || {}
    };

    await setDoc(actionDocRef, payload);
    console.debug(`[ActionQueue] Created action ${queueId}`);

    // Dispatch native FCM Web Push via authenticated Cloud Function
    sendFcmPushViaServer({
      targetUserIds: resolvedIncomingUserIds,
      targetRoles: effTargetRoles,
      targetDepartmentIds: effTargetDepartmentIds,
      includeGeneralAdmins: actionType === 'comment_task' ? false : effIncludeGeneralAdmins,
      excludeUserId: createdBy || '',
      title: title || 'إجراء واعتماد مطلوب',
      body: message || `مطلوب اعتماد مستند: ${docNumber || docId}`,
      url: pushUrl,
      targetModule: targetModule || '',
      targetTab: targetTab || '',
      subTab,
      highlightId: String(highlightId || docId),
      commentThreadId: String(commentThreadId || (actionType === 'comment_task' ? docId : '')),
      actionType,
      priority: 'high',
      tag: queueId,
    }).catch(() => {});

    return queueId;
  } catch (error) {
    console.error(`[ActionQueue] Error creating action ${queueId}:`, error);
    return null;
  }
}

/**
 * Marks an Action Required entry as completed via authenticated Cloud Function `systemResolveUserAction`.
 * Immune to legacy schema mismatches in firestore.rules and persona-switch erpUserId drift.
 */
export async function completeActionRequired({
  actionId = '',
  actionType = '',
  docId = '',
  completedBy = '',
  completedByName = '',
  resolutionNote = '',
  source = 'workflow',
}) {
  if (!actionId && !docId) {
    return { ok: false, updatedCount: 0, error: 'Missing actionId and docId' };
  }

  try {
    const fn = httpsCallable(functions, 'systemResolveUserAction');
    const result = await fn({
      status: 'completed',
      actionId: String(actionId || ''),
      actionType: String(actionType || ''),
      docId: String(docId || ''),
      completedBy: String(completedBy || ''),
      completedByName: String(completedByName || ''),
      resolutionNote: String(resolutionNote || ''),
      source: String(source || 'workflow'),
    });
    const data = result?.data || {};
    console.debug(`[ActionQueue] Completed ${data.updatedCount ?? 0} action(s) for docId: ${docId || actionId}`);
    return { ok: data.ok !== false, updatedCount: Number(data.updatedCount || 0), error: null };
  } catch (error) {
    console.error(`[ActionQueue] Error completing action for docId ${docId || actionId}:`, error);
    return { ok: false, updatedCount: 0, error: error?.message || String(error) };
  }
}

/**
 * Cancels an Action Required entry via authenticated Cloud Function `systemResolveUserAction`.
 */
export async function cancelActionRequired({ actionId = '', actionType = '', docId = '', cancelledBy = '', note = '' }) {
  if (!actionId && !docId) {
    return { ok: false, updatedCount: 0, error: 'Missing actionId and docId' };
  }

  try {
    const fn = httpsCallable(functions, 'systemResolveUserAction');
    const result = await fn({
      status: 'cancelled',
      actionId: String(actionId || ''),
      actionType: String(actionType || ''),
      docId: String(docId || ''),
      cancelledBy: String(cancelledBy || ''),
      resolutionNote: String(note || ''),
    });
    const data = result?.data || {};
    return { ok: data.ok !== false, updatedCount: Number(data.updatedCount || 0), error: null };
  } catch (error) {
    console.error(`[ActionQueue] Error cancelling action for docId ${docId || actionId}:`, error);
    return { ok: false, updatedCount: 0, error: error?.message || String(error) };
  }
}

// =========================================================================
// 4. FIRESTORE NOTIFICATIONS (system_notifications)
// =========================================================================

/**
 * Creates an informational Notification entry in `system_notifications`.
 */
export async function createNotification({
  type = 'info', // 'info' | 'success' | 'warning' | 'action_completed' | 'comment_added' | 'comment_reply'
  notificationType = '',
  title,
  titleEn = '',
  message,
  messageEn = '',
  targetUserId = null,
  targetUserIds = [],
  targetDepartmentIds = [],
  targetRoles = [],
  includeGeneralAdmins = true,
  targetTab = '',
  targetModule = '',
  subTab = '',
  highlightId = '',
  docId = '',
  docNumber = '',
  commentThreadId = '',
  createdBy = 'system',
  createdByName = 'System',
  metadata = {}
}) {
  const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const notifDocRef = doc(db, 'system_notifications', notifId);
  const effectiveType = notificationType || type || 'info';
  const effectiveHighlight = highlightId || docId || '';
  const effectiveThreadId = commentThreadId || metadata?.threadId || '';

  let resolvedUserIds = Array.isArray(targetUserIds) && targetUserIds.length > 0
    ? Array.from(new Set(targetUserIds.filter(Boolean)))
    : (targetUserId ? [targetUserId] : []);
  let effNotifDeptIds = Array.isArray(targetDepartmentIds) ? targetDepartmentIds : [];
  let effNotifRoles = Array.isArray(targetRoles) ? targetRoles : [];
  let effNotifIncludeGM = includeGeneralAdmins !== false;

  if (!metadata?.routingMode && effectiveType && effectiveType !== 'info' && effectiveType !== 'success' && effectiveType !== 'warning' && effectiveType !== 'action_completed') {
    const ssot = await resolveClientSsotOverride(metadata?.eventKey || effectiveType, {
      excludeActorId: createdBy || '',
      fallbackTargetUserIds: resolvedUserIds,
      fallbackTargetDepartmentIds: effNotifDeptIds,
      fallbackTargetRoles: effNotifRoles,
      fallbackIncludeGeneralAdmins: effNotifIncludeGM,
    });
    if (ssot.applied) {
      if (!ssot.enabled) {
        console.debug(`[Notifications] Suppressed by SSOT config: ${effectiveType}`);
        return null;
      }
      resolvedUserIds = ssot.targetUserIds;
      effNotifDeptIds = ssot.targetDepartmentIds;
      effNotifRoles = ssot.targetRoles;
      effNotifIncludeGM = ssot.includeGeneralAdmins;
      // Admin switched this Notification event to Action Required in SSOT
      if (ssot.kindOverride === 'action_required' && (docId || effectiveHighlight)) {
        return createActionRequired({
          actionType: canonicalizeEventKey(metadata?.eventKey || effectiveType),
          docId: String(docId || effectiveHighlight),
          docNumber: docNumber || String(docId || effectiveHighlight),
          title: title || 'إجراء مطلوب',
          titleEn: titleEn || title || 'Action Required',
          message: message || '',
          messageEn: messageEn || message || '',
          targetTab,
          targetModule,
          subTab,
          highlightId: effectiveHighlight,
          commentThreadId: effectiveThreadId,
          createdBy,
          createdByName,
          targetUserIds: resolvedUserIds,
          targetDepartmentIds: effNotifDeptIds,
          targetRoles: effNotifRoles,
          includeGeneralAdmins: effNotifIncludeGM,
          metadata: { ...metadata, routingMode: ssot.routingMode || 'ssot_kind_override', convertedFrom: 'notification' },
        });
      }
    }
  }

  // Materialize concrete targetUserIds so per-user `array-contains` listener finds every notification
  try {
    const cache = await ensureSsotCacheLoaded();
    const expanded = expandAudienceToConcreteUserIds({
      users: cache.users || [],
      explicitUserIds: resolvedUserIds,
      targetDepartmentIds: effNotifDeptIds,
      targetRoles: effNotifRoles,
      includeGeneralAdmins: effNotifIncludeGM,
      excludeActorId: createdBy || '',
    });
    if (expanded.userIds.length > 0) {
      resolvedUserIds = expanded.userIds;
    }
  } catch (_) {}

  const payload = {
    id: notifId,
    type: effectiveType,
    title: title || 'إشعار جديد',
    titleEn: titleEn || 'New Notification',
    message: message || '',
    messageEn: messageEn || '',
    targetUserId: targetUserId || (resolvedUserIds[0] || null),
    targetUserIds: resolvedUserIds,
    targetDepartmentIds: effNotifDeptIds,
    targetRoles: effNotifRoles,
    includeGeneralAdmins: effNotifIncludeGM,
    targetTab: targetTab || '',
    targetModule: targetModule || '',
    ...(subTab ? { subTab } : {}),
    highlightId: effectiveHighlight,
    ...(docNumber ? { docNumber } : {}),
    ...(effectiveThreadId ? { commentThreadId: effectiveThreadId } : {}),
    createdBy: createdBy || 'system',
    createdByName: createdByName || 'System',
    readBy: [],
    dismissedBy: [],
    createdAt: serverTimestamp(),
    metadata: {
      ...(metadata || {}),
      ...(effectiveThreadId && !metadata?.threadId ? { threadId: effectiveThreadId } : {}),
      ...(docId && !metadata?.docId ? { docId } : {}),
    }
  };

  try {
    await setDoc(notifDocRef, payload);
    console.debug(`[Notifications] Created notification ${notifId}`);

    const pushUrl = targetTab
      ? `/#${targetTab}?${new URLSearchParams({
          ...(targetModule ? { module: targetModule } : {}),
          ...(subTab ? { subTab } : {}),
          ...(effectiveHighlight ? { highlight: String(effectiveHighlight) } : {}),
          ...(effectiveThreadId ? { commentThread: String(effectiveThreadId) } : {}),
        }).toString()}`
      : '/';

    // Dispatch native FCM Web Push via authenticated Cloud Function
    sendFcmPushViaServer({
      targetUserIds: resolvedUserIds,
      targetRoles: effNotifRoles,
      targetDepartmentIds: effNotifDeptIds,
      includeGeneralAdmins: effNotifIncludeGM,
      excludeUserId: createdBy || '',
      title: title || 'إشعار جديد | New Notification',
      body: message || '',
      url: pushUrl,
      targetModule: targetModule || '',
      targetTab: targetTab || '',
      subTab,
      highlightId: String(effectiveHighlight),
      commentThreadId: String(effectiveThreadId),
      actionType: effectiveType,
      priority: 'normal',
      tag: effectiveThreadId || notifId,
    }).catch(() => {});

    return notifId;
  } catch (error) {
    console.error('[Notifications] Error creating notification:', error);
    return null;
  }
}

/**
 * Marks a notification as read by the specified user.
 */
export async function markNotificationAsRead(notificationId, userId) {
  if (!notificationId || !userId) return;

  try {
    const notifDocRef = doc(db, 'system_notifications', notificationId);
    await updateDoc(notifDocRef, {
      readBy: arrayUnion(userId)
    });
  } catch (error) {
    console.error(`[Notifications] Error marking notification ${notificationId} as read:`, error);
  }
}

/**
 * Marks multiple notifications as read by the user in bulk ("Mark All as Read").
 */
export async function markAllNotificationsAsRead(notificationIds, userId) {
  if (!Array.isArray(notificationIds) || notificationIds.length === 0 || !userId) return;

  try {
    const updates = notificationIds.map((id) =>
      updateDoc(doc(db, 'system_notifications', id), {
        readBy: arrayUnion(userId)
      }).catch((e) => console.error(`Error marking ${id} read:`, e))
    );
    await Promise.all(updates);
  } catch (error) {
    console.error('[Notifications] Error in markAllNotificationsAsRead:', error);
  }
}

/**
 * Dismisses a single notification for the specified user (marks read + adds to dismissedBy).
 */
export async function dismissNotification(notificationId, userId) {
  if (!notificationId || !userId) return;
  try {
    await updateDoc(doc(db, 'system_notifications', notificationId), {
      readBy: arrayUnion(userId),
      dismissedBy: arrayUnion(userId),
    });
  } catch (error) {
    console.error(`[Notifications] Error dismissing notification ${notificationId}:`, error);
  }
}

/**
 * Bulk-dismisses multiple notifications for the specified user (e.g., "Clear read").
 */
export async function dismissMultipleNotifications(notificationIds, userId) {
  if (!Array.isArray(notificationIds) || notificationIds.length === 0 || !userId) return;
  try {
    await Promise.all(
      notificationIds.map((id) =>
        updateDoc(doc(db, 'system_notifications', id), {
          readBy: arrayUnion(userId),
          dismissedBy: arrayUnion(userId),
        }).catch((e) => console.error(`Error dismissing ${id}:`, e))
      )
    );
  } catch (error) {
    console.error('[Notifications] Error in dismissMultipleNotifications:', error);
  }
}

// =========================================================================
// 5. RECONCILIATION & BOOT BACKFILL HELPERS
// =========================================================================

/**
 * Calls server-side `systemReconcilePendingActions` (Admin SDK) with a 60s client debounce
 * so opening the Actions dropdown stays fast and never performs full client collection scans.
 */
export async function reconcilePendingActions({ force = false } = {}) {
  const now = Date.now();
  if (!force && _lastServerReconcileMs > 0 && now - _lastServerReconcileMs < RECONCILE_DEBOUNCE_MS) {
    return { skipped: true };
  }
  _lastServerReconcileMs = now;
  try {
    const fn = httpsCallable(functions, 'systemReconcilePendingActions');
    const res = await fn({});
    return res?.data || { checked: 0, completed: 0, cancelled: 0, healed: 0 };
  } catch (error) {
    console.debug('[Reconcile] Server reconcile note:', error?.message || error);
    return { error: error?.message || String(error) };
  }
}

/**
 * Legacy client-side reconciler kept unused for reference only — removed body.
 */
async function _unusedClientReconcileStub() {
  try {
    const q = query(
      collection(db, 'user_actions_queue'),
      where('status', '==', 'pending')
    );
    const snap = await getDocs(q);
    if (snap.empty) return;

    for (const actionDoc of snap.docs) {
      const act = actionDoc.data();
      const docId = act.docId;
      if (!docId) continue;

      // 1. Stock Transfers / FG Inward
      if (
        act.actionType === 'stock_transfer_verification' ||
        act.actionType === 'fg_inward_verification' ||
        act.targetTab === 'transfers' ||
        act.targetTab === 'fg_inward'
      ) {
        try {
          const trnSnap = await getDoc(doc(db, 'stock_transfers', docId));
          if (!trnSnap.exists()) {
            await setDoc(actionDoc.ref, {
              status: 'cancelled',
              resolutionNote: 'Document no longer exists in stock_transfers'
            }, { merge: true });
            continue;
          }
          const trn = trnSnap.data();
          if (
            trn.status === 'completed' ||
            trn.status === 'verified' ||
            trn.status === 'rejected' ||
            trn.status === 'cancelled'
          ) {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: `Auto-reconciled: Source transfer is ${trn.status}`
            }, { merge: true });
            continue;
          }

          // Self-heal FG routing if pointed to transfers
          const isFG =
            trn.isFinishedGoods ||
            trn.transferType === 'finished_goods' ||
            trn.transferCategory === 'finished_goods' ||
            trn.targetWarehouse === 'wh_fg' ||
            (typeof trn.targetWarehouse === 'string' && trn.targetWarehouse.toLowerCase().includes('fg'));

          if (isFG && act.targetTab !== 'fg_inward') {
            await setDoc(actionDoc.ref, {
              targetTab: 'fg_inward',
              targetModule: 'production',
              actionType: 'fg_inward_verification',
              title: `مطلوب فحص واستلام باليتات منتج تام: ${docId}`,
              titleEn: `Finished Goods Inward Verification Required: ${docId}`
            }, { merge: true });
          }
        } catch (e) {
          console.debug('[Reconcile] Error checking transfer doc:', e);
        }
      }

      // 2. Purchase Orders
      else if (act.actionType === 'po_approval' || act.targetTab === 'orders') {
        try {
          const poSnap = await getDoc(doc(db, 'purchase_orders', docId));
          if (!poSnap.exists()) {
            await setDoc(actionDoc.ref, {
              status: 'cancelled',
              resolutionNote: 'PO no longer exists'
            }, { merge: true });
            continue;
          }
          const po = poSnap.data();
          if (
            po.status === 'approved' ||
            po.status === 'received' ||
            po.status === 'partially_received' ||
            po.status === 'closed' ||
            po.status === 'cancelled'
          ) {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: `Auto-reconciled: Source PO is ${po.status}`
            }, { merge: true });
          }
        } catch (e) {
          console.debug('[Reconcile] Error checking po doc:', e);
        }
      }

      // 3b. Truck Dispatch Return Handshake Actions
      else if (
        act.actionType === 'truck_return_wh_confirm' ||
        act.actionType === 'truck_return_accountant_review' ||
        act.actionType === 'trip_return_expected_warehouse' ||
        act.actionType === 'trip_return_alignment_accounting' ||
        act.actionType === 'trip_return_variance_accounting' ||
        act.actionType === 'trip_return_order_settlement_task' ||
        act.targetTab === 'truck_dispatch'
      ) {
        try {
          const tdSnap = await getDoc(doc(db, 'truck_dispatches', docId));
          if (!tdSnap.exists()) {
            await setDoc(actionDoc.ref, { status: 'cancelled', resolutionNote: 'Truck dispatch no longer exists' }, { merge: true });
            continue;
          }
          const td = tdSnap.data();
          const isWhTask =
            act.actionType === 'truck_return_wh_confirm' ||
            act.actionType === 'trip_return_expected_warehouse';
          const isSettlementTask = act.actionType === 'trip_return_order_settlement_task';
          const allTasksClosed =
            Array.isArray(td.returnSettlementTasks) &&
            td.returnSettlementTasks.length > 0 &&
            td.returnSettlementTasks.every((t) => t.status === 'completed');

          if (td.returnHandshakeStatus === 'reconciled') {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: 'Auto-reconciled: Truck return reconciled',
            }, { merge: true });
          } else if (isWhTask && (Boolean(td.whReturnConfirmedAt) || td.returnHandshakeStatus === 'discrepancy_pending_accounting' || td.returnHandshakeStatus === 'pending_accounting_confirm')) {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: 'Auto-reconciled: WH physical receipt confirmed',
            }, { merge: true });
          } else if (isSettlementTask && allTasksClosed) {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: 'Auto-reconciled: All settlement tasks closed',
            }, { merge: true });
          }
        } catch (e) {
          console.debug('[Reconcile] Error checking truck dispatch doc:', e);
        }
      }

      // 3. Faulty FG Returns
      else if (act.actionType === 'faulty_fg_floor_confirm' || act.targetTab === 'faulty_fg') {
        try {
          const retSnap = await getDoc(doc(db, 'faulty_fg_returns', docId));
          if (!retSnap.exists()) {
            await setDoc(actionDoc.ref, {
              status: 'cancelled',
              resolutionNote: 'Return doc no longer exists'
            }, { merge: true });
            continue;
          }
          const ret = retSnap.data();
          if (
            ret.status === 'completed' ||
            ret.status === 'accepted' ||
            ret.status === 'rejected' ||
            ret.status === 'cancelled'
          ) {
            await setDoc(actionDoc.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              resolutionNote: `Auto-reconciled: Source Return is ${ret.status}`
            }, { merge: true });
          }
        } catch (e) {
          console.debug('[Reconcile] Error checking return doc:', e);
        }
      }
    }
  } catch (error) {
    console.debug('[Reconcile] Error during pending actions reconciliation:', error);
  }
}

/**
 * Scans core collections for any pending transactions that pre-existed this feature
 * and ensures they have active entries in `user_actions_queue`.
 * First reconciles existing actions to unpin any stuck/already-completed items.
 * Runs quietly in the background on initial app mount without blocking.
 */
export async function backfillPendingActions() {
  try {
    // Step 0: Auto-reconcile existing actions to resolve any stuck/completed documents
    await reconcilePendingActions();

    // 1. Pending Purchase Orders (status: 'pending' or 'pending_adjustments')
    const poQuery = query(
      collection(db, 'purchase_orders'),
      where('status', 'in', ['pending', 'pending_adjustments'])
    );
    const poSnap = await getDocs(poQuery);
    for (const poDoc of poSnap.docs) {
      const data = poDoc.data();
      const isAdjustment = data.status === 'pending_adjustments';
      await createActionRequired({
        actionType: 'po_approval',
        docId: poDoc.id,
        docNumber: poDoc.id,
        title: isAdjustment
          ? `مطلوب تعديل أمر شراء: ${poDoc.id}`
          : `مطلوب اعتماد أمر شراء: ${poDoc.id}`,
        titleEn: isAdjustment
          ? `Adjustments Requested: ${poDoc.id}`
          : `PO Approval Required: ${poDoc.id}`,
        message: isAdjustment
          ? `طلب (${data.adjustmentRequestedBy || 'الإدارة'}): ${data.latestAdjustmentComment || 'مراجعة البنود'}`
          : `أمر شراء بقيمة ${data.financials?.netTotalWithTax || '0'} ج.م بانتظار الاعتماد للتوريد`,
        messageEn: isAdjustment
          ? `Adjustment note: ${data.latestAdjustmentComment || 'Review items'}`
          : `PO awaiting approval for warehouse delivery`,
        targetTab: 'orders',
        targetModule: 'purchases',
        highlightId: poDoc.id,
        createdBy: data.createdBy || 'system',
        createdByName: data.createdBy || 'Purchasing Specialist',
        targetUserId: isAdjustment ? (data.createdById || data.createdBy) : null,
        targetRoles: isAdjustment
          ? ['purchasing_specialist', 'purchasing_manager', 'general_admin']
          : ['general_admin', 'purchasing_manager'],
        createdAt: data.createdAt || data.date || null
      });
    }

    // 2. Pending Stock Transfers (status: 'pending_custodian_verification' or 'pending_admin_verification')
    const trnQuery = query(
      collection(db, 'stock_transfers'),
      where('status', 'in', ['pending_custodian_verification', 'pending_admin_verification'])
    );
    const trnSnap = await getDocs(trnQuery);
    for (const trnDoc of trnSnap.docs) {
      const data = trnDoc.data();
      const isAdminOnly = data.status === 'pending_admin_verification';
      const isFG =
        data.isFinishedGoods ||
        data.transferType === 'finished_goods' ||
        data.transferCategory === 'finished_goods' ||
        data.targetWarehouse === 'wh_fg' ||
        (typeof data.targetWarehouse === 'string' && data.targetWarehouse.toLowerCase().includes('fg'));

      const resolvedUserIds = Array.isArray(data.allowedVerifierIds) && data.allowedVerifierIds.length > 0
        ? data.allowedVerifierIds
        : (data.requiredVerifierId ? [data.requiredVerifierId] : []);

      await createActionRequired({
        actionType: isFG ? 'fg_inward_verification' : 'stock_transfer_verification',
        docId: trnDoc.id,
        docNumber: trnDoc.id,
        title: isFG
          ? `مطلوب فحص واستلام باليتات منتج تام: ${trnDoc.id}`
          : `مطلوب تأكيد استلام تحويل مخزني: ${trnDoc.id}`,
        titleEn: isFG
          ? `Finished Goods Inward Verification Required: ${trnDoc.id}`
          : `Stock Transfer Verification Required: ${trnDoc.id}`,
        message: `من [${data.sourceWarehouse}] إلى [${data.targetWarehouse}]`,
        messageEn: `From [${data.sourceWarehouse}] to [${data.targetWarehouse}]`,
        targetTab: isFG ? 'fg_inward' : 'transfers',
        targetModule: isFG ? 'production' : 'purchases',
        highlightId: trnDoc.id,
        createdBy: data.issuedById || data.issuedBy || 'system',
        createdByName: data.issuedBy || 'Warehouse Staff',
        targetUserId: data.requiredVerifierId || null,
        targetUserIds: resolvedUserIds,
        targetRoles: isAdminOnly
          ? ['general_admin']
          : (isFG
              ? ['general_admin', 'finished_goods_custodian', 'warehouse_keeper', 'storekeeper']
              : ['general_admin', 'warehouse_keeper', 'storekeeper']),
        createdAt: data.createdAt || data.transferDate || null
      });
    }

    // 3. Pending Faulty FG Returns (status: 'pending_acceptance')
    const fgReturnQuery = query(
      collection(db, 'faulty_fg_returns'),
      where('status', '==', 'pending_acceptance')
    );
    const fgReturnSnap = await getDocs(fgReturnQuery);
    for (const retDoc of fgReturnSnap.docs) {
      const data = retDoc.data();
      await createActionRequired({
        actionType: 'faulty_fg_floor_confirm',
        docId: retDoc.id,
        docNumber: retDoc.id,
        title: `مطلوب استلام مرتجع معيب بصالة الإنتاج: ${retDoc.id}`,
        titleEn: `Floor Acceptance Required for Faulty FG: ${retDoc.id}`,
        message: `تم إصدار إذن ارتجاع معيبات ويجب استلام العهدة في صالة الإنتاج`,
        messageEn: `Faulty products returned; requires floor acceptance and custody takeover`,
        targetTab: 'faulty_fg',
        targetModule: 'production',
        highlightId: retDoc.id,
        createdBy: data.issuedById || data.issuedBy || 'system',
        createdByName: data.issuedBy || 'QA/Storekeeper',
        targetRoles: ['general_admin', 'production_supervisor', 'production_manager', 'standard'],
        createdAt: data.createdAt || data.submittedBy?.submittedAt || null
      });
    }

    console.debug('[ActionQueue] Backfill & reconciliation completed successfully.');
  } catch (error) {
    console.debug('[ActionQueue] Backfill notice:', error);
  }
}

/**
 * Smart Permission-Aware & Department-Aware Workflow Event Dispatcher.
 * Loads live routing overrides, 3-layer permissions, and active system users,
 * then creates the Action Required task or Notification for the resolved audience.
 */
export async function dispatchWorkflowEvent({
  eventKey,
  docId,
  docNumber = '',
  titleAr,
  titleEn = '',
  messageAr,
  messageEn = '',
  targetModule = '',
  targetTab = '',
  highlightId = '',
  actor = null,
  extraUserIds = [],
  onlyExplicitUsers = false,
  extraDepartmentIds = [],
  metadata = {},
} = {}) {
  if (!eventKey) return null;
  let catalogEv = WORKFLOW_EVENTS_BY_KEY[eventKey];

  try {
    const [notifCfgSnap, permsSnap, usersSnap, empsSnap, deptsSnap] = await Promise.all([
      getDoc(doc(db, 'system_config', 'notifications_config')),
      getDoc(doc(db, 'system_config', 'permissions')),
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'employees')),
      getDocs(collection(db, 'departments')),
    ]);

    const cfgData = notifCfgSnap.exists() ? (notifCfgSnap.data() || {}) : {};
    const eventRoutingOverrides = cfgData.eventRoutingOverrides || {};
    const customEvents = Array.isArray(cfgData.customEvents) ? cfgData.customEvents : [];
    if (!catalogEv) {
      catalogEv = customEvents.find((ev) => ev && ev.key === eventKey) || null;
    }
    const canonicalKey = canonicalizeEventKey(eventKey);
    const kind = getEffectiveEventKind(catalogEv, eventRoutingOverrides[canonicalKey] || eventRoutingOverrides[eventKey]);
    const permsData = permsSnap.exists() ? permsSnap.data() : {};
    const users = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const employees = empsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const departments = deptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const resolved = resolveTargetUsers({
      eventKey,
      departmentIds: extraDepartmentIds,
      explicitUserIds: extraUserIds,
      onlyExplicitUsers,
      excludeActorId: actor?.id || null,
      users,
      employees,
      departments,
      departmentOverrides: permsData.departmentOverrides || {},
      userOverrides: permsData.userOverrides || {},
      eventRoutingOverrides,
      customEvents,
    });

    if (!resolved.enabled || (resolved.targetUserIds.length === 0 && resolved.targetDepartmentIds.length === 0)) {
      return resolved;
    }

    const createdBy = actor?.id || 'system';
    const createdByName = actor?.nameAr || actor?.name || 'System';

    const hasExcludedUsers = Array.isArray(eventRoutingOverrides[canonicalizeEventKey(eventKey)]?.excludedUserIds) &&
      eventRoutingOverrides[canonicalizeEventKey(eventKey)].excludedUserIds.length > 0;
    const effDeptIds = hasExcludedUsers ? [] : resolved.targetDepartmentIds;
    const effIncludeGM = hasExcludedUsers ? false : resolved.includeGeneralAdmins;

    if (kind === 'action_required' && docId) {
      await createActionRequired({
        actionType: eventKey,
        docId,
        docNumber: docNumber || docId,
        title: titleAr || catalogEv?.labelAr || 'إجراء مطلوب',
        titleEn: titleEn || catalogEv?.labelEn || 'Action Required',
        message: messageAr || '',
        messageEn: messageEn || '',
        targetModule,
        targetTab: targetTab || catalogEv?.requiredPermission?.tabId || '',
        highlightId: highlightId || docId,
        createdBy,
        createdByName,
        targetUserIds: resolved.targetUserIds,
        targetDepartmentIds: effDeptIds,
        includeGeneralAdmins: effIncludeGM,
        metadata: { ...metadata, eventKey, routingMode: resolved.mode },
      });
    } else {
      await createNotification({
        type: 'info',
        title: titleAr || catalogEv?.labelAr || 'إشعار جديد',
        titleEn: titleEn || catalogEv?.labelEn || 'New Notification',
        message: messageAr || '',
        messageEn: messageEn || '',
        targetModule,
        targetTab: targetTab || catalogEv?.requiredPermission?.tabId || '',
        highlightId: highlightId || docId || '',
        createdBy,
        createdByName,
        targetUserIds: resolved.targetUserIds,
        targetDepartmentIds: effDeptIds,
        includeGeneralAdmins: effIncludeGM,
        metadata: { ...metadata, eventKey, routingMode: resolved.mode },
      });
    }

    return resolved;
  } catch (err) {
    console.error(`[WorkflowEvent] Failed dispatching ${eventKey}:`, err);
    return null;
  }
}
