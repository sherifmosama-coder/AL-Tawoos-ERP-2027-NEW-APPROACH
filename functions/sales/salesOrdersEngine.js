/**
 * Server-Side Atomic Sales Orders, Order Splits, Retail Settlement & Truck Dispatches Engine (Phase 1D)
 * - Moves all direct client writes to `sales_orders` and `truck_dispatches` into
 *   authenticated `me-central1` Cloud Functions with atomic transactions/batches and `audit_logs`.
 * - Fixes latent permission issue where `OrderSplitModal` tried to hard-delete child `sales_orders`
 *   despite `allow delete: if false;` in `firestore.rules`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

function sanitizePayloadTimestamps(obj, nowIso) {
  if (!obj || typeof obj !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      typeof v._methodName === "string"
    ) {
      out[k] = nowIso;
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Pure validation helper for atomic order/dispatch batches (exported for unit tests).
 */
export function validateOrderBatchOps(ops = {}) {
  const orderDeletes = Array.isArray(ops.orderDeletes) ? ops.orderDeletes : [];
  const orderSets = Array.isArray(ops.orderSets) ? ops.orderSets : [];
  const orderUpdates = Array.isArray(ops.orderUpdates) ? ops.orderUpdates : [];
  const dispatchSets = Array.isArray(ops.dispatchSets) ? ops.dispatchSets : [];
  const dispatchUpdates = Array.isArray(ops.dispatchUpdates) ? ops.dispatchUpdates : [];

  const totalOps =
    orderDeletes.length +
    orderSets.length +
    orderUpdates.length +
    dispatchSets.length +
    dispatchUpdates.length;

  if (totalOps === 0) {
    throw new HttpsError("invalid-argument", "At least one batch operation is required.");
  }
  if (totalOps > 400) {
    throw new HttpsError("invalid-argument", `Batch exceeds safe limit of 400 ops (got ${totalOps}).`);
  }

  for (const id of orderDeletes) {
    if (!String(id || "").trim()) {
      throw new HttpsError("invalid-argument", "orderDeletes contains an empty ID.");
    }
  }
  for (const item of [...orderSets, ...orderUpdates, ...dispatchSets, ...dispatchUpdates]) {
    if (!item || !String(item.id || "").trim()) {
      throw new HttpsError("invalid-argument", "Every batch op item must include a non-empty id.");
    }
  }

  return {
    orderDeletes,
    orderSets,
    orderUpdates,
    dispatchSets,
    dispatchUpdates,
    opCount: totalOps,
  };
}

/**
 * Atomic create or update of a single `sales_orders/{orderId}` document.
 */
export const salesUpsertOrder = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const orderId = String(data.orderId || "").trim();
    const isNew = Boolean(data.isNew);
    if (!orderId || !data.payload || typeof data.payload !== "object") {
      throw new HttpsError("invalid-argument", "orderId and payload object are required.");
    }

    const nowIso = new Date().toISOString();
    const cleanPayload = sanitizePayloadTimestamps(data.payload, nowIso);
    const actionLabel = String(
      data.actionLabel || (isNew ? "sales_order_created" : "sales_order_updated")
    ).trim();

    await db.runTransaction(async (tx) => {
      const ref = db.collection("sales_orders").doc(orderId);
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || null : null;

      const writeDoc = {
        ...cleanPayload,
        updatedAt: nowIso,
      };
      if (!snap.exists) {
        writeDoc.createdAt = cleanPayload.createdAt || nowIso;
      }

      tx.set(ref, writeDoc, { merge: data.merge !== false });

      writeAuditLogInTx(tx, db, {
        action: actionLabel,
        module: "sales",
        collectionName: "sales_orders",
        docId: orderId,
        actor,
        summary: `${actionLabel}: ${orderId}`,
        before: prev
          ? {
              confirmationStatus: prev.confirmationStatus,
              fulfillmentStatus: prev.fulfillmentStatus,
              isRevised: prev.isRevised,
            }
          : null,
        after: {
          confirmationStatus: cleanPayload.confirmationStatus ?? prev?.confirmationStatus,
          fulfillmentStatus: cleanPayload.fulfillmentStatus ?? prev?.fulfillmentStatus,
          isRevised: cleanPayload.isRevised ?? prev?.isRevised,
        },
      });
    });

    return { success: true, orderId };
  }
);

/**
 * Atomic batch mutation for Order Splits, Loading Plan stop sequencing / advancement,
 * and Price List order propagation across `sales_orders` and `truck_dispatches`.
 */
export const salesApplyOrderBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const validated = validateOrderBatchOps(data);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const batch = db.batch();

    for (const id of validated.orderDeletes) {
      batch.delete(db.collection("sales_orders").doc(String(id).trim()));
    }
    for (const item of validated.orderSets) {
      const clean = sanitizePayloadTimestamps(item.data || {}, nowIso);
      if (item.isNew && !clean.createdAt) clean.createdAt = nowIso;
      clean.updatedAt = nowIso;
      batch.set(
        db.collection("sales_orders").doc(String(item.id).trim()),
        clean,
        { merge: item.merge !== false }
      );
    }
    for (const item of validated.orderUpdates) {
      const clean = sanitizePayloadTimestamps(item.patch || {}, nowIso);
      clean.updatedAt = nowIso;
      batch.set(
        db.collection("sales_orders").doc(String(item.id).trim()),
        clean,
        { merge: true }
      );
    }
    for (const item of validated.dispatchSets) {
      const clean = sanitizePayloadTimestamps(item.data || {}, nowIso);
      if (item.isNew && !clean.createdAt) clean.createdAt = nowIso;
      clean.updatedAt = nowIso;
      batch.set(
        db.collection("truck_dispatches").doc(String(item.id).trim()),
        clean,
        { merge: item.merge !== false }
      );
    }
    for (const item of validated.dispatchUpdates) {
      const clean = sanitizePayloadTimestamps(item.patch || {}, nowIso);
      clean.updatedAt = nowIso;
      batch.set(
        db.collection("truck_dispatches").doc(String(item.id).trim()),
        clean,
        { merge: true }
      );
    }

    const auditRef = db.collection("audit_logs").doc();
    batch.set(auditRef, {
      id: auditRef.id,
      action: String(data.actionLabel || "sales_order_batch"),
      module: "sales",
      collection: "sales_orders",
      docId: String(data.primaryDocId || validated.orderUpdates[0]?.id || validated.orderSets[0]?.id || "batch"),
      summary: `${data.actionLabel || "sales_order_batch"} (${validated.opCount} ops)`,
      actorUid: actor.authUid,
      actorErpUserId: actor.realErpUserId,
      actorEmail: actor.authEmail,
      effectiveUserId: actor.effectiveUserId,
      effectiveUserName: actor.effectiveUserName,
      actedAsPersona: actor.actedAsPersona || null,
      before: null,
      after: {
        orderDeletes: validated.orderDeletes.length,
        orderSets: validated.orderSets.length,
        orderUpdates: validated.orderUpdates.length,
        dispatchSets: validated.dispatchSets.length,
        dispatchUpdates: validated.dispatchUpdates.length,
      },
      timestamp: nowIso,
    });

    await batch.commit();
    return { success: true, opCount: validated.opCount };
  }
);

/**
 * Atomic retail order settlement updating `sales_orders/{orderId}` and (for immediate
 * deliveries) upserting `truck_dispatches/{linkedTripId}` inside the same transaction.
 */
export const salesSettleRetailOrder = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const orderId = String(data.orderId || "").trim();
    if (!orderId || !data.orderPatch || typeof data.orderPatch !== "object") {
      throw new HttpsError("invalid-argument", "orderId and orderPatch are required.");
    }

    const linkedTripId = String(data.linkedTripId || "").trim();
    const nowIso = new Date().toISOString();
    const cleanOrderPatch = sanitizePayloadTimestamps(data.orderPatch, nowIso);
    const cleanTripPayload =
      linkedTripId && data.tripPayload
        ? sanitizePayloadTimestamps(data.tripPayload, nowIso)
        : null;

    await db.runTransaction(async (tx) => {
      const orderRef = db.collection("sales_orders").doc(orderId);
      const tdRef = linkedTripId ? db.collection("truck_dispatches").doc(linkedTripId) : null;

      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw new HttpsError("not-found", `Sales order ${orderId} not found.`);
      }
      const tdSnap = tdRef ? await tx.get(tdRef) : null;
      const prevOrder = orderSnap.data() || {};

      tx.update(orderRef, {
        ...cleanOrderPatch,
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserName,
      });

      if (tdRef && cleanTripPayload) {
        const tdWrite = {
          ...cleanTripPayload,
          id: linkedTripId,
          updatedAt: nowIso,
        };
        if (!tdSnap || !tdSnap.exists) {
          tdWrite.createdAt = cleanTripPayload.createdAt || nowIso;
        }
        tx.set(tdRef, tdWrite, { merge: true });
      }

      writeAuditLogInTx(tx, db, {
        action: `retail_order_settled_${data.mode || "immediate"}`,
        module: "sales",
        collectionName: "sales_orders",
        docId: orderId,
        actor,
        summary: `Retail settlement (${data.mode || "immediate"}) for ${orderId}`,
        before: { fulfillmentStatus: prevOrder.fulfillmentStatus },
        after: {
          fulfillmentStatus: cleanOrderPatch.fulfillmentStatus || prevOrder.fulfillmentStatus,
          linkedTripId: linkedTripId || null,
        },
      });
    });

    return { success: true, orderId, linkedTripId: linkedTripId || null };
  }
);

/**
 * Atomic truck dispatch update (dispatch-out, return-receiving, return-settlement tasks)
 * paired with optional `sales_orders` patches in a single transaction.
 */
export const salesMutateTruckDispatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const dispatchId = String(data.dispatchId || "").trim();
    if (!dispatchId || !data.dispatchPatch || typeof data.dispatchPatch !== "object") {
      throw new HttpsError("invalid-argument", "dispatchId and dispatchPatch are required.");
    }

    const orderUpdates = Array.isArray(data.orderUpdates) ? data.orderUpdates : [];
    const nowIso = new Date().toISOString();
    const cleanDispatch = sanitizePayloadTimestamps(data.dispatchPatch, nowIso);
    const actionLabel = String(data.actionLabel || "truck_dispatch_mutated").trim();

    await db.runTransaction(async (tx) => {
      const dispRef = db.collection("truck_dispatches").doc(dispatchId);
      const dispSnap = await tx.get(dispRef);
      const prev = dispSnap.exists ? dispSnap.data() || null : null;

      const dispWrite = {
        ...cleanDispatch,
        updatedAt: nowIso,
      };
      if (!dispSnap.exists) {
        dispWrite.createdAt = cleanDispatch.createdAt || nowIso;
      }

      tx.set(dispRef, dispWrite, { merge: data.merge !== false });

      for (const u of orderUpdates) {
        const oid = String(u?.orderId || u?.id || "").trim();
        if (!oid || !u?.patch) continue;
        const cleanPatch = sanitizePayloadTimestamps(u.patch, nowIso);
        cleanPatch.updatedAt = nowIso;
        tx.set(db.collection("sales_orders").doc(oid), cleanPatch, { merge: true });
      }

      writeAuditLogInTx(tx, db, {
        action: actionLabel,
        module: "sales",
        collectionName: "truck_dispatches",
        docId: dispatchId,
        actor,
        summary: `${actionLabel}: ${dispatchId} (${orderUpdates.length} orders)`,
        before: prev ? { dispatchStatus: prev.dispatchStatus } : null,
        after: {
          dispatchStatus: cleanDispatch.dispatchStatus ?? prev?.dispatchStatus,
          updatedOrders: orderUpdates.length,
        },
      });
    });

    return { success: true, dispatchId, updatedOrders: orderUpdates.length };
  }
);
