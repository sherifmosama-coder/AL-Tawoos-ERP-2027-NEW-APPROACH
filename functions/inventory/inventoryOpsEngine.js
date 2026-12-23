/**
 * Server-Side Atomic Inventory Operations Engine (Phase 1C)
 * - Moves direct client writes for `stock_ledger`, `goods_receipts` metadata,
 *   `stock_counts`, `stock_transfers` reversal, and `faulty_fg_returns` into
 *   authenticated `me-central1` Cloud Functions with immutable `audit_logs`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

const STOCK_COUNT_ACTIONS = new Set([
  "create",
  "mark_exported",
  "mark_printed",
  "import_lines",
  "update_lines",
  "update_attachments",
  "submit",
]);

const FAULTY_FG_ACTIONS = new Set([
  "create",
  "update",
  "confirm_floor_receipt",
  "mark_printed",
]);

/**
 * Pure validation helper for stock count session mutations (exported for unit tests).
 */
export function validateStockCountAction(action, payload = {}) {
  if (!STOCK_COUNT_ACTIONS.has(action)) {
    throw new HttpsError(
      "invalid-argument",
      `Unsupported stock count action: ${String(action)}`
    );
  }
  const sessionId = String(payload?.sessionId || "").trim();
  if (!sessionId) {
    throw new HttpsError("invalid-argument", "sessionId is required.");
  }
  if (action === "create" && (!payload?.session || typeof payload.session !== "object")) {
    throw new HttpsError("invalid-argument", "session payload is required for create.");
  }
  if (
    (action === "import_lines" || action === "update_lines") &&
    !Array.isArray(payload?.lines)
  ) {
    throw new HttpsError("invalid-argument", "lines array is required.");
  }
  if (action === "update_attachments" && !Array.isArray(payload?.attachments)) {
    throw new HttpsError("invalid-argument", "attachments array is required.");
  }
  return { action, sessionId };
}

/**
 * Strips any client-sent sentinel placeholders (like `{ _methodName: ... }`) safely.
 */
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
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Syncs Item Master opening balances directly to `stock_ledger` (idempotent `OB-<code>-<suffix>`)
 * and purges any matching legacy `OB-*` / `opening_balance` voucher from `goods_receipts`.
 */
export const inventorySyncItemOpeningStock = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const targetCode = String(data.targetCode || "").trim();
    const openingEntries = Array.isArray(data.openingEntries) ? data.openingEntries : [];
    if (!targetCode) {
      throw new HttpsError("invalid-argument", "targetCode is required.");
    }
    if (openingEntries.length === 0) {
      return { success: true, syncedCount: 0 };
    }

    const nowIso = new Date().toISOString();
    const batch = db.batch();
    let syncedCount = 0;

    for (const entry of openingEntries) {
      const ledgerDocId = String(entry?.ledgerDocId || "").trim();
      const legacyObDocId = String(entry?.legacyObDocId || "").trim();
      const openQty = Number(entry?.openQty || 0);

      if (legacyObDocId && legacyObDocId.startsWith("OB-")) {
        batch.delete(db.collection("goods_receipts").doc(legacyObDocId));
      }

      if (!ledgerDocId) continue;
      const ledgerRef = db.collection("stock_ledger").doc(ledgerDocId);

      if (openQty > 0 && entry?.payload && typeof entry.payload === "object") {
        const cleanPayload = sanitizePayloadTimestamps(entry.payload, nowIso);
        batch.set(
          ledgerRef,
          {
            ...cleanPayload,
            id: ledgerDocId,
            qty: openQty,
            receivedBy: cleanPayload.receivedBy || actor.effectiveUserName,
            timestamp: cleanPayload.timestamp || nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        syncedCount++;
      } else {
        batch.delete(ledgerRef);
        syncedCount++;
      }
    }

    await batch.commit();

    // Immutable audit trail
    const auditRef = db.collection("audit_logs").doc();
    await auditRef.set({
      id: auditRef.id,
      action: "item_opening_stock_synced",
      module: "inventory",
      collection: "stock_ledger",
      docId: targetCode,
      summary: `Synced ${syncedCount} opening stock ledger entries for ${targetCode}`,
      actorUid: actor.authUid,
      actorErpUserId: actor.realErpUserId,
      actorEmail: actor.authEmail,
      effectiveUserId: actor.effectiveUserId,
      effectiveUserName: actor.effectiveUserName,
      actedAsPersona: actor.actedAsPersona || null,
      before: null,
      after: { targetCode, syncedCount },
      timestamp: nowIso,
    });

    return { success: true, syncedCount };
  }
);

/**
 * Updates `goods_receipts` metadata (attachments + optional mirror to linked `journal_entries`,
 * or print counter log) inside a Firestore transaction.
 */
export const inventoryUpdateGrnMetadata = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const grnId = String(data.grnId || "").trim();
    const mode = String(data.mode || "").trim();
    if (!grnId) {
      throw new HttpsError("invalid-argument", "grnId is required.");
    }
    if (mode !== "attachments" && mode !== "print") {
      throw new HttpsError("invalid-argument", `Unsupported mode: ${mode}`);
    }

    const nowIso = new Date().toISOString();
    const grnRef = db.collection("goods_receipts").doc(grnId);
    const jeRef = db.collection("journal_entries").doc(`JE-${grnId}`);

    await db.runTransaction(async (tx) => {
      const grnSnap = await tx.get(grnRef);
      if (!grnSnap.exists) {
        throw new HttpsError("not-found", `GRN ${grnId} not found.`);
      }
      const prev = grnSnap.data() || {};
      const jeSnap = mode === "attachments" ? await tx.get(jeRef) : null;

      if (mode === "attachments") {
        const attachments = Array.isArray(data.attachments) ? data.attachments : [];
        const existingTrail = Array.isArray(prev.auditTrail) ? prev.auditTrail : [];
        const nextAuditTrail = data.auditEntry
          ? [...existingTrail, data.auditEntry]
          : existingTrail;
        tx.update(grnRef, {
          attachments,
          version: data.version || prev.version || "1.0",
          auditTrail: nextAuditTrail,
          updatedAt: nowIso,
        });
        if (jeSnap && jeSnap.exists) {
          tx.update(jeRef, {
            attachments,
            updatedAt: nowIso,
          });
        }
        writeAuditLogInTx(tx, db, {
          action: "grn_attachments_updated",
          module: "inventory",
          collectionName: "goods_receipts",
          docId: grnId,
          actor,
          summary: `Updated attachments on ${grnId} (${attachments.length} files)`,
          before: { attachmentsCount: Array.isArray(prev.attachments) ? prev.attachments.length : 0 },
          after: { attachmentsCount: attachments.length, version: data.version || prev.version },
        });
      } else {
        const nextPrintCount = (Number(prev.printCount) || 0) + 1;
        tx.update(grnRef, {
          lastPrintedAt: nowIso,
          lastPrintedBy: actor.effectiveUserName,
          lastPrintedVersion: data.version || prev.version || "1.0",
          printCount: nextPrintCount,
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "grn_printed",
          module: "inventory",
          collectionName: "goods_receipts",
          docId: grnId,
          actor,
          summary: `Printed ${grnId} (count=${nextPrintCount})`,
          before: { printCount: Number(prev.printCount) || 0 },
          after: { printCount: nextPrintCount },
        });
      }
    });

    return { success: true, grnId, mode };
  }
);

/**
 * Reverses a stock transfer atomically with audit trail.
 */
export const inventoryReverseStockTransfer = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const transferId = String(data.transferId || "").trim();
    const reason = String(data.reason || "").trim();
    if (!transferId) {
      throw new HttpsError("invalid-argument", "transferId is required.");
    }
    if (reason.length < 5) {
      throw new HttpsError(
        "invalid-argument",
        "A reversal reason of at least 5 characters is required."
      );
    }

    const nowIso = new Date().toISOString();
    const trnRef = db.collection("stock_transfers").doc(transferId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(trnRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Stock transfer ${transferId} not found.`);
      }
      const prev = snap.data() || {};
      if (prev.status === "reversed" || prev.isReversed === true) {
        throw new HttpsError(
          "failed-precondition",
          `Stock transfer ${transferId} is already reversed.`
        );
      }
      const existingAudit = Array.isArray(prev.auditTrail) ? prev.auditTrail : [];
      const newAudit = {
        version: "1.2",
        action: "admin_transfer_reversed",
        status: "reversed",
        performedBy: actor.effectiveUserName,
        timestamp: nowIso,
        noteAr: `تم الإلغاء الإداري للتحويل واسترجاع الرصيد للمخزن الصارف: ${reason}`,
        noteEn: `Admin reversal: ${reason}`,
      };
      tx.update(trnRef, {
        status: "reversed",
        isReversed: true,
        reversedBy: actor.effectiveUserName,
        reversedById: actor.effectiveUserId,
        reversedAt: nowIso,
        reversalReason: reason,
        auditTrail: [newAudit, ...existingAudit].slice(0, 40),
        updatedAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "stock_transfer_reversed",
        module: "inventory",
        collectionName: "stock_transfers",
        docId: transferId,
        actor,
        summary: `Reversed stock transfer ${transferId}: ${reason}`,
        before: { status: prev.status || "completed" },
        after: { status: "reversed", reversalReason: reason },
      });
    });

    return { success: true, transferId };
  }
);

/**
 * Manages physical `stock_counts` session lifecycle atomically with audit logs.
 */
export const inventoryManageStockCountSession = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const { action, sessionId } = validateStockCountAction(data.action, data);
    const db = getFirestore();

    const nowIso = new Date().toISOString();
    const sessionRef = db.collection("stock_counts").doc(sessionId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(sessionRef);

      if (action === "create") {
        if (snap.exists) {
          throw new HttpsError(
            "already-exists",
            `Stock count session ${sessionId} already exists.`
          );
        }
        const cleanSession = sanitizePayloadTimestamps(data.session, nowIso);
        tx.set(sessionRef, {
          ...cleanSession,
          id: sessionId,
          createdAt: cleanSession.createdAt || nowIso,
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "stock_count_created",
          module: "inventory",
          collectionName: "stock_counts",
          docId: sessionId,
          actor,
          summary: `Created stock count session ${sessionId}`,
          before: null,
          after: { status: cleanSession.status || "pending" },
        });
        return;
      }

      if (!snap.exists) {
        throw new HttpsError(
          "not-found",
          `Stock count session ${sessionId} not found.`
        );
      }
      const prev = snap.data() || {};
      const isFinalized = prev.status === "approved" || prev.status === "closed";
      if (isFinalized && action !== "mark_exported" && action !== "mark_printed") {
        throw new HttpsError(
          "failed-precondition",
          `Cannot modify finalized stock count session ${sessionId}.`
        );
      }

      const existingLogs = Array.isArray(prev.auditLogs) ? prev.auditLogs : [];
      const nextLogs = data.auditLog ? [...existingLogs, data.auditLog] : existingLogs;
      const patch = { auditLogs: nextLogs, updatedAt: nowIso };

      if (action === "mark_exported") {
        patch.hasDownloadedXlsx = true;
        if (prev.status === "pending") patch.status = "in-process";
      } else if (action === "mark_printed") {
        patch.hasPrintedSheet = true;
        if (prev.status === "pending") patch.status = "in-process";
      } else if (action === "import_lines" || action === "update_lines") {
        patch.lines = data.lines;
      } else if (action === "update_attachments") {
        patch.attachments = data.attachments;
      } else if (action === "submit") {
        patch.status = "submitted";
      }

      tx.update(sessionRef, patch);

      writeAuditLogInTx(tx, db, {
        action: `stock_count_${action}`,
        module: "inventory",
        collectionName: "stock_counts",
        docId: sessionId,
        actor,
        summary: `Stock count ${sessionId}: ${action}`,
        before: { status: prev.status },
        after: { status: patch.status || prev.status },
      });
    });

    return { success: true, sessionId, action };
  }
);

/**
 * Manages `faulty_fg_returns` creation, editing, floor receipt confirmation, and print flags.
 */
export const inventoryManageFaultyFgReturn = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const action = String(data.action || "").trim();
    if (!FAULTY_FG_ACTIONS.has(action)) {
      throw new HttpsError(
        "invalid-argument",
        `Unsupported faulty FG return action: ${action}`
      );
    }
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    if (action === "mark_printed") {
      const voucherUpdates = Array.isArray(data.voucherUpdates) ? data.voucherUpdates : [];
      if (voucherUpdates.length === 0) {
        return { success: true, updatedCount: 0 };
      }
      await db.runTransaction(async (tx) => {
        const refs = voucherUpdates.map((u) =>
          db.collection("faulty_fg_returns").doc(String(u.voucherId || "").trim())
        );
        const snaps = await Promise.all(refs.map((r) => tx.get(r)));
        voucherUpdates.forEach((u, idx) => {
          const snap = snaps[idx];
          if (!snap.exists) return;
          const prev = snap.data() || {};
          const currentItems =
            Array.isArray(prev.items) && prev.items.length > 0
              ? [...prev.items]
              : [{ ...prev }];
          const itemIndexes = Array.isArray(u.itemIndexes) ? u.itemIndexes : [];
          itemIndexes.forEach((itemIdx) => {
            if (currentItems[itemIdx]) {
              currentItems[itemIdx] = {
                ...currentItems[itemIdx],
                isPrinted: true,
                printCount: (Number(currentItems[itemIdx].printCount) || 0) + 1,
                printedAt: nowIso,
                printedBy: {
                  userId: actor.effectiveUserId,
                  userName: actor.effectiveUserName,
                },
              };
            }
          });
          const allPrinted = currentItems.every((it) => it.isPrinted === true);
          tx.update(refs[idx], {
            items: currentItems,
            isPrintedAll: allPrinted,
            updatedAt: nowIso,
          });
        });
      });
      return { success: true, updatedCount: voucherUpdates.length };
    }

    const voucherId = String(data.voucherId || "").trim();
    if (!voucherId) {
      throw new HttpsError("invalid-argument", "voucherId is required.");
    }
    const vRef = db.collection("faulty_fg_returns").doc(voucherId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(vRef);

      if (action === "create") {
        if (snap.exists) {
          throw new HttpsError("already-exists", `Voucher ${voucherId} already exists.`);
        }
        const cleanPayload = sanitizePayloadTimestamps(data.payload, nowIso);
        tx.set(vRef, {
          ...cleanPayload,
          id: voucherId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "faulty_fg_created",
          module: "inventory",
          collectionName: "faulty_fg_returns",
          docId: voucherId,
          actor,
          summary: `Created faulty FG return voucher ${voucherId}`,
          before: null,
          after: { status: cleanPayload.status || "pending_acceptance" },
        });
        return;
      }

      if (!snap.exists) {
        throw new HttpsError("not-found", `Voucher ${voucherId} not found.`);
      }
      const prev = snap.data() || {};

      if (action === "update") {
        const cleanPatch = sanitizePayloadTimestamps(data.updatePayload, nowIso);
        tx.update(vRef, {
          ...cleanPatch,
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "faulty_fg_updated",
          module: "inventory",
          collectionName: "faulty_fg_returns",
          docId: voucherId,
          actor,
          summary: `Updated faulty FG return voucher ${voucherId}`,
          before: { status: prev.status },
          after: { status: cleanPatch.status || prev.status },
        });
      } else if (action === "confirm_floor_receipt") {
        tx.update(vRef, {
          status: "received_on_floor",
          reconfirmationRequired: false,
          confirmedByProduction: {
            userId: actor.effectiveUserId,
            userName: actor.effectiveUserName,
            confirmedAt: nowIso,
            notes: String(data.notes || "").trim(),
          },
          updatedAt: nowIso,
        });
        writeAuditLogInTx(tx, db, {
          action: "faulty_fg_floor_confirmed",
          module: "inventory",
          collectionName: "faulty_fg_returns",
          docId: voucherId,
          actor,
          summary: `Confirmed floor receipt for faulty FG voucher ${voucherId}`,
          before: { status: prev.status },
          after: { status: "received_on_floor" },
        });
      }
    });

    return { success: true, voucherId, action };
  }
);
