import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { assertErpCaller } from "../shared/serverAuthAndAudit.js";

const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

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
 * Shared server-side FCM multicast push dispatcher.
 * Checks `system_config/notifications_config.pushGatewayActive`, resolves all registered
 * multi-device tokens for target users, sends multicast push, and automatically prunes dead tokens.
 */
export async function sendFcmPushToUsers(
  db,
  {
    targetUserIds = [],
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
  const cleanBody = String(body || "").trim();
  const cleanIds = Array.from(
    new Set((Array.isArray(targetUserIds) ? targetUserIds : []).map((id) => String(id || "").trim()).filter(Boolean))
  ).slice(0, 100);

  if (!cleanTitle || cleanIds.length === 0) {
    return { sentCount: 0, failedCount: 0, prunedCount: 0, skipped: true };
  }

  // Respect global Push Gateway policy toggle from Notification Control Center
  try {
    const cfgSnap = await db.collection("system_config").doc("notifications_config").get();
    if (cfgSnap.exists && cfgSnap.data()?.pushGatewayActive === false) {
      return { sentCount: 0, failedCount: 0, prunedCount: 0, disabledByPolicy: true };
    }
  } catch (_) {}

  // Gather unique FCM tokens per user across fcmTokens[] and fcmDevices[].token
  const tokenToUsers = new Map();
  const userRefs = cleanIds.map((uid) => db.collection("users").doc(uid));
  const userSnaps = await db.getAll(...userRefs);

  for (const snap of userSnaps) {
    if (!snap.exists) continue;
    const data = snap.data() || {};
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
      tokenToUsers.get(token).add(snap.id);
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
    const title = String(data.title || "").trim();
    if (!title || targetUserIds.length === 0) {
      throw new HttpsError("invalid-argument", "title and non-empty targetUserIds are required.");
    }

    return sendFcmPushToUsers(db, {
      targetUserIds,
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
