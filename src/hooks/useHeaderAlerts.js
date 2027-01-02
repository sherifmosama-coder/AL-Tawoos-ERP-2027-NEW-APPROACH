import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { db } from '../firebase';
import {
  collection,
  doc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot
} from 'firebase/firestore';
import {
  playNotificationSound,
  requestNotificationPermission,
  checkPushNotificationSupport,
  showDesktopNotification,
  registerServiceWorker,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  dismissNotification,
  dismissMultipleNotifications,
  completeActionRequired,
  resolveModuleAndTab
} from '../utils/notificationEngine';
import { buildCanonicalHash } from '../utils/urlRouting';
import {
  requestFcmPushPermission,
  sendFcmPushViaServer,
  evaluateCustomEventAuditViaServer,
} from '../utils/fcmPushEngine';
import { getRecordDepartmentIds } from '../utils/personnelDirectory';

export function useHeaderAlerts(currentUser, departmentsList = []) {
  const [actionsQueue, setActionsQueue] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [activeToasts, setActiveToasts] = useState([]);
  const [permissionStatus, setPermissionStatus] = useState(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [actionAutoExpireHours, setActionAutoExpireHours] = useState(48);
  const [activeCustomCollectionsKey, setActiveCustomCollectionsKey] = useState('');

  // Tracking sets to differentiate initial boot records from newly arrived live events
  const seenActionIdsRef = useRef(null);
  const seenNotifIdsRef = useRef(null);
  const seenAuditIdsRef = useRef(null);
  const policyRef = useRef({ soundEnabled: true, vibrationEnabled: true });
  const currentUserRef = useRef(currentUser);
  const departmentsListRef = useRef(departmentsList);

  useEffect(() => {
    currentUserRef.current = currentUser;
    departmentsListRef.current = departmentsList;
  }, [currentUser, departmentsList]);

  // Live listener for Notification Policy toggles (sound/vibration/overdue threshold/custom events)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'system_config', 'notifications_config'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() || {};
          policyRef.current = {
            soundEnabled: d.soundEnabled !== false,
            vibrationEnabled: d.vibrationEnabled !== false,
          };
          const parsedHours = Number(d.actionAutoExpireHours);
          if (Number.isFinite(parsedHours) && parsedHours > 0) {
            setActionAutoExpireHours(parsedHours);
          }
          const rawCustom = Array.isArray(d.customEvents) ? d.customEvents : [];
          const overrides = d.eventRoutingOverrides && typeof d.eventRoutingOverrides === 'object'
            ? d.eventRoutingOverrides
            : {};
          const colls = Array.from(
            new Set([
              ...rawCustom
                .filter((ev) => ev && ev.triggerType === 'record_activity' && ev.enabled !== false)
                .filter((ev) => overrides[ev.key]?.enabled !== false)
                .map((ev) => String(ev.collection || '').trim())
                .filter(Boolean),
              ...(overrides.bank_insufficient_funds?.enabled !== false ? ['bank_transactions'] : []),
            ])
          ).sort();
          setActiveCustomCollectionsKey(colls.join(','));
        } else {
          setActiveCustomCollectionsKey('bank_transactions');
        }
      },
      () => {}
    );
    return () => unsub();
  }, []);

  // Instant (1-2s) custom event trigger bridge for General Admin via lightweight audit_logs tail (limit 3)
  useEffect(() => {
    const isAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
    if (!isAdmin || !activeCustomCollectionsKey) {
      seenAuditIdsRef.current = null;
      return;
    }

    const watchedColls = new Set(activeCustomCollectionsKey.split(',').filter(Boolean));
    const q = query(
      collection(db, 'audit_logs'),
      orderBy('createdAt', 'desc'),
      limit(3)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const isFirst = seenAuditIdsRef.current === null;
        const seen = new Set(seenAuditIdsRef.current || []);
        snap.docs.forEach((docSnap) => {
          const data = docSnap.data() || {};
          if (!isFirst && !seen.has(docSnap.id) && watchedColls.has(String(data.collection || ''))) {
            evaluateCustomEventAuditViaServer(docSnap.id).catch(() => {});
          }
          seen.add(docSnap.id);
        });
        seenAuditIdsRef.current = seen;
      },
      () => {}
    );

    return () => unsub();
  }, [currentUser?.isGeneralAdmin, currentUser?.role, activeCustomCollectionsKey]);

  // Initialize Service Worker once on mount and keep permission state synced
  useEffect(() => {
    registerServiceWorker();
    const syncPerm = () => {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermissionStatus(Notification.permission);
      }
    };
    syncPerm();
    document.addEventListener('visibilitychange', syncPerm);
    return () => document.removeEventListener('visibilitychange', syncPerm);
  }, []);

  // Filter helper: matches current user permissions & respects sole-approver self-action flag
  const isActionForUser = useCallback(
    (item) => {
      const user = currentUserRef.current;
      const depts = departmentsListRef.current || [];
      if (!user || !user.id) return false;

      const isSelfCreator =
        item.createdBy === user.id ||
        item.createdBy === user.name ||
        item.createdBy === user.nameAr;

      // 1. Strict Initiator Exclusion UNLESS sole-approver fallback explicitly set `allowCreatorAction: true`
      if (isSelfCreator && item.allowCreatorAction !== true) {
        return false;
      }

      // 2. Direct user targeting (single user or array of authorized custodians)
      const isTargetedDirectly =
        (item.targetUserId && item.targetUserId === user.id) ||
        (Array.isArray(item.targetUserIds) && item.targetUserIds.includes(user.id));

      if (isTargetedDirectly) {
        return true;
      }

      // 2.5 Department targeting (multi-department aware)
      const userDeptIds = getRecordDepartmentIds(user, depts);
      const hasDeptTarget = Array.isArray(item.targetDepartmentIds) && item.targetDepartmentIds.length > 0;
      if (hasDeptTarget && userDeptIds.some((dId) => item.targetDepartmentIds.includes(dId))) {
        return true;
      }

      // CRITICAL: Comment tasks are strictly and exclusively isolated to the targeted assigned user(s)/dept(s)
      if (item.actionType === 'comment_task') {
        return false;
      }

      // 3. General Admin sees general business workflow approvals UNLESS the event explicitly opted out (`includeGeneralAdmins === false`)
      const isGeneralAdmin = user.isGeneralAdmin || user.role === 'general_admin';
      if (isGeneralAdmin) {
        return item.includeGeneralAdmins !== false;
      }

      // If action is targeted specifically to dedicated custodian(s) or department(s), exclude other non-admin users
      const hasSpecificUserTarget = !!item.targetUserId || (Array.isArray(item.targetUserIds) && item.targetUserIds.length > 0) || hasDeptTarget;
      if (hasSpecificUserTarget) {
        return false;
      }

      // 4. Role targeting (legacy fallback only if no concrete targetUserIds were materialized)
      if (Array.isArray(item.targetRoles) && item.targetRoles.length > 0) {
        if (item.targetRoles.includes(user.role)) return true;
        if (user.isPurchasingAdmin && item.targetRoles.includes('purchasing_manager')) return true;
      }

      // 5. Open targeting
      if (!hasSpecificUserTarget && (!item.targetRoles || item.targetRoles.length === 0)) {
        return true;
      }

      return false;
    },
    []
  );

  // Filter helper: matches notifications for current user (excludes dismissed & legacy comment dupes)
  const isNotificationForUser = useCallback(
    (item) => {
      const user = currentUserRef.current;
      const depts = departmentsListRef.current || [];
      if (!user || !user.id) return false;

      // Comments live strictly in the Comments icon (+ Toast + Push), never duplicated into the bell
      if (item.type === 'comment_added' || item.type === 'comment_reply') {
        return false;
      }

      // Hide per-user dismissed notifications
      if (Array.isArray(item.dismissedBy) && item.dismissedBy.includes(user.id)) {
        return false;
      }

      // 1. Author suppression: never alert the author for their own actions
      if (
        item.createdBy === user.id ||
        item.createdBy === user.name ||
        item.createdBy === user.nameAr
      ) {
        return false;
      }

      // 2. Direct user or department targeting
      const userDeptIds = getRecordDepartmentIds(user, depts);
      const hasDeptTarget = Array.isArray(item.targetDepartmentIds) && item.targetDepartmentIds.length > 0;
      const hasSpecificUserTarget = !!item.targetUserId || (Array.isArray(item.targetUserIds) && item.targetUserIds.length > 0) || hasDeptTarget;
      if (hasSpecificUserTarget) {
        if (item.targetUserId === user.id) return true;
        if (Array.isArray(item.targetUserIds) && item.targetUserIds.includes(user.id)) return true;
        if (hasDeptTarget && userDeptIds.some((dId) => item.targetDepartmentIds.includes(dId))) return true;
        return false;
      }

      // 3. General Admin sees non-targeted system announcements unless explicitly opted out
      const isGeneralAdmin = user.isGeneralAdmin || user.role === 'general_admin';
      if (isGeneralAdmin) return item.includeGeneralAdmins !== false;

      // 4. Role targeting (for non-user-specific alerts)
      if (Array.isArray(item.targetRoles) && item.targetRoles.length > 0) {
        return item.targetRoles.includes(user.role) || item.targetRoles.includes('all');
      }

      return true;
    },
    []
  );

  // Trigger arrival alerts (sound + vibration + mobile notification + in-app toast)
  const triggerArrivalAlert = useCallback((item, kind = 'notification') => {
    const policy = policyRef.current || { soundEnabled: true, vibrationEnabled: true };

    // 1. Play sound chime (respects Notification Policy toggle)
    if (policy.soundEnabled !== false) {
      playNotificationSound();
    }

    // 2. Mobile Physical Vibration (respects Notification Policy toggle)
    if (
      policy.vibrationEnabled !== false &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      try {
        navigator.vibrate([200, 100, 200]);
      } catch (e) {}
    }

    const isAction = kind === 'action_required';
    const title = item.title || (isAction ? 'إجراء مطلوب' : 'إشعار جديد');
    const body = item.message || '';

    // Detect mobile device & whether an active Service Worker is already receiving FCM push
    const isMobileDevice = typeof window !== 'undefined' && (
      window.innerWidth < 768 ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator?.userAgent || '')
    );
    const hasActiveSwPush =
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      Boolean(navigator.serviceWorker.controller) &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted';

    // 3. OS-level local notification fallback only when window is hidden on desktop,
    //    or on mobile when Service Worker FCM push is not already active (prevents double alerts).
    if ((typeof document !== 'undefined' && document.hidden && !hasActiveSwPush) || (isMobileDevice && !hasActiveSwPush)) {
      showDesktopNotification({
        title,
        body,
        tag: item.id,
        targetTab: item.targetTab,
        highlightId: item.highlightId,
        targetModule: item.targetModule,
        onClick: () => {
          if (item.targetTab) {
            const resolved = resolveModuleAndTab(item.targetModule, item.targetTab);
            const p = new URLSearchParams();
            if (item.highlightId) p.set('highlight', item.highlightId);
            window.location.hash = buildCanonicalHash(resolved.tab, resolved.module, p);
          }
        }
      });
    }

    // Always push to in-app toast queue (which auto-dismisses after 15s)
    setActiveToasts((prev) => {
      const exists = prev.some((t) => t.id === item.id);
      if (exists) return prev;
      return [
        {
          ...item,
          kind,
          arrivedAt: Date.now()
        },
        ...prev.slice(0, 4) // Keep at most 5 concurrent toasts
      ];
    });
  }, []);

  // 1. Live Firestore Listener: user_actions_queue (pending actions)
  const activeUserId = currentUser?.id || '';
  useEffect(() => {
    seenActionIdsRef.current = null;
    if (!activeUserId) {
      setActionsQueue([]);
      return undefined;
    }

    const q = query(
      collection(db, 'user_actions_queue'),
      where('status', '==', 'pending')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const matchingActions = [];
        const currentSeen = seenActionIdsRef.current;
        const isFirstLoad = currentSeen === null;
        const newSeen = new Set(currentSeen || []);

        snapshot.forEach((docSnap) => {
          const data = { id: docSnap.id, ...docSnap.data() };
          if (isActionForUser(data)) {
            matchingActions.push(data);

            // If not initial load and this is a newly arrived action
            if (!isFirstLoad && !currentSeen.has(data.id)) {
              triggerArrivalAlert(data, 'action_required');
            }
          }
          newSeen.add(data.id);
        });

        // Sort: newest first
        matchingActions.sort((a, b) => {
          const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.createdAt || 0).getTime();
          const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.createdAt || 0).getTime();
          return tB - tA;
        });

        seenActionIdsRef.current = newSeen;
        setActionsQueue(matchingActions);
      },
      (error) => {
        console.error('Error listening to user_actions_queue:', error);
      }
    );

    return () => {
      seenActionIdsRef.current = null;
      unsubscribe();
    };
  }, [activeUserId, isActionForUser, triggerArrivalAlert]);

  // 2. Live Per-User Firestore Listener: system_notifications (`targetUserIds array-contains activeUserId`)
  // Single-field auto-indexed query — never evicts a user's unread alerts under a global limit(50).
  useEffect(() => {
    seenNotifIdsRef.current = null;
    if (!activeUserId) {
      setNotifications([]);
      return undefined;
    }

    const q = query(
      collection(db, 'system_notifications'),
      where('targetUserIds', 'array-contains', activeUserId)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const matchingNotifs = [];
        const currentSeen = seenNotifIdsRef.current;
        const isFirstLoad = currentSeen === null;
        const newSeen = new Set(currentSeen || []);

        snapshot.forEach((docSnap) => {
          const data = { id: docSnap.id, ...docSnap.data() };
          if (isNotificationForUser(data)) {
            matchingNotifs.push(data);

            // If not initial load and this is a newly arrived notification
            if (!isFirstLoad && !currentSeen.has(data.id)) {
              const isUnread = !Array.isArray(data.readBy) || !data.readBy.includes(activeUserId);
              if (isUnread) {
                triggerArrivalAlert(data, 'notification');
              }
            }
          }
          newSeen.add(data.id);
        });

        // Sort: newest first
        matchingNotifs.sort((a, b) => {
          const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.createdAt || 0).getTime();
          const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.createdAt || 0).getTime();
          return tB - tA;
        });

        seenNotifIdsRef.current = newSeen;
        setNotifications(matchingNotifs);
      },
      (error) => {
        console.error('Error listening to system_notifications:', error);
      }
    );

    return () => {
      seenNotifIdsRef.current = null;
      unsubscribe();
    };
  }, [activeUserId, isNotificationForUser, triggerArrivalAlert]);

  // Derived overdue status for pending actions based on actionAutoExpireHours policy
  const enrichedActionsQueue = useMemo(() => {
    const toMillis = (val) => {
      if (!val) return null;
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      if (typeof val?.toMillis === 'function') {
        const ms = val.toMillis();
        return Number.isFinite(ms) ? ms : null;
      }
      if (typeof val?.seconds === 'number') {
        return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
      }
      if (typeof val === 'string') {
        const ms = Date.parse(val);
        return Number.isNaN(ms) ? null : ms;
      }
      return null;
    };

    const nowMs = Date.now();
    const threshold = Number(actionAutoExpireHours) > 0 ? Number(actionAutoExpireHours) : 48;

    return actionsQueue.map((act) => {
      const createdMs = toMillis(act.createdAt);
      const ageHours = createdMs !== null ? Math.max(0, (nowMs - createdMs) / 3600_000) : null;
      const isOverdue = Boolean(act.isOverdue) || (ageHours !== null && ageHours >= threshold);
      return {
        ...act,
        ageHours,
        isOverdue,
      };
    });
  }, [actionsQueue, actionAutoExpireHours]);

  const overdueActionsCount = useMemo(
    () => enrichedActionsQueue.filter((act) => act.isOverdue).length,
    [enrichedActionsQueue]
  );

  // Derived unread lists and badge counts
  const unreadNotifications = notifications.filter(
    (n) => !n.readBy || !n.readBy.includes(currentUser?.id)
  );

  const actionsBadgeCount = enrichedActionsQueue.length;
  const notificationsBadgeCount = unreadNotifications.length;

  // Actions handlers
  const handleMarkAsRead = useCallback(
    async (notificationId) => {
      if (!activeUserId || !notificationId) return;
      // Optimistic local update so UI clears instantaneously
      setNotifications((prev) =>
        prev.map((n) => {
          if (n.id !== notificationId) return n;
          const rb = Array.isArray(n.readBy) ? n.readBy : [];
          return rb.includes(activeUserId) ? n : { ...n, readBy: [...rb, activeUserId] };
        })
      );
      await markNotificationAsRead(notificationId, activeUserId);
    },
    [activeUserId]
  );

  const handleMarkAllAsRead = useCallback(async () => {
    if (!activeUserId || unreadNotifications.length === 0) return;
    const ids = unreadNotifications.map((n) => n.id);
    const idSet = new Set(ids);
    setNotifications((prev) =>
      prev.map((n) => {
        if (!idSet.has(n.id)) return n;
        const rb = Array.isArray(n.readBy) ? n.readBy : [];
        return rb.includes(activeUserId) ? n : { ...n, readBy: [...rb, activeUserId] };
      })
    );
    await markAllNotificationsAsRead(ids, activeUserId);
  }, [activeUserId, unreadNotifications]);

  const handleDismissNotification = useCallback(
    async (notificationId) => {
      if (!activeUserId || !notificationId) return;
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
      await dismissNotification(notificationId, activeUserId);
    },
    [activeUserId]
  );

  const handleClearReadNotifications = useCallback(async () => {
    if (!activeUserId) return;
    const readIds = notifications
      .filter((n) => Array.isArray(n.readBy) && n.readBy.includes(activeUserId))
      .map((n) => n.id);
    if (readIds.length === 0) return;
    const readSet = new Set(readIds);
    setNotifications((prev) => prev.filter((n) => !readSet.has(n.id)));
    await dismissMultipleNotifications(readIds, activeUserId);
  }, [activeUserId, notifications]);

  const handleCompleteAction = useCallback(
    async (actionType, docId, resolutionNote, actionId = '', source = 'workflow') => {
      return completeActionRequired({
        actionId,
        actionType,
        docId,
        completedBy: currentUser?.id,
        completedByName: currentUser?.nameAr || currentUser?.name || 'User',
        resolutionNote,
        source,
      });
    },
    [currentUser]
  );

  const handleDismissToast = useCallback((toastId) => {
    setActiveToasts((prev) => prev.filter((t) => t.id !== toastId));
  }, []);

  // FCM device sync is owned strictly by App.jsx (using `authenticatedErpUser`, never dev persona).

  const handleRequestPermission = useCallback(async () => {
    const result = await requestNotificationPermission(currentUser);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermissionStatus(Notification.permission);
    }
    if (result?.success && currentUser) {
      await requestFcmPushPermission(currentUser).catch(() => {});
    }
    return result;
  }, [currentUser]);

  const handleSendTestPush = useCallback(async () => {
    if (!currentUser?.id) return { sentCount: 0, error: 'no_user' };
    return sendFcmPushViaServer({
      targetUserIds: [currentUser.id],
      title: 'Al-Tawoos ERP | اختبار الإشعارات',
      body: 'تم إرسال إشعار تجريبي عبر Firebase Cloud Messaging بنجاح.',
      targetModule: 'landing',
      targetTab: 'landing',
      priority: 'high',
    });
  }, [currentUser?.id]);

  return {
    actionsQueue: enrichedActionsQueue,
    overdueActionsCount,
    actionAutoExpireHours,
    notifications,
    unreadNotifications,
    actionsBadgeCount,
    notificationsBadgeCount,
    activeToasts,
    permissionStatus,
    markAsRead: handleMarkAsRead,
    markAllAsRead: handleMarkAllAsRead,
    dismissNotification: handleDismissNotification,
    clearReadNotifications: handleClearReadNotifications,
    completeAction: handleCompleteAction,
    dismissToast: handleDismissToast,
    pushLocalAlert: triggerArrivalAlert,
    requestPermission: handleRequestPermission,
    checkSupport: checkPushNotificationSupport,
    sendTestPush: handleSendTestPush
  };
}
