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
} from "./hrDrop2And3Helpers.js";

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
