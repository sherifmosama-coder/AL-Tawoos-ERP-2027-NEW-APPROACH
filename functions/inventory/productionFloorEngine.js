/**
 * Server-Side Atomic Production Floor Operations Engine (Phase 1B-2)
 * - Moves all direct client writes in `WorkOrdersMaster.jsx`, `FinishedGoodsInward.jsx`,
 *   and `PalletThermalPrintModal.jsx` into a single allowlisted, audited `me-central1` Cloud Function.
 * - Hard-deletes are strictly restricted to scratch/floor collections only.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
} from "../shared/serverAuthAndAudit.js";

export const ALLOWED_FLOOR_COLLECTIONS = new Set([
  "work_orders",
  "production_work_orders",
  "staged_floor_pallets",
  "staged_floor_materials",
  "production_transformations",
  "stock_transfers",
  "floor_liquid_vessels",
  "faulty_fg_returns",
  "production_breaks",
  "production_shifts",
]);

export const DELETABLE_FLOOR_COLLECTIONS = new Set([
  "staged_floor_pallets",
  "staged_floor_materials",
  "production_transformations",
  "production_shifts",
  "production_breaks",
]);

const ALLOWED_OP_TYPES = new Set(["set", "update", "add", "delete"]);

function sanitizeValue(val, nowIso) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map((item) => sanitizeValue(item, nowIso));
  if (typeof val === "object") {
    if (typeof val._methodName === "string") {
      return nowIso;
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = sanitizeValue(v, nowIso);
      }
    }
    return out;
  }
  return val;
}

/**
 * Pure validation helper for atomic production floor ops (exported for unit tests).
 */
export function validateFloorOps(ops) {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new HttpsError("invalid-argument", "ops must be a non-empty array.");
  }
  if (ops.length > 400) {
    throw new HttpsError(
      "invalid-argument",
      `Batch exceeds safe limit of 400 ops (got ${ops.length}).`
    );
  }
  for (let i = 0; i < ops.length; i++) {
    const item = ops[i];
    if (!item || typeof item !== "object") {
      throw new HttpsError("invalid-argument", `ops[${i}] must be an object.`);
    }
    const opType = String(item.op || "").trim();
    const col = String(item.col || "").trim();
    const id = String(item.id || "").trim();

    if (!ALLOWED_OP_TYPES.has(opType)) {
      throw new HttpsError("invalid-argument", `ops[${i}] has invalid op: ${opType}`);
    }
    if (!ALLOWED_FLOOR_COLLECTIONS.has(col)) {
      throw new HttpsError(
        "permission-denied",
        `ops[${i}] targets disallowed collection: ${col}`
      );
    }
    if (opType === "delete") {
      if (!DELETABLE_FLOOR_COLLECTIONS.has(col)) {
        throw new HttpsError(
          "permission-denied",
          `Hard-delete is forbidden on collection: ${col}`
        );
      }
      if (!id) {
        throw new HttpsError("invalid-argument", `ops[${i}] delete requires non-empty id.`);
      }
    } else if (opType === "set" || opType === "update") {
      if (!id) {
        throw new HttpsError("invalid-argument", `ops[${i}] ${opType} requires non-empty id.`);
      }
      if (!item.data || typeof item.data !== "object" || Array.isArray(item.data)) {
        throw new HttpsError("invalid-argument", `ops[${i}] ${opType} requires a data object.`);
      }
    } else if (opType === "add") {
      if (!item.data || typeof item.data !== "object" || Array.isArray(item.data)) {
        throw new HttpsError("invalid-argument", `ops[${i}] add requires a data object.`);
      }
    }
  }
  return ops;
}

/**
 * Executes an atomic batch of allowlisted production floor Firestore mutations with `audit_logs`.
 */
export const productionExecuteFloorOps = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const ops = validateFloorOps(data.ops);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const batch = db.batch();
    const createdIds = [];

    for (const item of ops) {
      const colRef = db.collection(String(item.col).trim());
      if (item.op === "delete") {
        batch.delete(colRef.doc(String(item.id).trim()));
      } else if (item.op === "add") {
        const ref = colRef.doc();
        const clean = sanitizeValue(item.data, nowIso);
        if (!clean.id) clean.id = ref.id;
        clean.createdAt = clean.createdAt || nowIso;
        clean.updatedAt = nowIso;
        batch.set(ref, clean);
        createdIds.push(ref.id);
      } else if (item.op === "set") {
        const ref = colRef.doc(String(item.id).trim());
        const clean = sanitizeValue(item.data, nowIso);
        if (item.isNew && !clean.createdAt) clean.createdAt = nowIso;
        clean.updatedAt = nowIso;
        batch.set(ref, clean, { merge: item.merge !== false });
      } else if (item.op === "update") {
        const ref = colRef.doc(String(item.id).trim());
        const clean = sanitizeValue(item.data, nowIso);
        clean.updatedAt = nowIso;
        if (item.strictUpdate === true) {
          batch.update(ref, clean);
        } else {
          batch.set(ref, clean, { merge: true });
        }
      }
    }

    const auditRef = db.collection("audit_logs").doc();
    batch.set(auditRef, {
      id: auditRef.id,
      action: String(data.actionLabel || "production_floor_ops"),
      module: "production",
      collection: String(ops[0].col),
      docId: String(data.primaryDocId || ops[0].id || createdIds[0] || "batch"),
      summary: `${data.actionLabel || "production_floor_ops"} (${ops.length} ops)`,
      actorUid: actor.authUid,
      actorErpUserId: actor.realErpUserId,
      actorEmail: actor.authEmail,
      effectiveUserId: actor.effectiveUserId,
      effectiveUserName: actor.effectiveUserName,
      actedAsPersona: actor.actedAsPersona || null,
      before: null,
      after: {
        opCount: ops.length,
        collections: Array.from(new Set(ops.map((o) => o.col))),
      },
      timestamp: nowIso,
    });

    await batch.commit();
    return { success: true, opCount: ops.length, createdIds };
  }
);
