/**
 * Server-Side HR Bank Sheet Prep & Reallocation Vault (`me-central1`)
 * -------------------------------------------------------------------
 * Strictly General Admin only, passcode-protected with salted scrypt hash
 * stored in `system_secrets/hr_bank_prep_security` and per-user rate limiting
 * in `_system_rate_limits/hr_bank_prep_pin_<uid>`.
 *
 * Vault config & monthly sessions live in `system_private_config/` (strictly
 * `allow read, write: if false;` in firestore.rules).
 * Confidential reallocation figures are NEVER written to `audit_logs`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  ALLOWED_CORS_ORIGINS,
  assertErpCaller,
  resolveActorIdentity,
} from "../shared/serverAuthAndAudit.js";

const PIN_PATTERN = /^\d{4,8}$/;
const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

const SECRET_DOC_ID = "hr_bank_prep_security";
const CONFIG_DOC_ID = "hr_bank_prep_config";
const SESSION_DOC_PREFIX = "hr_bank_prep_session_";

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function hashPin(pin) {
  const cleanPin = String(pin || "").trim();
  if (!PIN_PATTERN.test(cleanPin)) {
    throw new HttpsError(
      "invalid-argument",
      "Passcode must be 4 to 8 numeric digits."
    );
  }
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(cleanPin, salt, 64).toString("hex");
  return { salt, hash: derived };
}

function verifyPinHash(enteredPin, storedRecord = {}) {
  const cleanPin = String(enteredPin || "").trim();
  const salt = String(storedRecord?.salt || "");
  const storedHashHex = String(storedRecord?.hash || "");
  if (!cleanPin || !salt || !storedHashHex) return false;

  const expectedBuf = Buffer.from(storedHashHex, "hex");
  const actualBuf = scryptSync(cleanPin, salt, 64);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

function assertGeneralAdminCaller(request) {
  const caller = assertErpCaller(request);
  if (!caller.isGeneralAdmin) {
    throw new HttpsError(
      "permission-denied",
      "Only General Admin can access HR Bank Sheet Prep."
    );
  }
  return caller;
}

function assertValidMonthKey(monthKey) {
  const clean = String(monthKey || "").trim();
  if (!MONTH_KEY_PATTERN.test(clean)) {
    throw new HttpsError(
      "invalid-argument",
      "monthKey must be in YYYY-MM format."
    );
  }
  return clean;
}

function sanitizeAmountMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    if (!key) continue;
    const num = Number(v);
    if (Number.isFinite(num)) {
      out[key] = round2(num);
    }
  }
  return out;
}

function sanitizeColumnsInput(rawColumns) {
  const seenColIds = new Set();
  return (Array.isArray(rawColumns) ? rawColumns : [])
    .slice(0, 30)
    .map((col, idx) => {
      if (!col || typeof col !== "object") return null;
      let id = String(col.id || "").trim() || `col_${idx + 1}`;
      if (seenColIds.has(id)) id = `${id}_${idx + 1}`;
      seenColIds.add(id);
      const labelAr = String(col.labelAr || col.labelEn || id).trim().slice(0, 120);
      const labelEn = String(col.labelEn || col.labelAr || id).trim().slice(0, 120);
      return {
        id,
        labelAr,
        labelEn,
        amounts: sanitizeAmountMap(col.amounts),
      };
    })
    .filter(Boolean);
}

function sanitizeMemberIdsInput(rawIds) {
  return Array.from(
    new Set(
      (Array.isArray(rawIds) ? rawIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean)
    )
  ).slice(0, 50);
}

function sanitizeConfigInput(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};

  if (Array.isArray(src.templates)) {
    const seenTplIds = new Set();
    const templates = src.templates
      .slice(0, 50)
      .map((tpl, idx) => {
        if (!tpl || typeof tpl !== "object") return null;
        let id = String(tpl.id || "").trim() || `tpl_${idx + 1}`;
        if (seenTplIds.has(id)) id = `${id}_${idx + 1}`;
        seenTplIds.add(id);

        const startDate = String(tpl.startDate || "").trim();
        if (!DATE_PATTERN.test(startDate)) {
          throw new HttpsError(
            "invalid-argument",
            `Template "${tpl.name || id}" requires a valid startDate (YYYY-MM-DD).`
          );
        }
        const endDate = String(tpl.endDate || "").trim();
        if (endDate && !DATE_PATTERN.test(endDate)) {
          throw new HttpsError(
            "invalid-argument",
            `Template "${tpl.name || id}" has an invalid endDate (YYYY-MM-DD).`
          );
        }
        if (endDate && endDate < startDate) {
          throw new HttpsError(
            "invalid-argument",
            `Template "${tpl.name || id}" endDate cannot be before startDate.`
          );
        }

        return {
          id,
          name: String(tpl.name || "").trim().slice(0, 120),
          startDate,
          endDate,
          memberEmployeeIds: sanitizeMemberIdsInput(tpl.memberEmployeeIds),
          columns: sanitizeColumnsInput(tpl.columns),
        };
      })
      .filter(Boolean);

    if (templates.length === 0) {
      throw new HttpsError(
        "invalid-argument",
        "At least one template is required."
      );
    }

    templates.sort((a, b) => a.startDate.localeCompare(b.startDate));
    return { templates };
  }

  // Legacy single-template fallback
  const fallbackStart = `${new Date().getFullYear()}-01-01`;
  return {
    templates: [
      {
        id: "tpl_default",
        name: "",
        startDate: fallbackStart,
        endDate: "",
        memberEmployeeIds: sanitizeMemberIdsInput(src.memberEmployeeIds),
        columns: sanitizeColumnsInput(src.columns),
      },
    ],
  };
}

async function verifyCallerPinWithRateLimit(db, erpUserId, enteredPin) {
  const cleanPin = String(enteredPin || "").trim();
  if (!PIN_PATTERN.test(cleanPin)) {
    throw new HttpsError(
      "invalid-argument",
      "Passcode must be 4 to 8 numeric digits."
    );
  }

  const rateRef = db
    .collection("_system_rate_limits")
    .doc(`hr_bank_prep_pin_${erpUserId}`);
  const secretRef = db.collection("system_secrets").doc(SECRET_DOC_ID);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const rateSnap = await rateRef.get();
  if (rateSnap.exists) {
    const rateData = rateSnap.data() || {};
    const windowStartMs = Number(rateData.windowStartMs || 0);
    const failures = Number(rateData.failures || 0);
    if (
      failures >= MAX_FAILED_ATTEMPTS &&
      nowMs - windowStartMs < LOCKOUT_WINDOW_MS
    ) {
      throw new HttpsError(
        "resource-exhausted",
        "Too many failed passcode attempts. Please wait 5 minutes before trying again."
      );
    }
  }

  const secretSnap = await secretRef.get();
  const storedRecord = secretSnap.exists ? secretSnap.data() || {} : null;
  if (!storedRecord?.hash || !storedRecord?.salt) {
    throw new HttpsError(
      "failed-precondition",
      "HR Bank Sheet Prep passcode is not configured yet."
    );
  }

  const valid = verifyPinHash(cleanPin, storedRecord);
  if (valid) {
    await rateRef.delete().catch(() => {});
    return true;
  }

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const prev = snap.exists ? snap.data() || {} : {};
    const withinWindow =
      Number(prev.windowStartMs || 0) > 0 &&
      nowMs - Number(prev.windowStartMs || 0) < LOCKOUT_WINDOW_MS;
    tx.set(rateRef, {
      type: "hr_bank_prep_pin",
      erpUserId,
      windowStartMs: withinWindow ? Number(prev.windowStartMs) : nowMs,
      failures: withinWindow ? Number(prev.failures || 0) + 1 : 1,
      updatedAt: nowIso,
    });
  });

  return false;
}

async function requireValidPin(db, erpUserId, enteredPin) {
  const valid = await verifyCallerPinWithRateLimit(db, erpUserId, enteredPin);
  if (!valid) {
    throw new HttpsError("permission-denied", "Invalid passcode.");
  }
}

export const hrBankPrepStatus = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    assertGeneralAdminCaller(request);
    const db = getFirestore();
    const secretSnap = await db.collection("system_secrets").doc(SECRET_DOC_ID).get();
    const data = secretSnap.exists ? secretSnap.data() || {} : null;
    return { isConfigured: Boolean(data?.hash && data?.salt) };
  }
);

export const hrBankPrepSetPin = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const actor = resolveActorIdentity(caller, request.data?.currentUser);
    const newPin = String(request.data?.newPin || "").trim();
    const currentPin = String(request.data?.currentPin || "").trim();

    const db = getFirestore();
    const secretRef = db.collection("system_secrets").doc(SECRET_DOC_ID);
    const existingSnap = await secretRef.get();
    const existing = existingSnap.exists ? existingSnap.data() || {} : null;

    if (existing?.hash && existing?.salt) {
      if (!currentPin) {
        throw new HttpsError(
          "invalid-argument",
          "Current passcode is required to change it."
        );
      }
      await requireValidPin(db, caller.erpUserId, currentPin);
    }

    const { salt, hash } = hashPin(newPin);
    const nowIso = new Date().toISOString();

    await secretRef.set(
      {
        salt,
        hash,
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserName,
        updatedById: actor.effectiveUserId,
      },
      { merge: true }
    );

    return { ok: true, updatedAt: nowIso };
  }
);

export const hrBankPrepUnlock = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const pin = String(request.data?.pin || "").trim();
    const rawMonthKey = String(request.data?.monthKey || "").trim();
    const monthKey = MONTH_KEY_PATTERN.test(rawMonthKey) ? rawMonthKey : "";

    const db = getFirestore();
    const valid = await verifyCallerPinWithRateLimit(db, caller.erpUserId, pin);
    if (!valid) {
      return { valid: false };
    }

    const configSnap = await db.collection("system_private_config").doc(CONFIG_DOC_ID).get();
    const config = configSnap.exists ? configSnap.data() || {} : null;

    let session = null;
    if (monthKey) {
      const sessSnap = await db
        .collection("system_private_config")
        .doc(`${SESSION_DOC_PREFIX}${monthKey}`)
        .get();
      session = sessSnap.exists ? sessSnap.data() || null : null;
    }

    return { valid: true, config, session };
  }
);

export const hrBankPrepLoadSession = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const monthKey = assertValidMonthKey(request.data?.monthKey);
    const db = getFirestore();
    await requireValidPin(db, caller.erpUserId, request.data?.pin);

    const sessSnap = await db
      .collection("system_private_config")
      .doc(`${SESSION_DOC_PREFIX}${monthKey}`)
      .get();
    return { session: sessSnap.exists ? sessSnap.data() || null : null };
  }
);

export const hrBankPrepSaveConfig = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const actor = resolveActorIdentity(caller, request.data?.currentUser);
    const db = getFirestore();
    await requireValidPin(db, caller.erpUserId, request.data?.pin);

    const sanitized = sanitizeConfigInput(request.data?.config || {});
    const nowIso = new Date().toISOString();
    const configRef = db.collection("system_private_config").doc(CONFIG_DOC_ID);

    let mergedConfig = null;
    await db.runTransaction(async (tx) => {
      const existingSnap = await tx.get(configRef);
      const existing = existingSnap.exists ? existingSnap.data() || {} : {};
      const savedMonths = Array.isArray(existing.savedMonths)
        ? existing.savedMonths.filter((m) => MONTH_KEY_PATTERN.test(String(m || "")))
        : [];
      mergedConfig = {
        templates: sanitized.templates,
        savedMonths: Array.from(new Set(savedMonths)).sort(),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserName,
      };
      tx.set(configRef, mergedConfig, { merge: false });
    });

    return { ok: true, config: mergedConfig };
  }
);

export const hrBankPrepSaveSession = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const actor = resolveActorIdentity(caller, request.data?.currentUser);
    const monthKey = assertValidMonthKey(request.data?.monthKey);
    const db = getFirestore();
    await requireValidPin(db, caller.erpUserId, request.data?.pin);

    const rawSession = request.data?.session && typeof request.data.session === "object"
      ? request.data.session
      : {};
    const nowIso = new Date().toISOString();

    const sessionData = {
      monthKey,
      templateId: String(rawSession.templateId || "").trim().slice(0, 120),
      declaredOverrides: sanitizeAmountMap(rawSession.declaredOverrides),
      exceptionalAmounts: sanitizeAmountMap(rawSession.exceptionalAmounts),
      note: String(rawSession.note || "").trim().slice(0, 500),
      savedAt: nowIso,
      savedBy: actor.effectiveUserName,
    };

    const sessRef = db
      .collection("system_private_config")
      .doc(`${SESSION_DOC_PREFIX}${monthKey}`);
    const configRef = db.collection("system_private_config").doc(CONFIG_DOC_ID);

    let savedMonths = [];
    await db.runTransaction(async (tx) => {
      const cfgSnap = await tx.get(configRef);
      const existing = cfgSnap.exists ? cfgSnap.data() || {} : {};
      const prevMonths = Array.isArray(existing.savedMonths)
        ? existing.savedMonths.filter((m) => MONTH_KEY_PATTERN.test(String(m || "")))
        : [];
      savedMonths = Array.from(new Set([...prevMonths, monthKey])).sort();

      tx.set(sessRef, sessionData, { merge: false });
      tx.set(
        configRef,
        {
          savedMonths: FieldValue.arrayUnion(monthKey),
          updatedAt: nowIso,
        },
        { merge: true }
      );
    });

    return { ok: true, session: sessionData, savedMonths };
  }
);

export const hrBankPrepDeleteSession = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertGeneralAdminCaller(request);
    const monthKey = assertValidMonthKey(request.data?.monthKey);
    const db = getFirestore();
    await requireValidPin(db, caller.erpUserId, request.data?.pin);

    const sessRef = db
      .collection("system_private_config")
      .doc(`${SESSION_DOC_PREFIX}${monthKey}`);
    const configRef = db.collection("system_private_config").doc(CONFIG_DOC_ID);

    let savedMonths = [];
    await db.runTransaction(async (tx) => {
      const cfgSnap = await tx.get(configRef);
      const existing = cfgSnap.exists ? cfgSnap.data() || {} : {};
      const prevMonths = Array.isArray(existing.savedMonths)
        ? existing.savedMonths.filter((m) => MONTH_KEY_PATTERN.test(String(m || "")))
        : [];
      savedMonths = prevMonths.filter((m) => m !== monthKey).sort();

      tx.delete(sessRef);
      if (cfgSnap.exists) {
        tx.set(
          configRef,
          {
            savedMonths,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }
    });

    return { ok: true, savedMonths };
  }
);
