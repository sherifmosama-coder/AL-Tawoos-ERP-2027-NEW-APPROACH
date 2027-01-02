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

export const MANUALLY_COMPLETABLE_ACTION_TYPES = new Set([
  "comment_task",
  "stock_level_reorder",
  "stock_level_critical",
  "stock_level_out_of_stock",
  "warehouse_replenishment_needed",
]);

/**
 * Pure helper: returns true ONLY for alerts/tasks that may be resolved via the
 * manual "Done" button in the header Actions dropdown. Business document approvals
 * (PO, GRN, Transfer, FG Inward, Cash Voucher, Payroll, etc.) MUST be acted on
 * inside their source document.
 */
export function isManuallyCompletableActionType(actionType) {
  const key = String(actionType || "").trim();
  if (!key) return false;
  if (MANUALLY_COMPLETABLE_ACTION_TYPES.has(key)) return true;
  if (key.startsWith("custom_") || key === "record_activity") return true;
  return false;
}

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
    let allowCreatorAction = false;
    let resolved = resolveFcmAudienceUserIds(usersDocs, {
      targetUserIds: fallbackUserIds,
      targetDepartmentIds: fallbackDepartmentIds,
      targetRoles: fallbackRoles,
      includeGeneralAdmins: fallbackIncludeGeneralAdmins,
      excludeUserId,
    });
    if (resolved.length === 0 && excludeUserId) {
      const preExclusion = resolveFcmAudienceUserIds(usersDocs, {
        targetUserIds: fallbackUserIds,
        targetDepartmentIds: fallbackDepartmentIds,
        targetRoles: fallbackRoles,
        includeGeneralAdmins: fallbackIncludeGeneralAdmins,
        excludeUserId: "",
      });
      if (preExclusion.includes(String(excludeUserId).trim())) {
        resolved = preExclusion;
        allowCreatorAction = true;
      }
    }
    return {
      enabled: true,
      customized: false,
      allowCreatorAction,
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
    let allowCreatorAction = false;
    let resolved = resolveFcmAudienceUserIds(usersDocs, {
      targetUserIds: ruleUserIds,
      targetDepartmentIds: ruleDeptIds,
      targetRoles: [],
      includeGeneralAdmins: includeGM,
      excludeUserId,
    }).filter((id) => !excludedSet.has(id));
    if (resolved.length === 0 && excludeUserId) {
      const preExclusion = resolveFcmAudienceUserIds(usersDocs, {
        targetUserIds: ruleUserIds,
        targetDepartmentIds: ruleDeptIds,
        targetRoles: [],
        includeGeneralAdmins: includeGM,
        excludeUserId: "",
      }).filter((id) => !excludedSet.has(id));
      if (preExclusion.includes(String(excludeUserId).trim())) {
        resolved = preExclusion;
        allowCreatorAction = true;
      }
    }
    return {
      enabled: true,
      customized: true,
      allowCreatorAction,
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
  let allowCreatorAction = false;
  let resolved = Array.from(new Set([...baselineIds, ...extrasIds]))
    .filter((id) => !excludedSet.has(id))
    .slice(0, 100);
  if (resolved.length === 0 && excludeUserId) {
    const preBaseline = resolveFcmAudienceUserIds(usersDocs, {
      targetUserIds: fallbackUserIds,
      targetDepartmentIds: fallbackDepartmentIds,
      targetRoles: fallbackRoles,
      includeGeneralAdmins: includeGM,
      excludeUserId: "",
    });
    const preExtras =
      ruleCcUserIds.length > 0 || ruleDeptIds.length > 0
        ? resolveFcmAudienceUserIds(usersDocs, {
            targetUserIds: ruleCcUserIds,
            targetDepartmentIds: ruleDeptIds,
            targetRoles: [],
            includeGeneralAdmins: false,
            excludeUserId: "",
          })
        : [];
    const preCombined = Array.from(new Set([...preBaseline, ...preExtras]))
      .filter((id) => !excludedSet.has(id))
      .slice(0, 100);
    if (preCombined.includes(String(excludeUserId).trim())) {
      resolved = preCombined;
      allowCreatorAction = true;
    }
  }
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
    allowCreatorAction,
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
    // Data-only payload: `public/firebase-messaging-sw.js` `onBackgroundMessage` is the sole
    // display owner so Chrome/Android/macOS never emit duplicate OS notification banners.
    const response = await messaging.sendEachForMulticast({
      tokens: batch,
      data: dataPayload,
      webpush: {
        headers: {
          Urgency: priority === "urgent" || priority === "high" ? "high" : "normal",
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
    : 14;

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

    // Manual header "Done" button may ONLY resolve comment tasks and dismissible alerts.
    // ERP document approvals MUST be completed inside their source document workflow.
    if (payload.source === "manual_header" && status === "completed") {
      const blocked = authorizedEntries.find(
        ({ data }) => !isManuallyCompletableActionType(data.actionType)
      );
      if (blocked) {
        throw new HttpsError(
          "failed-precondition",
          "ERP workflow approvals must be completed from the source document, not manually dismissed from the header."
        );
      }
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

/**
 * Server-side 1-Token = 1-User FCM registration callable.
 * ALWAYS binds the device token to `caller.erpUserId` (the real authenticated Firebase Auth user,
 * NEVER a dev persona-switched user) and automatically strips the token from any other user doc.
 */
export const systemRegisterFcmToken = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    const db = getFirestore();
    const caller = assertErpCaller(request);
    const ownerUserId = String(caller.erpUserId || "").trim();
    if (!ownerUserId) {
      throw new HttpsError("unauthenticated", "Missing authenticated ERP user ID.");
    }

    const token = String(request.data?.token || "").trim();
    if (!token || token.length > 500) {
      throw new HttpsError("invalid-argument", "Valid FCM token (1-500 chars) is required.");
    }

    const deviceType = String(request.data?.deviceType || "Desktop").trim().slice(0, 80);
    const browser = String(request.data?.browser || "Browser").trim().slice(0, 80);
    const nowIso = new Date().toISOString();

    // 1. Remove this token from every OTHER user document (enforces 1-token = 1-user)
    const holdersSnap = await db
      .collection("users")
      .where("fcmTokens", "array-contains", token)
      .get();

    const batch = db.batch();
    let detachedCount = 0;

    holdersSnap.forEach((docSnap) => {
      if (docSnap.id === ownerUserId) return;
      const d = docSnap.data() || {};
      const nextTokens = (Array.isArray(d.fcmTokens) ? d.fcmTokens : []).filter(
        (t) => typeof t === "string" && t.trim() !== token
      );
      const nextDevices = (Array.isArray(d.fcmDevices) ? d.fcmDevices : []).filter(
        (dev) => dev && typeof dev.token === "string" && dev.token.trim() !== token
      );
      batch.update(docSnap.ref, {
        fcmTokens: nextTokens,
        fcmDevices: nextDevices,
        pushEnabled: nextTokens.length > 0,
      });
      detachedCount += 1;
    });

    // 2. Upsert into real authenticated owner doc (keep max 5 most-recent devices)
    const ownerRef = db.collection("users").doc(ownerUserId);
    const ownerSnap = await ownerRef.get();
    if (!ownerSnap.exists) {
      throw new HttpsError("not-found", `Authenticated user ${ownerUserId} not found.`);
    }

    const ownerData = ownerSnap.data() || {};
    const existingDevices = Array.isArray(ownerData.fcmDevices) ? ownerData.fcmDevices : [];
    const filteredDevices = existingDevices.filter(
      (dev) => dev && typeof dev.token === "string" && dev.token.trim() !== token
    );
    const updatedDevices = [
      { token, deviceType, browser, lastActive: nowIso },
      ...filteredDevices,
    ].slice(0, 5);
    const updatedTokens = Array.from(
      new Set(updatedDevices.map((dev) => dev.token).filter(Boolean))
    ).slice(0, 5);

    batch.update(ownerRef, {
      fcmTokens: updatedTokens,
      fcmDevices: updatedDevices,
      pushEnabled: true,
      deviceType,
      deviceLastActive: nowIso,
      lastPushTokenRefresh: nowIso,
    });

    await batch.commit();

    return {
      synced: true,
      ownerUserId,
      deviceType,
      browser,
      devicesCount: updatedDevices.length,
      detachedCount,
    };
  }
);

/**
 * Server-side FCM token removal callable (invoked on sign-out).
 * Removes the device token from the caller's doc AND any other doc holding it.
 */
export const systemUnregisterFcmToken = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    const db = getFirestore();
    const caller = assertErpCaller(request);
    const ownerUserId = String(caller.erpUserId || "").trim();
    const token = String(request.data?.token || "").trim();
    if (!token || token.length > 500) {
      return { unlinked: true, removedCount: 0 };
    }

    const holdersSnap = await db
      .collection("users")
      .where("fcmTokens", "array-contains", token)
      .get();

    const batch = db.batch();
    let removedCount = 0;

    holdersSnap.forEach((docSnap) => {
      // Only remove from caller's own doc, or any stale duplicate if General Admin
      if (docSnap.id !== ownerUserId && !caller.isGeneralAdmin) return;
      const d = docSnap.data() || {};
      const nextTokens = (Array.isArray(d.fcmTokens) ? d.fcmTokens : []).filter(
        (t) => typeof t === "string" && t.trim() !== token
      );
      const nextDevices = (Array.isArray(d.fcmDevices) ? d.fcmDevices : []).filter(
        (dev) => dev && typeof dev.token === "string" && dev.token.trim() !== token
      );
      batch.update(docSnap.ref, {
        fcmTokens: nextTokens,
        fcmDevices: nextDevices,
        pushEnabled: nextTokens.length > 0,
      });
      removedCount += 1;
    });

    if (removedCount > 0) {
      await batch.commit();
    }

    return { unlinked: true, removedCount };
  }
);

/**
 * Server-side pending action reconciler (Admin SDK).
 * Replaces fragile client-side full scans with a single authenticated callable covering:
 * purchase_orders, stock_transfers, truck_dispatches, faulty_fg_returns, record_comments,
 * cash_transactions, hr_payroll_runs, hr_leave_requests, and fg_daily_stocktakes.
 */
export const systemReconcilePendingActions = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const db = getFirestore();
    assertErpCaller(request);

    const pendingSnap = await db
      .collection("user_actions_queue")
      .where("status", "==", "pending")
      .limit(200)
      .get();

    if (pendingSnap.empty) {
      return { checked: 0, completed: 0, cancelled: 0, healed: 0 };
    }

    const nowIso = new Date().toISOString();
    let completed = 0;
    let cancelled = 0;
    let healed = 0;
    const ops = [];

    for (const actionDoc of pendingSnap.docs) {
      const act = actionDoc.data() || {};
      const docId = String(act.docId || "").trim();
      const actionType = String(act.actionType || "").trim();
      const targetTab = String(act.targetTab || "").trim();
      if (!docId) continue;

      try {
        // 1. Stock Transfers / FG Inward
        if (
          actionType === "stock_transfer_verification" ||
          actionType === "stock_transfer_pending_receive" ||
          actionType === "fg_inward_verification" ||
          actionType === "fg_inward_pending_receipt" ||
          targetTab === "transfers" ||
          targetTab === "fg_inward"
        ) {
          if (actionType === "warehouse_replenishment_needed") continue;
          const trnSnap = await db.collection("stock_transfers").doc(docId).get();
          if (!trnSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Source transfer no longer exists" }, kind: "cancelled" });
            continue;
          }
          const trn = trnSnap.data() || {};
          if (["completed", "verified", "rejected", "cancelled"].includes(trn.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: transfer is ${trn.status}` }, kind: "completed" });
            continue;
          }
          const isFG =
            trn.isFinishedGoods ||
            trn.transferType === "finished_goods" ||
            trn.transferCategory === "finished_goods" ||
            trn.targetWarehouse === "wh_fg" ||
            (typeof trn.targetWarehouse === "string" && trn.targetWarehouse.toLowerCase().includes("fg"));
          if (isFG && targetTab !== "fg_inward") {
            ops.push({
              ref: actionDoc.ref,
              patch: {
                targetTab: "fg_inward",
                targetModule: "production",
                actionType: "fg_inward_verification",
                title: `مطلوب فحص واستلام باليتات منتج تام: ${docId}`,
                titleEn: `Finished Goods Inward Verification Required: ${docId}`,
              },
              kind: "healed",
            });
          }
        }
        // 2. Purchase Orders
        else if (actionType === "po_approval" || actionType === "po_pending_approval") {
          const poSnap = await db.collection("purchase_orders").doc(docId).get();
          if (!poSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "PO no longer exists" }, kind: "cancelled" });
            continue;
          }
          const po = poSnap.data() || {};
          if (["approved", "received", "partially_received", "closed", "cancelled", "rejected"].includes(po.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: PO is ${po.status}` }, kind: "completed" });
          }
        }
        // 3. Truck Dispatches
        else if (
          actionType.startsWith("truck_return_") ||
          actionType.startsWith("trip_return_") ||
          actionType === "truck_dispatch_exception_approval"
        ) {
          const tdSnap = await db.collection("truck_dispatches").doc(docId).get();
          if (!tdSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Truck dispatch no longer exists" }, kind: "cancelled" });
            continue;
          }
          const td = tdSnap.data() || {};
          const isWhTask = actionType === "truck_return_wh_confirm" || actionType === "trip_return_expected_warehouse";
          const isSettlementTask = actionType === "trip_return_order_settlement_task";
          const allTasksClosed =
            Array.isArray(td.returnSettlementTasks) &&
            td.returnSettlementTasks.length > 0 &&
            td.returnSettlementTasks.every((t) => t.status === "completed");
          if (
            td.returnHandshakeStatus === "reconciled" ||
            (isWhTask && (Boolean(td.whReturnConfirmedAt) || td.returnHandshakeStatus === "discrepancy_pending_accounting" || td.returnHandshakeStatus === "pending_accounting_confirm")) ||
            (isSettlementTask && allTasksClosed)
          ) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: "Auto-reconciled: truck dispatch updated" }, kind: "completed" });
          }
        }
        // 4. Faulty FG Returns
        else if (actionType === "faulty_fg_floor_confirm" || actionType === "faulty_fg_return_logged") {
          const retSnap = await db.collection("faulty_fg_returns").doc(docId).get();
          if (!retSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Faulty return no longer exists" }, kind: "cancelled" });
            continue;
          }
          const ret = retSnap.data() || {};
          if (["completed", "accepted", "rejected", "cancelled"].includes(ret.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: return is ${ret.status}` }, kind: "completed" });
          }
        }
        // 5. Comment Tasks
        else if (actionType === "comment_task") {
          const cSnap = await db.collection("record_comments").doc(docId).get();
          if (!cSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Comment thread deleted" }, kind: "cancelled" });
            continue;
          }
          const c = cSnap.data() || {};
          const msgs = Array.isArray(c.messages) ? c.messages : [];
          const hasUnresolved = msgs.some(
            (m) => m?.isActionRequired && !m?.isResolved && Array.isArray(m.assignedUserIds) && m.assignedUserIds.length > 0
          );
          if (c.status === "resolved" || (!c.isActionRequired && !hasUnresolved)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: "Auto-reconciled: comment task resolved" }, kind: "completed" });
          }
        }
        // 6. Cash Transactions / Vouchers
        else if (
          actionType === "approve_cash_voucher" ||
          actionType === "cash_voucher_pending_approval" ||
          actionType === "confirm_inter_safe_transfer" ||
          actionType === "dues_cash_payment_finalize"
        ) {
          const txSnap = await db.collection("cash_transactions").doc(docId).get();
          if (!txSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Cash transaction no longer exists" }, kind: "cancelled" });
            continue;
          }
          const txData = txSnap.data() || {};
          if (["posted", "approved", "completed", "done", "rejected", "cancelled", "reversed"].includes(txData.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: cash tx is ${txData.status}` }, kind: "completed" });
          }
        }
        // 7. HR Payroll Runs
        else if (actionType === "hr_payroll_pending_approval") {
          const paySnap = await db.collection("hr_payroll_runs").doc(docId).get();
          if (!paySnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Payroll run no longer exists" }, kind: "cancelled" });
            continue;
          }
          const pay = paySnap.data() || {};
          if (["approved", "posted", "paid", "disbursed", "cancelled", "rejected"].includes(pay.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: payroll is ${pay.status}` }, kind: "completed" });
          }
        }
        // 8. HR Leave Requests
        else if (actionType === "hr_leave_pending_approval") {
          const lvSnap = await db.collection("hr_leave_requests").doc(docId).get();
          if (!lvSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "Leave request no longer exists" }, kind: "cancelled" });
            continue;
          }
          const lv = lvSnap.data() || {};
          if (["approved", "rejected", "cancelled"].includes(lv.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: leave is ${lv.status}` }, kind: "completed" });
          }
        }
        // 9. FG Daily Stocktakes
        else if (actionType === "fg_stocktake_variance") {
          const stSnap = await db.collection("fg_daily_stocktakes").doc(docId).get();
          if (!stSnap.exists) {
            ops.push({ ref: actionDoc.ref, patch: { status: "cancelled", cancelledAt: nowIso, resolutionNote: "FG stocktake no longer exists" }, kind: "cancelled" });
            continue;
          }
          const st = stSnap.data() || {};
          if (["approved", "matched", "closed", "cancelled"].includes(st.status)) {
            ops.push({ ref: actionDoc.ref, patch: { status: "completed", completedAt: nowIso, resolutionNote: `Auto-reconciled: stocktake is ${st.status}` }, kind: "completed" });
          }
        }
      } catch (err) {
        console.debug("[Reconcile] Skip error for action", actionDoc.id, err?.message || err);
      }
    }

    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = db.batch();
      chunk.forEach(({ ref, patch, kind }) => {
        batch.update(ref, patch);
        if (kind === "completed") completed += 1;
        else if (kind === "cancelled") cancelled += 1;
        else if (kind === "healed") healed += 1;
      });
      await batch.commit();
    }

    return { checked: pendingSnap.size, completed, cancelled, healed };
  }
);
