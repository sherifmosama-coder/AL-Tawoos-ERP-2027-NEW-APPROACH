import { db } from '../firebase';
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
  onSnapshot,
  arrayUnion
} from 'firebase/firestore';
import { APP_ARCHITECTURE, DEFAULT_ROLE_PERMISSIONS, resolveEffectivePermissions } from '../config/appArchitecture';
import { getRecordDepartmentIds } from './personnelDirectory';
import { createActionRequired, completeActionRequired, cancelActionRequired, createNotification, resolveModuleAndTab } from './notificationEngine';
import { sendFcmPushViaServer } from './fcmPushEngine';
import {
  getAssignedOpeningTabs,
  canAccessOpeningBalancesModule,
  fromOpeningRouteTabId,
} from './openingBalancesSchema';

// =========================================================================
// 1. ACCESS & PERMISSION RESOLVER
// =========================================================================

// Mapping of tab IDs to permissions module keys
const TAB_TO_PERMISSION_KEY_MAP = {
  orders: 'purchase_orders',
  po_creation: 'purchase_orders',
  receipts: 'goods_receipts',
  grn: 'goods_receipts',
  transfers: 'transfers',
  stock: 'stock',
  stock_balances: 'stock',
  stock_count: 'stock_count',
  spare_parts: 'spare_parts_issue',
  spare_parts_issue: 'spare_parts_issue',
  cash_safes: 'cash_safes',
  cash_safes_hub: 'cash_safes_hub',
  custodies_advances: 'custodies_advances',
  banks: 'banks',
  dues_tracking: 'dues_tracking',
  gl_routing: 'gl_routing',
  client_contracts: 'client_contracts',
  sales_orders: 'sales_orders',
  loading_plan: 'loading_plan',
  truck_dispatch: 'truck_dispatch',
  sales_invoicing: 'sales_invoicing',
  price_lists: 'price_lists',
  work_orders: 'work_orders',
  liquid_tanks: 'liquid_tanks',
  fg_inward: 'fg_inward',
  fg_balances: 'fg_balances',
  faulty_fg: 'faulty_fg',
  items: 'items',
  clients: 'clients',
  suppliers: 'suppliers',
  departments: 'departments',
  employees: 'employees',
};

function hasSensitiveFieldPermission({
  user,
  targetTab,
  targetFieldKey = null,
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
}) {
  if (!user || !user.id) return false;
  if (user.isGeneralAdmin || user.role === 'general_admin') return true;
  if (user.canViewSensitiveCosts) return true;
  const userDeptIds = getRecordDepartmentIds(user, departments);
  const effectiveUserOverrides =
    cloudPermissions && Object.keys(cloudPermissions).length > 0
      ? cloudPermissions
      : user.permissions
      ? { [user.id]: user.permissions }
      : {};
  const eff = resolveEffectivePermissions({
    user,
    departmentIds: userDeptIds,
    departmentOverrides,
    userOverrides: effectiveUserOverrides,
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });
  const permKey = TAB_TO_PERMISSION_KEY_MAP[targetTab] || targetTab;
  const fieldPermKey = targetFieldKey ? `${permKey}.${targetFieldKey}` : '';
  return Boolean(
    eff.sensitive?.canViewPrices === true ||
      eff.sensitive?.canViewTotals === true ||
      (fieldPermKey && eff.fields?.[fieldPermKey] === true) ||
      (targetFieldKey && cloudPermissions[user.id]?.sensitive?.[targetFieldKey] === true) ||
      cloudPermissions[user.id]?.sensitive?.all === true ||
      (targetFieldKey && user.permissions?.sensitive?.[targetFieldKey] === true) ||
      user.permissions?.sensitive?.all === true
  );
}

/**
 * Checks whether a user is authorized to access a given tab/module.
 * Evaluates full 3-layer permissions (Role Defaults -> Multi-Department Union -> User Override)
 * plus Opening Balances delegated domain access. Fails closed on missing/inactive/unauthorized.
 */
export function isUserAuthorizedForTab({
  user,
  targetModule,
  targetTab,
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
  openingBalancesConfig = null,
}) {
  if (!user || !user.id) return false;
  if (user.status === 'inactive' || user.isActive === false) return false;

  // 1. General Admins always have access to all tabs
  if (user.isGeneralAdmin || user.role === 'general_admin') {
    return true;
  }

  if (!targetTab) return false;
  if (targetTab === 'landing') return true;
  if (targetTab === 'admin_panel') return false;

  // 2. Opening Balances delegated access (fails closed when config missing or domain unassigned)
  if (
    targetModule === 'opening_balances' ||
    targetTab === 'opening_balances' ||
    String(targetTab).startsWith('ob_')
  ) {
    if (!openingBalancesConfig || !canAccessOpeningBalancesModule(openingBalancesConfig, user)) {
      return false;
    }
    if (targetTab === 'opening_balances') return true;
    const domId = fromOpeningRouteTabId(targetTab) || String(targetTab).replace(/^ob_/, '');
    return getAssignedOpeningTabs(openingBalancesConfig, user).includes(domId);
  }

  const resolved = resolveModuleAndTab(targetModule, targetTab);
  const resolvedTab = resolved?.tab || targetTab;
  const resolvedModule = resolved?.module || targetModule;
  const permKey = TAB_TO_PERMISSION_KEY_MAP[targetTab] || TAB_TO_PERMISSION_KEY_MAP[resolvedTab] || targetTab;
  const userDeptIds = getRecordDepartmentIds(user, departments);
  const effectiveUserOverrides =
    cloudPermissions && Object.keys(cloudPermissions).length > 0
      ? cloudPermissions
      : user.permissions
      ? { [user.id]: user.permissions }
      : {};

  const eff = resolveEffectivePermissions({
    user,
    departmentIds: userDeptIds,
    departmentOverrides,
    userOverrides: effectiveUserOverrides,
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });

  if (
    eff.modules?.[permKey] === false ||
    eff.modules?.[targetTab] === false ||
    (resolvedTab && eff.modules?.[resolvedTab] === false)
  ) {
    return false;
  }
  if (
    (targetTab === 'custodies_advances' || targetTab === 'cash_safes_hub') &&
    eff.modules?.cash_safes === false
  ) {
    return false;
  }
  if (resolvedModule && eff.modules?.[resolvedModule] === false) {
    return false;
  }
  return true;
}

/**
 * Checks whether a user has write/action authority on a given tab (NOT view-only).
 * Used to guard comment task assignments: view-only or unauthorized users can NEVER receive tasks.
 */
export function canUserWriteOnTab({
  user,
  targetModule,
  targetTab,
  isSensitive = false,
  targetFieldKey = null,
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
  openingBalancesConfig = null,
}) {
  if (
    !isUserAuthorizedForTab({
      user,
      targetModule,
      targetTab,
      cloudPermissions,
      departmentOverrides,
      departments,
      openingBalancesConfig,
    })
  ) {
    return false;
  }
  if (user.isGeneralAdmin || user.role === 'general_admin') {
    return true;
  }

  if (isSensitive) {
    const canSeeSensitive = hasSensitiveFieldPermission({
      user,
      targetTab,
      targetFieldKey,
      cloudPermissions,
      departmentOverrides,
      departments,
    });
    if (!canSeeSensitive) return false;
  }

  // Opening Balances delegated domains: check readOnlyTabs if present, otherwise assigned users can edit
  // Final closing sheet (`ob_balance_sheet`) is General Admin-only for posting/closing
  if (
    targetModule === 'opening_balances' ||
    targetTab === 'opening_balances' ||
    String(targetTab).startsWith('ob_')
  ) {
    const domId = fromOpeningRouteTabId(targetTab) || String(targetTab).replace(/^ob_/, '');
    if (domId === 'balance_sheet' || targetTab === 'ob_balance_sheet') {
      return false;
    }
    if (openingBalancesConfig?.readOnlyTabs?.[domId] === true || openingBalancesConfig?.readOnlyTabs?.[targetTab] === true) {
      return false;
    }
    return true;
  }

  const resolved = resolveModuleAndTab(targetModule, targetTab);
  const resolvedTab = resolved?.tab || targetTab;
  const resolvedModule = resolved?.module || targetModule;
  const permKey = TAB_TO_PERMISSION_KEY_MAP[targetTab] || TAB_TO_PERMISSION_KEY_MAP[resolvedTab] || targetTab;
  const userDeptIds = getRecordDepartmentIds(user, departments);
  const effectiveUserOverrides =
    cloudPermissions && Object.keys(cloudPermissions).length > 0
      ? cloudPermissions
      : user.permissions
      ? { [user.id]: user.permissions }
      : {};

  const eff = resolveEffectivePermissions({
    user,
    departmentIds: userDeptIds,
    departmentOverrides,
    userOverrides: effectiveUserOverrides,
    defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
  });

  if (
    eff.readOnlyTabs?.[permKey] === true ||
    eff.readOnlyTabs?.[targetTab] === true ||
    (resolvedTab && eff.readOnlyTabs?.[resolvedTab] === true)
  ) {
    return false;
  }

  // Look up tab definition in target module first, then scan all modules so aliases never bypass action guards
  let tabDef =
    APP_ARCHITECTURE?.modules?.[resolvedModule]?.tabs?.[permKey] ||
    APP_ARCHITECTURE?.modules?.[resolvedModule]?.tabs?.[targetTab] ||
    APP_ARCHITECTURE?.modules?.[resolvedModule]?.tabs?.[resolvedTab] ||
    null;
  if (!tabDef && APP_ARCHITECTURE?.modules) {
    for (const modDef of Object.values(APP_ARCHITECTURE.modules)) {
      const candidate = modDef?.tabs?.[permKey] || modDef?.tabs?.[targetTab] || modDef?.tabs?.[resolvedTab];
      if (candidate) {
        tabDef = candidate;
        break;
      }
    }
  }
  const declaredActionKeys = tabDef?.actions ? Object.keys(tabDef.actions) : [];
  if (declaredActionKeys.length > 0) {
    const anyAllowed = declaredActionKeys.some((ak) => {
      const fullKey = ak.includes('.') ? ak : `${tabDef.permissionKey || permKey}.${ak}`;
      return eff.actions?.[fullKey] === true || eff.actions?.[ak] === true;
    });
    if (!anyAllowed) return false;
  }

  return true;
}

/**
 * Pure single-source-of-truth unread evaluator for comment messages.
 * Ensures bystanders who were neither mentioned, notified, nor assigned NEVER see false unread badges.
 */
export function isCommentMessageUnreadForUser(msg, thread, userId) {
  if (!msg || !userId) return false;
  if (msg.authorId === userId) return false;
  if (Array.isArray(msg.readBy) && msg.readBy.includes(userId)) return false;

  const hasExplicitTargeting =
    Array.isArray(msg.notifyUserIds) || Array.isArray(msg.assignedUserIds);
  if (hasExplicitTargeting) {
    const inNotify = Array.isArray(msg.notifyUserIds) && msg.notifyUserIds.includes(userId);
    const inAssigned = Array.isArray(msg.assignedUserIds) && msg.assignedUserIds.includes(userId);
    return Boolean(inNotify || inAssigned);
  }

  // Legacy fallback for older messages written before per-message `notifyUserIds` existed
  if (!thread) return false;
  return Boolean(
    thread.createdBy === userId ||
      (Array.isArray(thread.assignedUserIds) && thread.assignedUserIds.includes(userId)) ||
      (Array.isArray(thread.participantIds) && thread.participantIds.includes(userId))
  );
}

/**
 * Resolves all user IDs who are authorized to access a given tab/field.
 * Used for targeted notification dispatch and mention list filtering.
 */
export function resolveAuthorizedUserIdsForComment({
  targetModule,
  targetTab,
  targetFieldKey = null,
  isSensitive = false,
  allUsers = [],
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
  openingBalancesConfig = null,
  excludeUserId = null
}) {
  if (!Array.isArray(allUsers) || allUsers.length === 0) return [];

  const authorizedIds = new Set();

  allUsers.forEach((user) => {
    if (!user || !user.id) return;
    if (excludeUserId && user.id === excludeUserId) return; // Author suppression

    // 1. Tab & Module 3-Layer RBAC check (plus Opening Balances delegated access)
    if (!isUserAuthorizedForTab({ user, targetModule, targetTab, cloudPermissions, departmentOverrides, departments, openingBalancesConfig })) {
      return;
    }

    // 2. Sensitive field check
    if (isSensitive && !hasSensitiveFieldPermission({ user, targetTab, targetFieldKey, cloudPermissions, departmentOverrides, departments })) {
      return;
    }

    authorizedIds.add(user.id);
  });

  return Array.from(authorizedIds);
}

// =========================================================================
// 2. THREAD CRUD OPERATIONS (IMMUTABLE AUDIT LOG)
// =========================================================================

/**
 * Creates a new comment thread on a row, cell, or card field.
 */
export async function createCommentThread({
  targetModule,
  targetTab,
  subTab = null,
  targetDocId,
  targetDocNumber = '',
  targetFieldKey = null,
  targetFieldLabel = null,
  targetContextType = 'table_row',
  isSensitive = false,
  text,
  mentions = [],
  isActionRequired = false,
  assignedUsers = [],
  attachments = [],
  customAudience = null,
  currentUser,
  allUsers = [],
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
  openingBalancesConfig = null,
}) {
  if (!targetDocId || !text?.trim() || !currentUser?.id) {
    throw new Error('Missing required comment parameters');
  }

  const cleanDocId = String(targetDocId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const fieldPart = targetFieldKey ? String(targetFieldKey).replace(/[^a-zA-Z0-9_-]/g, '_') : 'row';
  const threadId = `th_${targetTab || 'tab'}_${cleanDocId}_${fieldPart}_${Date.now()}`;
  const nowIso = new Date().toISOString();

  // Determine assigned users (STRICT: must have write/action permission on this tab)
  let assignedUserIds = [];
  let assignedUserNames = [];

  const candidateActionIds =
    customAudience && Array.isArray(customAudience.actionUserIds)
      ? customAudience.actionUserIds
      : (isActionRequired ? (Array.isArray(assignedUsers) ? assignedUsers : []).map((u) => u?.id) : []);

  const canAssignCheck = (uid) => {
    const userObj = allUsers.find((usr) => usr.id === uid) || (Array.isArray(assignedUsers) ? assignedUsers.find((u) => u?.id === uid) : null);
    if (!userObj) return false;
    return canUserWriteOnTab({
      user: userObj,
      targetModule,
      targetTab,
      isSensitive,
      targetFieldKey,
      cloudPermissions,
      departmentOverrides,
      departments,
      openingBalancesConfig,
    });
  };

  assignedUserIds = Array.from(new Set(candidateActionIds.filter((uid) => uid && uid !== currentUser.id && canAssignCheck(uid))));
  // Any view-only user who was requested as an action assignee gracefully demotes to notify-only
  const demotedViewOnlyIds = Array.from(
    new Set(
      candidateActionIds.filter((uid) => {
        if (!uid || uid === currentUser.id || assignedUserIds.includes(uid)) return false;
        const userObj = allUsers.find((usr) => usr.id === uid);
        if (!userObj) return false;
        if (
          !isUserAuthorizedForTab({
            user: userObj,
            targetModule,
            targetTab,
            cloudPermissions,
            departmentOverrides,
            departments,
            openingBalancesConfig,
          })
        ) {
          return false;
        }
        return !isSensitive || hasSensitiveFieldPermission({ user: userObj, targetTab, targetFieldKey, cloudPermissions, departmentOverrides, departments });
      })
    )
  );
  assignedUserNames = assignedUserIds.map((uid) => {
    const u = allUsers.find((usr) => usr.id === uid);
    return u ? (u.name || u.nameAr || u.id) : uid;
  });

  // Resolve notify-only recipients (STRICT: quiet by default — only explicitly chosen/mentioned users, never whole tab broadcast)
  const rawNotifyIds = [
    ...(customAudience && Array.isArray(customAudience.notifyUserIds)
      ? customAudience.notifyUserIds
      : (Array.isArray(mentions) ? mentions.map((m) => m?.id) : [])),
    ...demotedViewOnlyIds,
  ];
  const targetNotificationUserIds = Array.from(
    new Set(
      rawNotifyIds.filter((uid) => {
        if (!uid || uid === currentUser.id || assignedUserIds.includes(uid)) return false;
        const userObj = allUsers.find((usr) => usr.id === uid);
        if (
          !userObj ||
          !isUserAuthorizedForTab({
            user: userObj,
            targetModule,
            targetTab,
            cloudPermissions,
            departmentOverrides,
            departments,
            openingBalancesConfig,
          })
        ) {
          return false;
        }
        if (isSensitive && !hasSensitiveFieldPermission({ user: userObj, targetTab, targetFieldKey, cloudPermissions, departmentOverrides, departments })) {
          return false;
        }
        return true;
      })
    )
  );

  // Enforce Q2 rule: block sending when zero recipients are notified or assigned
  if (assignedUserIds.length === 0 && targetNotificationUserIds.length === 0) {
    throw new Error('يجب تحديد مستخدم واحد على الأقل للإشعار أو تعيين مهمة / At least one recipient must be selected');
  }

  const assignedUsersObjects = assignedUserIds.map((uid) => {
    const u = allUsers.find((usr) => usr.id === uid);
    return {
      id: uid,
      name: u?.name || uid,
      nameAr: u?.nameAr || null,
      role: u?.role || null
    };
  });

  const participantIds = Array.from(
    new Set([currentUser.id, ...assignedUserIds, ...targetNotificationUserIds])
  );

  const initialMessageId = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const initialMessage = {
    id: initialMessageId,
    text: text.trim(),
    mentions: Array.isArray(mentions) ? mentions : [],
    attachments: Array.isArray(attachments) ? attachments : [],
    authorId: currentUser.id,
    authorName: currentUser.name || currentUser.displayName || 'User',
    authorNameAr: currentUser.nameAr || null,
    authorRole: currentUser.role || 'user',
    readBy: [currentUser.id],
    notifyUserIds: targetNotificationUserIds,
    createdAt: nowIso,
    isActionRequired: assignedUserIds.length > 0,
    assignedUserIds,
    assignedUsers: assignedUsersObjects,
    isResolved: false,
    resolvedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolvedByNameAr: null
  };

  const threadDocRef = doc(db, 'record_comments', threadId);

  const cleanSubTab = subTab ? String(subTab).trim() : null;
  const payload = {
    id: threadId,
    targetModule: targetModule || 'purchases',
    targetTab: targetTab || '',
    subTab: cleanSubTab,
    targetDocId: String(targetDocId),
    targetDocNumber: targetDocNumber || String(targetDocId),
    targetFieldKey: targetFieldKey || null,
    targetFieldLabel: targetFieldLabel || null,
    targetContextType: targetContextType || 'table_cell',
    isSensitive: Boolean(isSensitive),
    status: 'open',
    participantIds,

    // Task & Action Required
    isActionRequired: Boolean(assignedUserIds.length > 0),
    assignedUserIds,
    assignedUserNames,
    actionQueueIds: [],

    // Moderation & Lifecycle
    createdBy: currentUser.id,
    createdByName: currentUser.name || currentUser.displayName || 'User',
    createdByRole: currentUser.role || 'user',
    createdAt: nowIso,
    updatedAt: nowIso,
    resolvedBy: null,
    resolvedByName: null,
    resolvedAt: null,
    resolutionNote: null,

    // Chronological Message Stream
    messages: [initialMessage]
  };

  // 1. Task Mentions / Custom Action Takers: Trigger 'comment_task' in user_actions_queue
  if (payload.isActionRequired && assignedUserIds.length > 0) {
    const queueActionId = `comment_task_${threadId}`;
    payload.actionQueueIds = [queueActionId];

    await createActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      docNumber: targetDocNumber || targetDocId,
      title: `مهمة مطلوبة: تعليق على ${targetFieldLabel || targetDocNumber || targetDocId}`,
      titleEn: `Action Required: Comment on ${targetFieldLabel || targetDocNumber || targetDocId}`,
      message: `${currentUser.name || 'User'}: ${text.trim().slice(0, 150)}`,
      messageEn: `${currentUser.name || 'User'}: ${text.trim().slice(0, 150)}`,
      targetTab: targetTab || '',
      targetModule: targetModule || '',
      subTab: cleanSubTab || '',
      highlightId: targetDocId,
      commentThreadId: threadId,
      createdBy: currentUser.id,
      createdByName: currentUser.name || 'User',
      targetUserIds: assignedUserIds,
      replaceTargetUserIds: true,
      includeGeneralAdmins: false,
      metadata: {
        threadId,
        subTab: cleanSubTab || '',
        targetFieldKey,
        targetFieldLabel,
        targetDocId,
        isSensitive
      }
    });
  }

  // Save thread to Firestore
  await setDoc(threadDocRef, payload);

  // 2. Non-task recipients receive Push ONLY (no duplicate Notifications Bell document per Q3)
  if (targetNotificationUserIds.length > 0) {
    sendFcmPushViaServer({
      targetUserIds: targetNotificationUserIds,
      includeGeneralAdmins: false,
      excludeUserId: currentUser.id,
      title: `تعليق جديد: ${targetDocNumber || targetDocId}`,
      body: `${currentUser.name || 'User'}: ${text.trim().slice(0, 120)}`,
      targetModule: targetModule || '',
      targetTab: targetTab || '',
      subTab: cleanSubTab || '',
      highlightId: String(targetDocId),
      commentThreadId: threadId,
      actionType: 'comment_added',
      priority: 'normal',
      tag: threadId,
    }).catch(() => {});
  }

  return threadId;
}

/**
 * Appends a reply to an existing comment thread.
 * Comments are immutable — no edit or delete of messages.
 */
export async function addThreadReply({
  threadId,
  text,
  mentions = [],
  attachments = [],
  isActionRequired = false,
  assignedUsers = [],
  customAudience = null,
  currentUser,
  allUsers = [],
  cloudPermissions = {},
  departmentOverrides = {},
  departments = [],
  openingBalancesConfig = null,
}) {
  if (!threadId || !text?.trim() || !currentUser?.id) {
    throw new Error('Missing reply parameters');
  }

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) {
    throw new Error('Comment thread not found');
  }

  const threadData = snap.data();
  const nowIso = new Date().toISOString();

  // Resolve newly assigned permitted users (STRICT: write permission required for tasks)
  const candidateActionIds =
    customAudience && Array.isArray(customAudience.actionUserIds)
      ? customAudience.actionUserIds
      : (isActionRequired ? (Array.isArray(assignedUsers) ? assignedUsers : []).map((u) => u?.id) : []);

  const canAssignCheck = (uid) => {
    const userObj = allUsers.find((usr) => usr.id === uid) || (Array.isArray(assignedUsers) ? assignedUsers.find((u) => u?.id === uid) : null);
    if (!userObj) return false;
    return canUserWriteOnTab({
      user: userObj,
      targetModule: threadData.targetModule,
      targetTab: threadData.targetTab,
      isSensitive: Boolean(threadData.isSensitive),
      targetFieldKey: threadData.targetFieldKey || null,
      cloudPermissions,
      departmentOverrides,
      departments,
      openingBalancesConfig,
    });
  };

  const newlyAssignedIds = Array.from(new Set(candidateActionIds.filter((uid) => uid && uid !== currentUser.id && canAssignCheck(uid))));
  const demotedViewOnlyIds = Array.from(
    new Set(
      candidateActionIds.filter((uid) => {
        if (!uid || uid === currentUser.id || newlyAssignedIds.includes(uid)) return false;
        const userObj = allUsers.find((usr) => usr.id === uid);
        if (!userObj) return false;
        if (
          !isUserAuthorizedForTab({
            user: userObj,
            targetModule: threadData.targetModule,
            targetTab: threadData.targetTab,
            cloudPermissions,
            departmentOverrides,
            departments,
            openingBalancesConfig,
          })
        ) {
          return false;
        }
        return !threadData.isSensitive || hasSensitiveFieldPermission({ user: userObj, targetTab: threadData.targetTab, targetFieldKey: threadData.targetFieldKey, cloudPermissions, departmentOverrides, departments });
      })
    )
  );

  // Resolve notify-only recipients for this reply (strictly explicit / participants, never whole tab)
  let rawNotifyIds = [];
  if (customAudience && Array.isArray(customAudience.notifyUserIds)) {
    rawNotifyIds = [...customAudience.notifyUserIds, ...demotedViewOnlyIds];
  } else {
    const participantSet = new Set();
    if (threadData.createdBy && threadData.createdBy !== currentUser.id) participantSet.add(threadData.createdBy);
    (Array.isArray(threadData.participantIds) ? threadData.participantIds : []).forEach((uid) => {
      if (uid && uid !== currentUser.id) participantSet.add(uid);
    });
    (mentions || []).forEach((m) => {
      if (m?.id && m.id !== currentUser.id) participantSet.add(m.id);
    });
    demotedViewOnlyIds.forEach((uid) => participantSet.add(uid));
    rawNotifyIds = Array.from(participantSet);
  }

  const targetNotificationUserIds = Array.from(
    new Set(
      rawNotifyIds.filter((uid) => {
        if (!uid || uid === currentUser.id || newlyAssignedIds.includes(uid)) return false;
        const userObj = allUsers.find((usr) => usr.id === uid);
        if (
          !userObj ||
          !isUserAuthorizedForTab({
            user: userObj,
            targetModule: threadData.targetModule,
            targetTab: threadData.targetTab,
            cloudPermissions,
            departmentOverrides,
            departments,
            openingBalancesConfig,
          })
        ) {
          return false;
        }
        if (threadData.isSensitive && !hasSensitiveFieldPermission({ user: userObj, targetTab: threadData.targetTab, targetFieldKey: threadData.targetFieldKey, cloudPermissions, departmentOverrides, departments })) {
          return false;
        }
        return true;
      })
    )
  );

  // Enforce Q2 rule: block sending when zero recipients are notified or assigned
  if (newlyAssignedIds.length === 0 && targetNotificationUserIds.length === 0) {
    throw new Error('يجب تحديد مستخدم واحد على الأقل للإشعار أو تعيين مهمة / At least one recipient must be selected');
  }

  const assignedUsersObjects = newlyAssignedIds.map((uid) => {
    const u = allUsers.find((usr) => usr.id === uid);
    return {
      id: uid,
      name: u?.name || uid,
      nameAr: u?.nameAr || null,
      role: u?.role || null
    };
  });

  const newReply = {
    id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    text: text.trim(),
    mentions: Array.isArray(mentions) ? mentions : [],
    attachments: Array.isArray(attachments) ? attachments : [],
    authorId: currentUser.id,
    authorName: currentUser.name || currentUser.displayName || 'User',
    authorNameAr: currentUser.nameAr || null,
    authorRole: currentUser.role || 'user',
    readBy: [currentUser.id],
    notifyUserIds: targetNotificationUserIds,
    createdAt: nowIso,
    isActionRequired: newlyAssignedIds.length > 0,
    assignedUserIds: newlyAssignedIds,
    assignedUsers: assignedUsersObjects,
    isResolved: false,
    resolvedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolvedByNameAr: null
  };

  const updatedMessages = [...(threadData.messages || []), newReply];

  // Recompute unresolved assignees strictly from unresolved action messages (never re-merge completed assignees!)
  const remainingUnresolvedAssignedIds = Array.from(
    new Set(
      updatedMessages
        .filter((m) => m && m.isActionRequired && !m.isResolved && Array.isArray(m.assignedUserIds))
        .flatMap((m) => m.assignedUserIds)
    )
  );

  const mergedParticipantIds = Array.from(
    new Set([
      ...(Array.isArray(threadData.participantIds) ? threadData.participantIds : []),
      ...(threadData.createdBy ? [threadData.createdBy] : []),
      currentUser.id,
      ...newlyAssignedIds,
      ...targetNotificationUserIds,
    ])
  );

  const wasResolved = threadData.status === 'resolved';
  const updatePayload = {
    messages: updatedMessages,
    updatedAt: nowIso,
    participantIds: mergedParticipantIds,
    isActionRequired: remainingUnresolvedAssignedIds.length > 0,
    assignedUserIds: remainingUnresolvedAssignedIds,
    // Q3: replying on a resolved thread automatically reopens it cleanly
    status: 'open',
    ...(wasResolved ? { resolvedAt: null, resolvedBy: null, resolvedByName: null, resolutionNote: null } : {}),
  };

  // If new task assigned in reply, trigger/update action required with ONLY unresolved assignees
  if (newlyAssignedIds.length > 0) {
    const queueActionId = `comment_task_${threadId}`;
    if (!threadData.actionQueueIds?.includes(queueActionId)) {
      updatePayload.actionQueueIds = [...(threadData.actionQueueIds || []), queueActionId];
    }

    await createActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      docNumber: threadData.targetDocNumber || threadData.targetDocId,
      title: `مهمة مطلوبة: تعليق على ${threadData.targetFieldLabel || threadData.targetDocNumber || threadData.targetDocId}`,
      titleEn: `Action Required: Comment on ${threadData.targetFieldLabel || threadData.targetDocNumber || threadData.targetDocId}`,
      message: `${currentUser.name || 'User'}: ${text.trim().slice(0, 150)}`,
      messageEn: `${currentUser.name || 'User'}: ${text.trim().slice(0, 150)}`,
      targetTab: threadData.targetTab || '',
      targetModule: threadData.targetModule || '',
      subTab: threadData.subTab || '',
      highlightId: threadData.targetDocId,
      commentThreadId: threadId,
      createdBy: currentUser.id,
      createdByName: currentUser.name || 'User',
      targetUserIds: remainingUnresolvedAssignedIds,
      replaceTargetUserIds: true,
      reopen: true,
      includeGeneralAdmins: false,
      metadata: {
        threadId,
        subTab: threadData.subTab || '',
        targetFieldKey: threadData.targetFieldKey,
        targetFieldLabel: threadData.targetFieldLabel,
        targetDocId: threadData.targetDocId
      }
    });
  }

  await updateDoc(threadDocRef, updatePayload);

  // Q3: Non-task recipients receive Push ONLY (no duplicate Notifications Bell document)
  if (targetNotificationUserIds.length > 0) {
    sendFcmPushViaServer({
      targetUserIds: targetNotificationUserIds,
      includeGeneralAdmins: false,
      excludeUserId: currentUser.id,
      title: `رد جديد على تعليق: ${threadData.targetDocNumber || threadData.targetDocId}`,
      body: `${currentUser.name || 'User'}: ${text.trim().slice(0, 120)}`,
      targetModule: threadData.targetModule || '',
      targetTab: threadData.targetTab || '',
      subTab: threadData.subTab || '',
      highlightId: String(threadData.targetDocId),
      commentThreadId: threadId,
      actionType: 'comment_reply',
      priority: 'normal',
      tag: threadId,
    }).catch(() => {});
  }

  return newReply;
}

/**
 * Marks all messages in a comment thread as read for a specific user.
 */
export async function markThreadAsRead({ threadId, userId }) {
  if (!threadId || !userId) return;
  try {
    const threadRef = doc(db, 'record_comments', threadId);
    const snap = await getDoc(threadRef);
    if (!snap.exists()) return;

    const data = snap.data();
    const messages = data.messages || [];
    let hasChanges = false;

    const updatedMessages = messages.map((m) => {
      const readList = Array.isArray(m.readBy) ? m.readBy : (m.authorId ? [m.authorId] : []);
      if (!readList.includes(userId)) {
        hasChanges = true;
        return { ...m, readBy: [...readList, userId] };
      }
      return m;
    });

    if (hasChanges) {
      await updateDoc(threadRef, { messages: updatedMessages });
    }
  } catch (err) {
    console.debug('[CommentEngine] markThreadAsRead note:', err.message);
  }
}

/**
 * Resolves an individual message task within a comment thread.
 * Enables granular message-level task completion without closing the entire conversation thread.
 */
export async function resolveMessageTask({
  threadId,
  messageId,
  currentUser,
  resolutionNote = ''
}) {
  if (!threadId || !messageId || !currentUser?.id) return;

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) return;

  const thread = snap.data();
  const messages = Array.isArray(thread.messages) ? thread.messages : [];
  const targetMsgIndex = messages.findIndex((m) => m && m.id === messageId);

  if (targetMsgIndex === -1) {
    throw new Error('Message not found');
  }

  const targetMsg = messages[targetMsgIndex];

  // Authorization: task assignee, message author, thread author, or General Admin
  const isAssignee = Array.isArray(targetMsg.assignedUserIds) && targetMsg.assignedUserIds.includes(currentUser.id);
  const isMsgAuthor = targetMsg.authorId === currentUser.id;
  const isThreadAuthor = thread.createdBy === currentUser.id;
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  if (!isAssignee && !isMsgAuthor && !isThreadAuthor && !isGeneralAdmin) {
    throw new Error('غير مصرح لك بإنجاز هذه المهمة');
  }

  const nowIso = new Date().toISOString();

  const updatedTargetMsg = {
    ...targetMsg,
    isResolved: true,
    resolvedAt: nowIso,
    resolvedBy: currentUser.id,
    resolvedByName: currentUser.name || currentUser.displayName || 'User',
    resolvedByNameAr: currentUser.nameAr || null,
    resolutionNote: resolutionNote || null
  };

  const updatedMessages = [...messages];
  updatedMessages[targetMsgIndex] = updatedTargetMsg;

  // Check if any action messages remain unresolved across the thread
  const remainingActionMessages = updatedMessages.filter(
    (m) => m.isActionRequired && !m.isResolved && Array.isArray(m.assignedUserIds) && m.assignedUserIds.length > 0
  );

  const isThreadStillActionRequired = remainingActionMessages.length > 0;

  // Re-calculate remaining assignedUserIds across all unresolved action messages
  const remainingAssignedUserIds = Array.from(
    new Set(remainingActionMessages.flatMap((m) => m.assignedUserIds || []))
  );

  const updatePayload = {
    messages: updatedMessages,
    updatedAt: nowIso,
    isActionRequired: isThreadStillActionRequired,
    assignedUserIds: remainingAssignedUserIds
  };

  await updateDoc(threadDocRef, updatePayload);

  // If all action messages across the thread are resolved, complete the action item in user_actions_queue
  if (!isThreadStillActionRequired) {
    await completeActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      completedBy: currentUser.id,
      completedByName: currentUser.name || 'User',
      resolutionNote: resolutionNote || 'All message tasks completed'
    });
  }

  // Notify thread creator (excluding self) that a task was resolved
  if (thread.createdBy && thread.createdBy !== currentUser.id) {
    try {
      const actorName = currentUser.nameAr || currentUser.name || currentUser.displayName || 'User';
      const refLabel = thread.targetDocNumber || thread.targetDocId;
      await createNotification({
        type: 'action_completed',
        docId: threadId,
        docNumber: refLabel,
        title: `تم إنجاز مهمة تعليق: ${refLabel}`,
        titleEn: `Comment Task Completed: ${refLabel}`,
        message: `${actorName}: ${resolutionNote || 'تم إنجاز المهمة المطلوبة'}`,
        messageEn: `${currentUser.name || actorName}: ${resolutionNote || 'Task marked as completed'}`,
        targetTab: thread.targetTab || '',
        targetModule: thread.targetModule || '',
        highlightId: thread.targetDocId,
        commentThreadId: threadId,
        createdBy: currentUser.id,
        createdByName: currentUser.name || actorName,
        targetUserIds: [thread.createdBy],
        includeGeneralAdmins: false,
        metadata: {
          threadId,
          targetDocId: thread.targetDocId,
          targetTab: thread.targetTab || '',
          targetModule: thread.targetModule || '',
          messageId
        }
      });
    } catch (err) {
      console.debug('[CommentEngine] Failed to send task completion notification:', err);
    }
  }

  return updatedTargetMsg;
}

/**
 * Re-opens a previously resolved message task.
 */
export async function reopenMessageTask({
  threadId,
  messageId,
  currentUser
}) {
  if (!threadId || !messageId || !currentUser?.id) return;

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) return;

  const thread = snap.data();
  const messages = Array.isArray(thread.messages) ? thread.messages : [];
  const targetMsgIndex = messages.findIndex((m) => m && m.id === messageId);

  if (targetMsgIndex === -1) {
    throw new Error('Message not found');
  }

  const targetMsg = messages[targetMsgIndex];

  // Authorization: assignee, message author, thread author, or General Admin
  const isAssignee = Array.isArray(targetMsg.assignedUserIds) && targetMsg.assignedUserIds.includes(currentUser.id);
  const isMsgAuthor = targetMsg.authorId === currentUser.id;
  const isThreadAuthor = thread.createdBy === currentUser.id;
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  if (!isAssignee && !isMsgAuthor && !isThreadAuthor && !isGeneralAdmin) {
    throw new Error('غير مصرح لك بإعادة فتح هذه المهمة');
  }

  const nowIso = new Date().toISOString();

  const updatedTargetMsg = {
    ...targetMsg,
    isResolved: false,
    resolvedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolvedByNameAr: null,
    resolutionNote: null
  };

  const updatedMessages = [...messages];
  updatedMessages[targetMsgIndex] = updatedTargetMsg;

  const allAssignedIds = Array.from(
    new Set(
      updatedMessages
        .filter((m) => m.isActionRequired && !m.isResolved)
        .flatMap((m) => m.assignedUserIds || [])
    )
  );

  await updateDoc(threadDocRef, {
    messages: updatedMessages,
    updatedAt: nowIso,
    isActionRequired: true,
    assignedUserIds: allAssignedIds,
    status: 'open'
  });

  // Re-create the action item in user_actions_queue
  if (targetMsg.assignedUserIds?.length > 0) {
    await createActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      docNumber: thread.targetDocNumber || thread.targetDocId,
      title: `مهمة معاد فتحها: تعليق على ${thread.targetFieldLabel || thread.targetDocNumber || thread.targetDocId}`,
      titleEn: `Reopened Task: Comment on ${thread.targetFieldLabel || thread.targetDocNumber || thread.targetDocId}`,
      message: `${currentUser.name || 'User'}: تم إعادة فتح المهمة`,
      messageEn: `${currentUser.name || 'User'}: Task reopened`,
      targetTab: thread.targetTab || '',
      targetModule: thread.targetModule || '',
      highlightId: thread.targetDocId,
      createdBy: currentUser.id,
      createdByName: currentUser.name || 'User',
      targetUserIds: targetMsg.assignedUserIds,
      includeGeneralAdmins: false
    });
  }

  return updatedTargetMsg;
}

/**
 * Resolves a comment thread and synchronizes with user_actions_queue (Dual-Sync).
 */
export async function resolveCommentThread({
  threadId,
  currentUser,
  resolutionNote = ''
}) {
  if (!threadId || !currentUser?.id) return;

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) return;

  const thread = snap.data();

  // Moderation check: only author, assignee, or general admin can resolve
  const isAuthor = thread.createdBy === currentUser.id;
  const isAssignee = Array.isArray(thread.assignedUserIds) && thread.assignedUserIds.includes(currentUser.id);
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  if (!isAuthor && !isAssignee && !isGeneralAdmin) {
    throw new Error('Permission denied: Only the thread author, assignee, or Admin can resolve this thread');
  }

  const nowIso = new Date().toISOString();

  await updateDoc(threadDocRef, {
    status: 'resolved',
    resolvedAt: nowIso,
    resolvedBy: currentUser.id,
    resolvedByName: currentUser.name || currentUser.displayName || 'User',
    resolutionNote: resolutionNote || null
  });

  // Dual-Sync: Complete linked action in user_actions_queue
  if (thread.isActionRequired) {
    await completeActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      completedBy: currentUser.id,
      completedByName: currentUser.name || 'User',
      resolutionNote: resolutionNote || 'Resolved via comment thread'
    });
  }

  // Notify thread creator (excluding self) that the thread was resolved
  if (thread.createdBy && thread.createdBy !== currentUser.id) {
    try {
      const actorName = currentUser.nameAr || currentUser.name || currentUser.displayName || 'User';
      const refLabel = thread.targetDocNumber || thread.targetDocId;
      await createNotification({
        type: 'action_completed',
        docId: threadId,
        docNumber: refLabel,
        title: `تم إغلاق محادثة التعليق: ${refLabel}`,
        titleEn: `Comment Thread Resolved: ${refLabel}`,
        message: `${actorName}: ${resolutionNote || 'تم حل وإغلاق المحادثة'}`,
        messageEn: `${currentUser.name || actorName}: ${resolutionNote || 'Thread resolved'}`,
        targetTab: thread.targetTab || '',
        targetModule: thread.targetModule || '',
        highlightId: thread.targetDocId,
        commentThreadId: threadId,
        createdBy: currentUser.id,
        createdByName: currentUser.name || actorName,
        targetUserIds: [thread.createdBy],
        includeGeneralAdmins: false,
        metadata: {
          threadId,
          targetDocId: thread.targetDocId,
          targetTab: thread.targetTab || '',
          targetModule: thread.targetModule || ''
        }
      });
    } catch (err) {
      console.debug('[CommentEngine] Failed to send thread resolution notification:', err);
    }
  }
}

/**
 * Re-opens a previously resolved comment thread.
 */
export async function reopenCommentThread({
  threadId,
  currentUser
}) {
  if (!threadId || !currentUser?.id) return;

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) return;

  const thread = snap.data();

  const isAuthor = thread.createdBy === currentUser.id;
  const isAssignee = Array.isArray(thread.assignedUserIds) && thread.assignedUserIds.includes(currentUser.id);
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  if (!isAuthor && !isAssignee && !isGeneralAdmin) {
    throw new Error('Permission denied: Only the thread author, assignee, or Admin can re-open this thread');
  }

  const nowIso = new Date().toISOString();

  await updateDoc(threadDocRef, {
    status: 'open',
    resolvedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolutionNote: null,
    updatedAt: nowIso
  });

  // If this was an Action Required, recreate the action item
  if (thread.isActionRequired && thread.assignedUserIds?.length > 0) {
    await createActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      docNumber: thread.targetDocNumber || thread.targetDocId,
      title: `مهمة معاد فتحها: تعليق على ${thread.targetFieldLabel || thread.targetDocNumber || thread.targetDocId}`,
      titleEn: `Reopened Task: Comment on ${thread.targetFieldLabel || thread.targetDocNumber || thread.targetDocId}`,
      message: `تم إعادة فتح المناقشة بواسطة ${currentUser.name || 'User'}`,
      messageEn: `Thread reopened by ${currentUser.name || 'User'}`,
      targetTab: thread.targetTab || '',
      targetModule: thread.targetModule || '',
      highlightId: thread.targetDocId,
      createdBy: currentUser.id,
      createdByName: currentUser.name || 'User',
      targetUserIds: thread.assignedUserIds,
      includeGeneralAdmins: false
    });
  }
}

/**
 * Deletes an entire comment thread.
 * STRICT SECURITY: Limited strictly to thread author or General Admin.
 */
export async function deleteCommentThread({
  threadId,
  currentUser
}) {
  if (!threadId || !currentUser?.id) return;

  const threadDocRef = doc(db, 'record_comments', threadId);
  const snap = await getDoc(threadDocRef);
  if (!snap.exists()) return;

  const thread = snap.data();

  const isAuthor = thread.createdBy === currentUser.id;
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  if (!isAuthor && !isGeneralAdmin) {
    throw new Error('حذف المحادثة مقتصر على منشئ التعليق أو المشرف العام فقط');
  }

  // Cancel any associated action in user_actions_queue
  if (thread.isActionRequired) {
    await cancelActionRequired({
      actionType: 'comment_task',
      docId: threadId,
      cancelledBy: currentUser.id,
      note: 'Thread deleted'
    });
  }

  await deleteDoc(threadDocRef);
}
