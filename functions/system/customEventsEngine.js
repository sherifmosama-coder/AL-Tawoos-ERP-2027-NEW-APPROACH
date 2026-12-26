import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { assertErpCaller } from "../shared/serverAuthAndAudit.js";
import { sendFcmPushToUsers } from "./pushNotificationEngine.js";
import {
  getEntityMeta,
  matchesAuditOperation,
  evaluateConditionGroup,
  renderEventTemplate,
  normalizeCustomEvent,
} from "./customEventsCore.js";
import {
  SMART_WATCHER_DEFINITIONS,
  getSmartWatcherDef,
} from "./smartWatchersCore.js";
import {
  evaluateSmartWatcher,
  refreshSmartWatchersSnapshot,
} from "./smartWatchersEngine.js";

function getCairoNowParts() {
  const now = new Date();
  const dateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const hourFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    hour12: false,
  });
  const dayFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    weekday: "short",
  });
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dateKey = dateFmt.format(now);
  const hourRaw = Number(hourFmt.format(now));
  const hour = Number.isFinite(hourRaw) ? hourRaw % 24 : now.getUTCHours();
  const weekday = dayMap[dayFmt.format(now)] ?? now.getUTCDay();
  return { dateKey, hour, weekday };
}

function extractDocNumber(rule, record, fallbackId) {
  const meta = getEntityMeta(rule?.collection);
  const preferredField = meta?.docNumberField;
  if (preferredField && record?.[preferredField]) return String(record[preferredField]);
  return String(
    record?.docNumber ||
      record?.orderNumber ||
      record?.poNumber ||
      record?.grnNumber ||
      record?.transferNumber ||
      record?.txNumber ||
      record?.voucherNumber ||
      record?.custodyNumber ||
      record?.workOrderNumber ||
      record?.entryNumber ||
      record?.code ||
      record?.sku ||
      fallbackId ||
      ""
  );
}

/**
 * Resolves active target users on the server for a custom event rule + routing override.
 */
async function resolveCustomEventAudience(db, rule, routingOverride = {}, excludeUserId = "") {
  const [usersSnap, permsSnap] = await Promise.all([
    db.collection("users").get(),
    db.collection("system_config").doc("permissions").get(),
  ]);

  const users = usersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
  const deptOverrides = permsData.departmentOverrides || {};
  const userOverrides = permsData.userOverrides || {};

  const mode = routingOverride?.mode || "auto_permission";
  const deptIds = Array.isArray(routingOverride?.departmentIds)
    ? routingOverride.departmentIds.filter(Boolean)
    : [];
  const includeGM =
    routingOverride?.includeGeneralAdmins !== undefined
      ? Boolean(routingOverride.includeGeneralAdmins)
      : Boolean(rule?.defaultIncludeGeneralAdmins !== false);
  const exclude = String(excludeUserId || "").trim();
  const tabId = String(rule?.targetTab || "").trim();

  const resolvedUsers = [];
  const targetUserIds = [];

  for (const u of users) {
    if (!u || !u.id) continue;
    if (u.status === "inactive" || u.isActive === false) continue;
    if (exclude && u.id === exclude) continue;

    const isGM = Boolean(u.isGeneralAdmin === true || u.role === "general_admin");
    if (isGM) {
      if (includeGM) {
        resolvedUsers.push(u);
        targetUserIds.push(u.id);
      }
      continue;
    }

    const uDepts = new Set();
    if (u.departmentId) uDepts.add(String(u.departmentId));
    if (Array.isArray(u.departmentIds)) {
      u.departmentIds.forEach((d) => {
        if (d) uDepts.add(String(d));
      });
    }

    if (mode === "custom") {
      if (deptIds.length > 0 && deptIds.some((d) => uDepts.has(d))) {
        resolvedUsers.push(u);
        targetUserIds.push(u.id);
      }
      continue;
    }

    // Auto-permission mode: check explicit user/dept module toggle for targetTab
    let allowed = true;
    if (tabId) {
      const uModOverride = userOverrides?.[u.id]?.modules?.[tabId];
      if (uModOverride === false) {
        allowed = false;
      } else if (uModOverride === true) {
        allowed = true;
      } else if (uDepts.size > 0) {
        let sawDeptFalse = false;
        let sawDeptTrue = false;
        for (const dId of uDepts) {
          const dVal = deptOverrides?.[dId]?.modules?.[tabId];
          if (dVal === true) sawDeptTrue = true;
          if (dVal === false) sawDeptFalse = true;
        }
        if (sawDeptTrue) allowed = true;
        else if (sawDeptFalse) allowed = false;
      }
      if (u?.permissions?.modules?.[tabId] === false && uModOverride !== true) {
        allowed = false;
      }
    }

    if (allowed) {
      resolvedUsers.push(u);
      targetUserIds.push(u.id);
    }
  }

  return {
    targetUserIds,
    targetDepartmentIds: mode === "custom" ? deptIds : [],
    includeGeneralAdmins: includeGM,
    resolvedUsers,
    mode,
  };
}

/**
 * Idempotently writes the in-app Notification or Action Required item and dispatches FCM push.
 */
async function dispatchCustomEventHit(
  db,
  {
    rule,
    routingOverride = {},
    docId,
    docNumber,
    actorId = "system",
    actorName = "System",
    titleAr,
    titleEn,
    messageAr,
    messageEn,
    dedupeId,
    metadata = {},
    forceSend = false,
  }
) {
  const isAction = rule.kind === "action_required";
  const targetColl = isAction ? "user_actions_queue" : "system_notifications";
  const cleanDedupeId = String(dedupeId || `custom_${rule.key}_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_");
  const docRef = db.collection(targetColl).doc(cleanDedupeId);

  if (!forceSend) {
    const existing = await docRef.get();
    if (existing.exists) {
      return { skipped: true, reason: "duplicate", id: cleanDedupeId };
    }
  }

  const audience = await resolveCustomEventAudience(db, rule, routingOverride, actorId === "system" ? "" : actorId);
  if (audience.targetUserIds.length === 0) {
    return { skipped: true, reason: "no_recipients", id: cleanDedupeId };
  }

  const basePayload = {
    id: cleanDedupeId,
    title: titleAr || titleEn || rule.labelAr,
    titleEn: titleEn || titleAr || rule.labelEn,
    message: messageAr || messageEn || "",
    messageEn: messageEn || messageAr || "",
    targetModule: rule.targetModule || rule.module || "",
    targetTab: rule.targetTab || "",
    highlightId: String(docId || ""),
    docNumber: String(docNumber || docId || ""),
    targetUserId: audience.targetUserIds[0] || null,
    targetUserIds: audience.targetUserIds,
    targetDepartmentIds: audience.targetDepartmentIds,
    targetRoles: [],
    includeGeneralAdmins: audience.includeGeneralAdmins,
    createdBy: actorId || "system",
    createdByName: actorName || "System",
    createdAt: FieldValue.serverTimestamp(),
    metadata: {
      ...metadata,
      customEventKey: rule.key,
      triggerType: rule.triggerType,
      routingMode: audience.mode,
    },
  };

  if (isAction) {
    await docRef.set({
      ...basePayload,
      actionType: rule.key,
      docId: String(docId || cleanDedupeId),
      status: "pending",
      completedBy: null,
      completedByName: null,
      completedAt: null,
      resolutionNote: null,
    });
  } else {
    await docRef.set({
      ...basePayload,
      type: rule.key,
      readBy: [],
    });
  }

  const pushRes = await sendFcmPushToUsers(db, {
    targetUserIds: audience.targetUserIds,
    includeGeneralAdmins: false, // already resolved explicitly above
    excludeUserId: actorId === "system" ? "" : actorId,
    title: titleAr || titleEn || rule.labelAr,
    body: messageAr || messageEn || "",
    targetModule: rule.targetModule || rule.module || "",
    targetTab: rule.targetTab || "",
    highlightId: String(docId || ""),
    actionType: rule.key,
    priority: isAction ? "high" : "normal",
  });

  return {
    skipped: false,
    id: cleanDedupeId,
    collection: targetColl,
    audienceCount: audience.targetUserIds.length,
    push: pushRes,
  };
}

/**
 * Evaluates either a single audit_logs doc (instant mode) or new audit_logs since cursor (safety sweep).
 */
export async function evaluateAuditLogsForCustomEvents(db, { auditLogId = null } = {}) {
  const cfgRef = db.collection("system_config").doc("notifications_config");
  const cfgSnap = await cfgRef.get();
  const cfg = cfgSnap.exists ? cfgSnap.data() || {} : {};
  const rawEvents = Array.isArray(cfg.customEvents) ? cfg.customEvents : [];
  const overrides = cfg.eventRoutingOverrides && typeof cfg.eventRoutingOverrides === "object"
    ? cfg.eventRoutingOverrides
    : {};

  const activeRules = rawEvents
    .filter((ev) => ev && ev.triggerType === "record_activity" && ev.enabled !== false)
    .filter((ev) => overrides[ev.key]?.enabled !== false);

  let logDocs = [];
  if (auditLogId) {
    const single = await db.collection("audit_logs").doc(String(auditLogId)).get();
    if (single.exists) logDocs = [{ id: single.id, ...(single.data() || {}) }];
  } else {
    const cursorTs = cfg.lastCustomEventAuditAt;
    const cutoff = cursorTs && typeof cursorTs.toMillis === "function"
      ? cursorTs
      : Timestamp.fromMillis(Date.now() - 15 * 60_000);
    const snap = await db
      .collection("audit_logs")
      .where("createdAt", ">", cutoff)
      .orderBy("createdAt", "asc")
      .limit(30)
      .get();
    logDocs = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  }

  // Instant 1-2s Bank Shortfall re-check when a bank transaction/cheque is posted or edited
  const touchedBanks = logDocs.some((entry) => entry.collection === "bank_transactions");
  if (touchedBanks && overrides.bank_insufficient_funds?.enabled !== false) {
    try {
      await refreshSmartWatchersSnapshot(db, {
        onlyTypes: ["bank_insufficient_funds"],
        triggerAlerts: true,
      });
    } catch (err) {
      console.error("[SmartWatchers] Instant bank shortfall check failed:", err?.message || err);
    }
  }

  if (activeRules.length === 0) {
    if (!auditLogId && touchedBanks) {
      await cfgRef.set({ lastCustomEventAuditAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { evaluated: logDocs.length, fired: 0, activeRules: 0, bankRechecked: touchedBanks };
  }

  let fired = 0;
  for (const entry of logDocs) {
    const entryColl = String(entry.collection || "");
    if (!entryColl) continue;

    for (const rule of activeRules) {
      if (rule.collection !== entryColl) continue;
      if (!matchesAuditOperation(rule.operation, entry.action, rule.operationKeyword)) continue;

      const record = entry.after && typeof entry.after === "object"
        ? entry.after
        : (entry.before && typeof entry.before === "object" ? entry.before : {});
      const before = entry.before && typeof entry.before === "object" ? entry.before : null;

      const groupRes = evaluateConditionGroup(rule.conditions, rule.matchMode, {
        record,
        before,
        nowMs: Date.now(),
      });
      if (!groupRes.matched) continue;

      const docNumber = extractDocNumber(rule, record, entry.docId || entry.id);
      const actorId = entry.effectiveUserId || entry.actorErpUserId || "system";
      const actorName = entry.effectiveUserName || entry.actorEmail || "System";
      const tplCtx = {
        ...record,
        record,
        docId: entry.docId || entry.id,
        docNumber,
        actorName,
        summary: entry.summary || "",
        action: entry.action || "",
        collection: entryColl,
      };

      const res = await dispatchCustomEventHit(db, {
        rule,
        routingOverride: overrides[rule.key] || {},
        docId: entry.docId || entry.id,
        docNumber,
        actorId,
        actorName,
        titleAr: renderEventTemplate(rule.titleTemplateAr, tplCtx),
        titleEn: renderEventTemplate(rule.titleTemplateEn, tplCtx),
        messageAr: renderEventTemplate(rule.messageTemplateAr, tplCtx),
        messageEn: renderEventTemplate(rule.messageTemplateEn, tplCtx),
        dedupeId: `custom_${rule.key}_${entry.id}`,
        metadata: { auditLogId: entry.id, action: entry.action || "" },
      });
      if (!res.skipped) fired += 1;
    }
  }

  if (!auditLogId) {
    await cfgRef.set({ lastCustomEventAuditAt: FieldValue.serverTimestamp() }, { merge: true });
  }

  return { evaluated: logDocs.length, fired, activeRules: activeRules.length };
}

/**
 * Evaluates a single `scheduled_condition` rule against its Firestore collection.
 */
export async function evaluateScheduledCustomEventRule(
  db,
  rule,
  routingOverride = {},
  { dryRun = false, cairoDateKey = getCairoNowParts().dateKey } = {}
) {
  const snap = await db.collection(rule.collection).limit(500).get();
  const nowMs = Date.now();
  const matches = [];

  for (const docSnap of snap.docs) {
    const data = { id: docSnap.id, ...(docSnap.data() || {}) };
    const evalRes = evaluateConditionGroup(rule.conditions, rule.matchMode, {
      record: data,
      before: null,
      nowMs,
    });
    if (evalRes.matched) {
      matches.push({
        id: docSnap.id,
        docNumber: extractDocNumber(rule, data, docSnap.id),
        data,
        conditionResults: evalRes.results,
      });
    }
  }

  const matchedDocsList = matches.slice(0, 8).map((m) => m.docNumber).join(", ");
  const summaryCtx = {
    matchCount: matches.length,
    matchedDocs: matches.length > 8 ? `${matchedDocsList} (+${matches.length - 8})` : matchedDocsList,
    collection: rule.collection,
    docNumber: matches[0]?.docNumber || "",
    actorName: "Scheduler",
    summary: `${matches.length} matching record(s)`,
    record: matches[0]?.data || {},
  };

  const renderedTitleAr = renderEventTemplate(rule.titleTemplateAr, summaryCtx);
  const renderedTitleEn = renderEventTemplate(rule.titleTemplateEn, summaryCtx);
  const renderedMessageAr = renderEventTemplate(rule.messageTemplateAr, summaryCtx);
  const renderedMessageEn = renderEventTemplate(rule.messageTemplateEn, summaryCtx);

  if (dryRun) {
    const audience = await resolveCustomEventAudience(db, rule, routingOverride, "");
    return {
      mode: "dry_run",
      triggerType: "scheduled_condition",
      scannedCount: snap.size,
      matchCount: matches.length,
      matched: matches.length > 0,
      sampleMatches: matches.slice(0, 5).map((m) => ({
        docId: m.id,
        docNumber: m.docNumber,
        conditionResults: m.conditionResults,
      })),
      renderedTitleAr,
      renderedTitleEn,
      renderedMessageAr,
      renderedMessageEn,
      audienceCount: audience.targetUserIds.length,
      audienceNames: audience.resolvedUsers.slice(0, 12).map((u) => u.nameAr || u.name || u.id),
    };
  }

  if (matches.length === 0) {
    return { dispatched: 0, matchCount: 0, skipped: true };
  }

  if (rule.deliveryMode === "per_record") {
    let dispatched = 0;
    for (const m of matches.slice(0, 15)) {
      const ctx = {
        ...m.data,
        record: m.data,
        docId: m.id,
        docNumber: m.docNumber,
        matchCount: matches.length,
        matchedDocs: m.docNumber,
        actorName: "Scheduler",
        summary: `${m.docNumber}`,
      };
      const res = await dispatchCustomEventHit(db, {
        rule,
        routingOverride,
        docId: m.id,
        docNumber: m.docNumber,
        actorId: "system",
        actorName: "Scheduler",
        titleAr: renderEventTemplate(rule.titleTemplateAr, ctx),
        titleEn: renderEventTemplate(rule.titleTemplateEn, ctx),
        messageAr: renderEventTemplate(rule.messageTemplateAr, ctx),
        messageEn: renderEventTemplate(rule.messageTemplateEn, ctx),
        dedupeId: `custom_sched_${rule.key}_${m.id}_${cairoDateKey}`,
      });
      if (!res.skipped) dispatched += 1;
    }
    return { dispatched, matchCount: matches.length };
  }

  const res = await dispatchCustomEventHit(db, {
    rule,
    routingOverride,
    docId: matches[0].id,
    docNumber: `${matches.length} records`,
    actorId: "system",
    actorName: "Scheduler",
    titleAr: renderedTitleAr,
    titleEn: renderedTitleEn,
    messageAr: renderedMessageAr,
    messageEn: renderedMessageEn,
    dedupeId: `custom_sched_${rule.key}_${cairoDateKey}`,
    metadata: { matchCount: matches.length, dateKey: cairoDateKey },
  });
  return { dispatched: res.skipped ? 0 : 1, matchCount: matches.length, result: res };
}

/**
 * Authenticated callable triggered immediately by client audit_logs listener (1-2s instant push).
 */
export const systemEvaluateCustomEventAudit = onCall(
  { region: "me-central1", cors: true, maxInstances: 20 },
  async (request) => {
    const db = getFirestore();
    await assertErpCaller(request, db);
    const auditLogId = request.data?.auditLogId ? String(request.data.auditLogId).trim() : null;
    return evaluateAuditLogsForCustomEvents(db, { auditLogId });
  }
);

/**
 * Admin-only callable to Dry-Run or Live-Test any custom event definition (even before saving).
 */
export const systemTestCustomEvent = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const db = getFirestore();
    const caller = await assertErpCaller(request, db);
    if (!(caller?.isGeneralAdmin || caller?.role === "general_admin")) {
      throw new HttpsError("permission-denied", "Only General Admin can test custom events.");
    }

    const rawDef = request.data?.eventDef;
    if (!rawDef || typeof rawDef !== "object") {
      throw new HttpsError("invalid-argument", "eventDef is required.");
    }
    const routingOverride = request.data?.routingOverride || {};
    const mode = request.data?.mode === "live_test" ? "live_test" : "dry_run";

    // Smart ERP Business Watcher (cross-document live calculator)
    if (rawDef.triggerType === "smart_watcher" || rawDef.isSmartWatcher || rawDef.watcherType) {
      const wType = String(rawDef.watcherType || rawDef.key || "");
      const def = getSmartWatcherDef(wType);
      if (!def) {
        throw new HttpsError("invalid-argument", `Unknown smart watcher type: ${wType}`);
      }
      const res = await evaluateSmartWatcher(db, {
        watcherType: wType,
        params: rawDef.watcherParams || routingOverride.watcherParams || rawDef.defaultParams || {},
      });
      const fakeRule = {
        ...def,
        key: rawDef.key || def.key,
        triggerType: "smart_watcher",
        defaultIncludeGeneralAdmins:
          rawDef.defaultIncludeGeneralAdmins !== undefined
            ? rawDef.defaultIncludeGeneralAdmins
            : def.defaultIncludeGeneralAdmins,
      };
      const audience = await resolveCustomEventAudience(db, fakeRule, routingOverride, "");

      if (mode === "dry_run") {
        return {
          mode: "dry_run",
          triggerType: "smart_watcher",
          watcherType: wType,
          scannedCount: res.count,
          matchCount: res.count,
          matched: res.count > 0,
          totalAmount: res.totalAmount,
          maxShortfall: res.maxShortfall,
          criticalCount: res.criticalCount,
          hits: res.hits,
          sampleMatches: res.hits.slice(0, 5).map((h) => ({
            docId: h.id,
            docNumber: h.txNumber || h.docNumber || h.itemCode || h.id,
            conditionResults: [],
          })),
          renderedTitleAr: res.titleAr,
          renderedTitleEn: res.titleEn,
          renderedMessageAr: res.summaryAr,
          renderedMessageEn: res.summaryEn,
          audienceCount: audience.targetUserIds.length,
          audienceNames: audience.resolvedUsers.slice(0, 12).map((u) => u.nameAr || u.name || u.id),
        };
      }

      const liveRes = await dispatchCustomEventHit(db, {
        rule: fakeRule,
        routingOverride,
        docId: res.hits[0]?.id || `TEST-${Date.now().toString().slice(-4)}`,
        docNumber: `${res.count} hit(s)`,
        actorId: "system",
        actorName: caller?.effectiveUserName || "Admin Test",
        titleAr: `[TEST] ${res.titleAr}`,
        titleEn: `[TEST] ${res.titleEn}`,
        messageAr: res.summaryAr,
        messageEn: res.summaryEn,
        dedupeId: `smart_test_${fakeRule.key}_${Date.now()}`,
        forceSend: true,
        metadata: { isTest: true, watcherType: wType, count: res.count },
      });

      return {
        mode: "live_test",
        triggerType: "smart_watcher",
        watcherType: wType,
        matchCount: res.count,
        matched: res.count > 0,
        hits: res.hits,
        renderedTitleAr: res.titleAr,
        renderedTitleEn: res.titleEn,
        renderedMessageAr: res.summaryAr,
        renderedMessageEn: res.summaryEn,
        audienceCount: audience.targetUserIds.length,
        liveDispatch: liveRes,
      };
    }

    const rule = normalizeCustomEvent(rawDef);

    if (rule.triggerType === "scheduled_condition") {
      if (mode === "dry_run") {
        return evaluateScheduledCustomEventRule(db, rule, routingOverride, { dryRun: true });
      }
      const preview = await evaluateScheduledCustomEventRule(db, rule, routingOverride, { dryRun: true });
      const liveRes = await dispatchCustomEventHit(db, {
        rule,
        routingOverride,
        docId: preview.sampleMatches?.[0]?.docId || `TEST-${Date.now().toString().slice(-4)}`,
        docNumber: `${preview.matchCount} match(es)`,
        actorId: "system",
        actorName: caller?.effectiveUserName || "Admin Test",
        titleAr: `[TEST] ${preview.renderedTitleAr}`,
        titleEn: `[TEST] ${preview.renderedTitleEn}`,
        messageAr: preview.renderedMessageAr,
        messageEn: preview.renderedMessageEn,
        dedupeId: `custom_test_${rule.key}_${Date.now()}`,
        forceSend: true,
        metadata: { isTest: true, matchCount: preview.matchCount },
      });
      return { ...preview, liveDispatch: liveRes };
    }

    // record_activity mode: use provided sampleRecord or fetch latest real doc from collection
    let record = request.data?.sampleRecord && typeof request.data.sampleRecord === "object"
      ? request.data.sampleRecord
      : null;
    let sampleDocId = "SAMPLE-DOC";
    if (!record) {
      const snap = await db.collection(rule.collection).limit(1).get();
      if (!snap.empty) {
        sampleDocId = snap.docs[0].id;
        record = { id: sampleDocId, ...(snap.docs[0].data() || {}) };
      } else {
        record = { id: sampleDocId, status: "approved", amount: 50000 };
      }
    }

    const evalRes = evaluateConditionGroup(rule.conditions, rule.matchMode, {
      record,
      before: null,
      nowMs: Date.now(),
    });
    const docNumber = extractDocNumber(rule, record, sampleDocId);
    const tplCtx = {
      ...record,
      record,
      docId: sampleDocId,
      docNumber,
      actorName: caller?.effectiveUserName || "Admin Tester",
      summary: `Test event on ${rule.collection}`,
    };
    const renderedTitleAr = renderEventTemplate(rule.titleTemplateAr, tplCtx);
    const renderedTitleEn = renderEventTemplate(rule.titleTemplateEn, tplCtx);
    const renderedMessageAr = renderEventTemplate(rule.messageTemplateAr, tplCtx);
    const renderedMessageEn = renderEventTemplate(rule.messageTemplateEn, tplCtx);
    const audience = await resolveCustomEventAudience(db, rule, routingOverride, "");

    if (mode === "dry_run") {
      return {
        mode: "dry_run",
        triggerType: "record_activity",
        scannedCount: 1,
        matchCount: evalRes.matched ? 1 : 0,
        matched: evalRes.matched,
        sampleMatches: [{ docId: sampleDocId, docNumber, conditionResults: evalRes.results }],
        renderedTitleAr,
        renderedTitleEn,
        renderedMessageAr,
        renderedMessageEn,
        audienceCount: audience.targetUserIds.length,
        audienceNames: audience.resolvedUsers.slice(0, 12).map((u) => u.nameAr || u.name || u.id),
      };
    }

    const liveRes = await dispatchCustomEventHit(db, {
      rule,
      routingOverride,
      docId: sampleDocId,
      docNumber,
      actorId: "system",
      actorName: caller?.effectiveUserName || "Admin Test",
      titleAr: `[TEST] ${renderedTitleAr}`,
      titleEn: `[TEST] ${renderedTitleEn}`,
      messageAr: renderedMessageAr,
      messageEn: renderedMessageEn,
      dedupeId: `custom_test_${rule.key}_${Date.now()}`,
      forceSend: true,
      metadata: { isTest: true },
    });

    return {
      mode: "live_test",
      matched: evalRes.matched,
      conditionResults: evalRes.results,
      renderedTitleAr,
      renderedTitleEn,
      renderedMessageAr,
      renderedMessageEn,
      audienceCount: audience.targetUserIds.length,
      liveDispatch: liveRes,
    };
  }
);

/**
 * Lightweight hourly scheduler (Africa/Cairo):
 * - Costs 1 Firestore read when idle
 * - Evaluates daily/scheduled custom events matching current Cairo hour & weekday
 * - Runs safety-net audit sweep for any active record_activity custom events
 */
export const scheduledEvaluateDailyCustomEvents = onSchedule(
  {
    schedule: "0 * * * *",
    region: "me-central1",
    timeZone: "Africa/Cairo",
    memory: "256MiB",
    timeoutSeconds: 180,
  },
  async () => {
    const db = getFirestore();
    const cfgSnap = await db.collection("system_config").doc("notifications_config").get();
    if (!cfgSnap.exists) return;

    const cfg = cfgSnap.data() || {};
    const rawEvents = Array.isArray(cfg.customEvents) ? cfg.customEvents : [];
    const overrides = cfg.eventRoutingOverrides && typeof cfg.eventRoutingOverrides === "object"
      ? cfg.eventRoutingOverrides
      : {};

    const hasActiveRecord = rawEvents.some(
      (ev) => ev && ev.triggerType === "record_activity" && ev.enabled !== false && overrides[ev.key]?.enabled !== false
    );
    if (hasActiveRecord) {
      await evaluateAuditLogsForCustomEvents(db);
    }

    const { dateKey, hour, weekday } = getCairoNowParts();
    const dueScheduled = rawEvents.filter((ev) => {
      if (!ev || ev.triggerType !== "scheduled_condition" || ev.enabled === false) return false;
      if (overrides[ev.key]?.enabled === false) return false;
      const days = Array.isArray(ev.scheduleDays) ? ev.scheduleDays.map(Number) : [0, 1, 2, 3, 4];
      return Number(ev.scheduleHour) === hour && days.includes(weekday);
    });

    for (const rule of dueScheduled) {
      try {
        await evaluateScheduledCustomEventRule(db, rule, overrides[rule.key] || {}, {
          dryRun: false,
          cairoDateKey: dateKey,
        });
      } catch (err) {
        console.error(`[CustomEvents] Scheduled rule ${rule.key} failed:`, err?.message || err);
      }
    }

    // Run built-in Smart ERP Watchers matching current Cairo hour & weekday (and refresh snapshot)
    const dueSmartTypes = SMART_WATCHER_DEFINITIONS.filter((def) => {
      const ov = overrides[def.key] || {};
      if (ov.enabled === false) return false;
      const wp = ov.watcherParams || def.defaultParams || {};
      const schedHour = Number.isFinite(Number(wp.scheduleHour)) ? Number(wp.scheduleHour) : def.defaultParams.scheduleHour;
      const schedDays = Array.isArray(wp.scheduleDays) && wp.scheduleDays.length > 0
        ? wp.scheduleDays.map(Number)
        : def.defaultParams.scheduleDays;
      return schedHour === hour && schedDays.includes(weekday);
    }).map((d) => d.watcherType);

    if (dueSmartTypes.length > 0) {
      try {
        await refreshSmartWatchersSnapshot(db, {
          onlyTypes: dueSmartTypes,
          triggerAlerts: true,
        });
      } catch (err) {
        console.error("[SmartWatchers] Scheduled refresh failed:", err?.message || err);
      }
    }
  }
);
