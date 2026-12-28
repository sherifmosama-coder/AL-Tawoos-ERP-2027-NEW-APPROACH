/**
 * Server-Side Atomic HR Attendance, Batch Attendance, Leaves (Hierarchy Veto),
 * KPIs (Umbrella-Scoped), and Salary Deductions & Awards Engine.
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
  computeAttendanceEntryMetrics,
  checkAttendanceConflict,
  isDateRestOrHoliday,
  countWorkingDaysBetween,
  computeEmployeeLeaveBalances,
  computeKpiWeightedScore,
  getAncestorManagerIds,
  isEmployeeUnderUmbrella,
  resolveLeaveHierarchyStatus,
} from "./hrDrop2And3Helpers.js";

function toIsoDate(val) {
  return String(val || "").trim().slice(0, 10);
}

function getCairoTodayIso() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function resolveCallerEmployee(caller, allEmps = []) {
  const uid = String(caller?.erpUserId || "").trim();
  if (!uid) return null;
  return (
    allEmps.find((e) => e.id === uid || String(e.linkedUserId || "") === uid) || null
  );
}

const ALLOWED_ATT_TYPES = [
  "late",
  "overtime",
  "absent",
  "approved_leave",
  "half_day",
  "extra_day",
];

// =========================================================================
// ATTENDANCE LOGS (NO FUTURE DATES + #hr_org UMBRELLA)
// =========================================================================

export const hrUpsertAttendanceLog = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const payload = data.log && typeof data.log === "object" ? data.log : null;
    if (!payload) {
      throw new HttpsError("invalid-argument", "log payload is required.");
    }
    const employeeId = String(payload.employeeId || "").trim();
    const date = toIsoDate(payload.date);
    if (!employeeId || !date) {
      throw new HttpsError("invalid-argument", "employeeId and date are required.");
    }
    if (date > getCairoTodayIso()) {
      throw new HttpsError("invalid-argument", "Cannot log attendance for future dates.");
    }

    const type = String(payload.type || "").toLowerCase();
    if (!ALLOWED_ATT_TYPES.includes(type)) {
      throw new HttpsError("invalid-argument", "Please select a valid attendance type.");
    }

    const previousLogId = String(data.previousLogId || "").trim();
    const logId = String(
      `ATT-${employeeId}-${date}-${type}`
    ).replace(/[^a-zA-Z0-9_-]/g, "_");
    const nowIso = new Date().toISOString();

    let savedRecord = null;
    await db.runTransaction(async (tx) => {
      const [permsSnap, cfgSnap, allEmpsSnap, logSnap, prevLogSnap, sameDaySnap, leavesSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_attendance_logs").doc(logId)),
        previousLogId && previousLogId !== logId
          ? tx.get(db.collection("hr_attendance_logs").doc(previousLogId))
          : Promise.resolve(null),
        tx.get(
          db.collection("hr_attendance_logs")
            .where("employeeId", "==", employeeId)
            .where("date", "==", date)
        ),
        tx.get(
          db.collection("hr_leave_requests")
            .where("employeeId", "==", employeeId)
            .where("status", "==", "approved")
        ),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      const empData = allEmps.find((e) => e.id === employeeId);
      if (!empData) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAttendance"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageAttendance permission.");
      }
      if (!isEmployeeUnderUmbrella(callerEmp?.id, employeeId, allEmps, caller.isGeneralAdmin)) {
        throw new HttpsError(
          "permission-denied",
          "Employee is not under your #hr_org reporting umbrella."
        );
      }

      const hrCfg = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const onApprovedLeave = leavesSnap.docs.some((d) => {
        const l = d.data() || {};
        return toIsoDate(l.startDate) <= date && date <= toIsoDate(l.endDate || l.startDate);
      });
      if (type === "approved_leave" && !onApprovedLeave) {
        throw new HttpsError(
          "failed-precondition",
          `Approved Leave requires an approved leave request for ${empData.employeeCode || employeeId} on ${date}.`
        );
      }
      if (type !== "approved_leave" && onApprovedLeave) {
        throw new HttpsError(
          "failed-precondition",
          `Employee ${empData.employeeCode || employeeId} has an approved leave on ${date}.`
        );
      }
      if (type === "extra_day" && !isDateRestOrHoliday(date, hrCfg.workPolicies).isExtraDayAllowed) {
        throw new HttpsError(
          "failed-precondition",
          `Extra Day is only allowed on weekly holidays or official holidays (${date}).`
        );
      }

      const existingSameDayTypes = sameDaySnap.docs
        .filter((d) => d.id !== logId && (!previousLogId || d.id !== previousLogId))
        .map((d) => String(d.data()?.type || "").toLowerCase())
        .filter(Boolean);
      const conflictCheck = checkAttendanceConflict(type, existingSameDayTypes);
      if (conflictCheck.conflict) {
        throw new HttpsError("failed-precondition", conflictCheck.reasonEn);
      }

      const empCategory = empData?.hrProfile?.employeeCategory || empData?.employeeCategory || "basic";
      const metrics = computeAttendanceEntryMetrics(
        {
          date,
          type,
          lateMinutes: type === "late" ? payload.lateMinutes : 0,
          overtimeMinutes: type === "overtime" ? payload.overtimeMinutes : 0,
          overtimeHours: type === "overtime" && payload.overtimeMinutes === undefined ? payload.overtimeHours : 0,
        },
        hrCfg.workPolicies,
        empCategory
      );

      savedRecord = {
        id: logId,
        employeeId,
        employeeCategory: metrics.category,
        employeeCode: String(payload.employeeCode || empData.employeeCode || employeeId),
        employeeNameAr: String(payload.employeeNameAr || empData.nameAr || empData.nameEn || employeeId),
        employeeNameEn: String(payload.employeeNameEn || empData.nameEn || empData.nameAr || employeeId),
        departmentId: String(payload.departmentId || empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""),
        date,
        monthKey: date.slice(0, 7),
        type,
        checkIn: String(payload.checkIn || "").trim(),
        checkOut: String(payload.checkOut || "").trim(),
        lateMinutes: metrics.rawLateMinutes,
        lateMinutesNet: metrics.lateMinutesNet,
        lateDayEquivalent: metrics.lateDayEquivalent,
        overtimeMinutes: metrics.overtimeMinutes,
        effectiveOvertimeMinutes: metrics.effectiveOvertimeMinutes,
        overtimeDayEquivalent: metrics.overtimeDayEquivalent,
        overtimeHours: metrics.overtimeHours,
        overtimeMultiplier: metrics.overtimeMultiplier,
        effectiveOvertimeHours: metrics.effectiveOvertimeHours,
        unpaidAbsenceDays: metrics.unpaidAbsenceDays,
        extraDayMultiplier: metrics.extraDayMultiplier,
        effectiveExtraDays: metrics.effectiveExtraDays,
        notes: String(payload.notes || "").trim(),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      if (!logSnap.exists) {
        savedRecord.createdAt = nowIso;
        savedRecord.createdBy = actor.effectiveUserId;
      }

      const beforeDoc = logSnap.exists
        ? logSnap.data() || {}
        : prevLogSnap && prevLogSnap.exists
        ? prevLogSnap.data() || {}
        : null;

      if (prevLogSnap && prevLogSnap.exists && previousLogId !== logId) {
        tx.delete(db.collection("hr_attendance_logs").doc(previousLogId));
      }

      tx.set(db.collection("hr_attendance_logs").doc(logId), savedRecord, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: beforeDoc ? "hr_attendance_updated" : "hr_attendance_created",
        module: "hr",
        collectionName: "hr_attendance_logs",
        docId: logId,
        actor,
        summary: `${beforeDoc ? "Updated" : "Logged"} attendance ${type} for ${savedRecord.employeeCode} on ${date}`,
        before: beforeDoc
          ? {
              type: beforeDoc.type,
              lateMinutes: beforeDoc.lateMinutes ?? 0,
              overtimeMinutes: beforeDoc.overtimeMinutes ?? 0,
              notes: beforeDoc.notes || "",
            }
          : null,
        after: {
          type: savedRecord.type,
          lateMinutes: savedRecord.lateMinutes,
          overtimeMinutes: savedRecord.overtimeMinutes,
          notes: savedRecord.notes,
        },
      });
    });

    return { success: true, logId, record: savedRecord };
  }
);

/**
 * Batch upsert attendance entries for a single date (`<= today`) across subordinate employees.
 * Skips employees on approved leave on that date and returns `{ savedCount, skippedLeaveIds }`.
 */
export const hrBatchUpsertAttendanceLogs = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const date = toIsoDate(data.date);
    const entries = Array.isArray(data.entries) ? data.entries : [];
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new HttpsError("invalid-argument", "Valid date (YYYY-MM-DD) is required.");
    }
    if (date > getCairoTodayIso()) {
      throw new HttpsError("invalid-argument", "Cannot log attendance for future dates.");
    }
    if (entries.length === 0) {
      throw new HttpsError("invalid-argument", "At least one attendance entry is required.");
    }

    const nowIso = new Date().toISOString();
    let savedCount = 0;
    const skippedLeaveIds = [];

    await db.runTransaction(async (tx) => {
      const [permsSnap, cfgSnap, allEmpsSnap, approvedLeavesSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_leave_requests").where("status", "==", "approved")),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAttendance"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageAttendance permission.");
      }

      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const empById = new Map(allEmps.map((e) => [e.id, e]));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      const hrCfg = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});

      const leaveEmpIdsOnDate = new Set();
      approvedLeavesSnap.docs.forEach((d) => {
        const l = d.data() || {};
        if (toIsoDate(l.startDate) <= date && date <= toIsoDate(l.endDate || l.startDate)) {
          leaveEmpIdsOnDate.add(String(l.employeeId || ""));
        }
      });

      const existingDateSnap = await tx.get(
        db.collection("hr_attendance_logs").where("date", "==", date)
      );
      const typesByEmpOnDate = new Map();
      existingDateSnap.docs.forEach((d) => {
        const rec = d.data() || {};
        const eid = String(rec.employeeId || "");
        const t = String(rec.type || "").toLowerCase();
        if (!eid || !t) return;
        const arr = typesByEmpOnDate.get(eid) || [];
        arr.push(t);
        typesByEmpOnDate.set(eid, arr);
      });

      const dateIsRestOrHol = isDateRestOrHoliday(date, hrCfg.workPolicies).isExtraDayAllowed;

      for (const item of entries) {
        const employeeId = String(item?.employeeId || "").trim();
        const empData = empById.get(employeeId);
        if (!empData) continue;
        if (!isEmployeeUnderUmbrella(callerEmp?.id, employeeId, allEmps, caller.isGeneralAdmin)) {
          throw new HttpsError(
            "permission-denied",
            `Employee ${empData.employeeCode || employeeId} is not under your #hr_org umbrella.`
          );
        }
        const type = String(item.type || "").toLowerCase();
        if (!ALLOWED_ATT_TYPES.includes(type)) continue;

        const onLeave = leaveEmpIdsOnDate.has(employeeId);
        if (type === "approved_leave" && !onLeave) continue;
        if (type !== "approved_leave" && onLeave) {
          skippedLeaveIds.push(employeeId);
          continue;
        }
        if (type === "extra_day" && !dateIsRestOrHol) {
          throw new HttpsError(
            "failed-precondition",
            `Extra Day is only allowed on weekly holidays or official holidays (${date}).`
          );
        }

        const existingTypes = typesByEmpOnDate.get(employeeId) || [];
        const batchConflict = checkAttendanceConflict(type, existingTypes);
        if (batchConflict.conflict) {
          throw new HttpsError(
            "failed-precondition",
            `${empData.employeeCode || employeeId} (${date}): ${batchConflict.reasonEn}`
          );
        }
        if (!existingTypes.includes(type)) {
          typesByEmpOnDate.set(employeeId, [...existingTypes, type]);
        }

        const logId = `ATT-${employeeId}-${date}-${type}`.replace(/[^a-zA-Z0-9_-]/g, "_");
        const empCategory = empData?.hrProfile?.employeeCategory || empData?.employeeCategory || "basic";
        const metrics = computeAttendanceEntryMetrics(
          {
            date,
            type,
            lateMinutes: type === "late" ? item.lateMinutes : 0,
            overtimeMinutes: type === "overtime" ? item.overtimeMinutes : 0,
            overtimeHours: type === "overtime" && item.overtimeMinutes === undefined ? item.overtimeHours : 0,
          },
          hrCfg.workPolicies,
          empCategory
        );

        const rec = {
          id: logId,
          employeeId,
          employeeCategory: metrics.category,
          employeeCode: String(empData.employeeCode || employeeId),
          employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
          employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
          departmentId: String(
            empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""
          ),
          date,
          monthKey: date.slice(0, 7),
          type,
          checkIn: String(item.checkIn || "").trim(),
          checkOut: String(item.checkOut || "").trim(),
          lateMinutes: metrics.rawLateMinutes,
          lateMinutesNet: metrics.lateMinutesNet,
          lateDayEquivalent: metrics.lateDayEquivalent,
          overtimeMinutes: metrics.overtimeMinutes,
          effectiveOvertimeMinutes: metrics.effectiveOvertimeMinutes,
          overtimeDayEquivalent: metrics.overtimeDayEquivalent,
          overtimeHours: metrics.overtimeHours,
          overtimeMultiplier: metrics.overtimeMultiplier,
          effectiveOvertimeHours: metrics.effectiveOvertimeHours,
          unpaidAbsenceDays: metrics.unpaidAbsenceDays,
          extraDayMultiplier: metrics.extraDayMultiplier,
          effectiveExtraDays: metrics.effectiveExtraDays,
          notes: String(item.notes || "").trim(),
          updatedAt: nowIso,
          updatedBy: actor.effectiveUserId,
          updatedByName: actor.effectiveUserName,
        };
        tx.set(db.collection("hr_attendance_logs").doc(logId), rec, { merge: true });
        savedCount += 1;
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_attendance_batch_logged",
        module: "hr",
        collectionName: "hr_attendance_logs",
        docId: `BATCH-${date}`,
        actor,
        summary: `Batch logged ${savedCount} attendance entries for ${date} (skipped ${skippedLeaveIds.length} on leave)`,
        before: null,
        after: { date, savedCount, skippedLeaveCount: skippedLeaveIds.length },
      });
    });

    return { success: true, date, savedCount, skippedLeaveIds };
  }
);

export const hrDeleteAttendanceLog = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const logId = String(data.logId || "").trim();
    if (!logId) {
      throw new HttpsError("invalid-argument", "logId is required.");
    }

    await db.runTransaction(async (tx) => {
      const [permsSnap, allEmpsSnap, logSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_attendance_logs").doc(logId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAttendance"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageAttendance permission.");
      }
      if (!logSnap.exists) return;
      const prev = logSnap.data() || {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      if (!isEmployeeUnderUmbrella(callerEmp?.id, prev.employeeId, allEmps, caller.isGeneralAdmin)) {
        throw new HttpsError("permission-denied", "Employee is not under your #hr_org umbrella.");
      }

      tx.delete(db.collection("hr_attendance_logs").doc(logId));

      writeAuditLogInTx(tx, db, {
        action: "hr_attendance_deleted",
        module: "hr",
        collectionName: "hr_attendance_logs",
        docId: logId,
        actor,
        summary: `Deleted attendance log ${logId} (${prev.employeeId} / ${prev.date})`,
        before: { employeeId: prev.employeeId, date: prev.date, type: prev.type },
        after: null,
      });
    });

    return { success: true, logId };
  }
);

// =========================================================================
// LEAVE REQUESTS (UP-THE-HIERARCHY + HIGHER-MANAGER VETO)
// =========================================================================

export const hrSubmitLeaveRequest = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const payload = data.request && typeof data.request === "object" ? data.request : null;
    if (!payload) {
      throw new HttpsError("invalid-argument", "request payload is required.");
    }
    const employeeId = String(payload.employeeId || "").trim();
    const startDate = toIsoDate(payload.startDate);
    const endDate = toIsoDate(payload.endDate || startDate);
    const allowedLeaveTypes = ["annual", "casual", "sick", "unpaid", "maternity_paternity", "bereavement"];
    const leaveType = allowedLeaveTypes.includes(String(payload.leaveType || "annual").toLowerCase())
      ? String(payload.leaveType || "annual").toLowerCase()
      : "annual";

    if (!employeeId || !startDate || !endDate) {
      throw new HttpsError("invalid-argument", "employeeId, startDate, and endDate are required.");
    }
    if (endDate < startDate) {
      throw new HttpsError("invalid-argument", "endDate cannot be earlier than startDate.");
    }

    const reqId = String(
      data.requestId || payload.id || `LVR-${startDate.replace(/-/g, "")}-${Date.now().toString(36).toUpperCase()}`
    ).replace(/[^a-zA-Z0-9_-]/g, "_");
    const nowIso = new Date().toISOString();

    let savedRequest = null;
    await db.runTransaction(async (tx) => {
      const [permsSnap, cfgSnap, allEmpsSnap, empLeavesSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_leave_requests").where("employeeId", "==", employeeId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const empData = allEmps.find((e) => e.id === employeeId);
      if (!empData) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }
      const callerEmp = resolveCallerEmployee(caller, allEmps);

      const isSelf =
        employeeId === caller.erpUserId ||
        String(empData.linkedUserId || "") === caller.erpUserId;
      const underUmbrella = isEmployeeUnderUmbrella(
        callerEmp?.id,
        employeeId,
        allEmps,
        caller.isGeneralAdmin
      );

      if (!caller.isGeneralAdmin && !isSelf && !underUmbrella) {
        throw new HttpsError(
          "permission-denied",
          "You can only submit leave requests for yourself or subordinates under your #hr_org umbrella."
        );
      }

      const hrCfg = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const daysCount = countWorkingDaysBetween(startDate, endDate, hrCfg.workPolicies);
      if (daysCount <= 0) {
        throw new HttpsError(
          "invalid-argument",
          "Selected date range contains zero working days (check weekly off days / holidays)."
        );
      }

      if (["annual", "casual", "sick"].includes(leaveType)) {
        const empLeaves = empLeavesSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        const balances = computeEmployeeLeaveBalances(
          employeeId,
          empLeaves,
          hrCfg.workPolicies,
          startDate,
          empData
        );
        if (!balances.hasValidPeriod || !balances.period || endDate > balances.period.endDate) {
          throw new HttpsError(
            "failed-precondition",
            `Selected leave dates (${startDate} → ${endDate}) do not fall within an active leave validity period for this employee.`
          );
        }
        const remaining = Number(balances?.[leaveType]?.remainingDays ?? 0);
        if (daysCount > remaining) {
          throw new HttpsError(
            "failed-precondition",
            `Insufficient ${leaveType} leave balance: requested ${daysCount} day(s), available ${remaining} day(s).`
          );
        }
      }

      const approverChain = getAncestorManagerIds(employeeId, allEmps);
      const canAutoApprove =
        payload.autoApprove === true &&
        !(isSelf && !caller.isGeneralAdmin) &&
        (caller.isGeneralAdmin ||
          hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]));
      const cleanAttachments = Array.isArray(payload.attachments)
        ? payload.attachments
            .filter((a) => a && typeof a === "object" && String(a.dataUrl || "").trim())
            .slice(0, 5)
            .map((a, idx) => ({
              id: String(a.id || `ATT_${Date.now().toString(36)}_${idx}`),
              name: String(a.name || `attachment_${idx + 1}`).slice(0, 120),
              mimeType: String(a.mimeType || "application/octet-stream").slice(0, 80),
              dataUrl: String(a.dataUrl || ""),
              uploadedAt: nowIso,
              uploadedByName: actor.effectiveUserName,
            }))
        : [];
      const managerDecisions = canAutoApprove
        ? {
            [callerEmp?.id || actor.effectiveUserId]: {
              decision: "approved",
              byName: actor.effectiveUserName,
              at: nowIso,
              note: String(payload.decisionNote || "Auto-approved by HR").trim(),
              level: 0,
            },
          }
        : {};
      const status = resolveLeaveHierarchyStatus(managerDecisions);

      savedRequest = {
        id: reqId,
        employeeId,
        employeeCode: String(empData.employeeCode || employeeId),
        employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
        employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
        linkedUserId: String(empData.linkedUserId || ""),
        departmentId: String(
          empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""
        ),
        leaveType,
        startDate,
        endDate,
        year: Number(startDate.slice(0, 4)),
        daysCount,
        reason: String(payload.reason || "").trim(),
        attachments: cleanAttachments,
        signedApproval: null,
        approverChain,
        managerDecisions,
        status,
        requestedBy: actor.effectiveUserId,
        requestedByName: actor.effectiveUserName,
        decidedBy: status === "approved" ? actor.effectiveUserId : null,
        decidedByName: status === "approved" ? actor.effectiveUserName : null,
        decidedAt: status === "approved" ? nowIso : null,
        decisionNote: status === "approved" ? String(payload.decisionNote || "").trim() : "",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      tx.set(db.collection("hr_leave_requests").doc(reqId), savedRequest);

      writeAuditLogInTx(tx, db, {
        action: "hr_leave_submitted",
        module: "hr",
        collectionName: "hr_leave_requests",
        docId: reqId,
        actor,
        summary: `Submitted ${leaveType} leave request (${daysCount}d: ${startDate} → ${endDate}) for ${employeeId}`,
        before: null,
        after: { leaveType, daysCount, status, approverCount: approverChain.length },
      });
    });

    return { success: true, requestId: reqId, request: savedRequest };
  }
);

export const hrDecideLeaveRequest = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const requestId = String(data.requestId || "").trim();
    const decision = String(data.decision || "").toLowerCase();
    const decisionNote = String(data.decisionNote || "").trim();
    if (!requestId || !["approved", "rejected", "cancelled"].includes(decision)) {
      throw new HttpsError("invalid-argument", "requestId and decision (approved|rejected|cancelled) are required.");
    }
    const nowIso = new Date().toISOString();

    let updated = null;
    await db.runTransaction(async (tx) => {
      const [allEmpsSnap, reqSnap] = await Promise.all([
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_leave_requests").doc(requestId)),
      ]);
      if (!reqSnap.exists) {
        throw new HttpsError("not-found", `Leave request ${requestId} not found.`);
      }
      const prev = reqSnap.data() || {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      const chain = getAncestorManagerIds(prev.employeeId, allEmps);
      const chainMatch = callerEmp
        ? chain.find((c) => c.employeeId === callerEmp.id)
        : null;
      const isUmbrellaManager = Boolean(chainMatch);
      const isRequesterCancel =
        decision === "cancelled" &&
        prev.status === "pending" &&
        (prev.requestedBy === caller.erpUserId || prev.employeeId === caller.erpUserId || prev.linkedUserId === caller.erpUserId);

      const isSelf =
        prev.employeeId === caller.erpUserId ||
        String(prev.linkedUserId || "") === caller.erpUserId ||
        (callerEmp && callerEmp.id === prev.employeeId);
      if (decision === "approved" && isSelf && !caller.isGeneralAdmin) {
        throw new HttpsError(
          "permission-denied",
          "You cannot approve your own leave request. Manager approval is required."
        );
      }

      if (!caller.isGeneralAdmin && !isUmbrellaManager && !isRequesterCancel) {
        throw new HttpsError(
          "permission-denied",
          "Only managers above this employee in #hr_org or General Admin can decide this leave request."
        );
      }

      if (decision === "cancelled") {
        updated = {
          ...prev,
          status: "cancelled",
          decidedBy: actor.effectiveUserId,
          decidedByName: actor.effectiveUserName,
          decidedAt: nowIso,
          decisionNote,
          updatedAt: nowIso,
        };
      } else {
        const actorKey = callerEmp?.id || actor.effectiveUserId;
        const nextDecisions = {
          ...(prev.managerDecisions && typeof prev.managerDecisions === "object"
            ? prev.managerDecisions
            : {}),
          [actorKey]: {
            decision,
            byName: actor.effectiveUserName,
            at: nowIso,
            note: decisionNote,
            level: caller.isGeneralAdmin && !chainMatch ? 99 : chainMatch?.level || 1,
          },
        };
        const resolvedStatus = resolveLeaveHierarchyStatus(nextDecisions);
        updated = {
          ...prev,
          approverChain: chain,
          managerDecisions: nextDecisions,
          status: resolvedStatus,
          decidedBy: actor.effectiveUserId,
          decidedByName: actor.effectiveUserName,
          decidedAt: nowIso,
          decisionNote,
          updatedAt: nowIso,
        };
      }

      tx.set(db.collection("hr_leave_requests").doc(requestId), updated, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: `hr_leave_${decision}`,
        module: "hr",
        collectionName: "hr_leave_requests",
        docId: requestId,
        actor,
        summary: `Recorded ${decision} on leave ${requestId} → final status: ${updated.status}`,
        before: { status: prev.status },
        after: { status: updated.status, decisionNote },
      });
    });

    return { success: true, requestId, request: updated };
  }
);

export const hrDeleteLeaveRequest = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const requestId = String(data.requestId || "").trim();
    if (!requestId) {
      throw new HttpsError("invalid-argument", "requestId is required.");
    }

    await db.runTransaction(async (tx) => {
      const [permsSnap, reqSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_leave_requests").doc(requestId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      if (!reqSnap.exists) return;
      const prev = reqSnap.data() || {};

      const canManageLeaves =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]);
      const isOwnPending =
        prev.status === "pending" &&
        (prev.requestedBy === caller.erpUserId || prev.employeeId === caller.erpUserId || prev.linkedUserId === caller.erpUserId);

      if (!canManageLeaves && !isOwnPending) {
        throw new HttpsError("permission-denied", "Cannot delete this leave request.");
      }

      tx.delete(db.collection("hr_leave_requests").doc(requestId));

      writeAuditLogInTx(tx, db, {
        action: "hr_leave_deleted",
        module: "hr",
        collectionName: "hr_leave_requests",
        docId: requestId,
        actor,
        summary: `Deleted leave request ${requestId}`,
        before: { employeeId: prev.employeeId, status: prev.status, daysCount: prev.daysCount },
        after: null,
      });
    });

    return { success: true, requestId };
  }
);

export const hrUpdateLeaveAttachments = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const requestId = String(data.requestId || "").trim();
    if (!requestId) {
      throw new HttpsError("invalid-argument", "requestId is required.");
    }
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const [permsSnap, reqSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_leave_requests").doc(requestId)),
      ]);
      if (!reqSnap.exists) {
        throw new HttpsError("not-found", `Leave request ${requestId} not found.`);
      }
      const prev = reqSnap.data() || {};
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManageLeaves =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]);
      if (!canManageLeaves) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageLeaves permission.");
      }

      const patch = { updatedAt: nowIso };
      let summary = `Updated attachments on leave ${requestId}`;
      let action = "hr_leave_attachments_updated";

      if (Array.isArray(data.attachments)) {
        patch.attachments = data.attachments
          .filter((a) => a && typeof a === "object" && String(a.dataUrl || "").trim())
          .slice(0, 5)
          .map((a, idx) => ({
            id: String(a.id || `ATT_${Date.now().toString(36)}_${idx}`),
            name: String(a.name || `attachment_${idx + 1}`).slice(0, 120),
            mimeType: String(a.mimeType || "application/octet-stream").slice(0, 80),
            dataUrl: String(a.dataUrl || ""),
            uploadedAt: a.uploadedAt || nowIso,
            uploadedByName: a.uploadedByName || actor.effectiveUserName,
          }));
      }

      if (data.signedApproval === null) {
        patch.signedApproval = null;
        summary = `Removed signed approval from leave ${requestId}`;
      } else if (data.signedApproval && typeof data.signedApproval === "object" && String(data.signedApproval.dataUrl || "").trim()) {
        if (prev.status !== "approved") {
          throw new HttpsError("failed-precondition", "Signed approval can only be attached to approved leaves.");
        }
        patch.signedApproval = {
          name: String(data.signedApproval.name || "signed_leave_approval").slice(0, 120),
          mimeType: String(data.signedApproval.mimeType || "application/octet-stream").slice(0, 80),
          dataUrl: String(data.signedApproval.dataUrl || ""),
          uploadedAt: nowIso,
          uploadedBy: actor.effectiveUserId,
          uploadedByName: actor.effectiveUserName,
        };
        action = "hr_leave_signed_uploaded";
        summary = `Uploaded signed approval (${patch.signedApproval.name}) for leave ${requestId}`;
      }

      tx.set(db.collection("hr_leave_requests").doc(requestId), patch, { merge: true });

      writeAuditLogInTx(tx, db, {
        action,
        module: "hr",
        collectionName: "hr_leave_requests",
        docId: requestId,
        actor,
        summary,
        before: {
          attachmentsCount: Array.isArray(prev.attachments) ? prev.attachments.length : 0,
          hasSignedApproval: Boolean(prev.signedApproval?.dataUrl),
        },
        after: {
          attachmentsCount: Array.isArray(patch.attachments)
            ? patch.attachments.length
            : Array.isArray(prev.attachments)
            ? prev.attachments.length
            : 0,
          hasSignedApproval:
            patch.signedApproval !== undefined
              ? Boolean(patch.signedApproval?.dataUrl)
              : Boolean(prev.signedApproval?.dataUrl),
        },
      });
    });

    return { success: true, requestId };
  }
);

// =========================================================================
// KPI SCORECARDS (UMBRELLA-SCOPED)
// =========================================================================

export const hrUpsertKpiRecord = onCall(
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
    const scope = payload.scope === "department" ? "department" : "employee";
    const employeeId = scope === "employee" ? String(payload.employeeId || "").trim() : "";
    const departmentId = String(payload.departmentId || "").trim();
    const periodKey = String(payload.periodKey || "").trim();

    if (!periodKey || (scope === "employee" && !employeeId) || (scope === "department" && !departmentId)) {
      throw new HttpsError("invalid-argument", "periodKey and target employeeId/departmentId are required.");
    }

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const scored = computeKpiWeightedScore(
      rawItems
        .filter((it) => it && String(it.title || it.titleAr || it.titleEn || "").trim())
        .map((it, idx) => ({
          id: String(it.id || `kpi_item_${idx + 1}`),
          titleAr: String(it.titleAr || it.title || it.titleEn || "").trim(),
          titleEn: String(it.titleEn || it.title || it.titleAr || "").trim(),
          target: Number(it.target ?? 0),
          actual: Number(it.actual ?? 0),
          weight: Number(it.weight ?? 0),
          unit: String(it.unit || "%").trim(),
          direction: it.direction === "lower_better" ? "lower_better" : "higher_better",
        }))
    );

    const status = ["draft", "published", "acknowledged"].includes(String(payload.status || "draft").toLowerCase())
      ? String(payload.status || "draft").toLowerCase()
      : "draft";

    const kpiId = String(
      data.kpiId || payload.id || `KPI-${scope === "department" ? departmentId : employeeId}-${periodKey}`
    ).replace(/[^a-zA-Z0-9_-]/g, "_");
    const nowIso = new Date().toISOString();

    let savedRecord = null;
    await db.runTransaction(async (tx) => {
      const [permsSnap, kpiSnap, allEmpsSnap, targetDeptSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_kpi_records").doc(kpiId)),
        tx.get(db.collection("employees")),
        departmentId ? tx.get(db.collection("departments").doc(departmentId)) : Promise.resolve(null),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageKpis"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageKpis permission.");
      }

      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      if (scope === "employee" && !isEmployeeUnderUmbrella(callerEmp?.id, employeeId, allEmps, caller.isGeneralAdmin)) {
        throw new HttpsError("permission-denied", "Employee is not under your #hr_org umbrella.");
      }

      const empData = employeeId ? allEmps.find((e) => e.id === employeeId) || {} : {};
      const deptData = targetDeptSnap?.exists ? targetDeptSnap.data() || {} : {};

      savedRecord = {
        id: kpiId,
        scope,
        employeeId,
        employeeCode: scope === "employee" ? String(empData.employeeCode || payload.employeeCode || employeeId) : "",
        employeeNameAr: scope === "employee" ? String(empData.nameAr || empData.nameEn || payload.employeeNameAr || employeeId) : "",
        employeeNameEn: scope === "employee" ? String(empData.nameEn || empData.nameAr || payload.employeeNameEn || employeeId) : "",
        linkedUserId: scope === "employee" ? String(empData.linkedUserId || "") : "",
        departmentId: departmentId || String(empData.departmentId || ""),
        departmentNameAr: String(deptData.nameAr || payload.departmentNameAr || departmentId || ""),
        departmentNameEn: String(deptData.nameEn || payload.departmentNameEn || departmentId || ""),
        periodKey,
        items: scored.items,
        totalWeight: scored.totalWeight,
        overallScore: scored.overallScore,
        ratingTier: scored.ratingTier,
        status,
        notes: String(payload.notes || "").trim(),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      if (!kpiSnap.exists) {
        savedRecord.createdAt = nowIso;
        savedRecord.createdBy = actor.effectiveUserId;
      }

      tx.set(db.collection("hr_kpi_records").doc(kpiId), savedRecord, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: kpiSnap.exists ? "hr_kpi_updated" : "hr_kpi_created",
        module: "hr",
        collectionName: "hr_kpi_records",
        docId: kpiId,
        actor,
        summary: `${kpiSnap.exists ? "Updated" : "Created"} KPI scorecard ${kpiId} (${scored.overallScore}%, ${status})`,
        before: kpiSnap.exists ? { overallScore: kpiSnap.data()?.overallScore, status: kpiSnap.data()?.status } : null,
        after: { overallScore: scored.overallScore, ratingTier: scored.ratingTier, status },
      });
    });

    return { success: true, kpiId, record: savedRecord };
  }
);

export const hrDeleteKpiRecord = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const kpiId = String(data.kpiId || "").trim();
    if (!kpiId) {
      throw new HttpsError("invalid-argument", "kpiId is required.");
    }

    await db.runTransaction(async (tx) => {
      const [permsSnap, allEmpsSnap, kpiSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_kpi_records").doc(kpiId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageKpis"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageKpis permission.");
      }
      if (!kpiSnap.exists) return;
      const prev = kpiSnap.data() || {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      if (prev.scope === "employee" && !isEmployeeUnderUmbrella(callerEmp?.id, prev.employeeId, allEmps, caller.isGeneralAdmin)) {
        throw new HttpsError("permission-denied", "Employee is not under your #hr_org umbrella.");
      }

      tx.delete(db.collection("hr_kpi_records").doc(kpiId));

      writeAuditLogInTx(tx, db, {
        action: "hr_kpi_deleted",
        module: "hr",
        collectionName: "hr_kpi_records",
        docId: kpiId,
        actor,
        summary: `Deleted KPI scorecard ${kpiId}`,
        before: { periodKey: prev.periodKey, overallScore: prev.overallScore },
        after: null,
      });
    });

    return { success: true, kpiId };
  }
);

// =========================================================================
// SALARY DEDUCTIONS & AWARDS (MULTI-EMPLOYEE + HIGHER-MANAGER VETO)
// =========================================================================

export const hrBatchCreateSalaryAdjustments = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeIds = Array.from(
      new Set((Array.isArray(data.employeeIds) ? data.employeeIds : []).map((id) => String(id || "").trim()).filter(Boolean))
    );
    const kind = data.kind === "award" ? "award" : "deduction";
    const valueMode = data.valueMode === "days" ? "days" : "fixed_egp";
    const value = Number(data.value);
    const monthKey = String(data.monthKey || "").trim().slice(0, 7);
    const effectiveDate = toIsoDate(data.effectiveDate) || getCairoTodayIso();
    const reason = String(data.reason || "").trim();
    const notes = String(data.notes || "").trim();

    if (employeeIds.length === 0) {
      throw new HttpsError("invalid-argument", "At least one employee must be selected.");
    }
    if (!Number.isFinite(value) || value <= 0) {
      throw new HttpsError("invalid-argument", "Value must be greater than zero.");
    }
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      throw new HttpsError("invalid-argument", "Valid monthKey (YYYY-MM) is required.");
    }
    if (!reason) {
      throw new HttpsError("invalid-argument", "Reason is mandatory for salary deductions and awards.");
    }

    const cleanAttachments = Array.isArray(data.attachments)
      ? data.attachments
          .filter((a) => a && typeof a === "object" && String(a.dataUrl || "").trim())
          .slice(0, 5)
          .map((a, idx) => ({
            id: String(a.id || `ATT_${Date.now().toString(36)}_${idx}`),
            name: String(a.name || `attachment_${idx + 1}`).slice(0, 120),
            mimeType: String(a.mimeType || "application/octet-stream").slice(0, 80),
            dataUrl: String(a.dataUrl || ""),
            uploadedAt: new Date().toISOString(),
            uploadedByName: actor.effectiveUserName,
          }))
      : [];

    const nowIso = new Date().toISOString();
    const createdIds = [];

    await db.runTransaction(async (tx) => {
      const [permsSnap, allEmpsSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", [
          "canManageAdjustments",
          "canManageAttendance",
        ]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_attendance.canManageAdjustments permission."
        );
      }

      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const empById = new Map(allEmps.map((e) => [e.id, e]));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      const creatorAncestors = callerEmp
        ? getAncestorManagerIds(callerEmp.id, allEmps).map((c) => c.employeeId)
        : [];

      for (const empId of employeeIds) {
        const empData = empById.get(empId);
        if (!empData) continue;
        if (!isEmployeeUnderUmbrella(callerEmp?.id, empId, allEmps, caller.isGeneralAdmin)) {
          throw new HttpsError(
            "permission-denied",
            `Employee ${empData.employeeCode || empId} is not under your #hr_org umbrella.`
          );
        }

        const empAncestors = getAncestorManagerIds(empId, allEmps).map((c) => c.employeeId);
        const approverChain = Array.from(new Set([...creatorAncestors, ...empAncestors])).filter(
          (id) => id && id !== callerEmp?.id
        );
        const adjId = `ADJ-${monthKey.replace("-", "")}-${Date.now().toString(36).toUpperCase()}-${createdIds.length + 1}`;
        const rec = {
          id: adjId,
          employeeId: empId,
          employeeCode: String(empData.employeeCode || empId),
          employeeNameAr: String(empData.nameAr || empData.nameEn || empId),
          employeeNameEn: String(empData.nameEn || empData.nameAr || empId),
          departmentId: String(
            empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""
          ),
          kind,
          valueMode,
          value: Math.round(value * 100) / 100,
          monthKey,
          effectiveDate,
          reason,
          notes,
          attachments: cleanAttachments,
          status: "active",
          approverChain,
          createdByEmpId: String(callerEmp?.id || ""),
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tx.set(db.collection("hr_salary_adjustments").doc(adjId), rec);
        writeAuditLogInTx(tx, db, {
          action: "hr_adjustment_created",
          module: "hr",
          collectionName: "hr_salary_adjustments",
          docId: adjId,
          actor,
          summary: `Created salary ${kind} (${value} ${valueMode}) for ${rec.employeeCode} — ${reason}`,
          before: null,
          after: { kind, valueMode, value: rec.value, monthKey, reason, attachmentsCount: cleanAttachments.length },
        });
        createdIds.push(adjId);
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_adjustments_batch_created",
        module: "hr",
        collectionName: "hr_salary_adjustments",
        docId: `BATCH-${monthKey}`,
        actor,
        summary: `Created ${createdIds.length} ${kind} (${value} ${valueMode}) for ${monthKey}`,
        before: null,
        after: { count: createdIds.length, kind, valueMode, value, monthKey, reason },
      });
    });

    return { success: true, createdIds, count: createdIds.length };
  }
);

export const hrRejectSalaryAdjustment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const adjustmentId = String(data.adjustmentId || "").trim();
    const rejectionNote = String(data.rejectionNote || "").trim();
    if (!adjustmentId) {
      throw new HttpsError("invalid-argument", "adjustmentId is required.");
    }
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const [allEmpsSnap, adjSnap] = await Promise.all([
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_salary_adjustments").doc(adjustmentId)),
      ]);
      if (!adjSnap.exists) {
        throw new HttpsError("not-found", `Adjustment ${adjustmentId} not found.`);
      }
      const prev = adjSnap.data() || {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);

      // Must be General Admin OR a higher manager above the creator or employee
      const creatorAncestors = prev.createdByEmpId
        ? getAncestorManagerIds(prev.createdByEmpId, allEmps).map((c) => c.employeeId)
        : [];
      const empAncestors = getAncestorManagerIds(prev.employeeId, allEmps).map((c) => c.employeeId);
      const isHigherManager =
        Boolean(callerEmp?.id) &&
        callerEmp.id !== prev.createdByEmpId &&
        (creatorAncestors.includes(callerEmp.id) ||
          (Array.isArray(prev.approverChain) && prev.approverChain.includes(callerEmp.id)) ||
          empAncestors.includes(callerEmp.id));

      if (!caller.isGeneralAdmin && !isHigherManager) {
        throw new HttpsError(
          "permission-denied",
          "Only a higher manager in #hr_org or General Admin can reject this entry."
        );
      }

      tx.set(
        db.collection("hr_salary_adjustments").doc(adjustmentId),
        {
          status: "rejected",
          rejectedBy: actor.effectiveUserId,
          rejectedByName: actor.effectiveUserName,
          rejectedAt: nowIso,
          rejectionNote,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_adjustment_rejected",
        module: "hr",
        collectionName: "hr_salary_adjustments",
        docId: adjustmentId,
        actor,
        summary: `Rejected salary ${prev.kind} ${adjustmentId} for ${prev.employeeId}`,
        before: { status: prev.status },
        after: { status: "rejected", rejectionNote },
      });
    });

    return { success: true, adjustmentId };
  }
);

export const hrDeleteSalaryAdjustment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const adjustmentId = String(data.adjustmentId || "").trim();
    if (!adjustmentId) {
      throw new HttpsError("invalid-argument", "adjustmentId is required.");
    }

    await db.runTransaction(async (tx) => {
      const adjSnap = await tx.get(db.collection("hr_salary_adjustments").doc(adjustmentId));
      if (!adjSnap.exists) return;
      const prev = adjSnap.data() || {};
      const isCreator = prev.createdBy === caller.erpUserId && prev.status === "active";
      if (!caller.isGeneralAdmin && !isCreator) {
        throw new HttpsError("permission-denied", "Only General Admin or the creator (while active) can delete.");
      }

      tx.delete(db.collection("hr_salary_adjustments").doc(adjustmentId));

      writeAuditLogInTx(tx, db, {
        action: "hr_adjustment_deleted",
        module: "hr",
        collectionName: "hr_salary_adjustments",
        docId: adjustmentId,
        actor,
        summary: `Deleted salary ${prev.kind} ${adjustmentId}`,
        before: { employeeId: prev.employeeId, kind: prev.kind, value: prev.value },
        after: null,
      });
    });

    return { success: true, adjustmentId };
  }
);

export const hrUpdateSalaryAdjustment = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const adjustmentId = String(data.adjustmentId || "").trim();
    if (!adjustmentId) {
      throw new HttpsError("invalid-argument", "adjustmentId is required.");
    }
    const kind = data.kind === "award" ? "award" : "deduction";
    const valueMode = data.valueMode === "days" ? "days" : "fixed_egp";
    const value = Number(data.value);
    if (!Number.isFinite(value) || value <= 0) {
      throw new HttpsError("invalid-argument", "value must be greater than zero.");
    }
    const reason = String(data.reason || "").trim();
    if (!reason) {
      throw new HttpsError("invalid-argument", "Reason is mandatory for salary deductions and awards.");
    }
    const monthKey = String(data.monthKey || "").trim().slice(0, 7);
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const [permsSnap, allEmpsSnap, adjSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
        tx.get(db.collection("hr_salary_adjustments").doc(adjustmentId)),
      ]);
      if (!adjSnap.exists) {
        throw new HttpsError("not-found", `Adjustment ${adjustmentId} not found.`);
      }
      const prev = adjSnap.data() || {};
      if (prev.status !== "active") {
        throw new HttpsError("failed-precondition", "Only active adjustments can be edited.");
      }

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const allEmps = allEmpsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const callerEmp = resolveCallerEmployee(caller, allEmps);
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAdjustments"]);
      if (!canManage && prev.createdBy !== caller.erpUserId) {
        throw new HttpsError("permission-denied", "Missing permission to edit this adjustment.");
      }
      if (!isEmployeeUnderUmbrella(callerEmp?.id, prev.employeeId, allEmps, caller.isGeneralAdmin)) {
        throw new HttpsError("permission-denied", "Employee is not under your #hr_org umbrella.");
      }

      const patch = {
        kind,
        valueMode,
        value,
        reason,
        ...(monthKey ? { monthKey } : {}),
        ...(Array.isArray(data.attachments)
          ? {
              attachments: data.attachments
                .filter((a) => a && typeof a === "object" && String(a.dataUrl || "").trim())
                .slice(0, 5)
                .map((a, idx) => ({
                  id: String(a.id || `ATT_${Date.now().toString(36)}_${idx}`),
                  name: String(a.name || `attachment_${idx + 1}`).slice(0, 120),
                  mimeType: String(a.mimeType || "application/octet-stream").slice(0, 80),
                  dataUrl: String(a.dataUrl || ""),
                  uploadedAt: a.uploadedAt || nowIso,
                  uploadedByName: a.uploadedByName || actor.effectiveUserName,
                })),
            }
          : {}),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      tx.set(db.collection("hr_salary_adjustments").doc(adjustmentId), patch, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "hr_adjustment_updated",
        module: "hr",
        collectionName: "hr_salary_adjustments",
        docId: adjustmentId,
        actor,
        summary: `Updated salary ${kind} ${adjustmentId} for ${prev.employeeCode || prev.employeeId}`,
        before: {
          kind: prev.kind,
          valueMode: prev.valueMode,
          value: prev.value,
          reason: prev.reason || "",
          monthKey: prev.monthKey || "",
        },
        after: {
          kind,
          valueMode,
          value,
          reason,
          monthKey: monthKey || prev.monthKey || "",
        },
      });
    });

    return { success: true, adjustmentId };
  }
);
