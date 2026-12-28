/**
 * Server-Side Operational Factory Reset & Relational Purge Engine (`me-central1`)
 * ----------------------------------------------------------------------------
 * Executes General-Admin factory resets & targeted module purges via Firebase Admin SDK
 * so locked collections (`allow delete: if false;` in firestore.rules) wipe cleanly while
 * strictly guaranteeing Master Data & Configuration immunity.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import {
  ALLOWED_CORS_ORIGINS,
  assertErpCaller,
  resolveActorIdentity,
} from "../shared/serverAuthAndAudit.js";

export const MASTER_IMMUNE_COLLECTIONS = new Set([
  "users",
  "user_overrides",
  "employees",
  "departments",
  "hr_insurance_records",
  "hr_kpi_records",
  "hr_payroll_runs",
  "hr_payroll_chips",
  "hr_salary_change_requests",
  "system_config",
  "system_secrets",
  "system_private_config",
  "_system_rate_limits",
  "chart_of_accounts",
  "clients",
  "client_segments",
  "client_contracts",
  "price_lists",
  "pricing_strategies",
  "suppliers",
  "items",
  "categories",
  "finished_products",
  "finished_product_categories",
  "bom_recipes",
  "intermediate_recipes",
  "production_processes",
  "production_workers",
  "warehouses",
  "vehicles",
  "cash_safes",
  "corporate_banks",
  "bank_accounts",
  "floor_liquid_vessels",
  "system_restore_points",
  "system_restore_blobs",
  "system_restore_config",
  "system_restore_logs",
]);

// Core config & safety restore collections stay immune even during full ("all") resets
const ALWAYS_PROTECTED_CORE_COLLECTIONS = new Set([
  "users",
  "user_overrides",
  "system_config",
  "system_secrets",
  "system_private_config",
  "_system_rate_limits",
  "system_restore_points",
  "system_restore_blobs",
  "system_restore_config",
  "system_restore_logs",
]);

/**
 * Filters a list of candidate collections to exclude all Master Data, config, and Time Machine collections.
 */
export function filterSafeOperationalCollections(collections = []) {
  return Array.from(
    new Set(
      (Array.isArray(collections) ? collections : [])
        .map((c) => String(c || "").trim())
        .filter((c) => Boolean(c) && !MASTER_IMMUNE_COLLECTIONS.has(c))
    )
  );
}

async function commitServerBatchOps(db, ops = []) {
  if (!ops.length) return 0;
  const CHUNK_SIZE = 450;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    chunk.forEach((opFn) => opFn(batch));
    await batch.commit();
  }
  return ops.length;
}

export const systemExecuteFactoryReset = onCall(
  {
    region: "me-central1",
    cors: ALLOWED_CORS_ORIGINS,
    timeoutSeconds: 300,
    memory: "512MiB",
    maxInstances: 3,
  },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can execute a factory reset or module purge."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const mode = String(data.mode || "operational_only").trim(); // 'operational_only' | 'operational_target' | 'master_target' | 'all'
    const rawCollections = Array.isArray(data.collectionsToPurge) ? data.collectionsToPurge : [];
    const rawCascades =
      data.cascadeDeletesByCollection && typeof data.cascadeDeletesByCollection === "object"
        ? data.cascadeDeletesByCollection
        : {};
    const recalcFlags = data.recalcFlags && typeof data.recalcFlags === "object" ? data.recalcFlags : {};

    const isOperationalMode = mode === "operational_only" || mode === "operational_target";
    const allowedPrimaryCollections = isOperationalMode
      ? filterSafeOperationalCollections(rawCollections)
      : Array.from(
          new Set(
            rawCollections
              .map((c) => String(c || "").trim())
              .filter((c) => Boolean(c) && !ALWAYS_PROTECTED_CORE_COLLECTIONS.has(c))
          )
        );

    const db = getFirestore();
    let deletedPrimaryCount = 0;
    const purgedCollections = [];

    // 1. Delete primary collections in 450-op batches via Admin SDK
    for (const collName of allowedPrimaryCollections) {
      const snap = await db.collection(collName).get();
      if (!snap.empty) {
        const ops = snap.docs.map((d) => (batch) => batch.delete(d.ref));
        deletedPrimaryCount += await commitServerBatchOps(db, ops);
        purgedCollections.push(collName);
      }
    }

    // 2. Delete matched selective cross-collection cascade document IDs
    let deletedCascadeCount = 0;
    const primarySet = new Set(allowedPrimaryCollections);
    for (const [collNameRaw, docIdsRaw] of Object.entries(rawCascades)) {
      const collName = String(collNameRaw || "").trim();
      if (!collName || primarySet.has(collName)) continue;
      if (isOperationalMode && MASTER_IMMUNE_COLLECTIONS.has(collName)) continue;
      if (ALWAYS_PROTECTED_CORE_COLLECTIONS.has(collName)) continue;

      const docIds = Array.from(new Set((Array.isArray(docIdsRaw) ? docIdsRaw : []).map((id) => String(id || "").trim()).filter(Boolean)));
      if (docIds.length === 0) continue;

      const ops = docIds.map((docId) => (batch) => batch.delete(db.collection(collName).doc(docId)));
      deletedCascadeCount += await commitServerBatchOps(db, ops);
    }

    // 3. Post-purge item & raw material opening stock zeroing
    if (recalcFlags.shouldZeroStock) {
      const itemsSnap = await db.collection("items").get();
      if (!itemsSnap.empty) {
        const ops = itemsSnap.docs.map((itemDoc) => (batch) => {
          const itemData = itemDoc.data() || {};
          const resetVariations = (Array.isArray(itemData.variations) ? itemData.variations : []).map((v) => ({
            ...v,
            stock: 0,
            openingQtySmall: 0,
            openingWarehouse: "",
            openingUnitCost: 0,
            openingBatchNo: "",
          }));
          batch.set(
            itemDoc.ref,
            {
              stock: 0,
              openingQtySmall: 0,
              openingWarehouse: "",
              openingUnitCost: 0,
              variations: resetVariations,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        });
        await commitServerBatchOps(db, ops);
      }
    }

    // 4. Reset transient FG opening lot tracking while keeping product definitions
    if (recalcFlags.shouldResetFinishedProductsTracking) {
      const fgSnap = await db.collection("finished_products").get();
      if (!fgSnap.empty) {
        const ops = fgSnap.docs
          .filter((fgDoc) => fgDoc.data()?.openingLotTracking && Object.keys(fgDoc.data().openingLotTracking).length > 0)
          .map((fgDoc) => (batch) => {
            batch.set(
              fgDoc.ref,
              {
                openingLotTracking: {},
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          });
        await commitServerBatchOps(db, ops);
      }
    }

    // 5. Reset Safe & Bank live balances back to configured opening balances (preserving setups & configs)
    const zeroDenominations = { 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0, "0.5": 0 };
    if (recalcFlags.shouldZeroSafeAndBankBalances) {
      const [safesSnap, banksSnap] = await Promise.all([
        db.collection("cash_safes").get(),
        db.collection("corporate_banks").get(),
      ]);

      if (!safesSnap.empty) {
        const ops = safesSnap.docs.map((safeDoc) => (batch) => {
          const sData = safeDoc.data() || {};
          const baseSafeOpening = Number(sData.openingBalance ?? sData.balances?.EGP?.openingBalance ?? 0) || 0;
          const existingBalances = sData.balances && typeof sData.balances === "object" ? sData.balances : {};
          const resetBalances = {
            EGP: {
              ...(existingBalances.EGP || {}),
              currentBalance: baseSafeOpening,
              denominations: { ...zeroDenominations },
            },
          };
          Object.keys(existingBalances).forEach((currKey) => {
            if (currKey === "EGP") return;
            const currOb = Number(existingBalances[currKey]?.openingBalance ?? 0) || 0;
            resetBalances[currKey] = {
              ...(existingBalances[currKey] || {}),
              currentBalance: currOb,
              denominations: { ...zeroDenominations },
            };
          });
          batch.set(
            safeDoc.ref,
            {
              currentBalance: baseSafeOpening,
              balance: baseSafeOpening,
              denominations: { ...zeroDenominations },
              balances: resetBalances,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        });
        await commitServerBatchOps(db, ops);
      }

      if (!banksSnap.empty) {
        const ops = banksSnap.docs.map((bankDoc) => (batch) => {
          const bData = bankDoc.data() || {};
          const baseOpening = Number(bData.openingBalance) || 0;
          const payload = {
            currentBalance: baseOpening,
            balance: baseOpening,
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (bData.balances && typeof bData.balances === "object") {
            const resetBankBalances = {};
            Object.keys(bData.balances).forEach((currKey) => {
              resetBankBalances[currKey] = {
                ...(bData.balances[currKey] || {}),
                currentBalance: currKey === (bData.currency || "EGP") ? baseOpening : (Number(bData.balances[currKey]?.openingBalance) || 0),
              };
            });
            payload.balances = resetBankBalances;
          }
          batch.set(bankDoc.ref, payload, { merge: true });
        });
        await commitServerBatchOps(db, ops);
      }
    }

    // 6. Reset transient Floor Liquid Vessels while keeping master vessel config
    if (recalcFlags.shouldResetFloorVessels) {
      const vesselsSnap = await db.collection("floor_liquid_vessels").get();
      if (!vesselsSnap.empty) {
        const ops = vesselsSnap.docs.map((vDoc) => (batch) => {
          batch.set(
            vDoc.ref,
            {
              currentVolume: 0,
              activeTanksCount: 0,
              activeTanks: [],
              historyTanks: [],
              cleanoutLogs: [],
              consumptionLogs: [],
              overrideLogs: [],
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        });
        await commitServerBatchOps(db, ops);
      }
    }

    // 7. Selective relational cleanups for targeted module purges
    if (recalcFlags.shouldResetPoReceivedQuantities) {
      const poSnap = await db.collection("purchase_orders").get();
      if (!poSnap.empty) {
        const ops = poSnap.docs.map((poDoc) => (batch) => {
          const po = poDoc.data() || {};
          const resetLines = (Array.isArray(po.lines) ? po.lines : []).map((l) => ({
            ...l,
            receivedQty: 0,
            receivedSmallUnits: 0,
            receivedLargeUnits: 0,
          }));
          batch.set(
            poDoc.ref,
            {
              lines: resetLines,
              deliveryStatus: "pending",
              receivedPercentage: 0,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        });
        await commitServerBatchOps(db, ops);
      }
    }

    if (recalcFlags.shouldUnlinkGrnPoRefs) {
      const grnSnap = await db.collection("goods_receipts").get();
      if (!grnSnap.empty) {
        const ops = grnSnap.docs
          .filter((gDoc) => Boolean(gDoc.data()?.poId || gDoc.data()?.poNumber))
          .map((gDoc) => (batch) => {
            batch.set(
              gDoc.ref,
              { poId: "", poNumber: "", updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            );
          });
        await commitServerBatchOps(db, ops);
      }
    }

    if (recalcFlags.shouldResetStagedPalletsToFloor) {
      const palletsSnap = await db.collection("staged_floor_pallets").get();
      if (!palletsSnap.empty) {
        const ops = palletsSnap.docs
          .filter((pDoc) => {
            const p = pDoc.data() || {};
            return p.status === "transferred_to_fg" || p.stagingStatus === "transferred_to_fg" || Boolean(p.transferId);
          })
          .map((pDoc) => (batch) => {
            batch.set(
              pDoc.ref,
              {
                status: "staged_on_floor",
                stagingStatus: "staged_on_floor",
                transferId: null,
                targetWarehouseId: null,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          });
        await commitServerBatchOps(db, ops);
      }
    }

    // 8. Clear Opening Balances Annual Leave Carryover (`hrProfile.openingLeaveCarryover`)
    if (recalcFlags.shouldClearOpeningLeaveCarryover) {
      const empsSnap = await db.collection("employees").get();
      if (!empsSnap.empty) {
        const ops = empsSnap.docs
          .filter((d) => Boolean(d.data()?.hrProfile?.openingLeaveCarryover))
          .map((d) => (batch) => {
            batch.update(d.ref, {
              "hrProfile.openingLeaveCarryover": FieldValue.delete(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          });
        await commitServerBatchOps(db, ops);
      }
    }

    // 9. Zero Safe & Bank Opening Balances (for Opening Balances wipe / full reset)
    if (recalcFlags.shouldZeroSafeAndBankOpeningBalances) {
      const [safesSnap, banksSnap] = await Promise.all([
        db.collection("cash_safes").get(),
        db.collection("corporate_banks").get(),
      ]);

      if (!safesSnap.empty) {
        const ops = safesSnap.docs.map((safeDoc) => (batch) => {
          const sData = safeDoc.data() || {};
          const existingBalances = sData.balances && typeof sData.balances === "object" ? sData.balances : {};
          const resetBalances = {
            EGP: { ...(existingBalances.EGP || {}), openingBalance: 0, currentBalance: 0, denominations: { ...zeroDenominations } },
          };
          Object.keys(existingBalances).forEach((currKey) => {
            if (currKey === "EGP") return;
            resetBalances[currKey] = {
              ...(existingBalances[currKey] || {}),
              openingBalance: 0,
              currentBalance: 0,
              denominations: { ...zeroDenominations },
            };
          });
          batch.set(
            safeDoc.ref,
            {
              openingBalance: 0,
              currentBalance: 0,
              balance: 0,
              denominations: { ...zeroDenominations },
              balances: resetBalances,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        });
        await commitServerBatchOps(db, ops);
      }

      if (!banksSnap.empty) {
        const ops = banksSnap.docs.map((bankDoc) => (batch) => {
          const bData = bankDoc.data() || {};
          const payload = {
            openingBalance: 0,
            currentBalance: 0,
            balance: 0,
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (bData.balances && typeof bData.balances === "object") {
            const resetBankBalances = {};
            Object.keys(bData.balances).forEach((currKey) => {
              resetBankBalances[currKey] = {
                ...(bData.balances[currKey] || {}),
                openingBalance: 0,
                currentBalance: 0,
              };
            });
            payload.balances = resetBankBalances;
          }
          batch.set(bankDoc.ref, payload, { merge: true });
        });
        await commitServerBatchOps(db, ops);
      }
    }

    // 10. Unlock Opening Balances cutover config after wiping Opening Balances
    if (recalcFlags.shouldUnlockOpeningBalancesConfig) {
      await db.collection("system_config").doc("opening_balances_config").set(
        {
          isGloballyLocked: false,
          unlockedAfterWipeAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    // 11. Reset encashment counters on employee leave periods & opening carryover when encashments are wiped
    if (recalcFlags.shouldResetEmployeeEncashmentCounters) {
      const empsSnap = await db.collection("employees").get();
      if (!empsSnap.empty) {
        const ops = [];
        empsSnap.docs.forEach((d) => {
          const hr = d.data()?.hrProfile || {};
          const periods = Array.isArray(hr.leaveEntitlementPeriods) ? hr.leaveEntitlementPeriods : [];
          const hasDirtyPeriod = periods.some((p) => Number(p?.encashedAnnualDays || 0) > 0 || Number(p?.pendingEncashDays || 0) > 0);
          const co = hr.openingLeaveCarryover || null;
          const hasDirtyCo = Boolean(co && (Number(co.encashedDays || 0) > 0 || Number(co.pendingEncashDays || 0) > 0));
          if (!hasDirtyPeriod && !hasDirtyCo) return;
          const patch = { updatedAt: FieldValue.serverTimestamp() };
          if (hasDirtyPeriod) {
            patch["hrProfile.leaveEntitlementPeriods"] = periods.map((p) => ({
              ...p,
              encashedAnnualDays: 0,
              pendingEncashDays: 0,
            }));
          }
          if (hasDirtyCo) {
            patch["hrProfile.openingLeaveCarryover"] = {
              ...co,
              encashedDays: 0,
              pendingEncashDays: 0,
            };
          }
          ops.push((batch) => batch.update(d.ref, patch));
        });
        await commitServerBatchOps(db, ops);
      }
    }

    await db.collection("audit_logs").add({
      action: "system_factory_reset",
      module: "system",
      collection: mode,
      docId: String(data.targetKey || mode),
      summary: `Executed Factory Reset (${mode}): ${deletedPrimaryCount} primary docs, ${deletedCascadeCount} cascade docs across ${purgedCollections.length} collections`,
      actorUid: actor.authUid,
      actorErpUserId: actor.realErpUserId,
      actorEmail: actor.authEmail,
      effectiveUserId: actor.effectiveUserId,
      effectiveUserName: actor.effectiveUserName,
      actedAsPersona: actor.actedAsPersona || null,
      after: { mode, deletedPrimaryCount, deletedCascadeCount, purgedCollections },
      timestamp: new Date().toISOString(),
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      success: true,
      mode,
      deletedPrimaryCount,
      deletedCascadeCount,
      purgedCollections,
    };
  }
);
