/**
 * Server-Side Atomic Pricing & Client Contracts Engine (Phase 2D)
 * Collections protected:
 *  - price_lists
 *  - client_contracts
 *  - pricing_strategies
 *
 * All writes run inside Firestore transactions with RBAC checks and immutable `audit_logs`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

function sanitizeValue(val, nowIso) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map((item) => sanitizeValue(item, nowIso));
  if (typeof val === "object") {
    if (typeof val._methodName === "string") return nowIso;
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = sanitizeValue(v, nowIso);
    }
    return out;
  }
  return val;
}

export function validatePricingOps(ops, { maxOps = 100 } = {}) {
  if (!Array.isArray(ops) || ops.length === 0) {
    return { valid: false, error: "ops must be a non-empty array." };
  }
  if (ops.length > maxOps) {
    return { valid: false, error: `Batch exceeds maximum of ${maxOps} operations.` };
  }
  const allowedTypes = new Set(["set", "update", "delete"]);
  for (const op of ops) {
    if (!op || !allowedTypes.has(op.type)) {
      return { valid: false, error: `Invalid operation type: ${op?.type}` };
    }
    const docId = String(op.id || "").trim();
    if (!docId || docId.includes("/")) {
      return { valid: false, error: `Invalid document ID: ${docId}` };
    }
    if ((op.type === "set" || op.type === "update") && (!op.data || typeof op.data !== "object")) {
      return { valid: false, error: `Operation ${op.type} on ${docId} requires object data.` };
    }
  }
  return { valid: true };
}

/**
 * Atomic batch mutation for `price_lists`.
 */
export const salesApplyPriceListBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const ops = Array.isArray(data.ops) ? data.ops : [];
    const actionLabel = String(data.actionLabel || "price_list_batch").trim();

    const check = validatePricingOps(ops);
    if (!check.valid) {
      throw new HttpsError("invalid-argument", check.error);
    }

    const hasDelete = ops.some((o) => o.type === "delete");
    if (hasDelete && !caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can delete price lists.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const docRefs = ops.map((op) => db.collection("price_lists").doc(String(op.id).trim()));
      const [permsSnap, ...docSnaps] = await Promise.all([
        tx.get(permsRef),
        ...docRefs.map((ref) => tx.get(ref)),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canWrite =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "price_lists", [
          "canCreate",
          "canEdit",
          "canApprove",
          "canActivate",
        ]) ||
        hasServerModuleAction(permsData, caller, "sales_orders", ["canEdit"]);
      if (!canWrite) {
        throw new HttpsError(
          "permission-denied",
          "Missing price_lists write permission."
        );
      }

      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        const ref = docRefs[i];
        const snap = docSnaps[i];
        const docId = String(op.id).trim();
        const prev = snap.exists ? snap.data() || null : null;

        if (op.type === "delete") {
          if (snap.exists) tx.delete(ref);
          writeAuditLogInTx(tx, db, {
            action: "price_list_deleted",
            module: "sales",
            collectionName: "price_lists",
            docId,
            actor,
            summary: `Deleted price list ${docId}`,
            before: prev ? { status: prev.status, startDate: prev.startDate } : null,
            after: null,
          });
          continue;
        }

        const cleanData = sanitizeValue(op.data, nowIso);
        if (op.type === "update" && snap.exists) {
          tx.update(ref, { ...cleanData, updatedAt: nowIso });
        } else {
          const payload = { ...cleanData, id: docId, updatedAt: nowIso };
          if (!snap.exists && !payload.createdAt) payload.createdAt = nowIso;
          tx.set(ref, payload, { merge: op.merge !== false });
        }

        writeAuditLogInTx(tx, db, {
          action: actionLabel,
          module: "sales",
          collectionName: "price_lists",
          docId,
          actor,
          summary: `${snap.exists ? "Updated" : "Created"} price list ${docId} (${actionLabel})`,
          before: prev ? { status: prev.status, endDate: prev.endDate } : null,
          after: {
            status: cleanData.status ?? prev?.status ?? null,
            endDate: cleanData.endDate ?? prev?.endDate ?? null,
          },
        });
      }
    });

    return { success: true, count: ops.length };
  }
);

/**
 * Atomic batch mutation for `client_contracts` (contracts, discount schedules,
 * deduction vouchers, and cash voucher deduction settlements).
 */
export const salesApplyClientContractBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const ops = Array.isArray(data.ops) ? data.ops : [];
    const actionLabel = String(data.actionLabel || "client_contract_batch").trim();

    const check = validatePricingOps(ops);
    if (!check.valid) {
      throw new HttpsError("invalid-argument", check.error);
    }

    const hasDelete = ops.some((o) => o.type === "delete");
    if (hasDelete && !caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can delete client contracts.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const docRefs = ops.map((op) => db.collection("client_contracts").doc(String(op.id).trim()));
      const [permsSnap, ...docSnaps] = await Promise.all([
        tx.get(permsRef),
        ...docRefs.map((ref) => tx.get(ref)),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const isDeductionSettlement = actionLabel === "deduction_settlement_from_cash_voucher";
      const canWrite =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "client_contracts", [
          "canCreate",
          "canEdit",
          "canApprove",
          "canRenew",
        ]) ||
        (isDeductionSettlement &&
          hasServerModuleAction(permsData, caller, "cash_safes", [
            "canCreate",
            "canEdit",
            "canPost",
            "canCollect",
          ]));
      if (!canWrite) {
        throw new HttpsError(
          "permission-denied",
          "Missing client_contracts write permission."
        );
      }

      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        const ref = docRefs[i];
        const snap = docSnaps[i];
        const docId = String(op.id).trim();
        const prev = snap.exists ? snap.data() || null : null;

        if (op.type === "delete") {
          if (snap.exists) tx.delete(ref);
          writeAuditLogInTx(tx, db, {
            action: "client_contract_deleted",
            module: "sales",
            collectionName: "client_contracts",
            docId,
            actor,
            summary: `Deleted client contract record ${docId}`,
            before: prev ? { recordType: prev.recordType, status: prev.status } : null,
            after: null,
          });
          continue;
        }

        const cleanData = sanitizeValue(op.data, nowIso);
        if (op.type === "update" && snap.exists) {
          tx.update(ref, { ...cleanData, updatedAt: nowIso });
        } else {
          const payload = { ...cleanData, id: docId, updatedAt: nowIso };
          if (!snap.exists && !payload.createdAt) payload.createdAt = nowIso;
          tx.set(ref, payload, { merge: op.merge !== false });
        }

        writeAuditLogInTx(tx, db, {
          action: actionLabel,
          module: "sales",
          collectionName: "client_contracts",
          docId,
          actor,
          summary: `${snap.exists ? "Updated" : "Created"} client_contracts/${docId} (${actionLabel})`,
          before: prev ? { recordType: prev.recordType, status: prev.status } : null,
          after: {
            recordType: cleanData.recordType ?? prev?.recordType ?? null,
            status: cleanData.status ?? prev?.status ?? null,
          },
        });
      }
    });

    return { success: true, count: ops.length };
  }
);

/**
 * Upsert, seed defaults, or delete (General Admin) `pricing_strategies`.
 */
export const salesMutatePricingStrategy = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const action = String(data.action || "upsert").trim();
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    if (action === "delete" && !caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can delete pricing strategies.");
    }

    await db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canWrite =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "price_lists", ["canCreate", "canEdit"]);
      if (!canWrite) {
        throw new HttpsError("permission-denied", "Missing price_lists write permission.");
      }

      if (action === "seed") {
        const list = Array.isArray(data.strategies) ? data.strategies : [];
        if (list.length === 0 || list.length > 30) {
          throw new HttpsError("invalid-argument", "strategies must contain 1..30 records.");
        }
        const existingSnap = await tx.get(db.collection("pricing_strategies"));
        if (!existingSnap.empty) return;
        for (const s of list) {
          const sid = String(s?.id || "").trim();
          if (!sid) continue;
          const clean = sanitizeValue(s, nowIso);
          tx.set(db.collection("pricing_strategies").doc(sid), {
            ...clean,
            id: sid,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
        writeAuditLogInTx(tx, db, {
          action: "pricing_strategies_seeded",
          module: "sales",
          collectionName: "pricing_strategies",
          docId: "seed",
          actor,
          summary: `Seeded ${list.length} default pricing strategies`,
          before: null,
          after: { count: list.length },
        });
        return;
      }

      const strategyId = String(data.strategyId || "").trim();
      if (!strategyId || strategyId.includes("/")) {
        throw new HttpsError("invalid-argument", "Valid strategyId is required.");
      }
      const ref = db.collection("pricing_strategies").doc(strategyId);
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || null : null;

      if (action === "delete") {
        if (snap.exists) tx.delete(ref);
        writeAuditLogInTx(tx, db, {
          action: "pricing_strategy_deleted",
          module: "sales",
          collectionName: "pricing_strategies",
          docId: strategyId,
          actor,
          summary: `Deleted pricing strategy ${strategyId}`,
          before: prev ? { nameAr: prev.nameAr } : null,
          after: null,
        });
        return;
      }

      const cleanPayload = sanitizeValue(data.payload || {}, nowIso);
      const writeData = {
        ...cleanPayload,
        id: strategyId,
        updatedAt: nowIso,
      };
      if (!snap.exists && !writeData.createdAt) {
        writeData.createdAt = nowIso;
      }
      tx.set(ref, writeData, { merge: true });
      writeAuditLogInTx(tx, db, {
        action: snap.exists ? "pricing_strategy_updated" : "pricing_strategy_created",
        module: "sales",
        collectionName: "pricing_strategies",
        docId: strategyId,
        actor,
        summary: `${snap.exists ? "Updated" : "Created"} pricing strategy ${strategyId}`,
        before: prev ? { nameAr: prev.nameAr } : null,
        after: { nameAr: writeData.nameAr || null },
      });
    });

    return { success: true, action };
  }
);
