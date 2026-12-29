/**
 * Server-Side HR Commissions Engine (`me-central1`) — Part 1
 * -----------------------------------------------------------
 * - `hrSaveCommissionConfig`: saves `system_config/hr_commissions_config`
 * - `hrSeedRentalPlaceholderAssets`: idempotently seeds `RENTAL-DRIVER-DEFAULT` & `RENTAL-VEHICLE-DEFAULT`
 * - `hrPushCommissionsToPayroll`: atomically upserts deterministic `hr_salary_adjustments/ADJ-COMM-<YYYYMM>-<empId>` awards
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  ALLOWED_CORS_ORIGINS,
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

const RENTAL_DRIVER_ID = "RENTAL-DRIVER-DEFAULT";
const RENTAL_VEHICLE_ID = "RENTAL-VEHICLE-DEFAULT";
const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function subtractOneDayIso(isoDate = "") {
  const match = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function sanitizeSpecialProductsList(rawList) {
  return (Array.isArray(rawList) ? rawList : [])
    .slice(0, 100)
    .map((sp, idx) => {
      if (!sp || typeof sp !== "object") return null;
      const nameMatch = String(sp.nameMatch || sp.name || "").trim().slice(0, 200);
      if (!nameMatch) return null;
      const rate = Number(sp.rate);
      return {
        id: String(sp.id || `sp_${idx + 1}`).trim().slice(0, 80),
        itemId: String(sp.itemId || "").trim().slice(0, 80),
        nameMatch,
        rate: Number.isFinite(rate) && rate >= 0 ? rate : 0,
      };
    })
    .filter(Boolean);
}

function sanitizeZonesList(rawList) {
  return (Array.isArray(rawList) ? rawList : [])
    .slice(0, 200)
    .map((z) => {
      if (!z || typeof z !== "object") return null;
      const name = String(z.name || "").trim().slice(0, 100);
      if (!name) return null;
      return {
        name,
        zoneClass: String(z.zoneClass || "A").toUpperCase() === "B" ? "B" : "A",
      };
    })
    .filter(Boolean);
}

const VALID_PENALTY_MODES = new Set([
  "per_shortfall_value",
  "per_shortfall_qty",
  "pct_of_achieved",
  "fixed_egp",
]);

function sanitizeRepScorecardConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const expected = Number(src.expectedWorkingDays);
  const expectedWorkingDays = Number.isFinite(expected) && expected > 0 ? Math.round(expected) : 25;

  const normGroups = (val) =>
    Array.isArray(val)
      ? Array.from(new Set(val.map((g) => String(g || "").trim()).filter(Boolean))).slice(0, 10)
      : [];

  const repTargets = (Array.isArray(src.repTargets) ? src.repTargets : [])
    .slice(0, 100)
    .map((t, idx) => {
      if (!t || typeof t !== "object") return null;
      const productGroups = normGroups(t.productGroups);
      if (productGroups.length === 0) return null;
      const target = Number(t.target);
      return {
        id: String(t.id || `tgt_${idx + 1}`).trim().slice(0, 80),
        zoneClass: String(t.zoneClass || "A").toUpperCase() === "B" ? "B" : "A",
        clientType: String(t.clientType || "retail").trim().slice(0, 40),
        productGroups,
        metric: String(t.metric || "QTY").toUpperCase() === "VALUE" ? "VALUE" : "QTY",
        target: Number.isFinite(target) && target >= 0 ? target : 0,
      };
    })
    .filter(Boolean);

  const repCommissionRates = (Array.isArray(src.repCommissionRates) ? src.repCommissionRates : [])
    .slice(0, 100)
    .map((r, idx) => {
      if (!r || typeof r !== "object") return null;
      const productGroups = normGroups(r.productGroups);
      if (productGroups.length === 0) return null;
      const r1 = Number(r.rate1);
      const r2 = r.rate2 !== undefined && r.rate2 !== null && r.rate2 !== "" ? Number(r.rate2) : r1;
      const ovT = r.overAchieveThreshold !== undefined && r.overAchieveThreshold !== null && r.overAchieveThreshold !== "" ? Number(r.overAchieveThreshold) : null;
      const ovR = r.overAchieveRate !== undefined && r.overAchieveRate !== null && r.overAchieveRate !== "" ? Number(r.overAchieveRate) : null;
      return {
        id: String(r.id || `cr_${idx + 1}`).trim().slice(0, 80),
        zoneClass: String(r.zoneClass || "A").toUpperCase() === "B" ? "B" : "A",
        clientType: String(r.clientType || "retail").trim().slice(0, 40),
        productGroups,
        rate1: Number.isFinite(r1) && r1 >= 0 ? r1 : 0,
        rate2: Number.isFinite(r2) && r2 >= 0 ? r2 : 0,
        overAchieveThreshold: Number.isFinite(ovT) && ovT > 0 ? ovT : null,
        overAchieveRate: Number.isFinite(ovR) && ovR >= 0 ? ovR : null,
      };
    })
    .filter(Boolean);

  const repPenaltyTiers = (Array.isArray(src.repPenaltyTiers) ? src.repPenaltyTiers : [])
    .slice(0, 150)
    .map((p, idx) => {
      if (!p || typeof p !== "object") return null;
      const productGroups = normGroups(p.productGroups);
      if (productGroups.length === 0) return null;
      const minPct = Number(p.minPct);
      const maxPct = Number(p.maxPct);
      const val = Number(p.value);
      return {
        id: String(p.id || `pt_${idx + 1}`).trim().slice(0, 80),
        zoneClass: String(p.zoneClass || "A").toUpperCase() === "B" ? "B" : "A",
        clientType: String(p.clientType || "retail").trim().slice(0, 40),
        productGroups,
        minPct: Number.isFinite(minPct) && minPct >= 0 ? minPct : 0,
        maxPct: Number.isFinite(maxPct) && maxPct >= 0 ? maxPct : 1,
        mode: VALID_PENALTY_MODES.has(p.mode) ? p.mode : "pct_of_achieved",
        value: Number.isFinite(val) && val >= 0 ? val : 0,
      };
    })
    .filter(Boolean);

  return { expectedWorkingDays, repTargets, repCommissionRates, repPenaltyTiers };
}

function sanitizeCommissionConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const numOr = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  let rawPeriods = [];
  if (Array.isArray(src.periods) && src.periods.length > 0) {
    rawPeriods = src.periods.slice(0, 60);
  } else {
    rawPeriods = [
      {
        id: "cp_default",
        effectiveFrom: "2026-01-01",
        note: "",
        wholesaleRate: src.wholesaleRate,
        retailZoneARatePerQty: src.retailZoneARatePerQty,
        retailZoneBRatePerQty: src.retailZoneBRatePerQty,
        specialProducts: src.specialProducts,
        zones: src.zones,
      },
    ];
  }

  const byStartDate = new Map();
  rawPeriods.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    const effFrom = String(p.effectiveFrom || "").trim();
    if (!DATE_PATTERN.test(effFrom)) {
      throw new HttpsError(
        "invalid-argument",
        `Commission period requires a valid effectiveFrom date (YYYY-MM-DD).`
      );
    }
    byStartDate.set(effFrom, {
      id: String(p.id || `cp_${effFrom.replace(/-/g, "")}_${idx + 1}`).trim().slice(0, 80),
      effectiveFrom: effFrom,
      effectiveTo: "",
      note: String(p.note || "").trim().slice(0, 200),
      wholesaleRate: numOr(p.wholesaleRate, 0.005),
      retailZoneARatePerQty: numOr(p.retailZoneARatePerQty, 1.0),
      retailZoneBRatePerQty: numOr(p.retailZoneBRatePerQty, 1.5),
      specialProducts: sanitizeSpecialProductsList(p.specialProducts),
      zones: sanitizeZonesList(p.zones),
      repScorecard: sanitizeRepScorecardConfig(p.repScorecard),
    });
  });

  const periods = Array.from(byStartDate.values()).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  if (periods.length === 0) {
    throw new HttpsError("invalid-argument", "At least one commission period is required.");
  }
  for (let i = 0; i < periods.length; i += 1) {
    periods[i].effectiveTo =
      i < periods.length - 1 ? subtractOneDayIso(periods[i + 1].effectiveFrom) : "";
  }

  const rentalDriverIds = Array.from(
    new Set([
      RENTAL_DRIVER_ID,
      ...(Array.isArray(src.rentalDriverIds) ? src.rentalDriverIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean),
    ])
  ).slice(0, 50);

  const rentalDriverNames = Array.from(
    new Set([
      "سائق ايجار",
      "سائق إيجار",
      "Rental Driver",
      ...(Array.isArray(src.rentalDriverNames) ? src.rentalDriverNames : [])
        .map((nm) => String(nm || "").trim())
        .filter(Boolean),
    ])
  ).slice(0, 50);

  const rentalVehicleIds = Array.from(
    new Set([
      RENTAL_VEHICLE_ID,
      ...(Array.isArray(src.rentalVehicleIds) ? src.rentalVehicleIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean),
    ])
  ).slice(0, 50);

  return {
    periods,
    rentalDriverIds,
    rentalDriverNames,
    rentalVehicleIds,
  };
}

export const hrSaveCommissionConfig = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr"]);
      if (!allowed) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_config.canConfigureHr permission."
        );
      }

      const config = sanitizeCommissionConfig(data.config || {});
      tx.set(
        db.collection("system_config").doc("hr_commissions_config"),
        {
          ...config,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserName,
        },
        { merge: false }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_save_commission_config",
        module: "hr",
        collectionName: "system_config",
        docId: "hr_commissions_config",
        actor,
        summary: `Updated HR commissions config (${config.periods.length} effective period(s))`,
      });

      return { ok: true, config };
    });
  }
);

export const hrSeedRentalPlaceholderAssets = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "employees", ["canCreate"]);
      if (!allowed) {
        throw new HttpsError(
          "permission-denied",
          "Missing employees.canCreate permission to seed rental placeholders."
        );
      }

      const drvRef = db.collection("employees").doc(RENTAL_DRIVER_ID);
      const vehRef = db.collection("vehicles").doc(RENTAL_VEHICLE_ID);
      const [drvSnap, vehSnap] = await tx.getAll(drvRef, vehRef);

      if (!drvSnap.exists) {
        tx.set(drvRef, {
          id: RENTAL_DRIVER_ID,
          employeeCode: "RENT-DRV",
          nameAr: "سائق إيجار",
          nameEn: "Rental Driver",
          isRentalPlaceholder: true,
          excludeFromPayroll: true,
          isSystemUser: false,
          status: "active",
          isActive: true,
          hrProfile: {
            jobTitle: "سائق إيجار خارجي",
            employeeCategory: "basic",
            contractType: "contractor",
            paymentMethod: "cash",
            notes: "عنصر نظام مستبعد تلقائياً من الرواتب والعمولات — يُستخدم مع سيارة الإيجار.",
          },
          createdAt: nowIso,
          createdBy: actor.effectiveUserName,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserName,
        });
      }

      if (!vehSnap.exists) {
        tx.set(vehRef, {
          id: RENTAL_VEHICLE_ID,
          code: "RENT-VEH",
          name: "سيارة إيجار",
          nameAr: "سيارة إيجار",
          nameEn: "Rental Vehicle",
          vehicleModel: "سيارة إيجار (Rental)",
          vehicleType: "truck",
          plateNumber: "إيجار / RENTAL",
          type: "truck",
          fuelType: "diesel",
          driverUserId: RENTAL_DRIVER_ID,
          driverName: "سائق إيجار",
          isRentalPlaceholder: true,
          status: "active",
          isActive: true,
          notes: "مركبة نظام مستبعدة تلقائياً من العمولات عند استخدامها مع سائق إيجار.",
          createdAt: nowIso,
          createdBy: actor.effectiveUserName,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserName,
        });
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_seed_rental_placeholders",
        module: "hr",
        collectionName: "employees",
        docId: RENTAL_DRIVER_ID,
        actor,
        summary: `Ensured rental placeholder assets (${RENTAL_DRIVER_ID}, ${RENTAL_VEHICLE_ID})`,
      });

      return {
        ok: true,
        driverCreated: !drvSnap.exists,
        vehicleCreated: !vehSnap.exists,
        driverId: RENTAL_DRIVER_ID,
        vehicleId: RENTAL_VEHICLE_ID,
      };
    });
  }
);

export const hrPushCommissionsToPayroll = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const monthKey = String(data.monthKey || "").trim().slice(0, 7);
    const rawEntries = Array.isArray(data.entries) ? data.entries : [];

    if (!MONTH_KEY_PATTERN.test(monthKey)) {
      throw new HttpsError("invalid-argument", "Valid monthKey (YYYY-MM) is required.");
    }
    if (rawEntries.length === 0) {
      throw new HttpsError("invalid-argument", "entries array cannot be empty.");
    }
    if (rawEntries.length > 100) {
      throw new HttpsError("invalid-argument", "Maximum 100 entries per push.");
    }

    const entriesByEmpId = new Map();
    for (const item of rawEntries) {
      if (!item || typeof item !== "object") continue;
      const empId = String(item.employeeId || "").trim();
      const amount = round2(item.amount);
      const description =
        String(item.description || "").trim().slice(0, 200) ||
        `عمولات عن شهر ${Number(monthKey.slice(5, 7))}`;
      if (!empId) {
        throw new HttpsError("invalid-argument", "Each entry requires employeeId.");
      }
      if (empId === RENTAL_DRIVER_ID) {
        throw new HttpsError("invalid-argument", "Cannot push commissions for Rental Driver placeholder.");
      }
      if (!(amount > 0)) {
        throw new HttpsError("invalid-argument", `Amount must be > 0 for employee ${empId}.`);
      }
      entriesByEmpId.set(empId, { employeeId: empId, amount, description });
    }

    if (entriesByEmpId.size === 0) {
      throw new HttpsError("invalid-argument", "No valid commission entries provided.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const compactMonth = monthKey.replace("-", "");
    const effectiveDate = `${monthKey}-28`;

    return db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]) ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAdjustments"]);
      if (!allowed) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_payroll.canRunPayroll or hr_attendance.canManageAdjustments permission."
        );
      }

      const entries = Array.from(entriesByEmpId.values());
      const empRefs = entries.map((e) => db.collection("employees").doc(e.employeeId));
      const empSnaps = await tx.getAll(...empRefs);

      const pushedIds = [];
      for (let i = 0; i < entries.length; i += 1) {
        const snap = empSnaps[i];
        if (!snap.exists) {
          throw new HttpsError("not-found", `Employee ${entries[i].employeeId} not found.`);
        }
        const empData = snap.data() || {};
        if (empData.isRentalPlaceholder || empData.excludeFromPayroll) {
          throw new HttpsError(
            "failed-precondition",
            `Employee ${entries[i].employeeId} is excluded from payroll.`
          );
        }

        const e = entries[i];
        const adjId = `ADJ-COMM-${compactMonth}-${e.employeeId}`;
        const rec = {
          id: adjId,
          employeeId: e.employeeId,
          employeeCode: String(empData.employeeCode || e.employeeId),
          employeeNameAr: String(empData.nameAr || empData.nameEn || e.employeeId),
          employeeNameEn: String(empData.nameEn || empData.nameAr || e.employeeId),
          departmentId: String(
            empData.departmentId ||
              (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") ||
              ""
          ),
          kind: "award",
          valueMode: "money",
          value: e.amount,
          monthKey,
          effectiveDate,
          reason: e.description,
          notes: "ترحيل تلقائي من تبويب العمولات",
          attachments: [],
          sourceType: "hr_commissions",
          status: "active",
          approverChain: [],
          createdByEmpId: "",
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.set(db.collection("hr_salary_adjustments").doc(adjId), rec, { merge: true });
        pushedIds.push(adjId);
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_push_commissions_to_payroll",
        module: "hr",
        collectionName: "hr_salary_adjustments",
        docId: `COMM-${monthKey}`,
        actor,
        summary: `Pushed ${pushedIds.length} commission award(s) to payroll for ${monthKey}`,
        details: { monthKey, count: pushedIds.length, adjIds: pushedIds },
      });

      return { ok: true, count: pushedIds.length, adjIds: pushedIds };
    });
  }
);
