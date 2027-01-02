import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import { collection, onSnapshot, query, orderBy, limit } from 'firebase/firestore';
import { markThreadAsRead, isUserAuthorizedForTab, isCommentMessageUnreadForUser } from '../utils/commentEngine';
import { resolveModuleAndTab, highlightTargetRow } from '../utils/notificationEngine';
import { buildRecordDeepUrl } from '../utils/urlRouting';
import { useNotification } from './NotificationContext';

const CommentContext = createContext(null);

export function CommentProvider({
  children,
  currentUser,
  usersList = [],
  cloudPermissions = {},
  cloudDeptPermissions = {},
  departmentsList = [],
  openingBalancesConfig = null,
  onSelectModule,
  onIncomingCommentAlert = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  let showToast = null;
  try {
    showToast = useNotification()?.showToast || null;
  } catch (_) {}
  const [threads, setThreads] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const seenMsgIdsRef = useRef(null);
  const currentUserRef = useRef(currentUser);
  const onIncomingAlertRef = useRef(onIncomingCommentAlert);
  const accessDepsRef = useRef({ cloudPermissions, cloudDeptPermissions, departmentsList, openingBalancesConfig });

  useEffect(() => {
    currentUserRef.current = currentUser;
    onIncomingAlertRef.current = onIncomingCommentAlert;
    accessDepsRef.current = { cloudPermissions, cloudDeptPermissions, departmentsList, openingBalancesConfig };
  }, [currentUser, onIncomingCommentAlert, cloudPermissions, cloudDeptPermissions, departmentsList, openingBalancesConfig]);

  // Floating in-place Popover state
  const [popoverState, setPopoverState] = useState({
    isOpen: false,
    target: null, // { docId, docNumber, fieldKey, fieldLabel, module, tab, contextType, isSensitive, anchorRect }
    activeThreadId: null
  });

  // Right-click custom context menu state
  const [contextMenuState, setContextMenuState] = useState({
    isOpen: false,
    x: 0,
    y: 0,
    target: null
  });

  // Global Slide-Over Comments Drawer state
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // 1. Subscribe to Live Firestore `record_comments` Collection (bounded to latest 200 threads)
  // Reset `seenMsgIdsRef` whenever the active user changes so incoming toast detection stays clean.
  const activeUserId = currentUser?.id || '';
  useEffect(() => {
    seenMsgIdsRef.current = null;
    if (!activeUserId) {
      setThreads([]);
      setIsLoading(false);
      return undefined;
    }

    const q = query(collection(db, 'record_comments'), orderBy('updatedAt', 'desc'), limit(200));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded = snapshot.docs.map((docSnap) => ({
          ...docSnap.data(),
          id: docSnap.id
        }));

        const isFirstLoad = seenMsgIdsRef.current === null;
        const prevSeen = seenMsgIdsRef.current || new Set();
        const nextSeen = new Set(prevSeen);
        const user = currentUserRef.current;
        const access = accessDepsRef.current;
        const notifyFn = onIncomingAlertRef.current;

        loaded.forEach((t) => {
          const msgs = Array.isArray(t.messages) ? t.messages : [];
          msgs.forEach((m) => {
            if (!m?.id) return;
            if (!isFirstLoad && !prevSeen.has(m.id) && typeof notifyFn === 'function' && user?.id) {
              const isTaskForMe = Array.isArray(m.assignedUserIds) && m.assignedUserIds.includes(user.id);
              const isUnreadForMe = isCommentMessageUnreadForUser(m, t, user.id);
              const isAuthorized = isUserAuthorizedForTab({
                user,
                targetModule: t.targetModule,
                targetTab: t.targetTab,
                cloudPermissions: access.cloudPermissions,
                departmentOverrides: access.cloudDeptPermissions,
                departments: access.departmentsList,
                openingBalancesConfig: access.openingBalancesConfig,
              });
              // Only show Comment Toast for non-task recipients (task assignees already get Action Toast)
              if (isAuthorized && isUnreadForMe && !isTaskForMe) {
                const refLabel = t.targetDocNumber || t.targetDocId;
                notifyFn(
                  {
                    id: m.id,
                    title: `تعليق جديد: ${refLabel}`,
                    titleEn: `New Comment: ${refLabel}`,
                    message: `${m.authorNameAr || m.authorName || 'User'}: ${String(m.text || '').slice(0, 120)}`,
                    messageEn: `${m.authorName || 'User'}: ${String(m.text || '').slice(0, 120)}`,
                    targetTab: t.targetTab || '',
                    targetModule: t.targetModule || '',
                    subTab: t.subTab || '',
                    highlightId: t.targetDocId || '',
                    commentThreadId: t.id,
                    type: 'comment_reply',
                  },
                  'comment'
                );
              }
            }
            nextSeen.add(m.id);
          });
        });

        seenMsgIdsRef.current = nextSeen;
        setThreads(loaded);
        setIsLoading(false);
      },
      (error) => {
        console.warn('[CommentContext] Snapshot listener failed:', error.message);
        setIsLoading(false);
      }
    );

    return () => {
      seenMsgIdsRef.current = null;
      unsubscribe();
    };
  }, [activeUserId]);

  // 2. Index threads by target document ID (Row/Record Level)
  const threadsByDocId = useMemo(() => {
    const map = new Map();
    threads.forEach((t) => {
      if (!t.targetDocId) return;
      const docKey = String(t.targetDocId);
      if (!map.has(docKey)) {
        map.set(docKey, []);
      }
      map.get(docKey).push(t);
    });
    return map;
  }, [threads]);

  /**
   * Retrieves the primary or open thread for a given record.
   */
  const getThread = useCallback(
    (docId) => {
      if (!docId) return null;
      const list = threadsByDocId.get(String(docId)) || [];
      // Prefer open thread if one exists, otherwise most recent
      const openThread = list.find((t) => t.status === 'open');
      return openThread || list[0] || null;
    },
    [threadsByDocId]
  );

  /**
   * Checks if an element has active/resolved comments.
   */
  const getCommentStatus = useCallback(
    (docId) => {
      if (!docId) return null;
      const thread = getThread(docId);
      if (!thread) return null;

      // Strict RBAC: If user is not authorized for this tab/module, do not expose comment status
      if (!isUserAuthorizedForTab({
        user: currentUser,
        targetModule: thread.targetModule,
        targetTab: thread.targetTab,
        cloudPermissions,
        departmentOverrides: cloudDeptPermissions,
        departments: departmentsList,
        openingBalancesConfig,
      })) {
        return null;
      }

      if (thread.isSensitive) {
        const hasSensitiveAccess =
          currentUser?.isGeneralAdmin ||
          currentUser?.role === 'general_admin' ||
          currentUser?.canViewSensitiveCosts ||
          cloudPermissions[currentUser?.id]?.sensitive?.[thread.targetFieldKey] === true ||
          cloudPermissions[currentUser?.id]?.sensitive?.all === true ||
          currentUser?.permissions?.sensitive?.[thread.targetFieldKey] === true ||
          currentUser?.permissions?.sensitive?.all === true;
        if (!hasSensitiveAccess) return null;
      }

      const messages = Array.isArray(thread.messages) ? thread.messages : [];
      const currentUserId = currentUser?.id;

      // Calculate unread count strictly for targeted messages (bystanders see 0)
      const unreadCount = currentUserId
        ? messages.filter((m) => isCommentMessageUnreadForUser(m, thread, currentUserId)).length
        : 0;

      // Calculate active task assignment specifically for currentUser (respects message-level resolution)
      const actionMessagesForMe = messages.filter(
        (m) => m && m.isActionRequired && Array.isArray(m.assignedUserIds) && m.assignedUserIds.includes(currentUserId)
      );

      const isAssignedToMe = Boolean(
        thread.status === 'open' &&
        currentUserId &&
        (
          actionMessagesForMe.length > 0
            ? actionMessagesForMe.some((m) => !m.isResolved)
            : (thread.isActionRequired && Array.isArray(thread.assignedUserIds) && thread.assignedUserIds.includes(currentUserId))
        )
      );

      return {
        status: thread.status, // 'open' | 'resolved'
        isActionRequired: Boolean(thread.isActionRequired),
        isAssignedToMe,
        unreadCount,
        hasUnread: unreadCount > 0,
        messageCount: messages.length,
        threadId: thread.id,
        thread
      };
    },
    [getThread, currentUser, cloudPermissions, cloudDeptPermissions, departmentsList]
  );

  // 3. User Filtered Counts (header badge uses ONLY `unreadMessagesCount` — Q1!)
  const stats = useMemo(() => {
    let openCount = 0;
    let actionRequiredForMe = 0;
    let unreadMessagesCount = 0;
    let unreadThreadsCount = 0;

    threads.forEach((t) => {
      // Strict RBAC: Only count threads for tabs/modules the user has access to
      if (!isUserAuthorizedForTab({
        user: currentUser,
        targetModule: t.targetModule,
        targetTab: t.targetTab,
        cloudPermissions,
        departmentOverrides: cloudDeptPermissions,
        departments: departmentsList,
        openingBalancesConfig,
      })) {
        return;
      }

      // Sensitive check
      if (t.isSensitive) {
        const hasSensitiveAccess =
          currentUser?.isGeneralAdmin ||
          currentUser?.role === 'general_admin' ||
          currentUser?.canViewSensitiveCosts ||
          cloudPermissions[currentUser?.id]?.sensitive?.[t.targetFieldKey] === true ||
          cloudPermissions[currentUser?.id]?.sensitive?.all === true ||
          currentUser?.permissions?.sensitive?.[t.targetFieldKey] === true ||
          currentUser?.permissions?.sensitive?.all === true;
        if (!hasSensitiveAccess) return;
      }

      const msgs = Array.isArray(t.messages) ? t.messages : [];
      const threadUnread = currentUser?.id
        ? msgs.filter((m) => isCommentMessageUnreadForUser(m, t, currentUser.id)).length
        : 0;
      if (threadUnread > 0) {
        unreadMessagesCount += threadUnread;
        unreadThreadsCount += 1;
      }

      if (t?.status === 'open') {
        openCount += 1;
        const actionMsgsForMe = msgs.filter(
          (m) => m && m.isActionRequired && Array.isArray(m.assignedUserIds) && m.assignedUserIds.includes(currentUser?.id)
        );
        const hasTaskForMe = actionMsgsForMe.length > 0
          ? actionMsgsForMe.some((m) => !m.isResolved)
          : (t.isActionRequired && Array.isArray(t.assignedUserIds) && currentUser?.id && t.assignedUserIds.includes(currentUser.id));

        if (hasTaskForMe) {
          actionRequiredForMe += 1;
        }
      }
    });

    return {
      openCount,
      actionRequiredForMe,
      unreadMessagesCount,
      unreadThreadsCount,
      total: threads.length,
    };
  }, [threads, currentUser, cloudPermissions, cloudDeptPermissions, departmentsList]);

  // 4. Popover & Context Menu Actions
  const openCommentPopover = useCallback((targetInfo, anchorElementOrRect) => {
    setContextMenuState((prev) => ({ ...prev, isOpen: false }));

    let rect = null;
    if (anchorElementOrRect instanceof Element) {
      rect = anchorElementOrRect.getBoundingClientRect();
    } else if (anchorElementOrRect && typeof anchorElementOrRect.getBoundingClientRect === 'function') {
      rect = anchorElementOrRect.getBoundingClientRect();
    } else if (anchorElementOrRect && typeof anchorElementOrRect.top === 'number') {
      rect = anchorElementOrRect;
    }

    setPopoverState({
      isOpen: true,
      target: { ...targetInfo, anchorRect: rect },
      activeThreadId: targetInfo.threadId || null
    });
  }, []);

  const closeCommentPopover = useCallback(() => {
    setPopoverState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const openContextMenu = useCallback((e, targetInfo) => {
    e.preventDefault();
    e.stopPropagation();

    const clickX = e.clientX;
    const clickY = e.clientY;

    setContextMenuState({
      isOpen: true,
      x: clickX,
      y: clickY,
      target: targetInfo
    });
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenuState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  // 5. Jump-to-Target Navigation Coordinator
  // Builds canonical deep URL (`recordId` + optional `subTab` + `commentThread`) for ALL tabs,
  // enforces strict RBAC before navigating or opening any popover, and delegates async loading/reveal
  // to each screen's `useRecordDeepLinkTarget` hook via `app_highlight_row`.
  const jumpToTarget = useCallback(
    ({ module, tab, subTab = '', docId, fieldKey, threadId = null }) => {
      setIsDrawerOpen(false);

      const matchedThread =
        (threadId ? threads.find((t) => t.id === threadId) : null) ||
        (docId ? getThread(docId) : null);
      const resolved = tab ? resolveModuleAndTab(module, tab) : { module, tab };
      const targetMod = resolved?.module || module || matchedThread?.targetModule || '';
      const targetTab = resolved?.tab || tab || matchedThread?.targetTab || '';
      const effSubTab = subTab || matchedThread?.subTab || '';

      // Strict RBAC guard: user can NEVER jump to a row/tab they cannot access
      const authorized = isUserAuthorizedForTab({
        user: currentUser,
        targetModule: targetMod,
        targetTab,
        cloudPermissions,
        departmentOverrides: cloudDeptPermissions,
        departments: departmentsList,
        openingBalancesConfig,
      });
      if (!authorized) {
        showToast?.(
          isAr ? 'ليس لديك صلاحية للوصول إلى هذا السجل' : 'You do not have permission to access this record',
          'warning'
        );
        return;
      }
      if (matchedThread?.isSensitive) {
        const hasSensitiveAccess =
          currentUser?.isGeneralAdmin ||
          currentUser?.role === 'general_admin' ||
          currentUser?.canViewSensitiveCosts ||
          cloudPermissions[currentUser?.id]?.sensitive?.[matchedThread.targetFieldKey] === true ||
          cloudPermissions[currentUser?.id]?.sensitive?.all === true ||
          currentUser?.permissions?.sensitive?.[matchedThread.targetFieldKey] === true ||
          currentUser?.permissions?.sensitive?.all === true;
        if (!hasSensitiveAccess) {
          showToast?.(
            isAr ? 'ليس لديك صلاحية لعرض هذا التعليق الحساس' : 'You do not have permission to view this sensitive comment',
            'warning'
          );
          return;
        }
      }

      if (targetTab && onSelectModule) {
        const deepHash = buildRecordDeepUrl({
          tab: targetTab,
          module: targetMod,
          recordId: docId || '',
          commentThreadId: threadId || '',
          subTab: effSubTab,
        });
        onSelectModule(targetMod, targetTab, deepHash);
      }

      // Dispatch unified event so `useRecordDeepLinkTarget` / `useOpeningDeepLinkTarget` handles
      // async loading, subTab switching, filter clearing, scroll, highlight, and anchored popover
      setTimeout(() => {
        highlightTargetRow(docId || threadId || '', {
          commentThreadId: threadId || '',
          fieldKey: fieldKey || '',
          subTab: effSubTab,
          targetTab,
        });
      }, 80);
    },
    [
      threads,
      getThread,
      currentUser,
      cloudPermissions,
      cloudDeptPermissions,
      departmentsList,
      openingBalancesConfig,
      onSelectModule,
      showToast,
      isAr,
    ]
  );

  // Row Actions Registry (Map: docId -> array of action objects)
  const rowActionsRegistryRef = useRef(new Map());

  const registerRowActions = useCallback((docId, actions) => {
    if (!docId) return;
    if (actions && Array.isArray(actions) && actions.length > 0) {
      rowActionsRegistryRef.current.set(String(docId), actions);
    } else {
      rowActionsRegistryRef.current.delete(String(docId));
    }
  }, []);

  const getRowActions = useCallback((docId) => {
    if (!docId) return [];
    return rowActionsRegistryRef.current.get(String(docId)) || [];
  }, []);

  // 6. Global Right-Click Event Listener (for declarative data-comment-* elements)
  useEffect(() => {
    const handleGlobalContextMenu = (e) => {
      // Modals are explicitly excluded
      if (e.target.closest('[role="dialog"], .modal-overlay, [data-modal]')) {
        return;
      }

      // Check if user right-clicked a record/row
      const rowTargetEl = e.target.closest('[data-comment-doc]');
      if (!rowTargetEl) return;

      const docId = rowTargetEl.getAttribute('data-comment-doc');
      const docNumber = rowTargetEl.getAttribute('data-comment-number') || docId;
      const tab = rowTargetEl.getAttribute('data-comment-tab') || '';
      const module = rowTargetEl.getAttribute('data-comment-module') || '';
      const isSensitive = rowTargetEl.getAttribute('data-comment-sensitive') === 'true';
      const contextType = rowTargetEl.getAttribute('data-comment-type') || 'table_row';

      // For row-level context menu: look up registered row actions
      const rowActions = getRowActions(docId);

      e.preventDefault();
      e.stopPropagation();

      const existingComment = getCommentStatus(docId);

      setContextMenuState({
        isOpen: true,
        x: e.clientX,
        y: e.clientY,
        target: {
          docId,
          docNumber,
          fieldKey: null,
          fieldLabel: null,
          tab,
          module,
          isSensitive,
          contextType,
          rowActions,
          anchorRect: rowTargetEl.getBoundingClientRect(),
          threadId: existingComment?.threadId || null
        }
      });
    };

    const handleGlobalClick = (e) => {
      // Close context menu on outside click
      if (!e.target.closest('#comment-context-menu')) {
        closeContextMenu();
      }
    };

    document.addEventListener('contextmenu', handleGlobalContextMenu);
    document.addEventListener('click', handleGlobalClick);

    return () => {
      document.removeEventListener('contextmenu', handleGlobalContextMenu);
      document.removeEventListener('click', handleGlobalClick);
    };
  }, [getCommentStatus, closeContextMenu]);

  // 7. Listen for `app_open_comment_thread` events from notification / push clicks
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const handleOpenCommentThread = (e) => {
      const { threadId, docId, fieldKey, rect } = e?.detail || {};
      if (!threadId && !docId) return;

      const matchedThread =
        (threadId ? threads.find((t) => t.id === threadId) : null) ||
        (docId ? getThread(docId) : null);

      if (
        matchedThread &&
        !isUserAuthorizedForTab({
          user: currentUser,
          targetModule: matchedThread.targetModule,
          targetTab: matchedThread.targetTab,
          cloudPermissions,
          departmentOverrides: cloudDeptPermissions,
          departments: departmentsList,
          openingBalancesConfig,
        })
      ) {
        showToast?.(
          isAr ? 'ليس لديك صلاحية للوصول إلى هذا السجل' : 'You do not have permission to access this record',
          'warning'
        );
        return;
      }
      if (matchedThread?.isSensitive) {
        const hasSensitiveAccess =
          currentUser?.isGeneralAdmin ||
          currentUser?.role === 'general_admin' ||
          currentUser?.canViewSensitiveCosts ||
          cloudPermissions[currentUser?.id]?.sensitive?.[matchedThread.targetFieldKey] === true ||
          cloudPermissions[currentUser?.id]?.sensitive?.all === true ||
          currentUser?.permissions?.sensitive?.[matchedThread.targetFieldKey] === true ||
          currentUser?.permissions?.sensitive?.all === true;
        if (!hasSensitiveAccess) {
          return;
        }
      }

      const resolvedDocId = docId || matchedThread?.targetDocId || '';
      const escapedDocId = String(resolvedDocId).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const targetEl = resolvedDocId
        ? document.querySelector(`[data-comment-doc="${escapedDocId}"]`)
        : null;
      const anchorRect = rect || (targetEl ? targetEl.getBoundingClientRect() : null);

      openCommentPopover(
        {
          docId: resolvedDocId,
          docNumber: matchedThread?.targetDocNumber || resolvedDocId,
          fieldKey: fieldKey || matchedThread?.targetFieldKey || null,
          fieldLabel: matchedThread?.targetFieldLabel || null,
          module: matchedThread?.targetModule || '',
          tab: matchedThread?.targetTab || '',
          subTab: matchedThread?.subTab || '',
          isSensitive: Boolean(matchedThread?.isSensitive),
          threadId: threadId || matchedThread?.id || null,
        },
        anchorRect
      );
    };

    window.addEventListener('app_open_comment_thread', handleOpenCommentThread);
    return () => {
      window.removeEventListener('app_open_comment_thread', handleOpenCommentThread);
    };
  }, [threads, getThread, currentUser, cloudPermissions, cloudDeptPermissions, departmentsList, openingBalancesConfig, openCommentPopover, showToast, isAr]);

  const value = {
    threads,
    isLoading,
    getThread,
    getCommentStatus,
    stats,
    popoverState,
    openCommentPopover,
    closeCommentPopover,
    contextMenuState,
    openContextMenu,
    closeContextMenu,
    isDrawerOpen,
    setIsDrawerOpen,
    jumpToTarget,
    registerRowActions,
    getRowActions,
    currentUser,
    usersList,
    cloudPermissions,
    cloudDeptPermissions,
    departmentsList,
    openingBalancesConfig,
    markThreadAsRead
  };

  return <CommentContext.Provider value={value}>{children}</CommentContext.Provider>;
}

export function useRecordComments() {
  const ctx = useContext(CommentContext);
  if (!ctx) {
    throw new Error('useRecordComments must be used within a CommentProvider');
  }
  return ctx;
}
