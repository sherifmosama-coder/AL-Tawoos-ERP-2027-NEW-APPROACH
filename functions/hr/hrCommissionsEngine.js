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

const VALID_CLIENT_STATUSES = new Set(["all", "new", "reactivated"]);

function sanitizeRepScorecardConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const expected = Number(src.expectedWorkingDays);
  const expectedWorkingDays = Number.isFinite(expected) && expected > 0 ? Math.round(expected) : 25;

  const rules = (Array.isArray(src.rules) ? src.rules : [])
    .slice(0, 200)
    .map((r, idx) => {
      if (!r || typeof r !== "object") return null;
      const categoryIds = Array.isArray(r.categoryIds)
        ? Array.from(new Set(r.categoryIds.map((c) => String(c || "").trim().slice(0, 80)).filter(Boolean))).slice(0, 50)
        : [];
      const target = Number(r.target);
      const r1 = Number(r.rate1);
      const r2 = r.rate2 !== undefined && r.rate2 !== null && r.rate2 !== "" ? Number(r.rate2) : r1;
      const ovT =
        r.overAchieveThreshold !== undefined && r.overAchieveThreshold !== null && r.overAchieveThreshold !== ""
          ? Number(r.overAchieveThreshold)
          : null;
      const ovR =
        r.overAchieveRate !== undefined && r.overAchieveRate !== null && r.overAchieveRate !== ""
          ? Number(r.overAchieveRate)
          : null;
      const rawStatus = String(r.clientStatus || "all").trim().toLowerCase();
      const penaltyTiers = (Array.isArray(r.penaltyTiers) ? r.penaltyTiers : [])
        .slice(0, 20)
        .map((pt, pIdx) => {
          if (!pt || typeof pt !== "object") return null;
          const minPct = Number(pt.minPct);
          const maxPct = Number(pt.maxPct);
          const val = Number(pt.value);
          return {
            id: String(pt.id || `pt_${pIdx + 1}`).trim().slice(0, 80),
            minPct: Number.isFinite(minPct) && minPct >= 0 ? minPct : 0,
            maxPct: Number.isFinite(maxPct) && maxPct >= 0 ? maxPct : 1,
            mode: VALID_PENALTY_MODES.has(pt.mode) ? pt.mode : "pct_of_achieved",
            value: Number.isFinite(val) && val >= 0 ? val : 0,
          };
        })
        .filter(Boolean);

      return {
        id: String(r.id || `rule_${idx + 1}`).trim().slice(0, 80),
        zoneClass: String(r.zoneClass || "A").toUpperCase() === "B" ? "B" : "A",
        segmentId: String(r.segmentId || "").trim().slice(0, 80),
        clientStatus: VALID_CLIENT_STATUSES.has(rawStatus) ? rawStatus : "all",
        categoryIds,
        metric: String(r.metric || "QTY").toUpperCase() === "VALUE" ? "VALUE" : "QTY",
        target: Number.isFinite(target) && target >= 0 ? target : 0,
        rate1: Number.isFinite(r1) && r1 >= 0 ? r1 : 0,
        rate2: Number.isFinite(r2) && r2 >= 0 ? r2 : 0,
        overAchieveThreshold: Number.isFinite(ovT) && ovT > 0 ? ovT : null,
        overAchieveRate: Number.isFinite(ovR) && ovR >= 0 ? ovR : null,
        penaltyTiers,
      };
    })
    .filter(Boolean);

  return { expectedWorkingDays, rules };
}

function stitchPeriods(periods = []) {
  const sorted = periods.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  for (let i = 0; i < sorted.length; i += 1) {
    sorted[i].effectiveTo =
      i < sorted.length - 1 ? subtractOneDayIso(sorted[i + 1].effectiveFrom) : "";
  }
  return sorted;
}

const VALID_DEDICATED_CATEGORIES = new Set(["basic", "pro", "all"]);
const VALID_LOADING_ROUNDING_MODES = new Set(["ceil_int", "round2"]);

function sanitizeLoadingPeriods(rawList, numOr) {
  const srcList =
    Array.isArray(rawList) && rawList.length > 0
      ? rawList.slice(0, 60)
      : [
          {
            id: "lp_20260101",
            effectiveFrom: "2026-01-01",
            note: "",
            loadingRatePerKg: 0.01,
            offloadingRatePerKg: 0.005,
            nonCoreMultiplier: 3,
            dedicatedDepartmentIds: ["DEPT-WH"],
            dedicatedCategory: "basic",
            roundingMode: "ceil_int",
          },
        ];

  const byDate = new Map();
  srcList.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    const effFrom = String(p.effectiveFrom || "").trim();
    if (!DATE_PATTERN.test(effFrom)) {
      throw new HttpsError(
        "invalid-argument",
        "Loading commission period requires a valid effectiveFrom date (YYYY-MM-DD)."
      );
    }
    const rawDeptIds = Array.isArray(p.dedicatedDepartmentIds)
      ? Array.from(
          new Set(
            p.dedicatedDepartmentIds
              .map((d) => String(d || "").trim().slice(0, 80))
              .filter(Boolean)
          )
        ).slice(0, 30)
      : [];
    const dedicatedDepartmentIds = rawDeptIds.length > 0 ? rawDeptIds : ["DEPT-WH"];
    const rawCat = String(p.dedicatedCategory || "basic").trim().toLowerCase();
    const rawRound = String(p.roundingMode || "ceil_int").trim().toLowerCase();

    byDate.set(effFrom, {
      id: String(p.id || `lp_${effFrom.replace(/-/g, "")}_${idx + 1}`).trim().slice(0, 80),
      effectiveFrom: effFrom,
      effectiveTo: "",
      note: String(p.note || "").trim().slice(0, 200),
      loadingRatePerKg: numOr(p.loadingRatePerKg, 0.01),
      offloadingRatePerKg: numOr(p.offloadingRatePerKg, 0.005),
      nonCoreMultiplier: numOr(p.nonCoreMultiplier, 3),
      dedicatedDepartmentIds,
      dedicatedCategory: VALID_DEDICATED_CATEGORIES.has(rawCat) ? rawCat : "basic",
      roundingMode: VALID_LOADING_ROUNDING_MODES.has(rawRound) ? rawRound : "ceil_int",
    });
  });

  const loadingPeriods = stitchPeriods(Array.from(byDate.values()));
  if (loadingPeriods.length === 0) {
    throw new HttpsError("invalid-argument", "At least one loading commission period is required.");
  }
  return loadingPeriods;
}

function sanitizeQualityPeriods(rawList, numOr) {
  const srcList =
    Array.isArray(rawList) && rawList.length > 0
      ? rawList.slice(0, 60)
      : [
          {
            id: "qp_20260101",
            effectiveFrom: "2026-01-01",
            note: "",
            ratePerUnit: 1,
            qcPoolPct: 0.7,
            productionPoolPct: 0.3,
            productionDepartmentIds: ["DEPT-PROD"],
            roundingMode: "ceil_int",
          },
        ];

  const byDate = new Map();
  srcList.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    const effFrom = String(p.effectiveFrom || "").trim();
    if (!DATE_PATTERN.test(effFrom)) {
      throw new HttpsError(
        "invalid-argument",
        "Quality commission period requires a valid effectiveFrom date (YYYY-MM-DD)."
      );
    }
    const rawDeptIds = Array.isArray(p.productionDepartmentIds)
      ? Array.from(
          new Set(
            p.productionDepartmentIds
              .map((d) => String(d || "").trim().slice(0, 80))
              .filter(Boolean)
          )
        ).slice(0, 30)
      : [];
    const productionDepartmentIds = rawDeptIds.length > 0 ? rawDeptIds : ["DEPT-PROD"];
    const rawRound = String(p.roundingMode || "ceil_int").trim().toLowerCase();
    const clampPct = (val, fb) => {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) return fb;
      return n > 1 ? 1 : n;
    };

    byDate.set(effFrom, {
      id: String(p.id || `qp_${effFrom.replace(/-/g, "")}_${idx + 1}`).trim().slice(0, 80),
      effectiveFrom: effFrom,
      effectiveTo: "",
      note: String(p.note || "").trim().slice(0, 200),
      ratePerUnit: numOr(p.ratePerUnit, 1),
      qcPoolPct: clampPct(p.qcPoolPct, 0.7),
      productionPoolPct: clampPct(p.productionPoolPct, 0.3),
      productionDepartmentIds,
      roundingMode: VALID_LOADING_ROUNDING_MODES.has(rawRound) ? rawRound : "ceil_int",
    });
  });

  const qualityPeriods = stitchPeriods(Array.from(byDate.values()));
  if (qualityPeriods.length === 0) {
    throw new HttpsError("invalid-argument", "At least one quality commission period is required.");
  }
  return qualityPeriods;
}

function sanitizeCommissionConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const numOr = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  const legacyPeriods = Array.isArray(src.periods) && src.periods.length > 0 ? src.periods.slice(0, 60) : [];

  const rawDelivery =
    Array.isArray(src.deliveryPeriods) && src.deliveryPeriods.length > 0
      ? src.deliveryPeriods.slice(0, 60)
      : legacyPeriods.length > 0
      ? legacyPeriods
      : [
          {
            id: "dp_default",
            effectiveFrom: "2026-01-01",
            note: "",
            wholesaleRate: src.wholesaleRate,
            retailZoneARatePerQty: src.retailZoneARatePerQty,
            retailZoneBRatePerQty: src.retailZoneBRatePerQty,
            specialProducts: src.specialProducts,
            zones: src.zones,
          },
        ];

  const delByDate = new Map();
  rawDelivery.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    const effFrom = String(p.effectiveFrom || "").trim();
    if (!DATE_PATTERN.test(effFrom)) {
      throw new HttpsError(
        "invalid-argument",
        "Delivery commission period requires a valid effectiveFrom date (YYYY-MM-DD)."
      );
    }
    delByDate.set(effFrom, {
      id: String(p.id || `dp_${effFrom.replace(/-/g, "")}_${idx + 1}`).trim().slice(0, 80),
      effectiveFrom: effFrom,
      effectiveTo: "",
      note: String(p.note || "").trim().slice(0, 200),
      wholesaleRate: numOr(p.wholesaleRate, 0.005),
      retailZoneARatePerQty: numOr(p.retailZoneARatePerQty, 1.0),
      retailZoneBRatePerQty: numOr(p.retailZoneBRatePerQty, 1.5),
      specialProducts: sanitizeSpecialProductsList(p.specialProducts),
      zones: sanitizeZonesList(p.zones),
    });
  });

  const deliveryPeriods = stitchPeriods(Array.from(delByDate.values()));
  if (deliveryPeriods.length === 0) {
    throw new HttpsError("invalid-argument", "At least one delivery commission period is required.");
  }

  const rawSales =
    Array.isArray(src.salesPeriods) && src.salesPeriods.length > 0
      ? src.salesPeriods.slice(0, 60)
      : legacyPeriods.length > 0
      ? legacyPeriods
      : [
          {
            id: "sp_default",
            effectiveFrom: "2026-01-01",
            note: "",
            zones: src.zones,
            repScorecard: src.repScorecard || { expectedWorkingDays: 25, rules: [] },
          },
        ];

  const slsByDate = new Map();
  rawSales.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    const effFrom = String(p.effectiveFrom || "").trim();
    if (!DATE_PATTERN.test(effFrom)) {
      throw new HttpsError(
        "invalid-argument",
        "Sales commission period requires a valid effectiveFrom date (YYYY-MM-DD)."
      );
    }
    slsByDate.set(effFrom, {
      id: String(p.id || `sp_${effFrom.replace(/-/g, "")}_${idx + 1}`).trim().slice(0, 80),
      effectiveFrom: effFrom,
      effectiveTo: "",
      note: String(p.note || "").trim().slice(0, 200),
      zones: sanitizeZonesList(p.zones),
      repScorecard: sanitizeRepScorecardConfig(p.repScorecard),
    });
  });

  const salesPeriods = stitchPeriods(Array.from(slsByDate.values()));
  if (salesPeriods.length === 0) {
    throw new HttpsError("invalid-argument", "At least one sales commission period is required.");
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

  const loadingPeriods = sanitizeLoadingPeriods(src.loadingPeriods, numOr);
  const qualityPeriods = sanitizeQualityPeriods(src.qualityPeriods, numOr);

  return {
    deliveryPeriods,
    salesPeriods,
    loadingPeriods,
    qualityPeriods,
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
      const reqScope = String(data.scope || "").trim().toLowerCase();
      const scopeConfigKeys =
        reqScope === "delivery"
          ? ["canConfigureDelivery"]
          : reqScope === "sales"
          ? ["canConfigureSales"]
          : reqScope === "loading"
          ? ["canConfigureLoading"]
          : reqScope === "quality"
          ? ["canConfigureQuality"]
          : [
              "canConfigureDelivery",
              "canConfigureSales",
              "canConfigureLoading",
              "canConfigureQuality",
            ];
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_commissions", scopeConfigKeys) ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr"]);
      if (!allowed) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_commissions configure permission or hr_config.canConfigureHr permission."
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
        summary: `Updated HR commissions config (${config.deliveryPeriods.length} delivery, ${config.salesPeriods.length} sales, ${config.loadingPeriods.length} loading, ${config.qualityPeriods.length} quality period(s))`,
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
    const rawScope = String(data.scope || "combined").trim().toLowerCase();
    const scope =
      rawScope === "delivery" ||
      rawScope === "sales" ||
      rawScope === "loading" ||
      rawScope === "quality"
        ? rawScope
        : "combined";
    const idPrefix =
      scope === "delivery"
        ? "ADJ-COMM-DEL"
        : scope === "sales"
        ? "ADJ-COMM-SLS"
        : scope === "loading"
        ? "ADJ-COMM-LDG"
        : scope === "quality"
        ? "ADJ-COMM-QLT"
        : "ADJ-COMM";
    const sourceType =
      scope === "delivery"
        ? "hr_commissions_delivery"
        : scope === "sales"
        ? "hr_commissions_sales"
        : scope === "loading"
        ? "hr_commissions_loading"
        : scope === "quality"
        ? "hr_commissions_quality"
        : "hr_commissions";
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
      const pushKeys =
        scope === "delivery"
          ? ["canConfigureDelivery"]
          : scope === "sales"
          ? ["canConfigureSales"]
          : scope === "loading"
          ? ["canConfigureLoading"]
          : scope === "quality"
          ? ["canConfigureQuality"]
          : [
              "canConfigureDelivery",
              "canConfigureSales",
              "canConfigureLoading",
              "canConfigureQuality",
            ];
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_commissions", pushKeys) ||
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
        const adjId = `${idPrefix}-${compactMonth}-${e.employeeId}`;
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
          notes:
            scope === "delivery"
              ? "ترحيل تلقائي من تبويب عمولات التوصيل"
              : scope === "sales"
              ? "ترحيل تلقائي من تبويب عمولات المبيعات"
              : scope === "loading"
              ? "ترحيل تلقائي من تبويب عمولات التحميل"
              : scope === "quality"
              ? "ترحيل تلقائي من تبويب عمولات جودة الإنتاج"
              : "ترحيل تلقائي من تبويب العمولات",
          attachments: [],
          sourceType,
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

function sanitizeQualityDayOverrides(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const excludedIds = Array.from(
    new Set(
      (Array.isArray(src.excludedIds) ? src.excludedIds : [])
        .map((id) => String(id || "").trim().slice(0, 80))
        .filter(Boolean)
    )
  ).slice(0, 100);
  const addedIds = Array.from(
    new Set(
      (Array.isArray(src.addedIds) ? src.addedIds : [])
        .map((id) => String(id || "").trim().slice(0, 80))
        .filter(Boolean)
    )
  ).slice(0, 100);

  const roleOverrides = {};
  if (src.roleOverrides && typeof src.roleOverrides === "object") {
    Object.entries(src.roleOverrides)
      .slice(0, 100)
      .forEach(([id, role]) => {
        const cid = String(id || "").trim().slice(0, 80);
        const cr = String(role || "").trim().toLowerCase();
        if (cid && (cr === "qc_inspector" || cr === "production")) {
          roleOverrides[cid] = cr;
        }
      });
  }

  const qcWeightOverrides = {};
  if (src.qcWeightOverrides && typeof src.qcWeightOverrides === "object") {
    Object.entries(src.qcWeightOverrides)
      .slice(0, 100)
      .forEach(([id, val]) => {
        const cid = String(id || "").trim().slice(0, 80);
        if (!cid || val === "" || val === null || val === undefined) return;
        const n = Number(val);
        if (Number.isFinite(n) && n >= 0) qcWeightOverrides[cid] = round2(n);
      });
  }

  const egpOverrides = {};
  if (src.egpOverrides && typeof src.egpOverrides === "object") {
    Object.entries(src.egpOverrides)
      .slice(0, 100)
      .forEach(([id, val]) => {
        const cid = String(id || "").trim().slice(0, 80);
        if (!cid || val === "" || val === null || val === undefined) return;
        const n = Number(val);
        if (Number.isFinite(n) && n >= 0) egpOverrides[cid] = round2(n);
      });
  }

  const hasOverrides =
    excludedIds.length > 0 ||
    addedIds.length > 0 ||
    Object.keys(roleOverrides).length > 0 ||
    Object.keys(qcWeightOverrides).length > 0 ||
    Object.keys(egpOverrides).length > 0;

  return {
    overrides: {
      excludedIds,
      addedIds,
      roleOverrides,
      qcWeightOverrides,
      egpOverrides,
    },
    hasOverrides,
  };
}

export const hrSaveQualityDailyLog = onCall(
  { region: "me-central1", cors: ALLOWED_CORS_ORIGINS, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const date = String(data.date || "").trim().slice(0, 10);
    if (!DATE_PATTERN.test(date)) {
      throw new HttpsError("invalid-argument", "Valid date (YYYY-MM-DD) is required.");
    }

    const shouldDelete = Boolean(data.delete);
    const count = shouldDelete ? 0 : Number(data.count || 0);
    if (!shouldDelete && (!Number.isFinite(count) || count < 0)) {
      throw new HttpsError("invalid-argument", "count must be a non-negative finite number.");
    }
    const notes = String(data.notes || "").trim().slice(0, 300);
    const { overrides, hasOverrides } = sanitizeQualityDayOverrides(data.overrides);

    const year = date.slice(0, 4);
    const docId = `hr_commissions_quality_logs_${year}`;
    const db = getFirestore();
    const nowIso = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "work_orders", [
          "canCreate",
          "canEdit",
          "canRegisterPallet",
          "canCloseShift",
        ]) ||
        hasServerModuleAction(permsData, caller, "hr_commissions", [
          "canConfigureQuality",
        ]) ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr"]);
      if (!allowed) {
        throw new HttpsError(
          "permission-denied",
          "Missing work_orders or hr_commissions permission to log daily quality counts."
        );
      }

      const ref = db.collection("system_config").doc(docId);
      const snap = await tx.get(ref);
      const existing = snap.exists ? snap.data() || {} : {};
      const days =
        existing.days && typeof existing.days === "object" ? { ...existing.days } : {};

      const isRemove = shouldDelete || (count === 0 && !hasOverrides && !notes);
      if (isRemove) {
        delete days[date];
      } else {
        days[date] = {
          date,
          count: round2(count),
          notes,
          overrides,
          updatedBy: actor.effectiveUserName,
          updatedAt: nowIso,
        };
      }

      tx.set(
        ref,
        {
          year,
          days,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserName,
        },
        { merge: false }
      );

      writeAuditLogInTx(tx, db, {
        action: isRemove ? "hr_delete_quality_daily_log" : "hr_save_quality_daily_log",
        module: "hr",
        collectionName: "system_config",
        docId,
        actor,
        summary: isRemove
          ? `Cleared quality daily log for ${date}`
          : `Saved quality daily log for ${date}: ${round2(count)}${hasOverrides ? " (with overrides)" : ""}`,
        details: { date, count: shouldDelete ? 0 : round2(count), notes, hasOverrides },
      });

      return { ok: true, date, count: shouldDelete ? 0 : round2(count), removed: isRemove, hasOverrides };
    });
  }
);
