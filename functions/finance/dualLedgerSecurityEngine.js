/**
 * Server-Side Dual-Ledger Security Engine (`me-central1`)
 * ------------------------------------------------------
 * Replaces client-readable plaintext `system_config/ledger_security` & hardcoded PIN
 * with a server-only salted scrypt hash in `system_secrets/ledger_security` and
 * per-user verification rate limiting in `_system_rate_limits/`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  ALLOWED_CORS_ORIGINS,
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

const PIN_PATTERN = /^\d{4,8}$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

export function hashLedgerPin(pin) {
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

export function verifyLedgerPinHash(enteredPin, storedRecord = {}) {
  const cleanPin = String(enteredPin || "").trim();
  const salt = String(storedRecord?.salt || "");
  const storedHashHex = String(storedRecord?.hash || "");
  if (!cleanPin || !salt || !storedHashHex) return false;

  const expectedBuf = Buffer.from(storedHashHex, "hex");
  const actualBuf = scryptSync(cleanPin, salt, 64);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export const financeVerifyMasterLedgerPin = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const enteredPin = String(request.data?.pin || "").trim();
    if (!PIN_PATTERN.test(enteredPin)) {
      throw new HttpsError(
        "invalid-argument",
        "Passcode must be 4 to 8 numeric digits."
      );
    }

    const db = getFirestore();
    const rateRef = db
      .collection("_system_rate_limits")
      .doc(`ledger_pin_${caller.erpUserId}`);
    const secretRef = db.collection("system_secrets").doc("ledger_security");
    const legacyRef = db.collection("system_config").doc("ledger_security");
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

    let secretSnap = await secretRef.get();
    let storedRecord = secretSnap.exists ? secretSnap.data() || {} : null;

    // One-time server migration from legacy plaintext `system_config/ledger_security`
    if (!storedRecord?.hash || !storedRecord?.salt) {
      const legacySnap = await legacyRef.get();
      const legacyPin = legacySnap.exists
        ? String(legacySnap.data()?.passcode || "").trim()
        : "";
      if (PIN_PATTERN.test(legacyPin)) {
        const { salt, hash } = hashLedgerPin(legacyPin);
        storedRecord = {
          salt,
          hash,
          migratedFromLegacy: true,
          updatedAt: nowIso,
          updatedBy: "system_migration",
        };
        await secretRef.set(storedRecord, { merge: true });
        await legacyRef.set(
          {
            passcode: FieldValue.delete(),
            migratedToSecretsAt: nowIso,
          },
          { merge: true }
        );
      }
    }

    if (!storedRecord?.hash || !storedRecord?.salt) {
      throw new HttpsError(
        "failed-precondition",
        "Master Ledger passcode is not configured — ask General Admin to set one."
      );
    }

    const valid = verifyLedgerPinHash(enteredPin, storedRecord);
    if (valid) {
      await rateRef.delete().catch(() => {});
      return { valid: true };
    }

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const prev = snap.exists ? snap.data() || {} : {};
      const withinWindow =
        Number(prev.windowStartMs || 0) > 0 &&
        nowMs - Number(prev.windowStartMs || 0) < LOCKOUT_WINDOW_MS;
      tx.set(rateRef, {
        type: "ledger_pin",
        erpUserId: caller.erpUserId,
        windowStartMs: withinWindow ? Number(prev.windowStartMs) : nowMs,
        failures: withinWindow ? Number(prev.failures || 0) + 1 : 1,
        updatedAt: nowIso,
      });
    });

    return { valid: false };
  }
);

export const financeSetMasterLedgerPin = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can update the Master Ledger passcode."
      );
    }

    const actor = resolveActorIdentity(caller, request.data?.currentUser);
    const newPin = String(request.data?.newPin || "").trim();
    const { salt, hash } = hashLedgerPin(newPin);

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const secretRef = db.collection("system_secrets").doc("ledger_security");
    const legacyRef = db.collection("system_config").doc("ledger_security");

    await db.runTransaction(async (tx) => {
      const legacySnap = await tx.get(legacyRef);
      tx.set(
        secretRef,
        {
          salt,
          hash,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserName,
          updatedById: actor.effectiveUserId,
        },
        { merge: true }
      );
      if (legacySnap.exists) {
        tx.delete(legacyRef);
      }
      writeAuditLogInTx(tx, db, {
        action: "update_master_ledger_pin",
        module: "finance",
        collectionName: "system_secrets",
        docId: "ledger_security",
        actor,
        summary: "Rotated Dual-Ledger Master Passcode (server-side salted hash)",
      });
    });

    return { ok: true, updatedAt: nowIso };
  }
);
