import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { assertErpCaller } from "../shared/serverAuthAndAudit.js";

const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

const SERVER_EVENT_ALIASES = {
  po_approval: "po_pending_approval",
  stock_transfer_verification: "stock_transfer_pending_receive",
  fg_inward_verification: "fg_inward_pending_receipt",
  faulty_fg_floor_confirm: "faulty_fg_return_logged",
  approve_cash_voucher: "cash_voucher_pending_approval",
  truck_return_wh_confirm: "trip_return_expected_warehouse",
  truck_return_accountant_review: "trip_return_variance_accounting",
};

export function canonicalizeServerEventKey(rawKey) {
  const clean = String(rawKey || "").trim();
  if (!clean) return "";
  return SERVER_EVENT_ALIASES[clean] || clean;
}

/**
 * Pure helper evaluating a server emitter's fallback audience against a General Admin
 * SSOT override entry (`system_config/notifications_config.eventRoutingOverrides[key]`).
 * Returns `{ enabled, targetUserIds, targetDepartmentIds, targetRoles, includeGeneralAdmins, customized }`.
 */
export function applySsotOverrideToServerAudience(
  usersDocs = [],
  rule = null,
  {
    fallbackUserIds = [],
    fallbackDepartmentIds = [],
    fallbackRoles = [],
    fallbackIncludeGeneralAdmins = true,
    excludeUserId = "",
  } = {}
) {
  if (!rule || typeof rule !== "object") {
    const resolved = resolveFcmAudienceUserIds(usersDocs, {
      targetUserIds: fallbackUserIds,
      targetDepartmentIds: fallbackDepartmentIds,
      targetRoles: fallbackRoles,
      includeGeneralAdmins: fallbackIncludeGeneralAdmins,
      excludeUserId,
    });
    return {
      enabled: true,
      customized: false,
      targetUserIds: resolved,
      targetDepartmentIds: Array.isArray(fallbackDepartmentIds) ? fallbackDepartmentIds : [],
      targetRoles: Array.isArray(fallbackRoles) ? fallbackRoles : [],
      includeGeneralAdmins: fallbackIncludeGeneralAdmins,
    };
  }

  const kindOverride =
    rule.kindOverride === "action_required" || rule.kindOverride === "notification"
      ? rule.kindOverride
      : null;

  if (rule.enabled === false) {
    return {
      enabled: false,
      customized: true,
      kindOverride,
      targetUserIds: [],
      targetDepartmentIds: [],
      targetRoles: [],
      includeGeneralAdmins: false,
    };
  }

  const mode = rule.mode || "auto_permission";
  const ruleUserIds = Array.isArray(rule.userIds) ? rule.userIds.map((v) => String(v || "").trim()).filter(Boolean) : [];
  const ruleCcUserIds = Array.isArray(rule.ccUserIds) ? rule.ccUserIds.map((v) => String(v || "").trim()).filter(Boolean) : [];
  const ruleDeptIds = Array.isArray(rule.departmentIds) ? rule.departmentIds.map((v) => String(v || "").trim()).filter(Boolean) : [];
  const excludedUserIds = Array.isArray(rule.excludedUserIds)
    ? rule.excludedUserIds.map((v) => String(v || "").trim()).filter(Boolean)
    : [];
  const excludedSet = new Set(excludedUserIds);
  const includeGM =
    rule.includeGeneralAdmins !== undefined
      ? Boolean(rule.includeGeneralAdmins)
      : Boolean(fallbackIncludeGeneralAdmins);

  if (mode === "custom") {
    const resolved = resolveFcmAudienceUserIds(usersDocs, {
      targetUserIds: ruleUserIds,
      targetDepartmentIds: ruleDeptIds,
      targetRoles: [],
      includeGeneralAdmins: includeGM,
      excludeUserId,
    }).filter((id) => !excludedSet.has(id));
    return {
      enabled: true,
      customized: true,
      kindOverride,
      targetUserIds: resolved,
      targetDepartmentIds: excludedSet.size > 0 ? [] : ruleDeptIds,
      targetRoles: [],
      includeGeneralAdmins: excludedSet.size > 0 ? false : includeGM,
    };
  }

  // auto_permission (3-Layer Default) + any additive ccUserIds / departmentIds
  // Resolve the baseline fallback audience first so additive ccUserIds NEVER suppress fallbackRoles!
  const baselineIds = resolveFcmAudienceUserIds(usersDocs, {
    targetUserIds: fallbackUserIds,
    targetDepartmentIds: fallbackDepartmentIds,
    targetRoles: fallbackRoles,
    includeGeneralAdmins: includeGM,
    excludeUserId,
  });
  const extrasIds =
    ruleCcUserIds.length > 0 || ruleDeptIds.length > 0
      ? resolveFcmAudienceUserIds(usersDocs, {
          targetUserIds: ruleCcUserIds,
          targetDepartmentIds: ruleDeptIds,
          targetRoles: [],
          includeGeneralAdmins: false,
          excludeUserId,
        })
      : [];
  const resolved = Array.from(new Set([...baselineIds, ...extrasIds]))
    .filter((id) => !excludedSet.has(id))
    .slice(0, 100);
  const mergedDepts = Array.from(
    new Set([
      ...(Array.isArray(fallbackDepartmentIds) ? fallbackDepartmentIds : []),
      ...ruleDeptIds,
    ])
  );

  const customized =
    ruleCcUserIds.length > 0 ||
    ruleDeptIds.length > 0 ||
    excludedSet.size > 0 ||
    Boolean(kindOverride) ||
    (rule.includeGeneralAdmins !== undefined && Boolean(rule.includeGeneralAdmins) !== Boolean(fallbackIncludeGeneralAdmins));

  return {
    enabled: true,
    customized,
    kindOverride,
    targetUserIds: resolved,
    // When specific users are excluded, lock strictly to the filtered targetUserIds list
    // so role/dept/GM fallback checks never re-admit an excluded user.
    targetDepartmentIds: excludedSet.size > 0 ? [] : mergedDepts,
    targetRoles: excludedSet.size > 0 ? [] : (Array.isArray(fallbackRoles) ? fallbackRoles : []),
    includeGeneralAdmins: excludedSet.size > 0 ? false : includeGM,
  };
}

/**
 * Loads `system_config/notifications_config` + active users and resolves the SSOT audience
 * for any server-side eventKey (supporting legacy alias keys).
 */
export async function resolveSsotEventAudience(db, eventKey, fallbackOptions = {}) {
  const canonicalKey = canonicalizeServerEventKey(eventKey);
  const [cfgSnap, usersSnap] = await Promise.all([
    db.collection("system_config").doc("notifications_config").get(),
    db.collection("users").get(),
  ]);
  const overrides =
    cfgSnap.exists && cfgSnap.data()?.eventRoutingOverrides && typeof cfgSnap.data().eventRoutingOverrides === "object"
      ? cfgSnap.data().eventRoutingOverrides
      : {};
  const rule = overrides[canonicalKey] || overrides[String(eventKey || "").trim()] || null;
  const userDocs = usersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  return applySsotOverrideToServerAudience(userDocs, rule, fallbackOptions);
}

function buildPushUrl({ url, targetModule, targetTab, subTab, highlightId, commentThreadId }) {
  if (url && typeof url === "string" && url.trim()) return url.trim();
  if (!targetTab) return "/";
  const params = new URLSearchParams();
  if (targetModule) params.set("module", String(targetModule));
  if (subTab) params.set("subTab", String(subTab));
  if (highlightId) params.set("highlight", String(highlightId));
  if (commentThreadId) params.set("commentThread", String(commentThreadId));
  const qs = params.toString();
  return qs ? `/#${targetTab}?${qs}` : `/#${targetTab}`;
}

/**
 * Pure helper resolving final FCM recipient user IDs across explicit user IDs,
 * departments, roles, and General Admin inclusion — always excluding `excludeUserId`
 * and inactive users.
 */
export function resolveFcmAudienceUserIds(
  usersDocs = [],
  {
    targetUserIds = [],
    targetRoles = [],
    targetDepartmentIds = [],
    includeGeneralAdmins = false,
    excludeUserId = "",
  } = {}
) {
  const cleanExplicitIds = (Array.isArray(targetUserIds) ? targetUserIds : [])
    .map((id) => String(id || "").trim())
    .filter(Boolean);
  const cleanRoles = (Array.isArray(targetRoles) ? targetRoles : [])
    .map((r) => String(r || "").trim())
    .filter(Boolean);
  const cleanDepts = (Array.isArray(targetDepartmentIds) ? targetDepartmentIds : [])
    .map((d) => String(d || "").trim())
    .filter(Boolean);
  const exclude = String(excludeUserId || "").trim();

  const resolved = new Set(cleanExplicitIds);
  const hasExplicitUsers = cleanExplicitIds.length > 0;
  const hasDeptTargets = cleanDepts.length > 0;
  const hasRoleTargets = cleanRoles.length > 0;
  const includeAllRoles = cleanRoles.includes("all");

  for (const raw of Array.isArray(usersDocs) ? usersDocs : []) {
    if (!raw) continue;
    const uid = String(raw.id || "").trim();
    if (!uid) continue;
    if (raw.status === "inactive" || raw.isActive === false) continue;

    // 1. Department targeting (single departmentId or array departmentIds)
    if (hasDeptTargets) {
      const userDepts = new Set();
      if (raw.departmentId) userDepts.add(String(raw.departmentId).trim());
      if (Array.isArray(raw.departmentIds)) {
        raw.departmentIds.forEach((d) => {
          if (d) userDepts.add(String(d).trim());
        });
      }
      if (cleanDepts.some((d) => userDepts.has(d))) {
        resolved.add(uid);
      }
    }

    // 2. General Admin inclusion
    if (
      includeGeneralAdmins === true &&
      (raw.isGeneralAdmin === true || raw.role === "general_admin")
    ) {
      resolved.add(uid);
    }

    // 3. Role targeting (applies on "all", or as fallback when no explicit user/dept targets)
    if (hasRoleTargets && (includeAllRoles || (!hasExplicitUsers && !hasDeptTargets))) {
      if (includeAllRoles) {
        resolved.add(uid);
      } else if (raw.role && cleanRoles.includes(String(raw.role).trim())) {
        resolved.add(uid);
      } else if (raw.isPurchasingAdmin === true && cleanRoles.includes("purchasing_manager")) {
        resolved.add(uid);
      }
    }
  }

  // Always suppress self-notification for the initiator/author
  if (exclude) {
    resolved.delete(exclude);
  }

  return Array.from(resolved).slice(0, 100);
}

/**
 * Shared server-side FCM multicast push dispatcher.
 * Checks `system_config/notifications_config.pushGatewayActive`, resolves all registered
 * multi-device tokens for target users (by explicit IDs, departments, roles, and/or General Admins),
 * sends multicast push, and automatically prunes dead tokens.
 */
export async function sendFcmPushToUsers(
  db,
  {
    targetUserIds = [],
    targetRoles = [],
    targetDepartmentIds = [],
    includeGeneralAdmins = false,
    excludeUserId = "",
    title = "",
    body = "",
    url = "",
    targetModule = "",
    targetTab = "",
    subTab = "",
    highlightId = "",
    commentThreadId = "",
    actionType = "",
    priority = "normal",
    tag = "",
  } = {}
) {
  const cleanTitle = String(title || "").trim();
  const cleanExplicitIds = Array.from(
    new Set((Array.isArray(targetUserIds) ? targetUserIds : []).map((id) => String(id || "").trim()).filter(Boolean))
  );
  const cleanRoles = Array.from(
    new Set((Array.isArray(targetRoles) ? targetRoles : []).map((r) => String(r || "").trim()).filter(Boolean))
  );
  const cleanDepts = Array.from(
    new Set((Array.isArray(targetDepartmentIds) ? targetDepartmentIds : []).map((d) => String(d || "").trim()).filter(Boolean))
  );
  const cleanBody = String(body || "").trim();
  const wantsDynamicAudience =
    cleanRoles.length > 0 || cleanDepts.length > 0 || includeGeneralAdmins === true;

  if (!cleanTitle || (cleanExplicitIds.length === 0 && !wantsDynamicAudience)) {
    return { sentCount: 0, failedCount: 0, prunedCount: 0, skipped: true };
  }

  // Respect global Push Gateway policy toggle from Notification Control Center
  try {
    const cfgSnap = await db.collection("system_config").doc("notifications_config").get();
    if (cfgSnap.exists && cfgSnap.data()?.pushGatewayActive === false) {
      return { sentCount: 0, failedCount: 0, prunedCount: 0, disabledByPolicy: true };
    }
  } catch (_) {}

  // Load user docs (full scan only when role/department/admin resolution is requested)
  let userDocs = [];
  if (wantsDynamicAudience) {
    const allSnap = await db.collection("users").get();
    userDocs = allSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } else {
    const userRefs = cleanExplicitIds.slice(0, 100).map((uid) => db.collection("users").doc(uid));
    const snaps = await db.getAll(...userRefs);
    userDocs = snaps
      .filter((s) => s.exists)
      .map((s) => ({ id: s.id, ...(s.data() || {}) }));
  }

  const finalUserIds = resolveFcmAudienceUserIds(userDocs, {
    targetUserIds: cleanExplicitIds,
    targetRoles: cleanRoles,
    targetDepartmentIds: cleanDepts,
    includeGeneralAdmins: includeGeneralAdmins === true,
    excludeUserId,
  });

  if (finalUserIds.length === 0) {
    return { sentCount: 0, failedCount: 0, prunedCount: 0, skipped: true };
  }

  const finalIdSet = new Set(finalUserIds);

  // Gather unique FCM tokens per resolved active user across fcmTokens[] and fcmDevices[].token
  const tokenToUsers = new Map();
  for (const data of userDocs) {
    if (!finalIdSet.has(data.id)) continue;
    if (data.status === "inactive" || data.isActive === false) continue;

    const userTokens = new Set();
    if (Array.isArray(data.fcmTokens)) {
      data.fcmTokens.forEach((t) => {
        if (typeof t === "string" && t.trim()) userTokens.add(t.trim());
      });
    }
    if (Array.isArray(data.fcmDevices)) {
      data.fcmDevices.forEach((d) => {
        if (d && typeof d.token === "string" && d.token.trim()) userTokens.add(d.token.trim());
      });
    }

    for (const token of userTokens) {
      if (!tokenToUsers.has(token)) tokenToUsers.set(token, new Set());
      tokenToUsers.get(token).add(data.id);
    }
  }

  const allTokens = Array.from(tokenToUsers.keys());
  if (allTokens.length === 0) {
    return { sentCount: 0, failedCount: 0, prunedCount: 0, noTokens: true };
  }

  const resolvedUrl = buildPushUrl({ url, targetModule, targetTab, subTab, highlightId, commentThreadId });
  const dataPayload = {
    title: cleanTitle,
    body: cleanBody,
    url: resolvedUrl,
    targetModule: String(targetModule || ""),
    targetTab: String(targetTab || ""),
    subTab: String(subTab || ""),
    highlightId: String(highlightId || ""),
    commentThreadId: String(commentThreadId || ""),
    actionType: String(actionType || ""),
    priority: String(priority || "normal"),
    tag: String(tag || commentThreadId || highlightId || ""),
  };

  let sentCount = 0;
  let failedCount = 0;
  const deadTokens = new Set();
  const messaging = getMessaging();

  for (let i = 0; i < allTokens.length; i += 500) {
    const batch = allTokens.slice(i, i + 500);
    const response = await messaging.sendEachForMulticast({
      tokens: batch,
      notification: {
        title: cleanTitle,
        body: cleanBody,
      },
      data: dataPayload,
      webpush: {
        notification: {
          title: cleanTitle,
          body: cleanBody,
          icon: "/logo-en.png",
          badge: "/logo-en.png",
          requireInteraction: priority === "urgent" || priority === "high",
        },
        fcmOptions: {
          link: resolvedUrl.startsWith("http")
            ? resolvedUrl
            : `https://al-tawoos-erp.web.app${resolvedUrl.startsWith("/") ? "" : "/"}${resolvedUrl}`,
        },
      },
    });

    sentCount += response.successCount || 0;
    failedCount += response.failureCount || 0;

    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error?.code && DEAD_TOKEN_CODES.has(resp.error.code)) {
        deadTokens.add(batch[idx]);
      }
    });
  }

  // Prune dead tokens automatically from users/{uid}
  let prunedCount = 0;
  if (deadTokens.size > 0) {
    const affectedUsers = new Set();
    deadTokens.forEach((tok) => {
      (tokenToUsers.get(tok) || []).forEach((uid) => affectedUsers.add(uid));
    });

    for (const uid of affectedUsers) {
      try {
        const uRef = db.collection("users").doc(uid);
        const uSnap = await uRef.get();
        if (!uSnap.exists) continue;
        const uData = uSnap.data() || {};
        const nextTokens = (Array.isArray(uData.fcmTokens) ? uData.fcmTokens : []).filter(
          (t) => typeof t === "string" && !deadTokens.has(t)
        );
        const nextDevices = (Array.isArray(uData.fcmDevices) ? uData.fcmDevices : []).filter(
          (d) => d && typeof d.token === "string" && !deadTokens.has(d.token)
        );
        const removed =
          (Array.isArray(uData.fcmTokens) ? uData.fcmTokens.length : 0) - nextTokens.length;
        if (removed > 0 || nextDevices.length !== (Array.isArray(uData.fcmDevices) ? uData.fcmDevices.length : 0)) {
          await uRef.update({
            fcmTokens: nextTokens,
            fcmDevices: nextDevices,
            pushEnabled: nextTokens.length > 0,
            updatedAt: FieldValue.serverTimestamp(),
          });
          prunedCount += Math.max(0, removed);
        }
      } catch (_) {}
    }
  }

  return { sentCount, failedCount, prunedCount };
}

/**
 * Authenticated callable for client-initiated comments, actions, and admin test pushes.
 */
export const systemSendPushNotification = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    const db = getFirestore();
    await assertErpCaller(request, db);

    const data = request.data || {};
    const targetUserIds = Array.isArray(data.targetUserIds) ? data.targetUserIds : [];
    const targetRoles = Array.isArray(data.targetRoles) ? data.targetRoles : [];
    const targetDepartmentIds = Array.isArray(data.targetDepartmentIds) ? data.targetDepartmentIds : [];
    const includeGeneralAdmins = data.includeGeneralAdmins === true;
    const excludeUserId = String(data.excludeUserId || "").trim();
    const title = String(data.title || "").trim();
    if (
      !title ||
      (targetUserIds.length === 0 &&
        targetRoles.length === 0 &&
        targetDepartmentIds.length === 0 &&
        !includeGeneralAdmins)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "title and at least one target (targetUserIds, targetRoles, targetDepartmentIds, or includeGeneralAdmins) are required."
      );
    }

    return sendFcmPushToUsers(db, {
      targetUserIds,
      targetRoles,
      targetDepartmentIds,
      includeGeneralAdmins,
      excludeUserId,
      title,
      body: String(data.body || ""),
      url: String(data.url || ""),
      targetModule: String(data.targetModule || ""),
      targetTab: String(data.targetTab || ""),
      subTab: String(data.subTab || ""),
      highlightId: String(data.highlightId || ""),
      commentThreadId: String(data.commentThreadId || ""),
      actionType: String(data.actionType || ""),
      priority: String(data.priority || "normal"),
      tag: String(data.tag || ""),
    });
  }
);

function parseTimestampToMs(val) {
  if (!val) return null;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === "function") {
    const ms = val.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val?.seconds === "number") {
    return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
  }
  if (typeof val === "string") {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

/**
 * Shared maintenance routine enforcing:
 * 1. `notificationRetentionDays` on `system_notifications` (deletes expired alerts)
 * 2. `actionAutoExpireHours` on `user_actions_queue` (marks pending actions overdue)
 */
export async function runNotificationsAndActionsMaintenance(db) {
  const cfgRef = db.collection("system_config").doc("notifications_config");
  const cfgSnap = await cfgRef.get();
  const cfgData = cfgSnap.exists ? cfgSnap.data() || {} : {};

  const rawRetention = Number(cfgData.notificationRetentionDays);
  const notificationRetentionDays = Number.isFinite(rawRetention) && rawRetention > 0
    ? Math.min(365, Math.max(7, Math.round(rawRetention)))
    : 30;

  const rawExpireHours = Number(cfgData.actionAutoExpireHours);
  const actionAutoExpireHours = Number.isFinite(rawExpireHours) && rawExpireHours > 0
    ? Math.min(720, Math.max(12, Math.round(rawExpireHours)))
    : 48;

  const nowMs = Date.now();
  const retentionCutoff = Timestamp.fromMillis(nowMs - notificationRetentionDays * 86400_000);
  const overdueCutoffMs = nowMs - actionAutoExpireHours * 3600_000;

  // 1. Delete expired notifications (max 5 batches of 400 = 2,000 docs/run)
  let deletedNotifications = 0;
  for (let i = 0; i < 5; i += 1) {
    const snap = await db
      .collection("system_notifications")
      .where("createdAt", "<", retentionCutoff)
      .limit(400)
      .get();
    if (snap.empty) break;

    const batch = db.batch();
    snap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
    deletedNotifications += snap.size;
    if (snap.size < 400) break;
  }

  // 2. Mark overdue pending actions
  let markedOverdue = 0;
  const pendingSnap = await db
    .collection("user_actions_queue")
    .where("status", "==", "pending")
    .limit(500)
    .get();

  if (!pendingSnap.empty) {
    const overdueDocs = pendingSnap.docs.filter((docSnap) => {
      const d = docSnap.data() || {};
      if (d.isOverdue === true) return false;
      const createdMs = parseTimestampToMs(d.createdAt);
      return createdMs !== null && createdMs < overdueCutoffMs;
    });

    for (let i = 0; i < overdueDocs.length; i += 400) {
      const chunk = overdueDocs.slice(i, i + 400);
      const batch = db.batch();
      chunk.forEach((docSnap) => {
        batch.update(docSnap.ref, {
          isOverdue: true,
          overdueAt: FieldValue.serverTimestamp(),
          overdueThresholdHours: actionAutoExpireHours,
        });
      });
      await batch.commit();
      markedOverdue += chunk.length;
    }
  }

  await cfgRef.set(
    {
      lastCleanupAt: FieldValue.serverTimestamp(),
      lastCleanupDeletedNotifications: deletedNotifications,
      lastCleanupMarkedOverdue: markedOverdue,
    },
    { merge: true }
  );

  return {
    deletedNotifications,
    markedOverdue,
    notificationRetentionDays,
    actionAutoExpireHours,
  };
}

/**
 * Daily scheduled enforcement of notification retention and overdue pending actions (03:00 Cairo).
 */
export const scheduledCleanupNotificationsAndActions = onSchedule(
  {
    schedule: "0 3 * * *",
    region: "me-central1",
    timeZone: "Africa/Cairo",
    memory: "256MiB",
    timeoutSeconds: 180,
  },
  async () => {
    await runNotificationsAndActionsMaintenance(getFirestore());
  }
);

/**
 * On-demand maintenance trigger for General Admin inside Notification Control Center.
 */
export const systemRunNotificationCleanupNow = onCall(
  { region: "me-central1", cors: true, maxInstances: 5 },
  async (request) => {
    const db = getFirestore();
    const caller = await assertErpCaller(request, db);
    const isAdmin = Boolean(caller?.isGeneralAdmin || caller?.role === "general_admin");
    if (!isAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can run notification cleanup.");
    }
    return runNotificationsAndActionsMaintenance(db);
  }
);

function isCallerAuthorizedToResolveAction(data, caller) {
  if (!data) return false;
  if (caller?.isGeneralAdmin === true || caller?.role === "general_admin") return true;

  const ids = new Set(
    [caller?.effectiveUserId, caller?.realErpUserId]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );
  if (ids.size === 0) return false;

  if (data.createdBy && ids.has(String(data.createdBy).trim())) return true;
  if (data.targetUserId && ids.has(String(data.targetUserId).trim())) return true;
  if (Array.isArray(data.targetUserIds) && data.targetUserIds.some((u) => ids.has(String(u || "").trim()))) {
    return true;
  }

  // Comment tasks are strictly isolated to creator/assignee/admin
  if (data.actionType === "comment_task") return false;

  // Non-comment actions targeted to roles/departments or open queue may be resolved by any active ERP user
  const hasSpecificUsersOnly =
    ((data.targetUserId && String(data.targetUserId).trim().length > 0) ||
      (Array.isArray(data.targetUserIds) && data.targetUserIds.length > 0)) &&
    (!Array.isArray(data.targetRoles) || data.targetRoles.length === 0) &&
    (!Array.isArray(data.targetDepartmentIds) || data.targetDepartmentIds.length === 0);

  return !hasSpecificUsersOnly;
}

/**
 * Server-side Action Required completion/cancellation via Admin SDK.
 * Immune to legacy document field mismatches in Firestore security rules and persona-switch erpUserId drift,
 * while strictly validating caller authorization and performing comment-thread dual-sync.
 */
export const systemResolveUserAction = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    const db = getFirestore();
    const caller = await assertErpCaller(request, db);

    const payload = request.data || {};
    const status = payload.status === "cancelled" ? "cancelled" : "completed";
    const actionId = String(payload.actionId || "").trim();
    const actionType = String(payload.actionType || "").trim();
    const docId = String(payload.docId || "").trim();
    const resolutionNote = payload.resolutionNote ? String(payload.resolutionNote).slice(0, 2000) : null;

    if (!actionId && !docId) {
      throw new HttpsError("invalid-argument", "actionId or docId is required.");
    }

    const targets = new Map();

    // 1. Direct actionId lookup
    if (actionId) {
      const snap = await db.collection("user_actions_queue").doc(actionId).get();
      if (snap.exists) {
        const d = snap.data() || {};
        if (!d.status || d.status === "pending") {
          targets.set(snap.id, { ref: snap.ref, data: d });
        }
      }
    }

    // 2. Canonical `${actionType}_${docId}` lookup
    if (actionType && docId) {
      const queueId = `${actionType}_${docId}`;
      if (!targets.has(queueId)) {
        const snap = await db.collection("user_actions_queue").doc(queueId).get();
        if (snap.exists) {
          const d = snap.data() || {};
          if (!d.status || d.status === "pending") {
            targets.set(snap.id, { ref: snap.ref, data: d });
          }
        }
      }
    }

    // 3. Single-field docId lookup (no composite index required)
    if (docId) {
      const snap = await db.collection("user_actions_queue").where("docId", "==", docId).get();
      snap.forEach((docSnap) => {
        const d = docSnap.data() || {};
        if (!d.status || d.status === "pending") {
          targets.set(docSnap.id, { ref: docSnap.ref, data: d });
        }
      });
    }

    if (targets.size === 0) {
      return { ok: true, updatedCount: 0 };
    }

    const authorizedEntries = Array.from(targets.values()).filter(({ data }) =>
      isCallerAuthorizedToResolveAction(data, caller)
    );

    if (authorizedEntries.length === 0) {
      throw new HttpsError("permission-denied", "You are not authorized to resolve this action.");
    }

    const nowIso = new Date().toISOString();
    const actorId = String(
      (status === "cancelled" ? payload.cancelledBy : payload.completedBy) ||
        caller?.effectiveUserId ||
        caller?.realErpUserId ||
        "unknown"
    ).trim();
    const actorName = String(
      payload.completedByName || caller?.effectiveUserName || ""
    ).trim();

    const updateFields =
      status === "cancelled"
        ? {
            status: "cancelled",
            cancelledBy: actorId,
            cancelledAt: nowIso,
            resolutionNote,
          }
        : {
            status: "completed",
            completedBy: actorId,
            completedByName: actorName,
            completedAt: nowIso,
            resolutionNote,
          };

    const batch = db.batch();
    authorizedEntries.forEach(({ ref }) => {
      batch.update(ref, updateFields);
    });
    await batch.commit();

    // Dual-Sync: resolve linked comment thread + open message tasks
    if (status === "completed" && docId && (actionType === "comment_task" || docId.startsWith("th_"))) {
      try {
        const commentRef = db.collection("record_comments").doc(docId);
        const commentSnap = await commentRef.get();
        if (commentSnap.exists && commentSnap.data()?.status !== "resolved") {
          const cData = commentSnap.data() || {};
          const syncedMessages = Array.isArray(cData.messages)
            ? cData.messages.map((m) =>
                m?.isActionRequired && !m?.isResolved
                  ? {
                      ...m,
                      isResolved: true,
                      resolvedAt: nowIso,
                      resolvedBy: actorId,
                      resolvedByName: actorName || "System",
                      resolutionNote: resolutionNote || "تم الإغلاق من قائمة الإجراءات",
                    }
                  : m
              )
            : [];
          await commentRef.update({
            status: "resolved",
            isActionRequired: false,
            messages: syncedMessages,
            resolvedAt: nowIso,
            resolvedBy: actorId,
            resolvedByName: actorName || "System",
            resolutionNote: resolutionNote || "تم الاعتماد عبر قائمة الإجراءات المطلوبة",
          });
        }
      } catch (commentErr) {
        console.warn("[ActionQueue] Dual-Sync comment resolution note:", commentErr?.message || commentErr);
      }
    }

    return { ok: true, updatedCount: authorizedEntries.length };
  }
);
