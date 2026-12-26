/**
 * Server-Side Atomic HR Attendance, Leaves & KPIs Engine (Drop 3)
 * - `hrUpsertAttendanceLog` / `hrDeleteAttendanceLog`: `hr_attendance_logs/{logId}`
 * - `hrSubmitLeaveRequest` / `hrDecideLeaveRequest` / `hrDeleteLeaveRequest`: `hr_leave_requests/{reqId}`
 * - `hrUpsertKpiRecord` / `hrDeleteKpiRecord`: `hr_kpi_records/{kpiId}`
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
  countWorkingDaysBetween,
  computeKpiWeightedScore,
} from "./hrDrop2And3Helpers.js";

function toIsoDate(val) {
  return String(val || "").trim().slice(0, 10);
}

function getEmployeeManagers(empData = {}) {
  const list = Array.isArray(empData.managerIds) ? empData.managerIds : [];
  const merged = [...list, ...(empData.managerId ? [empData.managerId] : [])]
    .map((m) => String(m || "").trim())
    .filter(Boolean);
  return Array.from(new Set(merged));
}

// =========================================================================
// ATTENDANCE LOGS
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

    const allowedTypes = ["present", "absent", "late", "overtime", "half_day", "mission", "holiday_work"];
    const type = allowedTypes.includes(String(payload.type || "present").toLowerCase())
      ? String(payload.type || "present").toLowerCase()
      : "present";

    const logId = String(
      data.logId || payload.id || `ATT-${employeeId}-${date}-${Date.now().toString(36)}`
    ).replace(/[^a-zA-Z0-9_-]/g, "_");
    const nowIso = new Date().toISOString();

    let savedRecord = null;
    await db.runTransaction(async (tx) => {
      const [permsSnap, cfgSnap, empSnap, logSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("employees").doc(employeeId)),
        tx.get(db.collection("hr_attendance_logs").doc(logId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageAttendance"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageAttendance permission.");
      }

      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }
      const empData = empSnap.data() || {};
      const hrCfg = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const metrics = computeAttendanceEntryMetrics(
        {
          date,
          type,
          lateMinutes: payload.lateMinutes,
          overtimeHours: payload.overtimeHours,
        },
        hrCfg.workPolicies
      );

      savedRecord = {
        id: logId,
        employeeId,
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
        overtimeHours: metrics.overtimeHours,
        overtimeMultiplier: metrics.overtimeMultiplier,
        effectiveOvertimeHours: metrics.effectiveOvertimeHours,
        unpaidAbsenceDays: metrics.unpaidAbsenceDays,
        notes: String(payload.notes || "").trim(),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      if (!logSnap.exists) {
        savedRecord.createdAt = nowIso;
        savedRecord.createdBy = actor.effectiveUserId;
      }

      tx.set(db.collection("hr_attendance_logs").doc(logId), savedRecord, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: logSnap.exists ? "hr_attendance_updated" : "hr_attendance_created",
        module: "hr",
        collectionName: "hr_attendance_logs",
        docId: logId,
        actor,
        summary: `${logSnap.exists ? "Updated" : "Logged"} attendance (${type}) for ${employeeId} on ${date}`,
        before: logSnap.exists ? { type: logSnap.data()?.type, overtimeHours: logSnap.data()?.overtimeHours } : null,
        after: { type, lateMinutesNet: metrics.lateMinutesNet, effectiveOvertimeHours: metrics.effectiveOvertimeHours },
      });
    });

    return { success: true, logId, record: savedRecord };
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
      const [permsSnap, logSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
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
// LEAVE REQUESTS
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
      const [permsSnap, cfgSnap, empSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("employees").doc(employeeId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }
      const empData = empSnap.data() || {};

      const canManageLeaves =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]);
      const isSelf =
        employeeId === caller.erpUserId ||
        String(empData.linkedUserId || "") === caller.erpUserId;

      if (!canManageLeaves && !isSelf) {
        throw new HttpsError(
          "permission-denied",
          "You can only submit leave requests for yourself unless granted hr_attendance.canManageLeaves."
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

      const status = payload.autoApprove === true && canManageLeaves ? "approved" : "pending";
      savedRequest = {
        id: reqId,
        employeeId,
        employeeCode: String(empData.employeeCode || employeeId),
        employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
        employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
        linkedUserId: String(empData.linkedUserId || ""),
        departmentId: String(empData.departmentId || (Array.isArray(empData.departmentIds) ? empData.departmentIds[0] : "") || ""),
        leaveType,
        startDate,
        endDate,
        year: Number(startDate.slice(0, 4)),
        daysCount,
        reason: String(payload.reason || "").trim(),
        status,
        requestedBy: actor.effectiveUserId,
        requestedByName: actor.effectiveUserName,
        decidedBy: status === "approved" ? actor.effectiveUserId : null,
        decidedByName: status === "approved" ? actor.effectiveUserName : null,
        decidedAt: status === "approved" ? nowIso : null,
        decisionNote: status === "approved" ? String(payload.decisionNote || "Auto-approved by HR").trim() : "",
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
        after: { leaveType, daysCount, status },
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
      const [permsSnap, reqSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_leave_requests").doc(requestId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      if (!reqSnap.exists) {
        throw new HttpsError("not-found", `Leave request ${requestId} not found.`);
      }
      const prev = reqSnap.data() || {};
      const empId = String(prev.employeeId || "").trim();
      const empSnap = empId ? await tx.get(db.collection("employees").doc(empId)) : null;
      const empData = empSnap?.exists ? empSnap.data() || {} : {};
      const managers = getEmployeeManagers(empData);

      const canManageLeaves =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageLeaves"]);
      const isDirectManager =
        managers.includes(caller.erpUserId) ||
        (empData.linkedUserId && managers.includes(String(empData.linkedUserId)));
      const isRequesterCancel =
        decision === "cancelled" &&
        prev.status === "pending" &&
        (prev.requestedBy === caller.erpUserId || prev.employeeId === caller.erpUserId || prev.linkedUserId === caller.erpUserId);

      if (!canManageLeaves && !isDirectManager && !isRequesterCancel) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_attendance.canManageLeaves or direct-manager authority to decide this leave request."
        );
      }

      updated = {
        ...prev,
        status: decision,
        decidedBy: actor.effectiveUserId,
        decidedByName: actor.effectiveUserName,
        decidedAt: nowIso,
        decisionNote,
        updatedAt: nowIso,
      };
      tx.set(db.collection("hr_leave_requests").doc(requestId), updated, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: `hr_leave_${decision}`,
        module: "hr",
        collectionName: "hr_leave_requests",
        docId: requestId,
        actor,
        summary: `Marked leave request ${requestId} as ${decision}`,
        before: { status: prev.status },
        after: { status: decision, decisionNote },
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

// =========================================================================
// KPI SCORECARDS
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
      const [permsSnap, kpiSnap, targetEmpSnap, targetDeptSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_kpi_records").doc(kpiId)),
        employeeId ? tx.get(db.collection("employees").doc(employeeId)) : Promise.resolve(null),
        departmentId ? tx.get(db.collection("departments").doc(departmentId)) : Promise.resolve(null),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_attendance", ["canManageKpis"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_attendance.canManageKpis permission.");
      }

      const empData = targetEmpSnap?.exists ? targetEmpSnap.data() || {} : {};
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
      const [permsSnap, kpiSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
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
      tx.delete(db.collection("hr_kpi_records").doc(kpiId));

      writeAuditLogInTx(tx, db, {
        action: "hr_kpi_deleted",
        module: "hr",
        collectionName: "hr_kpi_records",
        docId: kpiId,
        actor,
        summary: `Deleted KPI scorecard ${kpiId}`,
        before: { periodKey: kpiSnap.data()?.periodKey, overallScore: kpiSnap.data()?.overallScore },
        after: null,
      });
    });

    return { success: true, kpiId };
  }
);
