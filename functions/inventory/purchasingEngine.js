/**
 * Server-Side Atomic Purchasing Orders Engine (Phase 2B)
 * - Moves direct client writes to `purchase_orders` into authenticated `me-central1`
 *   Cloud Functions with immutable `audit_logs`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

const VALID_PO_MODES = new Set(["upsert", "cancel", "print"]);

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

export const purchasingUpsertOrder = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const poId = String(data.poId || "").trim();
    const mode = String(data.mode || "upsert").trim();
    if (!poId) {
      throw new HttpsError("invalid-argument", "poId is required.");
    }
    if (!VALID_PO_MODES.has(mode)) {
      throw new HttpsError("invalid-argument", `Unsupported PO mode: ${mode}`);
    }

    const nowIso = new Date().toISOString();
    const poRef = db.collection("purchase_orders").doc(poId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(poRef);
      const prev = snap.exists ? snap.data() || null : null;

      if (mode === "upsert") {
        if (!data.payload || typeof data.payload !== "object") {
          throw new HttpsError("invalid-argument", "payload object is required for upsert.");
        }
        const clean = sanitizeValue(data.payload, nowIso);
        const writeDoc = {
          ...clean,
          id: poId,
          updatedAt: nowIso,
        };
        if (!snap.exists) {
          writeDoc.createdAt = clean.createdAt || nowIso;
        }
        tx.set(poRef, writeDoc, { merge: true });
        writeAuditLogInTx(tx, db, {
          action: snap.exists ? "po_updated" : "po_created",
          module: "purchasing",
          collectionName: "purchase_orders",
          docId: poId,
          actor,
          summary: `${snap.exists ? "Updated" : "Created"} PO ${poId} (status=${clean.status || prev?.status || ""})`,
          before: prev ? { status: prev.status } : null,
          after: { status: clean.status || prev?.status },
        });
      } else if (mode === "cancel") {
        if (!snap.exists) {
          throw new HttpsError("not-found", `PO ${poId} not found.`);
        }
        const reason = String(data.reason || "").trim();
        tx.set(
          poRef,
          {
            status: "cancelled",
            cancellationReason: reason,
            cancelledBy: actor.effectiveUserName,
            cancelledById: actor.effectiveUserId,
            cancelledAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          action: "po_cancelled",
          module: "purchasing",
          collectionName: "purchase_orders",
          docId: poId,
          actor,
          summary: `Cancelled PO ${poId}${reason ? `: ${reason}` : ""}`,
          before: { status: prev?.status },
          after: { status: "cancelled", cancellationReason: reason },
        });
      } else if (mode === "print") {
        if (!snap.exists) {
          throw new HttpsError("not-found", `PO ${poId} not found.`);
        }
        const nextCount = (Number(prev?.printCount) || 0) + 1;
        tx.set(
          poRef,
          {
            lastPrintedAt: data.printTimestamp || nowIso,
            lastPrintedBy: actor.effectiveUserName,
            printCount: nextCount,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          action: "po_printed",
          module: "purchasing",
          collectionName: "purchase_orders",
          docId: poId,
          actor,
          summary: `Printed PO ${poId} (count=${nextCount})`,
          before: { printCount: Number(prev?.printCount) || 0 },
          after: { printCount: nextCount },
        });
      }
    });

    return { success: true, poId, mode };
  }
);
