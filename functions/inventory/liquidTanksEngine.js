/**
 * Server-Side Atomic Liquid Tanks, Floor Liquid Vessels & Shift Handovers Engine (Phase 1B-1)
 * - Moves all direct client writes in `LiquidTanksMaster.jsx` & `FloorLiquidStorage.jsx`
 *   into authenticated `me-central1` Cloud Functions with atomic `db.runTransaction` and `audit_logs`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

const VALID_VESSEL_MODES = new Set([
  "reconcile_pumped",
  "restore_deleted_pallets",
  "update_config",
  "retire_tank",
]);

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Pure helper: computes total remaining liquid volume across active tanks in a vessel.
 */
export function computeVesselVolumePure(activeTanks = []) {
  if (!Array.isArray(activeTanks)) return 0;
  const total = activeTanks.reduce(
    (sum, t) => sum + Math.max(0, Number(t?.remainingVolume) || 0),
    0
  );
  return round2(total);
}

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
 * Saves a liquid tank / batch record and (on create) its linked `production_transformations` doc atomically.
 */
export const inventorySaveLiquidTankBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const tankDocId = String(data.tankDocId || "").trim();
    const isEditing = Boolean(data.isEditing);
    if (!tankDocId || !data.tankPayload || typeof data.tankPayload !== "object") {
      throw new HttpsError("invalid-argument", "tankDocId and tankPayload are required.");
    }

    const nowIso = new Date().toISOString();
    const cleanTank = sanitizePayloadTimestamps(data.tankPayload, nowIso);
    const transDocId = String(data.transformationDocId || "").trim();
    const cleanTrans =
      !isEditing && transDocId && data.transformationPayload
        ? sanitizePayloadTimestamps(data.transformationPayload, nowIso)
        : null;

    await db.runTransaction(async (tx) => {
      const tankRef = db.collection("liquid_tanks").doc(tankDocId);
      const tankWrite = {
        ...cleanTank,
        id: tankDocId,
        updatedAt: nowIso,
      };
      if (!isEditing) {
        tankWrite.createdAt = nowIso;
      }
      tx.set(tankRef, tankWrite, { merge: true });

      if (cleanTrans) {
        const transRef = db.collection("production_transformations").doc(transDocId);
        tx.set(
          transRef,
          {
            ...cleanTrans,
            id: transDocId,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: isEditing ? "liquid_tank_edited" : "liquid_tank_registered",
        module: "inventory",
        collectionName: "liquid_tanks",
        docId: tankDocId,
        actor,
        summary: `${isEditing ? "Updated" : "Registered"} liquid tank ${cleanTank.tankNumber || tankDocId}`,
        before: null,
        after: {
          itemCode: cleanTank.itemCode || "",
          batchYieldQty: cleanTank.batchYieldQty || 0,
          transformationDocId: cleanTrans ? transDocId : null,
        },
      });
    });

    return {
      success: true,
      tankDocId,
      transformationDocId: cleanTrans ? transDocId : null,
    };
  }
);

/**
 * Approves QA lab inspection on a liquid tank atomically.
 */
export const inventoryApproveLiquidTankQa = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const tankId = String(data.tankId || "").trim();
    if (!tankId || !data.qaData || typeof data.qaData !== "object") {
      throw new HttpsError("invalid-argument", "tankId and qaData are required.");
    }

    const nowIso = new Date().toISOString();
    const tankRef = db.collection("liquid_tanks").doc(tankId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(tankRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", `Liquid tank ${tankId} not found.`);
      }
      const prev = snap.data() || {};
      const existingAudit = Array.isArray(prev.auditTrail) ? prev.auditTrail : [];
      const auditEntry = data.auditEntry || null;

      tx.update(tankRef, {
        qaStatus: "passed",
        qaData: { ...data.qaData, analyzedAt: data.qaData.analyzedAt || nowIso },
        auditTrail: auditEntry ? [auditEntry, ...existingAudit] : existingAudit,
        updatedAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "liquid_tank_qa_approved",
        module: "inventory",
        collectionName: "liquid_tanks",
        docId: tankId,
        actor,
        summary: `QA approved for liquid tank ${prev.tankNumber || tankId}`,
        before: { qaStatus: prev.qaStatus || "pending" },
        after: { qaStatus: "passed", concentration: data.qaData.concentration },
      });
    });

    return { success: true, tankId };
  }
);

/**
 * Updates liquid tank pump lifecycle atomically. On `finish`, creates the pipeline
 * `stock_transfers` document and tops up `floor_liquid_vessels` inside the same transaction.
 */
export const inventoryMutateLiquidTankPump = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const tankId = String(data.tankId || "").trim();
    const actionType = String(data.actionType || "").trim();
    if (!tankId || !actionType) {
      throw new HttpsError("invalid-argument", "tankId and actionType are required.");
    }

    const nowIso = new Date().toISOString();
    const tankRef = db.collection("liquid_tanks").doc(tankId);
    const vesselMaterialCode = String(data.vesselMaterialCode || "").trim();
    const vesselRef =
      actionType === "finish" && vesselMaterialCode
        ? db.collection("floor_liquid_vessels").doc(vesselMaterialCode)
        : null;

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const tankSnap = await tx.get(tankRef);
      if (!tankSnap.exists) {
        throw new HttpsError("not-found", `Liquid tank ${tankId} not found.`);
      }
      const vSnap = vesselRef ? await tx.get(vesselRef) : null;

      const prevTank = tankSnap.data() || {};
      const existingAudit = Array.isArray(prevTank.auditTrail) ? prevTank.auditTrail : [];
      const tankPatch = sanitizePayloadTimestamps(data.tankPatch || {}, nowIso);
      const pipeTransferId = String(data.pipeTransferId || "").trim();

      // 1. Update liquid tank
      tx.set(
        tankRef,
        {
          ...tankPatch,
          ...(actionType === "finish" && pipeTransferId
            ? { pipeTransferDocId: pipeTransferId }
            : {}),
          auditTrail: data.auditEntry ? [data.auditEntry, ...existingAudit] : existingAudit,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      // 2. Pipeline stock transfer + floor vessel top-up on finish
      if (actionType === "finish") {
        if (pipeTransferId && data.pipeTransferPayload) {
          const cleanTrn = sanitizePayloadTimestamps(data.pipeTransferPayload, nowIso);
          tx.set(db.collection("stock_transfers").doc(pipeTransferId), {
            ...cleanTrn,
            id: pipeTransferId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }

        if (vesselRef && data.vesselTopUpEntry) {
          const vData = vSnap && vSnap.exists ? vSnap.data() : null;
          const defaults = data.vesselDefaults || {};
          const vesselCount = Number(vData?.vesselCount) || Number(defaults.vesselCount) || 1;
          const capacityPerVessel =
            Number(vData?.capacityPerVessel) || Number(defaults.capacityPerVessel) || 3000;
          const totalCapacity = Number(vData?.totalCapacity) || vesselCount * capacityPerVessel;
          const singleBatchVolume =
            Number(vData?.singleBatchVolume) ||
            Number(data.vesselTopUpEntry.initialVolume) ||
            1000;

          const currentActive = Array.isArray(vData?.activeTanks) ? [...vData.activeTanks] : [];
          const currentHistory = Array.isArray(vData?.historyTanks) ? [...vData.historyTanks] : [];

          const entry = data.vesselTopUpEntry;
          const existingIdx = currentActive.findIndex((t) => t.tankId === tankId);
          if (existingIdx >= 0) {
            currentActive[existingIdx] = { ...currentActive[existingIdx], ...entry };
          } else {
            currentActive.push(entry);
          }

          const dynamicMaxTanks = Math.max(1, Math.ceil(totalCapacity / singleBatchVolume));
          while (currentActive.length > dynamicMaxTanks) {
            const overflowTank = currentActive.shift();
            currentHistory.unshift({
              ...overflowTank,
              depletedAt: nowIso,
              status: "archived_overflow",
            });
          }

          const newPoolVolume = computeVesselVolumePure(currentActive);
          tx.set(
            vesselRef,
            {
              materialCode: vesselMaterialCode,
              materialNameAr: defaults.materialNameAr || vData?.materialNameAr || vesselMaterialCode,
              materialNameEn: defaults.materialNameEn || vData?.materialNameEn || vesselMaterialCode,
              vesselType: vData?.vesselType || defaults.vesselType || "single",
              vesselCount,
              capacityPerVessel,
              totalCapacity,
              singleBatchVolume,
              lowLevelThreshold: Number(vData?.lowLevelThreshold) || 500,
              heelTolerancePct: Number(vData?.heelTolerancePct) || 5,
              currentVolume: newPoolVolume,
              activeTanks: currentActive,
              historyTanks: currentHistory,
              lastInflowAt: nowIso,
              lastInflowTankNumber: entry.tankNumber || tankId,
              updatedAt: nowIso,
              updatedBy: actor.effectiveUserName,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: `liquid_tank_pump_${actionType}`,
        module: "inventory",
        collectionName: "liquid_tanks",
        docId: tankId,
        actor,
        summary: `Tank ${prevTank.tankNumber || tankId} pump action: ${actionType}`,
        before: { pumpStatus: prevTank.pumpStatus || "idle" },
        after: { pumpStatus: tankPatch.pumpStatus || actionType },
      });
    });

    return { success: true, tankId, actionType };
  }
);

/**
 * Soft-reverses a liquid tank atomically across `liquid_tanks`, `floor_liquid_vessels`,
 * `stock_transfers`, and `production_transformations`.
 */
export const inventoryReverseLiquidTankBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const tankId = String(data.tankId || "").trim();
    const reason = String(data.reason || "").trim();
    if (!tankId || reason.length < 3) {
      throw new HttpsError("invalid-argument", "tankId and reversal reason are required.");
    }

    const vesselIds = Array.isArray(data.affectedVesselIds)
      ? data.affectedVesselIds.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const pipeTransferDocId = String(data.pipeTransferDocId || `TRN-PIPE-${tankId}`).trim();
    const transformationDocId = String(data.transformationDocId || `TRANS-${tankId}`).trim();
    const tankNumberClean = String(data.tankNumber || "").replace("#", "").trim();
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const tankRef = db.collection("liquid_tanks").doc(tankId);
      const trnRef = db.collection("stock_transfers").doc(pipeTransferDocId);
      const transRef = db.collection("production_transformations").doc(transformationDocId);
      const vesselRefs = vesselIds.map((id) => db.collection("floor_liquid_vessels").doc(id));

      const [tankSnap, trnSnap, transSnap, ...vesselSnaps] = await Promise.all([
        tx.get(tankRef),
        tx.get(trnRef),
        tx.get(transRef),
        ...vesselRefs.map((r) => tx.get(r)),
      ]);

      if (!tankSnap.exists) {
        throw new HttpsError("not-found", `Liquid tank ${tankId} not found.`);
      }
      const prevTank = tankSnap.data() || {};

      // 1. Clean affected floor liquid vessels
      vesselSnaps.forEach((vSnap, idx) => {
        if (!vSnap.exists) return;
        const v = vSnap.data() || {};
        let modified = false;
        const matchFn = (t) => {
          const numMatch =
            tankNumberClean &&
            String(t?.tankNumber || "").replace("#", "").trim() === tankNumberClean;
          const idMatch = String(t?.tankId || t?.id || "").trim() === tankId;
          if (numMatch || idMatch) {
            modified = true;
            return false;
          }
          return true;
        };
        const newActive = (v.activeTanks || []).filter(matchFn);
        const newHistory = (v.historyTanks || []).filter(matchFn);
        if (modified) {
          tx.set(
            vesselRefs[idx],
            {
              activeTanks: newActive,
              historyTanks: newHistory,
              currentVolume: computeVesselVolumePure(newActive),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      });

      // 2. Reverse linked TRN-PIPE if present
      if (trnSnap.exists) {
        tx.set(
          trnRef,
          {
            status: "reversed",
            isReversed: true,
            reversedBy: actor.effectiveUserName,
            reversedById: actor.effectiveUserId,
            reversedAt: nowIso,
            reversalReason: reason,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      // 3. Reverse linked transformation if present
      if (transSnap.exists) {
        tx.set(
          transRef,
          {
            status: "reversed",
            isReversed: true,
            reversedBy: actor.effectiveUserName,
            reversedById: actor.effectiveUserId,
            reversedAt: nowIso,
            reversalReason: reason,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      // 4. Soft-reverse tank document
      const existingAudit = Array.isArray(prevTank.auditTrail) ? prevTank.auditTrail : [];
      const newAuditEntry = {
        version: "1.0",
        action: "admin_tank_reversed",
        status: "reversed",
        performedBy: actor.effectiveUserName,
        timestamp: nowIso,
        noteAr: `تم الإلغاء الإداري للتانك واسترجاع المواد الخام: ${reason}`,
        noteEn: `Admin reversal: ${reason}`,
      };
      tx.set(
        tankRef,
        {
          status: "reversed",
          pumpStatus: "reversed",
          isReversed: true,
          reversedBy: actor.effectiveUserName,
          reversedById: actor.effectiveUserId,
          reversedAt: nowIso,
          reversalReason: reason,
          auditTrail: [newAuditEntry, ...existingAudit].slice(0, 40),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "liquid_tank_reversed",
        module: "inventory",
        collectionName: "liquid_tanks",
        docId: tankId,
        actor,
        summary: `Reversed liquid tank ${prevTank.tankNumber || tankId}: ${reason}`,
        before: { status: prevTank.status || "active" },
        after: { status: "reversed", reversalReason: reason },
      });
    });

    return { success: true, tankId };
  }
);

/**
 * Logs a shift handover serial verification sticker atomically.
 */
export const inventoryLogShiftHandover = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const handoverId = String(data.handoverId || "").trim();
    if (!handoverId || !data.payload || typeof data.payload !== "object") {
      throw new HttpsError("invalid-argument", "handoverId and payload are required.");
    }

    const nowIso = new Date().toISOString();
    const cleanPayload = sanitizePayloadTimestamps(data.payload, nowIso);

    await db.runTransaction(async (tx) => {
      const ref = db.collection("shift_handovers").doc(handoverId);
      tx.set(ref, {
        ...cleanPayload,
        id: handoverId,
        handedOverBy: cleanPayload.handedOverBy || actor.effectiveUserName,
        timestamp: cleanPayload.timestamp || nowIso,
        createdAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "shift_handover_logged",
        module: "inventory",
        collectionName: "shift_handovers",
        docId: handoverId,
        actor,
        summary: `Shift handover ${handoverId} aligned=${Boolean(cleanPayload.isAligned)}`,
        before: null,
        after: {
          enteredSerial: cleanPayload.enteredSerial,
          expectedSerial: cleanPayload.expectedSerial,
          isAligned: Boolean(cleanPayload.isAligned),
        },
      });
    });

    return { success: true, handoverId };
  }
);

/**
 * Mutates a `floor_liquid_vessels` pool document atomically (reconcile, restore, config, retire).
 */
export const inventoryMutateFloorLiquidVessel = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const materialCode = String(data.materialCode || "").trim();
    const mode = String(data.mode || "").trim();
    if (!materialCode) {
      throw new HttpsError("invalid-argument", "materialCode is required.");
    }
    if (!VALID_VESSEL_MODES.has(mode)) {
      throw new HttpsError("invalid-argument", `Unsupported vessel mode: ${mode}`);
    }

    const nowIso = new Date().toISOString();
    const cleanPayload = sanitizePayloadTimestamps(data.payload || {}, nowIso);
    const vRef = db.collection("floor_liquid_vessels").doc(materialCode);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(vRef);
      const prev = snap.exists ? snap.data() : null;
      const updateDoc = {
        ...cleanPayload,
        updatedAt: nowIso,
        updatedBy: cleanPayload.updatedBy || actor.effectiveUserName,
      };
      if (Array.isArray(cleanPayload.activeTanks)) {
        updateDoc.currentVolume = computeVesselVolumePure(cleanPayload.activeTanks);
      }
      tx.set(vRef, updateDoc, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: `floor_vessel_${mode}`,
        module: "inventory",
        collectionName: "floor_liquid_vessels",
        docId: materialCode,
        actor,
        summary: `Floor vessel ${materialCode}: ${mode}`,
        before: prev ? { currentVolume: prev.currentVolume || 0 } : null,
        after: { currentVolume: updateDoc.currentVolume ?? prev?.currentVolume ?? 0, mode },
      });
    });

    return { success: true, materialCode, mode };
  }
);
