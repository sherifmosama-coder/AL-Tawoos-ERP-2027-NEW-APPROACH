/**
 * Server-Side Atomic HR Config & Insurance Engine (Drop 2)
 * - `hrSaveConfig`: persists `system_config/hr_config` (work policies, Egyptian holidays,
 *   Law 148/2019 social insurance periods, GL account links).
 * - `hrUpsertSocialInsuranceRecord`: prevents overlapping active insurance periods per employee,
 *   persists `hr_insurance_records/{recordId}`, and updates `employees/{empId}.hrProfile.socialInsurance`.
 * - `hrDeleteSocialInsuranceRecord`: deletes record and clears summary on employee if matched.
 * - `hrUpdateMedicalInsurance`: atomically updates `employees/{empId}.hrProfile.medicalInsurance`.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import {
  normalizeHrConfig,
  validateSocialInsuranceLawPeriods,
  normalizeLeaveEntitlementPeriods,
  validateLeavePeriodOverlap,
  normalizeOpeningLeaveCarryover,
  computeOpeningCarryoverClearance,
  computeLeaveEncashmentAmount,
  computeEmployeeLeaveBalances,
} from "./hrDrop2And3Helpers.js";
import { normalizeSalaryStructure } from "./hrPayrollHelpers.js";

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function syncLegacyLeaveEntitlements(periods = [], todayIso = "") {
  const cleanToday = todayIso || new Date().toISOString().slice(0, 10);
  const active =
    periods.find((p) => p.startDate <= cleanToday && cleanToday <= p.endDate) ||
    periods[0] ||
    null;
  return {
    annual: active ? Math.max(0, round2(active.annual)) : 0,
    casual: active ? Math.max(0, round2(active.casual)) : 0,
    sick: active ? Math.max(0, round2(active.sick)) : 0,
  };
}

function toIsoDate(val) {
  return String(val || "").trim().slice(0, 10);
}

function periodsOverlap(aStart, aEnd, bStart, bEnd) {
  const s1 = toIsoDate(aStart) || "0000-01-01";
  const e1 = toIsoDate(aEnd) || "9999-12-31";
  const s2 = toIsoDate(bStart) || "0000-01-01";
  const e2 = toIsoDate(bEnd) || "9999-12-31";
  return s1 <= e2 && s2 <= e1;
}

/**
 * Atomic upsert of `system_config/hr_config`.
 */
export const hrSaveConfig = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const rawConfig = data.config && typeof data.config === "object" ? data.config : null;
    if (!rawConfig) {
      throw new HttpsError("invalid-argument", "config object is required.");
    }
    const normalized = normalizeHrConfig(rawConfig);
    const rateCheck = validateSocialInsuranceLawPeriods(normalized.socialInsuranceRates);
    if (!rateCheck.valid) {
      throw new HttpsError(
        "invalid-argument",
        `Invalid social insurance law periods: ${rateCheck.errors.join(" | ")}`
      );
    }
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const cfgRef = db.collection("system_config").doc("hr_config");
      const [permsSnap, prevSnap] = await Promise.all([tx.get(permsRef), tx.get(cfgRef)]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};

      const canConfigure =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr"]);
      if (!canConfigure) {
        throw new HttpsError("permission-denied", "Missing hr_config.canConfigureHr permission.");
      }

      const prev = prevSnap.exists ? prevSnap.data() || null : null;
      tx.set(cfgRef, {
        ...normalized,
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      });

      writeAuditLogInTx(tx, db, {
        action: "hr_config_updated",
        module: "hr",
        collectionName: "system_config",
        docId: "hr_config",
        actor,
        summary: `Updated HR config (${normalized.socialInsuranceRates.length} rate period(s), ${normalized.workPolicies.officialHolidays.length} holiday(s))`,
        before: prev
          ? {
              ratePeriods: Array.isArray(prev.socialInsuranceRates) ? prev.socialInsuranceRates.length : 0,
              holidays: Array.isArray(prev.workPolicies?.officialHolidays)
                ? prev.workPolicies.officialHolidays.length
                : 0,
            }
          : null,
        after: {
          ratePeriods: normalized.socialInsuranceRates.length,
          holidays: normalized.workPolicies.officialHolidays.length,
          glLinks: normalized.glLinks,
        },
      });
    });

    return { success: true, config: normalized };
  }
);

/**
 * Atomic upsert of `hr_insurance_records/{recordId}` with overlap check and employee summary sync.
 */
export const hrUpsertSocialInsuranceRecord = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const payload = data.record && typeof data.record === "object" ? data.record : null;
    if (!payload) {
      throw new HttpsError("invalid-argument", "record payload is required.");
    }
    const employeeId = String(payload.employeeId || "").trim();
    const startDate = toIsoDate(payload.startDate);
    const endDate = toIsoDate(payload.endDate);
    const insurableWage = Number(payload.insurableWage);
    const status = ["active", "ended", "cancelled"].includes(String(payload.status || "active").toLowerCase())
      ? String(payload.status || "active").toLowerCase()
      : "active";

    if (!employeeId || !startDate) {
      throw new HttpsError("invalid-argument", "employeeId and startDate are required.");
    }
    if (endDate && endDate < startDate) {
      throw new HttpsError("invalid-argument", "endDate cannot be earlier than startDate.");
    }
    if (!Number.isFinite(insurableWage) || insurableWage < 0) {
      throw new HttpsError("invalid-argument", "insurableWage must be a non-negative number.");
    }

    const recordId = String(data.recordId || payload.id || `SI-${employeeId}-${startDate}`).replace(/[^a-zA-Z0-9_-]/g, "_");
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const empRef = db.collection("employees").doc(employeeId);
      const recRef = db.collection("hr_insurance_records").doc(recordId);
      const existingQ = db.collection("hr_insurance_records").where("employeeId", "==", employeeId);

      const [permsSnap, empSnap, recSnap, empRecsSnap] = await Promise.all([
        tx.get(permsRef),
        tx.get(empRef),
        tx.get(recRef),
        tx.get(existingQ),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_insurance", ["canManageSocialInsurance"]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_insurance.canManageSocialInsurance permission."
        );
      }

      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      if (status === "active") {
        for (const docSnap of empRecsSnap.docs) {
          if (docSnap.id === recordId) continue;
          const other = docSnap.data() || {};
          if (String(other.status || "active").toLowerCase() !== "active") continue;
          if (periodsOverlap(startDate, endDate, other.startDate, other.endDate)) {
            throw new HttpsError(
              "failed-precondition",
              `Active social insurance period overlaps with existing record ${docSnap.id} (${other.startDate} → ${other.endDate || "open"}).`
            );
          }
        }
      }

      const empData = empSnap.data() || {};
      const prevRec = recSnap.exists ? recSnap.data() || null : null;
      const writeRec = {
        id: recordId,
        employeeId,
        employeeCode: String(payload.employeeCode || empData.employeeCode || employeeId),
        employeeNameAr: String(payload.employeeNameAr || empData.nameAr || empData.nameEn || employeeId),
        employeeNameEn: String(payload.employeeNameEn || empData.nameEn || empData.nameAr || employeeId),
        departmentId: String(payload.departmentId || empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""),
        insuranceNumber: String(payload.insuranceNumber || "").trim(),
        startDate,
        endDate,
        insurableWage: Math.round(insurableWage * 100) / 100,
        status,
        form1Submitted: Boolean(payload.form1Submitted),
        form1Date: toIsoDate(payload.form1Date),
        form6Submitted: Boolean(payload.form6Submitted),
        form6Date: toIsoDate(payload.form6Date),
        notes: String(payload.notes || "").trim(),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      if (!recSnap.exists) {
        writeRec.createdAt = nowIso;
        writeRec.createdBy = actor.effectiveUserId;
      }

      tx.set(recRef, writeRec, { merge: true });

      const currentHr = empData.hrProfile && typeof empData.hrProfile === "object" ? empData.hrProfile : {};
      const currentSummary = currentHr.socialInsurance && typeof currentHr.socialInsurance === "object" ? currentHr.socialInsurance : {};
      if (status === "active" || currentSummary.activeRecordId === recordId) {
        tx.set(
          empRef,
          {
            hrProfile: {
              socialInsurance: {
                insuranceNumber: writeRec.insuranceNumber,
                status: writeRec.status,
                activeRecordId: writeRec.status === "active" ? recordId : "",
                insurableWage: writeRec.insurableWage,
                startDate: writeRec.startDate,
                endDate: writeRec.endDate,
              },
            },
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: prevRec ? "hr_social_insurance_updated" : "hr_social_insurance_created",
        module: "hr",
        collectionName: "hr_insurance_records",
        docId: recordId,
        actor,
        summary: `${prevRec ? "Updated" : "Created"} social insurance record for ${employeeId} (${startDate} → ${endDate || "open"})`,
        before: prevRec ? { insurableWage: prevRec.insurableWage, status: prevRec.status, endDate: prevRec.endDate } : null,
        after: { insurableWage: writeRec.insurableWage, status: writeRec.status, endDate: writeRec.endDate },
      });
    });

    return { success: true, recordId };
  }
);

/**
 * Deletes a social insurance record and clears employee summary if it referenced this record.
 */
export const hrDeleteSocialInsuranceRecord = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const recordId = String(data.recordId || "").trim();
    if (!recordId) {
      throw new HttpsError("invalid-argument", "recordId is required.");
    }
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const recRef = db.collection("hr_insurance_records").doc(recordId);
      const [permsSnap, recSnap] = await Promise.all([tx.get(permsRef), tx.get(recRef)]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};

      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_insurance", ["canManageSocialInsurance"]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_insurance.canManageSocialInsurance permission."
        );
      }

      if (!recSnap.exists) return;
      const prev = recSnap.data() || {};
      const employeeId = String(prev.employeeId || "").trim();
      let empSnap = null;
      const empRef = employeeId ? db.collection("employees").doc(employeeId) : null;
      if (empRef) {
        empSnap = await tx.get(empRef);
      }

      tx.delete(recRef);

      if (empRef && empSnap?.exists) {
        const empData = empSnap.data() || {};
        if (empData?.hrProfile?.socialInsurance?.activeRecordId === recordId) {
          tx.set(
            empRef,
            {
              hrProfile: {
                socialInsurance: {
                  insuranceNumber: prev.insuranceNumber || "",
                  status: "none",
                  activeRecordId: "",
                  insurableWage: 0,
                  startDate: "",
                  endDate: "",
                },
              },
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_social_insurance_deleted",
        module: "hr",
        collectionName: "hr_insurance_records",
        docId: recordId,
        actor,
        summary: `Deleted social insurance record ${recordId} for ${employeeId}`,
        before: { employeeId, startDate: prev.startDate, insurableWage: prev.insurableWage },
        after: null,
      });
    });

    return { success: true, recordId };
  }
);

/**
 * Atomic update of `employees/{employeeId}.hrProfile.medicalInsurance`.
 */
export const hrUpdateMedicalInsurance = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeId = String(data.employeeId || "").trim();
    const med = data.medicalInsurance && typeof data.medicalInsurance === "object" ? data.medicalInsurance : null;
    if (!employeeId || !med) {
      throw new HttpsError("invalid-argument", "employeeId and medicalInsurance are required.");
    }
    const nowIso = new Date().toISOString();

    const cleanMed = {
      enrolled: Boolean(med.enrolled),
      provider: String(med.provider || "").trim(),
      policyNumber: String(med.policyNumber || "").trim(),
      cardNumber: String(med.cardNumber || "").trim(),
      expiryDate: toIsoDate(med.expiryDate),
      notes: String(med.notes || "").trim(),
    };

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const empRef = db.collection("employees").doc(employeeId);
      const [permsSnap, empSnap] = await Promise.all([tx.get(permsRef), tx.get(empRef)]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};

      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_insurance", ["canManageMedicalInsurance"]) ||
        hasServerModuleAction(permsData, caller, "employees", ["canEditMedicalInsurance"]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_insurance.canManageMedicalInsurance or employees.canEditMedicalInsurance permission."
        );
      }

      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }
      const prevMed = empSnap.data()?.hrProfile?.medicalInsurance || null;

      tx.set(
        empRef,
        {
          hrProfile: {
            medicalInsurance: cleanMed,
          },
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_medical_insurance_updated",
        module: "hr",
        collectionName: "employees",
        docId: employeeId,
        actor,
        summary: `Updated medical insurance for ${employeeId} (${cleanMed.enrolled ? cleanMed.provider || "Enrolled" : "Not enrolled"})`,
        before: prevMed,
        after: cleanMed,
      });
    });

    return { success: true, employeeId, medicalInsurance: cleanMed };
  }
);

/**
 * Full-replace Excel import for `hr_insurance_records`.
 * Validates every row (valid employee, non-negative wage, no overlapping active periods),
 * deletes existing records, writes all uploaded rows, and syncs employee summaries.
 */
export const hrImportSocialInsuranceBatch = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const rawRows = Array.isArray(data.rows) ? data.rows : null;
    if (!rawRows) {
      throw new HttpsError("invalid-argument", "rows array is required.");
    }
    if (rawRows.length > 500) {
      throw new HttpsError("invalid-argument", "Maximum 500 rows per import batch.");
    }
    const nowIso = new Date().toISOString();

    let importedCount = 0;
    let deletedCount = 0;

    await db.runTransaction(async (tx) => {
      const [permsSnap, empsSnap, oldRecsSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_insurance_records")),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_insurance", ["canManageSocialInsurance"]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_insurance.canManageSocialInsurance permission."
        );
      }

      const empById = new Map();
      const empByCode = new Map();
      empsSnap.docs.forEach((d) => {
        const e = { id: d.id, ...(d.data() || {}) };
        empById.set(d.id, e);
        if (e.employeeCode) {
          empByCode.set(String(e.employeeCode).trim().toUpperCase(), e);
        }
      });

      const prepared = [];
      const activeByEmp = new Map();

      for (let i = 0; i < rawRows.length; i += 1) {
        const r = rawRows[i] || {};
        const rawEmpKey = String(r.employeeId || r.employeeCode || "").trim();
        const emp =
          empById.get(rawEmpKey) ||
          empByCode.get(rawEmpKey.toUpperCase()) ||
          null;
        if (!emp) {
          throw new HttpsError("invalid-argument", `Row ${i + 1}: Employee "${rawEmpKey}" not found.`);
        }
        const startDate = toIsoDate(r.startDate);
        const endDate = toIsoDate(r.endDate);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
          throw new HttpsError("invalid-argument", `Row ${i + 1}: Valid startDate (YYYY-MM-DD) is required.`);
        }
        if (endDate && (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate)) {
          throw new HttpsError("invalid-argument", `Row ${i + 1}: Invalid endDate (${endDate}).`);
        }
        const insurableWage = Number(r.insurableWage);
        if (!Number.isFinite(insurableWage) || insurableWage < 0) {
          throw new HttpsError("invalid-argument", `Row ${i + 1}: insurableWage must be >= 0.`);
        }
        const status = ["active", "ended", "cancelled"].includes(String(r.status || "active").toLowerCase())
          ? String(r.status || "active").toLowerCase()
          : "active";

        if (status === "active") {
          const list = activeByEmp.get(emp.id) || [];
          for (const prev of list) {
            if (periodsOverlap(startDate, endDate, prev.startDate, prev.endDate)) {
              throw new HttpsError(
                "failed-precondition",
                `Row ${i + 1}: Overlapping active period for ${emp.employeeCode || emp.id} (${startDate} ↔ ${prev.startDate}).`
              );
            }
          }
          list.push({ startDate, endDate });
          activeByEmp.set(emp.id, list);
        }

        const recordId = String(
          r.id || `SI-${emp.id}-${startDate}-${i + 1}`
        ).replace(/[^a-zA-Z0-9_-]/g, "_");

        prepared.push({
          id: recordId,
          employeeId: emp.id,
          employeeCode: String(emp.employeeCode || emp.id),
          employeeNameAr: String(emp.nameAr || emp.nameEn || emp.id),
          employeeNameEn: String(emp.nameEn || emp.nameAr || emp.id),
          departmentId: String(
            emp.departmentId || (Array.isArray(emp.departmentIds) ? emp.departmentIds[0] : "") || ""
          ),
          insuranceNumber: String(r.insuranceNumber || "").trim(),
          startDate,
          endDate,
          insurableWage: Math.round(insurableWage * 100) / 100,
          status,
          form1Submitted: Boolean(r.form1Submitted),
          form1Date: toIsoDate(r.form1Date),
          form6Submitted: Boolean(r.form6Submitted),
          form6Date: toIsoDate(r.form6Date),
          notes: String(r.notes || "").trim(),
          createdAt: nowIso,
          createdBy: actor.effectiveUserId,
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserId,
          updatedByName: actor.effectiveUserName,
        });
      }

      // Delete old records (replace-all mode)
      const affectedEmpIds = new Set();
      oldRecsSnap.docs.forEach((d) => {
        const prev = d.data() || {};
        if (prev.employeeId) affectedEmpIds.add(String(prev.employeeId));
        tx.delete(d.ref);
        deletedCount += 1;
      });

      // Write new records
      const activeSummaryByEmp = new Map();
      prepared.forEach((rec) => {
        affectedEmpIds.add(rec.employeeId);
        tx.set(db.collection("hr_insurance_records").doc(rec.id), rec);
        importedCount += 1;
        if (rec.status === "active") {
          activeSummaryByEmp.set(rec.employeeId, {
            insuranceNumber: rec.insuranceNumber,
            status: "active",
            activeRecordId: rec.id,
            insurableWage: rec.insurableWage,
            startDate: rec.startDate,
            endDate: rec.endDate,
          });
        }
      });

      // Sync employee summaries
      for (const empId of affectedEmpIds) {
        if (!empById.has(empId)) continue;
        const summary = activeSummaryByEmp.get(empId) || {
          insuranceNumber: "",
          status: "none",
          activeRecordId: "",
          insurableWage: 0,
          startDate: "",
          endDate: "",
        };
        tx.set(
          db.collection("employees").doc(empId),
          { hrProfile: { socialInsurance: summary }, updatedAt: nowIso },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_social_insurance_excel_replaced",
        module: "hr",
        collectionName: "hr_insurance_records",
        docId: "BATCH_IMPORT",
        actor,
        summary: `Replaced ${deletedCount} social insurance record(s) with ${importedCount} Excel row(s)`,
        before: { count: deletedCount },
        after: { count: importedCount },
      });
    });

    return { success: true, deletedCount, importedCount };
  }
);

/**
 * Atomic batch update of per-employee working hours overrides and leave entitlements
 * from `#hr_config`. Requires `hr_config.canConfigureHr` (or General Admin).
 */
export const hrBatchUpdateEmployeePolicies = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const updates = Array.isArray(data.updates) ? data.updates : [];
    if (updates.length === 0) {
      throw new HttpsError("invalid-argument", "updates array is required.");
    }

    const nowIso = new Date().toISOString();
    let updatedCount = 0;

    const cleanTime = (v) => {
      const s = String(v || "").trim();
      return /^\d{2}:\d{2}$/.test(s) ? s : "";
    };

    await db.runTransaction(async (tx) => {
      const permsRef = db.collection("system_config").doc("permissions");
      const permsSnap = await tx.get(permsRef);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canConfigure =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr"]);
      if (!canConfigure) {
        throw new HttpsError("permission-denied", "Missing hr_config.canConfigureHr permission.");
      }

      const empIds = Array.from(
        new Set(updates.map((u) => String(u?.employeeId || "").trim()).filter(Boolean))
      );
      const empSnaps = await Promise.all(
        empIds.map((id) => tx.get(db.collection("employees").doc(id)))
      );
      const existsMap = new Map(empSnaps.map((s) => [s.id, s.exists]));

      for (const u of updates) {
        const empId = String(u?.employeeId || "").trim();
        if (!empId || !existsMap.get(empId)) continue;

        const hrPatch = {};
        if (u.workStartTime !== undefined) hrPatch.workStartTime = cleanTime(u.workStartTime);
        if (u.workEndTime !== undefined) hrPatch.workEndTime = cleanTime(u.workEndTime);
        if (u.leaveEntitlements && typeof u.leaveEntitlements === "object") {
          hrPatch.leaveEntitlements = {
            annual: Math.max(0, Math.round(Number(u.leaveEntitlements.annual ?? 0) || 0)),
            casual: Math.max(0, Math.round(Number(u.leaveEntitlements.casual ?? 0) || 0)),
            sick: Math.max(0, Math.round(Number(u.leaveEntitlements.sick ?? 0) || 0)),
          };
        }
        if (Object.keys(hrPatch).length === 0) continue;

        tx.set(
          db.collection("employees").doc(empId),
          { hrProfile: hrPatch, updatedAt: nowIso },
          { merge: true }
        );
        updatedCount += 1;
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_employee_policies_batch_updated",
        module: "hr",
        collectionName: "employees",
        docId: "BATCH_POLICY_UPDATE",
        actor,
        summary: `Updated policy overrides (working hours / leave entitlements) for ${updatedCount} employee(s)`,
        after: { updatedCount },
      });
    });

    return { success: true, updatedCount };
  }
);

/**
 * Create or update a per-employee leave validity period (`hrProfile.leaveEntitlementPeriods[]`).
 * Validates non-overlap and prevents lowering Annual quota below committed encashment days.
 */
export const hrSaveLeaveEntitlementPeriod = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeId = String(data.employeeId || "").trim();
    const rawPeriod = data.period && typeof data.period === "object" ? data.period : null;
    if (!employeeId || !rawPeriod) {
      throw new HttpsError("invalid-argument", "employeeId and period are required.");
    }

    const startDate = toIsoDate(rawPeriod.startDate);
    const endDate = toIsoDate(rawPeriod.endDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      throw new HttpsError("invalid-argument", "startDate and endDate must be YYYY-MM-DD.");
    }
    if (startDate > endDate) {
      throw new HttpsError("invalid-argument", "startDate must be on or before endDate.");
    }

    const annual = Math.max(0, round2(Number(rawPeriod.annual ?? 0) || 0));
    const casual = Math.max(0, round2(Number(rawPeriod.casual ?? 0) || 0));
    const sick = Math.max(0, round2(Number(rawPeriod.sick ?? 0) || 0));
    const note = String(rawPeriod.note || "").trim().slice(0, 300);
    const incomingId = String(rawPeriod.id || "").trim();
    const isNew = !incomingId || incomingId.startsWith("LEGACY_");
    const periodId = isNew ? `LP_${startDate.replace(/-/g, "")}_${Date.now().toString(36).toUpperCase()}` : incomingId;
    const nowIso = new Date().toISOString();
    const todayIso = nowIso.slice(0, 10);

    let savedPeriod = null;

    await db.runTransaction(async (tx) => {
      const [permsSnap, empSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees").doc(employeeId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canConfigure =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr", "canManageLeaveEntitlements"]);
      if (!canConfigure) {
        throw new HttpsError("permission-denied", "Missing hr_config leave entitlement permission.");
      }
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      const empData = empSnap.data() || {};
      const currentPeriods = normalizeLeaveEntitlementPeriods(empData, startDate.slice(0, 4)).filter(
        (p) => !p.isLegacyFallback
      );
      const existing = !isNew ? currentPeriods.find((p) => p.id === periodId) || null : null;

      const check = validateLeavePeriodOverlap(
        currentPeriods,
        { startDate, endDate },
        existing ? periodId : ""
      );
      if (!check.valid) {
        throw new HttpsError("failed-precondition", check.reason || "Leave period overlaps an existing period.");
      }

      const encashedAnnualDays = existing ? existing.encashedAnnualDays : 0;
      const pendingEncashDays = existing ? existing.pendingEncashDays : 0;
      const minAnnual = round2(encashedAnnualDays + pendingEncashDays);
      if (annual < minAnnual - 0.001) {
        throw new HttpsError(
          "failed-precondition",
          `Annual entitlement cannot be lower than already encashed/pending days (${minAnnual}d).`
        );
      }

      savedPeriod = {
        id: periodId,
        startDate,
        endDate,
        annual,
        casual,
        sick,
        encashedAnnualDays,
        pendingEncashDays,
        note,
        updatedAt: nowIso,
        updatedByName: actor.effectiveUserName,
      };

      const nextPeriods = currentPeriods
        .filter((p) => p.id !== periodId)
        .concat(savedPeriod)
        .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));

      const legacySync = syncLegacyLeaveEntitlements(nextPeriods, todayIso);

      tx.set(
        db.collection("employees").doc(employeeId),
        {
          hrProfile: {
            leaveEntitlementPeriods: nextPeriods,
            leaveEntitlements: legacySync,
          },
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: existing ? "hr_leave_period_updated" : "hr_leave_period_saved",
        module: "hr",
        collectionName: "employees",
        docId: employeeId,
        actor,
        summary: `${existing ? "Updated" : "Added"} leave validity period ${startDate} → ${endDate} (Annual: ${annual}d, Casual: ${casual}d, Sick: ${sick}d)`,
        before: existing || null,
        after: savedPeriod,
      });
    });

    return { success: true, period: savedPeriod };
  }
);

/**
 * Deletes a leave validity period if no encashments and no approved leave requests exist within it.
 */
export const hrDeleteLeaveEntitlementPeriod = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeId = String(data.employeeId || "").trim();
    const periodId = String(data.periodId || "").trim();
    if (!employeeId || !periodId) {
      throw new HttpsError("invalid-argument", "employeeId and periodId are required.");
    }

    const nowIso = new Date().toISOString();
    const todayIso = nowIso.slice(0, 10);

    await db.runTransaction(async (tx) => {
      const [permsSnap, empSnap, leavesSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees").doc(employeeId)),
        tx.get(db.collection("hr_leave_requests").where("employeeId", "==", employeeId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canConfigure =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr", "canManageLeaveEntitlements"]);
      if (!canConfigure) {
        throw new HttpsError("permission-denied", "Missing hr_config leave entitlement permission.");
      }
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      const empData = empSnap.data() || {};
      const currentPeriods = normalizeLeaveEntitlementPeriods(empData).filter((p) => !p.isLegacyFallback);
      const target = currentPeriods.find((p) => p.id === periodId);
      if (!target) {
        throw new HttpsError("not-found", `Leave period ${periodId} not found.`);
      }
      if (target.encashedAnnualDays > 0 || target.pendingEncashDays > 0) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot delete a period that has encashed or pending encashment days."
        );
      }

      const hasApprovedLeave = leavesSnap.docs.some((d) => {
        const l = d.data() || {};
        if (String(l.status || "").toLowerCase() !== "approved") return false;
        const sd = toIsoDate(l.startDate);
        return sd >= target.startDate && sd <= target.endDate;
      });
      if (hasApprovedLeave) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot delete a period that contains approved leave requests."
        );
      }

      const nextPeriods = currentPeriods.filter((p) => p.id !== periodId);
      const legacySync = syncLegacyLeaveEntitlements(nextPeriods, todayIso);

      tx.set(
        db.collection("employees").doc(employeeId),
        {
          hrProfile: {
            leaveEntitlementPeriods: nextPeriods,
            leaveEntitlements: legacySync,
          },
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_leave_period_deleted",
        module: "hr",
        collectionName: "employees",
        docId: employeeId,
        actor,
        summary: `Deleted leave validity period ${target.startDate} → ${target.endDate}`,
        before: target,
        after: null,
      });
    });

    return { success: true };
  }
);

/**
 * Request Annual leave encashment (either from a validity period or Opening Carryover).
 * Strictly valued at Base Salary / 30 * days (excluding monthly & daily allowances).
 * - General Admin: auto-approved immediately (posts Award in `hr_salary_adjustments`).
 * - Non-admin HR: queued as `pending` until General Admin approves/rejects.
 */
export const hrRequestLeaveEncashment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeId = String(data.employeeId || "").trim();
    const sourceType = data.sourceType === "opening_carryover" ? "opening_carryover" : "period";
    const periodId = String(data.periodId || "").trim();
    const days = round2(Number(data.days || 0));
    const paymentMonthKey = String(data.paymentMonthKey || "").trim();
    const note = String(data.note || "").trim().slice(0, 400);

    if (!employeeId) throw new HttpsError("invalid-argument", "employeeId is required.");
    if (days <= 0) throw new HttpsError("invalid-argument", "days must be greater than zero.");
    if (!/^\d{4}-\d{2}$/.test(paymentMonthKey)) {
      throw new HttpsError("invalid-argument", "paymentMonthKey must be YYYY-MM.");
    }
    if (sourceType === "period" && !periodId) {
      throw new HttpsError("invalid-argument", "periodId is required for period encashment.");
    }

    const nowIso = new Date().toISOString();
    const encId = `ENC-${employeeId}-${Date.now().toString(36).toUpperCase()}`;
    const autoApprove = Boolean(caller.isGeneralAdmin);
    let resultPayload = null;

    await db.runTransaction(async (tx) => {
      const [permsSnap, empSnap, cfgSnap, leavesSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees").doc(employeeId)),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("hr_leave_requests").where("employeeId", "==", employeeId)),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]) ||
        hasServerModuleAction(permsData, caller, "hr_config", ["canConfigureHr", "canManageLeaveEntitlements"]) ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canManageSalaries"]);
      if (!allowed) {
        throw new HttpsError("permission-denied", "Missing permission to request annual leave encashment.");
      }
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      const empData = empSnap.data() || {};
      const salaryStruct = normalizeSalaryStructure(empData?.hrProfile?.salaryStructure);
      const baseSalary = round2(salaryStruct.baseSalary);
      if (baseSalary <= 0) {
        throw new HttpsError("failed-precondition", "Employee must have a Base Salary > 0 before encashing leave.");
      }

      const amountEgp = computeLeaveEncashmentAmount(baseSalary, days);
      const hrCfg = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      let sourceLabelAr = "";
      let sourceLabelEn = "";
      let empPatch = null;
      let openingClearanceMeta = null;

      if (sourceType === "opening_carryover") {
        const co = normalizeOpeningLeaveCarryover(empData);
        if (days > co.remainingDays + 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Requested ${days}d exceeds available opening carryover (${co.remainingDays}d).`
          );
        }
        sourceLabelAr = `رصيد افتتاحي مرحّل (${co.year})`;
        sourceLabelEn = `Opening Carryover (${co.year})`;
        const clearance = computeOpeningCarryoverClearance(co, days, amountEgp);
        if (autoApprove) {
          openingClearanceMeta = {
            openingLiabilityClearEgp: clearance.liabilityClearEgp,
            raiseVarianceEgp: clearance.raiseVarianceEgp,
            openingBaseSalaryUsed: co.openingBaseSalary,
            openingDailyRateUsed: co.openingDailyRate,
            carryoverYear: co.year,
            payrollJeCleared: false,
          };
        }
        const nextCarryover = {
          year: co.year,
          days: co.days,
          encashedDays: autoApprove ? round2(co.encashedDays + days) : co.encashedDays,
          pendingEncashDays: autoApprove ? co.pendingEncashDays : round2(co.pendingEncashDays + days),
          openingBaseSalary: co.openingBaseSalary,
          openingDailyRate: co.openingDailyRate,
          openingLiabilityEgp: co.openingLiabilityEgp,
          clearedLiabilityEgp: autoApprove ? clearance.nextClearedLiabilityEgp : co.clearedLiabilityEgp,
          jeId: co.jeId || null,
          note: co.note,
          postedAt: co.postedAt,
          postedByName: co.postedByName,
        };
        empPatch = { hrProfile: { openingLeaveCarryover: nextCarryover }, updatedAt: nowIso };
      } else {
        const allPeriods = normalizeLeaveEntitlementPeriods(empData);
        const target = allPeriods.find((p) => p.id === periodId);
        if (!target) {
          throw new HttpsError("not-found", `Leave validity period ${periodId} not found.`);
        }
        const empLeaves = leavesSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        const balances = computeEmployeeLeaveBalances(
          employeeId,
          empLeaves,
          hrCfg.workPolicies,
          target.startDate,
          empData
        );
        const remaining = Number(balances?.annual?.remainingDays ?? 0);
        if (days > remaining + 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Requested ${days}d exceeds remaining Annual leave (${remaining}d) for period ${target.startDate} → ${target.endDate}.`
          );
        }
        sourceLabelAr = `فترة ${target.startDate} ← ${target.endDate}`;
        sourceLabelEn = `Period ${target.startDate} → ${target.endDate}`;

        const nextPeriods = allPeriods.map((p) => {
          if (p.id !== target.id) {
            const { isLegacyFallback, ...rest } = p;
            return rest;
          }
          const { isLegacyFallback, ...rest } = p;
          return {
            ...rest,
            encashedAnnualDays: autoApprove ? round2(p.encashedAnnualDays + days) : p.encashedAnnualDays,
            pendingEncashDays: autoApprove ? p.pendingEncashDays : round2(p.pendingEncashDays + days),
            updatedAt: nowIso,
            updatedByName: actor.effectiveUserName,
          };
        });
        empPatch = { hrProfile: { leaveEntitlementPeriods: nextPeriods }, updatedAt: nowIso };
      }

      tx.set(db.collection("employees").doc(employeeId), empPatch, { merge: true });

      let adjustmentId = null;
      if (autoApprove) {
        adjustmentId = `ADJ-ENC-${Date.now().toString(36).toUpperCase()}`;
        tx.set(db.collection("hr_salary_adjustments").doc(adjustmentId), {
          id: adjustmentId,
          employeeId,
          employeeCode: String(empData.employeeCode || employeeId),
          employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
          employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
          departmentId: String(empData.departmentId || ""),
          kind: "award",
          mode: "fixed_egp",
          value: amountEgp,
          amountEgp,
          monthKey: paymentMonthKey,
          source: "leave_encashment",
          sourceType,
          sourcePeriodId: sourceType === "period" ? periodId : null,
          encashmentId: encId,
          encashedDays: days,
          baseSalaryUsed: baseSalary,
          reason: note || `تعويض رصيد إجازات سنوية (${days} يوم — ${sourceLabelAr})`,
          status: "active",
          approvalStatus: "approved",
          recordedByUserId: actor.effectiveUserId,
          recordedByName: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const encDoc = {
        id: encId,
        employeeId,
        employeeCode: String(empData.employeeCode || employeeId),
        employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
        employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
        departmentId: String(empData.departmentId || ""),
        sourceType,
        sourcePeriodId: sourceType === "period" ? periodId : null,
        sourceLabelAr,
        sourceLabelEn,
        days,
        baseSalaryUsed: baseSalary,
        amountEgp,
        paymentMonthKey,
        note,
        status: autoApprove ? "approved" : "pending",
        paymentStatus: "unpaid",
        adjustmentId,
        ...(openingClearanceMeta || {}),
        signedReceipt: null,
        requestedByUserId: actor.effectiveUserId,
        requestedByName: actor.effectiveUserName,
        requestedAt: nowIso,
        ...(autoApprove
          ? {
              decidedByUserId: actor.effectiveUserId,
              decidedByName: actor.effectiveUserName,
              decidedAt: nowIso,
              decisionNote: "Auto-approved by General Admin",
            }
          : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      tx.set(db.collection("hr_leave_encashments").doc(encId), encDoc);

      writeAuditLogInTx(tx, db, {
        action: autoApprove ? "hr_leave_encashment_approved" : "hr_leave_encashment_requested",
        module: "hr",
        collectionName: "hr_leave_encashments",
        docId: encId,
        actor,
        summary: `${autoApprove ? "Auto-approved" : "Requested"} Annual leave encashment for ${empData.nameAr || employeeId}: ${days}d × (${baseSalary}/30) = ${amountEgp} EGP (${paymentMonthKey})`,
        after: encDoc,
      });
      writeAuditLogInTx(tx, db, {
        action: autoApprove ? "hr_leave_encashment_approved" : "hr_leave_encashment_requested",
        module: "hr",
        collectionName: "employees",
        docId: employeeId,
        actor,
        summary: `Leave encashment ${encId}: ${days}d (${sourceLabelEn}) → ${amountEgp} EGP [${encDoc.status}]`,
        after: { encashmentId: encId, sourceType, periodId, days, amountEgp, status: encDoc.status },
      });

      resultPayload = { success: true, id: encId, status: encDoc.status, amountEgp, adjustmentId };
    });

    return resultPayload;
  }
);

/**
 * General Admin ONLY: Approve or Reject a pending Annual leave encashment request.
 */
export const hrDecideLeaveEncashment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can approve or reject leave encashments.");
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const encashmentId = String(data.encashmentId || "").trim();
    const decision = data.decision === "rejected" ? "rejected" : "approved";
    const decisionNote = String(data.decisionNote || "").trim().slice(0, 400);
    if (!encashmentId) {
      throw new HttpsError("invalid-argument", "encashmentId is required.");
    }

    const nowIso = new Date().toISOString();
    let adjustmentId = null;

    await db.runTransaction(async (tx) => {
      const encRef = db.collection("hr_leave_encashments").doc(encashmentId);
      const encSnap = await tx.get(encRef);
      if (!encSnap.exists) {
        throw new HttpsError("not-found", `Encashment ${encashmentId} not found.`);
      }
      const enc = encSnap.data() || {};
      if (String(enc.status || "").toLowerCase() !== "pending") {
        throw new HttpsError("failed-precondition", `Encashment is already ${enc.status}.`);
      }

      const empRef = db.collection("employees").doc(String(enc.employeeId || ""));
      const empSnap = await tx.get(empRef);
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${enc.employeeId} not found.`);
      }
      const empData = empSnap.data() || {};
      const days = round2(Number(enc.days || 0));

      let empPatch = null;
      let openingClearanceMeta = null;
      if (enc.sourceType === "opening_carryover") {
        const co = normalizeOpeningLeaveCarryover(empData);
        const encAmountEgp = round2(Number(enc.amountEgp || 0));
        const clearance =
          decision === "approved"
            ? computeOpeningCarryoverClearance(co, days, encAmountEgp)
            : { liabilityClearEgp: 0, raiseVarianceEgp: 0, nextClearedLiabilityEgp: co.clearedLiabilityEgp };
        if (decision === "approved") {
          openingClearanceMeta = {
            openingLiabilityClearEgp: clearance.liabilityClearEgp,
            raiseVarianceEgp: clearance.raiseVarianceEgp,
            openingBaseSalaryUsed: co.openingBaseSalary,
            openingDailyRateUsed: co.openingDailyRate,
            carryoverYear: co.year,
            payrollJeCleared: false,
          };
        }
        empPatch = {
          hrProfile: {
            openingLeaveCarryover: {
              year: co.year,
              days: co.days,
              encashedDays: decision === "approved" ? round2(co.encashedDays + days) : co.encashedDays,
              pendingEncashDays: round2(Math.max(0, co.pendingEncashDays - days)),
              openingBaseSalary: co.openingBaseSalary,
              openingDailyRate: co.openingDailyRate,
              openingLiabilityEgp: co.openingLiabilityEgp,
              clearedLiabilityEgp: decision === "approved" ? clearance.nextClearedLiabilityEgp : co.clearedLiabilityEgp,
              jeId: co.jeId || null,
              note: co.note,
              postedAt: co.postedAt,
              postedByName: co.postedByName,
            },
          },
          updatedAt: nowIso,
        };
      } else {
        const allPeriods = normalizeLeaveEntitlementPeriods(empData);
        const nextPeriods = allPeriods.map((p) => {
          const { isLegacyFallback, ...rest } = p;
          if (p.id !== enc.sourcePeriodId) return rest;
          return {
            ...rest,
            encashedAnnualDays: decision === "approved" ? round2(p.encashedAnnualDays + days) : p.encashedAnnualDays,
            pendingEncashDays: round2(Math.max(0, p.pendingEncashDays - days)),
            updatedAt: nowIso,
            updatedByName: actor.effectiveUserName,
          };
        });
        empPatch = { hrProfile: { leaveEntitlementPeriods: nextPeriods }, updatedAt: nowIso };
      }

      tx.set(empRef, empPatch, { merge: true });

      if (decision === "approved") {
        adjustmentId = `ADJ-ENC-${Date.now().toString(36).toUpperCase()}`;
        tx.set(db.collection("hr_salary_adjustments").doc(adjustmentId), {
          id: adjustmentId,
          employeeId: enc.employeeId,
          employeeCode: enc.employeeCode,
          employeeNameAr: enc.employeeNameAr,
          employeeNameEn: enc.employeeNameEn,
          departmentId: enc.departmentId || "",
          kind: "award",
          mode: "fixed_egp",
          value: round2(Number(enc.amountEgp || 0)),
          amountEgp: round2(Number(enc.amountEgp || 0)),
          monthKey: enc.paymentMonthKey,
          source: "leave_encashment",
          sourceType: enc.sourceType,
          sourcePeriodId: enc.sourcePeriodId || null,
          encashmentId,
          encashedDays: days,
          baseSalaryUsed: round2(Number(enc.baseSalaryUsed || 0)),
          reason: enc.note || `تعويض رصيد إجازات سنوية (${days} يوم — ${enc.sourceLabelAr})`,
          status: "active",
          approvalStatus: "approved",
          recordedByUserId: enc.requestedByUserId || actor.effectiveUserId,
          recordedByName: enc.requestedByName || actor.effectiveUserName,
          approvedByUserId: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      tx.set(
        encRef,
        {
          status: decision,
          decisionNote,
          decidedByUserId: actor.effectiveUserId,
          decidedByName: actor.effectiveUserName,
          decidedAt: nowIso,
          ...(openingClearanceMeta || {}),
          ...(adjustmentId ? { adjustmentId } : {}),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: `hr_leave_encashment_${decision}`,
        module: "hr",
        collectionName: "hr_leave_encashments",
        docId: encashmentId,
        actor,
        summary: `${decision === "approved" ? "Approved" : "Rejected"} leave encashment ${encashmentId} (${days}d, ${enc.amountEgp} EGP)${decisionNote ? ` — ${decisionNote}` : ""}`,
        before: { status: enc.status },
        after: { status: decision, adjustmentId, decisionNote },
      });
    });

    return { success: true, encashmentId, decision, adjustmentId };
  }
);

/**
 * Upload signed acknowledgment of receipt for a PAID Annual leave encashment.
 */
export const hrUploadEncashmentSignedReceipt = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const encashmentId = String(data.encashmentId || "").trim();
    const file = data.file && typeof data.file === "object" ? data.file : null;
    if (!encashmentId || !file || !String(file.dataUrl || "").trim()) {
      throw new HttpsError("invalid-argument", "encashmentId and file with dataUrl are required.");
    }

    const nowIso = new Date().toISOString();
    const signedReceipt = {
      name: String(file.name || "signed_receipt").slice(0, 140),
      mimeType: String(file.mimeType || "application/octet-stream").slice(0, 80),
      dataUrl: String(file.dataUrl || ""),
      uploadedAt: nowIso,
      uploadedByName: actor.effectiveUserName,
      uploadedByUserId: actor.effectiveUserId,
    };

    await db.runTransaction(async (tx) => {
      const [permsSnap, encSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_leave_encashments").doc(encashmentId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allowed =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]);
      if (!allowed) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageLeaves permission.");
      }
      if (!encSnap.exists) {
        throw new HttpsError("not-found", `Encashment ${encashmentId} not found.`);
      }
      const enc = encSnap.data() || {};
      if (String(enc.status || "").toLowerCase() !== "approved" || String(enc.paymentStatus || "").toLowerCase() !== "paid") {
        throw new HttpsError(
          "failed-precondition",
          "Signed receipt can only be uploaded after the encashment is marked Paid via Payroll."
        );
      }

      tx.set(
        db.collection("hr_leave_encashments").doc(encashmentId),
        { signedReceipt, updatedAt: nowIso },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_leave_encashment_receipt_uploaded",
        module: "hr",
        collectionName: "hr_leave_encashments",
        docId: encashmentId,
        actor,
        summary: `Uploaded signed acknowledgment receipt (${signedReceipt.name}) for encashment ${encashmentId}`,
        after: { fileName: signedReceipt.name, uploadedAt: nowIso },
      });
    });

    return { success: true, encashmentId, signedReceipt };
  }
);

/**
 * General Admin ONLY: Reverse an approved-but-unpaid Annual leave encashment.
 * Blocked if that employee's payroll line for `paymentMonthKey` is already approved or paid.
 * Restores encashed days to the source period / opening carryover & removes the linked Award.
 */
export const hrReverseLeaveEncashment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can reverse leave encashments.");
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const encashmentId = String(data.encashmentId || "").trim();
    const reason = String(data.reason || "").trim().slice(0, 400);
    if (!encashmentId) {
      throw new HttpsError("invalid-argument", "encashmentId is required.");
    }

    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const encRef = db.collection("hr_leave_encashments").doc(encashmentId);
      const encSnap = await tx.get(encRef);
      if (!encSnap.exists) {
        throw new HttpsError("not-found", `Encashment ${encashmentId} not found.`);
      }
      const enc = encSnap.data() || {};
      if (String(enc.status || "").toLowerCase() !== "approved") {
        throw new HttpsError("failed-precondition", `Only approved encashments can be reversed (status: ${enc.status}).`);
      }
      if (String(enc.paymentStatus || "").toLowerCase() === "paid") {
        throw new HttpsError("failed-precondition", "Cannot reverse an encashment that has already been paid.");
      }

      const empRef = db.collection("employees").doc(String(enc.employeeId || ""));
      const runRef = db.collection("hr_payroll_runs").doc(`PAY-${String(enc.paymentMonthKey || "").slice(0, 7)}`);
      const adjRef = enc.adjustmentId ? db.collection("hr_salary_adjustments").doc(String(enc.adjustmentId)) : null;

      const [empSnap, runSnap, adjSnap] = await Promise.all([
        tx.get(empRef),
        tx.get(runRef),
        adjRef ? tx.get(adjRef) : Promise.resolve(null),
      ]);

      // Payroll guard: block if employee's payroll line for that month is already approved or paid
      if (runSnap.exists) {
        const run = runSnap.data() || {};
        const runStatus = String(run.status || "").toLowerCase();
        if (runStatus !== "draft" && runStatus !== "reversed") {
          const empLine = (Array.isArray(run.lines) ? run.lines : []).find(
            (l) => String(l?.employeeId || "") === String(enc.employeeId || "")
          );
          if (empLine) {
            const lineStatus = String(
              empLine.lineStatus || (runStatus === "draft" ? "draft" : "approved")
            ).toLowerCase();
            if (lineStatus === "approved" || lineStatus === "paid") {
              throw new HttpsError(
                "failed-precondition",
                `Cannot reverse encashment because this employee's payroll for ${enc.paymentMonthKey} is already ${lineStatus}. Reverse the employee's payroll first.`
              );
            }
          }
        }
      }

      if (empSnap.exists) {
        const empData = empSnap.data() || {};
        const days = round2(Number(enc.days || 0));
        if (enc.sourceType === "opening_carryover") {
          const co = normalizeOpeningLeaveCarryover(empData);
          const clearedToRevert = Math.max(0, round2(Number(enc.openingLiabilityClearEgp || 0)));
          tx.set(
            empRef,
            {
              hrProfile: {
                openingLeaveCarryover: {
                  year: co.year,
                  days: co.days,
                  encashedDays: round2(Math.max(0, co.encashedDays - days)),
                  pendingEncashDays: co.pendingEncashDays,
                  openingBaseSalary: co.openingBaseSalary,
                  openingDailyRate: co.openingDailyRate,
                  openingLiabilityEgp: co.openingLiabilityEgp,
                  clearedLiabilityEgp: round2(Math.max(0, co.clearedLiabilityEgp - clearedToRevert)),
                  jeId: co.jeId || null,
                  note: co.note,
                  postedAt: co.postedAt,
                  postedByName: co.postedByName,
                },
              },
              updatedAt: nowIso,
            },
            { merge: true }
          );
        } else {
          const allPeriods = normalizeLeaveEntitlementPeriods(empData);
          const nextPeriods = allPeriods.map((p) => {
            const { isLegacyFallback, ...rest } = p;
            if (p.id !== enc.sourcePeriodId) return rest;
            return {
              ...rest,
              encashedAnnualDays: round2(Math.max(0, p.encashedAnnualDays - days)),
              updatedAt: nowIso,
              updatedByName: actor.effectiveUserName,
            };
          });
          tx.set(empRef, { hrProfile: { leaveEntitlementPeriods: nextPeriods }, updatedAt: nowIso }, { merge: true });
        }
      }

      if (adjRef && adjSnap?.exists) {
        tx.delete(adjRef);
      }

      tx.set(
        encRef,
        {
          status: "reversed",
          reversedAt: nowIso,
          reversedByUserId: actor.effectiveUserId,
          reversedByName: actor.effectiveUserName,
          reversalReason: reason,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_leave_encashment_reversed",
        module: "hr",
        collectionName: "hr_leave_encashments",
        docId: encashmentId,
        actor,
        summary: `Reversed unpaid leave encashment ${encashmentId} (${enc.days}d, ${enc.amountEgp} EGP)${reason ? ` — ${reason}` : ""}`,
        before: { status: enc.status, paymentStatus: enc.paymentStatus, adjustmentId: enc.adjustmentId },
        after: { status: "reversed", reversalReason: reason },
      });
      writeAuditLogInTx(tx, db, {
        action: "hr_leave_encashment_reversed",
        module: "hr",
        collectionName: "employees",
        docId: String(enc.employeeId || ""),
        actor,
        summary: `Restored ${enc.days}d from reversed encashment ${encashmentId}`,
        after: { encashmentId, restoredDays: enc.days, sourceType: enc.sourceType },
      });
    });

    return { success: true, encashmentId, status: "reversed" };
  }
);
