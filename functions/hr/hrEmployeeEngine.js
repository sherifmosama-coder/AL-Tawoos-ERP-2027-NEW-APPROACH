/**
 * Server-Side Atomic HR Employees, Users Sync & Org Hierarchy Engine (Phase 2A)
 * - Allows non-General-Admin HR Managers (with scoped `employees` / `hr_org` permissions)
 *   to create/update employees and sync linked `users` docs safely server-side.
 * - Enforces confidential bank-details RBAC, anti-privilege-escalation, and cycle-safe org hierarchy.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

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

/**
 * Pure helper: detects whether assigning `nextManagerIds` to `empId` introduces a cycle
 * in the managerial reporting graph (supports multiple managers per employee).
 */
export function detectOrgHierarchyCycle(empId, nextManagerIds = [], employeesById = {}) {
  const target = String(empId || "").trim();
  if (!target) return false;
  const cleanManagers = Array.isArray(nextManagerIds)
    ? nextManagerIds.map((m) => String(m || "").trim()).filter(Boolean)
    : [];
  if (cleanManagers.includes(target)) return true;

  const visited = new Set();
  const stack = [...cleanManagers];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (!curr || visited.has(curr)) continue;
    if (curr === target) return true;
    visited.add(curr);
    const node = employeesById[curr];
    if (!node) continue;
    const parents = [];
    if (Array.isArray(node.managerIds)) {
      node.managerIds.forEach((p) => parents.push(String(p || "").trim()));
    }
    if (node.managerId) {
      parents.push(String(node.managerId).trim());
    }
    for (const p of parents) {
      if (p && !visited.has(p)) stack.push(p);
    }
  }
  return false;
}

function stableJson(obj) {
  try {
    return JSON.stringify(obj || {});
  } catch {
    return "";
  }
}

/**
 * Atomic upsert of `employees/{empId}` + optional sync/deactivation of linked `users/{uid}`.
 */
export const hrUpsertEmployeeAndUser = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const empId = String(data.empId || "").trim();
    const isNew = Boolean(data.isNew);
    if (!empId || !data.empPayload || typeof data.empPayload !== "object") {
      throw new HttpsError("invalid-argument", "empId and empPayload are required.");
    }

    const nowIso = new Date().toISOString();
    const cleanEmp = sanitizeValue(data.empPayload, nowIso);
    const cleanUser =
      data.userPayload && typeof data.userPayload === "object"
        ? sanitizeValue(data.userPayload, nowIso)
        : null;
    const deactivateLinkedUserId = String(data.deactivateLinkedUserId || "").trim();

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const permsRef = db.collection("system_config").doc("permissions");
      const empRef = db.collection("employees").doc(empId);
      const userIdToRead = String(cleanUser?.id || deactivateLinkedUserId || "").trim();
      const userRef = userIdToRead ? db.collection("users").doc(userIdToRead) : null;

      const [permsSnap, empSnap, userSnap] = await Promise.all([
        tx.get(permsRef),
        tx.get(empRef),
        userRef ? tx.get(userRef) : Promise.resolve(null),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const prevEmp = empSnap.exists ? empSnap.data() || null : null;

      // RBAC check (tightened: non-system-user quick worker creation requires employees.canCreate or production_workers.canCreate)
      const isQuickWorkerCreate =
        isNew &&
        cleanEmp.isSystemUser !== true &&
        !cleanUser &&
        hasServerModuleAction(permsData, caller, "production_workers", ["canCreate"]);
      const requiredAction = isNew ? "canCreate" : "canEdit";
      const hasEmployeePerm =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "employees", [requiredAction]) ||
        isQuickWorkerCreate;
      if (!hasEmployeePerm) {
        throw new HttpsError(
          "permission-denied",
          `Missing employees.${requiredAction} permission.`
        );
      }

      if (isNew && empSnap.exists) {
        throw new HttpsError("already-exists", `Employee ${empId} already exists.`);
      }

      // Confidential Bank Details guard
      if (!caller.isGeneralAdmin && cleanEmp.hrProfile && typeof cleanEmp.hrProfile === "object") {
        const canEditBank = hasServerModuleAction(permsData, caller, "employees", [
          "canEditBankDetails",
        ]);
        if (!canEditBank) {
          const prevBank = prevEmp?.hrProfile?.bankAccount || null;
          const nextBank = cleanEmp.hrProfile.bankAccount || null;
          if (stableJson(prevBank) !== stableJson(nextBank)) {
            cleanEmp.hrProfile = {
              ...cleanEmp.hrProfile,
              bankAccount: prevBank || {
                bankName: "",
                branch: "",
                accountNumber: "",
                iban: "",
                accountHolderName: "",
                customerId: "",
              },
            };
          }
        }
      }

      // Anti-privilege-escalation guard
      if (!caller.isGeneralAdmin) {
        const wasAdmin = Boolean(prevEmp?.isGeneralAdmin || prevEmp?.role === "general_admin");
        if (!wasAdmin) {
          cleanEmp.isGeneralAdmin = false;
          if (cleanEmp.role === "general_admin") cleanEmp.role = "standard";
          if (cleanUser) {
            cleanUser.isGeneralAdmin = false;
            if (cleanUser.role === "general_admin") cleanUser.role = "standard";
          }
        }
      }

      const empWrite = {
        ...cleanEmp,
        id: empId,
        updatedAt: nowIso,
      };
      if (isNew && !empSnap.exists) {
        empWrite.createdAt = cleanEmp.createdAt || nowIso;
      }
      tx.set(empRef, empWrite, { merge: !isNew });

      if (cleanUser && userRef) {
        const userWrite = {
          ...cleanUser,
          updatedAt: nowIso,
        };
        if (!userSnap || !userSnap.exists) {
          userWrite.createdAt = cleanUser.createdAt || nowIso;
        }
        tx.set(userRef, userWrite, { merge: true });
      } else if (deactivateLinkedUserId && userRef) {
        tx.set(
          userRef,
          { status: "inactive", isActive: false, updatedAt: nowIso },
          { merge: true }
        );
      }

      writeAuditLogInTx(tx, db, {
        action: isNew ? "hr_employee_created" : "hr_employee_updated",
        module: "hr",
        collectionName: "employees",
        docId: empId,
        actor,
        summary: `${isNew ? "Created" : "Updated"} employee ${empId}${cleanUser ? ` (synced user ${cleanUser.id})` : ""}`,
        before: prevEmp ? { status: prevEmp.status, isSystemUser: prevEmp.isSystemUser } : null,
        after: {
          status: cleanEmp.status,
          isSystemUser: Boolean(cleanEmp.isSystemUser),
          linkedUserId: cleanUser?.id || deactivateLinkedUserId || null,
        },
      });
    });

    return {
      success: true,
      empId,
      linkedUserId: cleanUser?.id || deactivateLinkedUserId || null,
    };
  }
);

/**
 * Atomic, cycle-safe update of an employee's direct managers (`managerIds` + `managerId`).
 */
export const hrUpdateOrgHierarchy = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const empId = String(data.empId || "").trim();
    const rawManagers = Array.isArray(data.managerIds) ? data.managerIds : [];
    const cleanIds = Array.from(
      new Set(rawManagers.map((m) => String(m || "").trim()).filter(Boolean))
    );
    if (!empId) {
      throw new HttpsError("invalid-argument", "empId is required.");
    }

    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const [permsSnap, allEmpSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees")),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_org", ["canManageHierarchy"]) ||
        hasServerModuleAction(permsData, caller, "employees", ["canEdit"]);
      if (!canManage) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_org.canManageHierarchy permission."
        );
      }

      const byId = {};
      allEmpSnap.docs.forEach((d) => {
        byId[d.id] = d.data() || {};
      });
      if (!byId[empId]) {
        throw new HttpsError("not-found", `Employee ${empId} not found.`);
      }
      if (detectOrgHierarchyCycle(empId, cleanIds, byId)) {
        throw new HttpsError(
          "failed-precondition",
          "Assigning these managers would create a circular reporting hierarchy."
        );
      }

      const prevManagers = Array.isArray(byId[empId].managerIds)
        ? byId[empId].managerIds
        : byId[empId].managerId
          ? [byId[empId].managerId]
          : [];

      tx.set(
        db.collection("employees").doc(empId),
        {
          managerIds: cleanIds,
          managerId: cleanIds[0] || "",
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "hr_org_hierarchy_updated",
        module: "hr",
        collectionName: "employees",
        docId: empId,
        actor,
        summary: `Updated managers for ${empId}: [${cleanIds.join(", ")}]`,
        before: { managerIds: prevManagers },
        after: { managerIds: cleanIds },
      });
    });

    return { success: true, empId, managerIds: cleanIds };
  }
);

/**
 * General-Admin-only deletion of an employee record with immutable audit trail.
 */
export const hrDeleteEmployee = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError("permission-denied", "Only General Admin can delete employee records.");
    }
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const empId = String(data.empId || "").trim();
    if (!empId) {
      throw new HttpsError("invalid-argument", "empId is required.");
    }

    await db.runTransaction(async (tx) => {
      const ref = db.collection("employees").doc(empId);
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || null : null;
      if (snap.exists) {
        tx.delete(ref);
      }
      writeAuditLogInTx(tx, db, {
        action: "hr_employee_deleted",
        module: "hr",
        collectionName: "employees",
        docId: empId,
        actor,
        summary: `Deleted employee ${empId}`,
        before: prev ? { nameAr: prev.nameAr, employeeCode: prev.employeeCode } : null,
        after: null,
      });
    });

    return { success: true, empId };
  }
);

const BANK_ACCOUNT_NO_PATTERN = /^\d{11}$|^\d{13}$/;
const BANK_CUSTOMER_ID_PATTERN = /^\d{10}$/;

/**
 * Atomic bulk update of employee bank account info (`hrProfile.bankAccount` & optional `paymentMethod`).
 * Gated strictly by `employees.canEditBankDetails` (or General Admin).
 */
export const hrBatchUpdateEmployeeBankInfo = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const rawUpdates = Array.isArray(data.updates) ? data.updates : [];
    const setPaymentMethodToBank = Boolean(data.setPaymentMethodToBank);
    const db = getFirestore();

    if (rawUpdates.length === 0) {
      throw new HttpsError("invalid-argument", "updates array is required.");
    }
    if (rawUpdates.length > 200) {
      throw new HttpsError("invalid-argument", "Maximum 200 employee updates per batch.");
    }

    // Validate & deduplicate by employeeId (last entry wins)
    const updatesByEmpId = new Map();
    for (const item of rawUpdates) {
      if (!item || typeof item !== "object") continue;
      const empId = String(item.employeeId || "").trim();
      const accountHolderName = String(item.accountHolderName || "").trim();
      const accountNumber = String(item.accountNumber || "").trim();
      const customerId = String(item.customerId || "").trim();
      const branch = String(item.branch || "").trim();
      const bankName = String(item.bankName || "").trim();
      const updatePaymentMethod =
        item.paymentMethod === "cash" || item.paymentMethod === "bank_transfer"
          ? item.paymentMethod
          : setPaymentMethodToBank
          ? "bank_transfer"
          : null;

      if (!empId) {
        throw new HttpsError("invalid-argument", "Each update requires employeeId.");
      }
      if (!accountHolderName) {
        throw new HttpsError(
          "invalid-argument",
          `Employee ${empId}: Customer Name (accountHolderName) is required.`
        );
      }
      if (!BANK_ACCOUNT_NO_PATTERN.test(accountNumber)) {
        throw new HttpsError(
          "invalid-argument",
          `Employee ${empId}: Account # must be 11 or 13 digits.`
        );
      }
      if (!BANK_CUSTOMER_ID_PATTERN.test(customerId)) {
        throw new HttpsError(
          "invalid-argument",
          `Employee ${empId}: Customer ID must be 10 digits.`
        );
      }

      updatesByEmpId.set(empId, {
        empId,
        bankName,
        branch,
        accountNumber,
        accountHolderName,
        customerId,
        updatePaymentMethod,
      });
    }

    if (updatesByEmpId.size === 0) {
      throw new HttpsError("invalid-argument", "No valid employee bank updates provided.");
    }

    const nowIso = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canEditBank =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "employees", ["canEditBankDetails"]);
      if (!canEditBank) {
        throw new HttpsError(
          "permission-denied",
          "Missing employees.canEditBankDetails permission."
        );
      }

      const entries = Array.from(updatesByEmpId.values());
      const refs = entries.map((e) => db.collection("employees").doc(e.empId));
      const snaps = await tx.getAll(...refs);

      const updatedIds = [];
      for (let i = 0; i < entries.length; i += 1) {
        const snap = snaps[i];
        if (!snap.exists) {
          throw new HttpsError("not-found", `Employee ${entries[i].empId} not found.`);
        }
        const prevEmp = snap.data() || {};
        const prevHr =
          prevEmp.hrProfile && typeof prevEmp.hrProfile === "object" ? prevEmp.hrProfile : {};
        const prevBank =
          prevHr.bankAccount && typeof prevHr.bankAccount === "object" ? prevHr.bankAccount : {};
        const u = entries[i];

        const nextBank = {
          bankName: u.bankName || String(prevBank.bankName || ""),
          branch: u.branch,
          accountNumber: u.accountNumber,
          iban: String(prevBank.iban || ""),
          accountHolderName: u.accountHolderName,
          customerId: u.customerId,
        };

        const nextHr = {
          ...prevHr,
          bankAccount: nextBank,
          ...(u.updatePaymentMethod ? { paymentMethod: u.updatePaymentMethod } : {}),
        };

        tx.set(
          refs[i],
          {
            hrProfile: nextHr,
            updatedAt: nowIso,
            updatedBy: actor.effectiveUserName,
          },
          { merge: true }
        );
        updatedIds.push(u.empId);
      }

      writeAuditLogInTx(tx, db, {
        action: "batch_update_employee_bank_info",
        module: "hr",
        collectionName: "employees",
        docId: updatedIds.length === 1 ? updatedIds[0] : "batch",
        actor,
        summary: `Updated bank account info for ${updatedIds.length} employee(s)`,
        details: { count: updatedIds.length, employeeIds: updatedIds },
      });

      return { ok: true, count: updatedIds.length, updatedIds };
    });
  }
);

const VALID_CATEGORIES = new Set(["basic", "pro"]);
const VALID_PAYMENT_METHODS = new Set(["cash", "bank_transfer"]);
const VALID_STATUS_OVERRIDES = new Set(["auto", "active", "inactive"]);
const VALID_EXPENSE_BUCKETS = new Set(["factory", "sales", "admin"]);
const BULK_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanStr(v, maxLen = 300) {
  if (v === null || v === undefined) return "";
  return String(v).trim().slice(0, maxLen);
}

function cleanNonNegNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

/**
 * General-Admin-only atomic bulk Excel employee importer.
 * - NO Employee Code input accepted (auto-generated as `EMP-###` / `WOR-###` on create).
 * - On `merge`, updates ONLY explicitly supplied fields, preserving all untouched nested HR,
 *   salary, bank, document, promotion, hierarchy, and system-login fields.
 */
export const hrBulkImportEmployees = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can run Bulk Employee Excel Import."
      );
    }

    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const rawRows = Array.isArray(data.rows) ? data.rows : [];
    if (rawRows.length === 0) {
      throw new HttpsError("invalid-argument", "rows array cannot be empty.");
    }
    if (rawRows.length > 200) {
      throw new HttpsError("invalid-argument", "Maximum 200 rows per batch.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const [allEmpSnap, allDeptSnap] = await Promise.all([
        tx.get(db.collection("employees")),
        tx.get(db.collection("departments")),
      ]);

      const existingById = new Map();
      let maxSeq = 0;
      allEmpSnap.docs.forEach((docSnap) => {
        const d = docSnap.data() || {};
        existingById.set(docSnap.id, d);
        for (const cand of [d.employeeCode, docSnap.id]) {
          const m = String(cand || "").match(/^(?:EMP|WOR)-(\d+)$/i);
          if (m) {
            const n = parseInt(m[1], 10);
            if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
          }
        }
      });

      const deptById = new Map();
      allDeptSnap.docs.forEach((docSnap) => {
        deptById.set(docSnap.id, { id: docSnap.id, ...(docSnap.data() || {}) });
      });

      const createdIds = [];
      const updatedIds = [];

      const applyFieldsToDoc = (prevEmp = {}, fields = {}, isCreate = false) => {
        const prevHr =
          prevEmp.hrProfile && typeof prevEmp.hrProfile === "object"
            ? { ...prevEmp.hrProfile }
            : {};
        const prevSal =
          prevHr.salaryStructure && typeof prevHr.salaryStructure === "object"
            ? { ...prevHr.salaryStructure }
            : {};
        const prevBank =
          prevHr.bankAccount && typeof prevHr.bankAccount === "object"
            ? { ...prevHr.bankAccount }
            : {};

        const nextEmp = isCreate
          ? {
              isSystemUser: false,
              linkedUserId: "",
              role: "standard",
              isGeneralAdmin: false,
              status: "active",
              isActive: true,
              operationalTags: [],
              managerIds: [],
              createdAt: nowIso,
              createdBy: actor.effectiveUserName,
            }
          : { ...prevEmp };

        const nextHr = { ...prevHr };
        const nextSal = { ...prevSal };
        const nextBank = { ...prevBank };
        let touchedSal = false;
        let touchedBank = false;

        // Top-level core fields
        if (fields.nameAr !== undefined) nextEmp.nameAr = cleanStr(fields.nameAr, 200);
        if (fields.nameEn !== undefined) nextEmp.nameEn = cleanStr(fields.nameEn, 200);
        if (fields.phone !== undefined) nextEmp.phone = cleanStr(fields.phone, 40);
        if (fields.email !== undefined) nextEmp.email = cleanStr(fields.email, 200).toLowerCase();

        // Departments
        if (fields.departments !== undefined) {
          const deptIds = String(fields.departments || "")
            .split(",")
            .map((s) => s.trim())
            .filter((id) => id && deptById.has(id));
          if (deptIds.length > 0) {
            const uniqueDeptIds = Array.from(new Set(deptIds));
            const primaryDept = deptById.get(uniqueDeptIds[0]);
            nextEmp.departmentId = primaryDept.id;
            nextEmp.departmentIds = uniqueDeptIds;
            nextEmp.departmentNameAr = uniqueDeptIds
              .map((id) => deptById.get(id)?.nameAr || deptById.get(id)?.nameEn || id)
              .join("، ");
          }
        }

        // Category & Collar
        if (fields.employeeCategory !== undefined) {
          const cat = cleanStr(fields.employeeCategory, 16).toLowerCase();
          if (VALID_CATEGORIES.has(cat)) {
            nextHr.employeeCategory = cat;
            nextEmp.employeeCategory = cat;
          }
        }

        // HR Profile fields
        if (fields.nationalId !== undefined) nextHr.nationalId = cleanStr(fields.nationalId, 30);
        if (fields.secondaryPhone !== undefined) nextHr.secondaryPhone = cleanStr(fields.secondaryPhone, 40);
        if (fields.jobTitle !== undefined) {
          const jt = cleanStr(fields.jobTitle, 160);
          nextHr.jobTitle = jt;
          nextEmp.jobTitle = jt;
        }
        if (fields.contractType !== undefined) nextHr.contractType = cleanStr(fields.contractType, 60);
        if (fields.shiftType !== undefined) nextHr.shiftType = cleanStr(fields.shiftType, 60);
        if (fields.gender !== undefined) nextHr.gender = cleanStr(fields.gender, 20);
        if (fields.maritalStatus !== undefined) nextHr.maritalStatus = cleanStr(fields.maritalStatus, 30);
        if (fields.militaryStatus !== undefined) nextHr.militaryStatus = cleanStr(fields.militaryStatus, 30);
        if (fields.education !== undefined) nextHr.education = cleanStr(fields.education, 160);
        if (fields.homeAddress !== undefined) nextHr.homeAddress = cleanStr(fields.homeAddress, 300);
        if (fields.cityArea !== undefined) nextHr.cityArea = cleanStr(fields.cityArea, 120);
        if (fields.notes !== undefined) nextHr.notes = cleanStr(fields.notes, 1000);

        if (fields.dateOfBirth !== undefined) {
          const d = cleanStr(fields.dateOfBirth, 10);
          if (BULK_DATE_PATTERN.test(d)) nextHr.dateOfBirth = d;
        }
        if (fields.joinDate !== undefined) {
          const d = cleanStr(fields.joinDate, 10);
          if (BULK_DATE_PATTERN.test(d)) {
            nextHr.joinDate = d;
            nextHr.hireDate = d;
          }
        }
        if (fields.terminationDate !== undefined) {
          const d = cleanStr(fields.terminationDate, 10);
          if (BULK_DATE_PATTERN.test(d)) nextHr.terminationDate = d;
        }
        if (fields.statusOverride !== undefined) {
          const st = cleanStr(fields.statusOverride, 16).toLowerCase();
          if (VALID_STATUS_OVERRIDES.has(st)) {
            nextHr.statusOverride = st;
            if (st === "inactive") {
              nextEmp.status = "inactive";
              nextEmp.isActive = false;
            } else if (st === "active") {
              nextEmp.status = "active";
              nextEmp.isActive = true;
            }
          }
        }
        if (fields.paymentMethod !== undefined) {
          const pm = cleanStr(fields.paymentMethod, 24).toLowerCase();
          if (VALID_PAYMENT_METHODS.has(pm)) nextHr.paymentMethod = pm;
        }

        // Salary Structure
        if (fields.baseSalary !== undefined) {
          const n = cleanNonNegNum(fields.baseSalary);
          if (n !== null) {
            nextSal.baseSalary = n;
            touchedSal = true;
          }
        }
        if (fields.incentives !== undefined) {
          const n = cleanNonNegNum(fields.incentives);
          if (n !== null) {
            nextSal.incentives = n;
            touchedSal = true;
          }
        }
        if (fields.bonuses !== undefined) {
          const n = cleanNonNegNum(fields.bonuses);
          if (n !== null) {
            nextSal.bonuses = n;
            touchedSal = true;
          }
        }
        if (fields.allowances !== undefined) {
          const n = cleanNonNegNum(fields.allowances);
          if (n !== null) {
            nextSal.allowances = n;
            touchedSal = true;
          }
        }
        if (fields.expenseBucket !== undefined) {
          const eb = cleanStr(fields.expenseBucket, 16).toLowerCase();
          if (VALID_EXPENSE_BUCKETS.has(eb)) {
            nextSal.expenseBucket = eb;
            touchedSal = true;
          }
        }
        if (touchedSal) {
          nextSal.updatedAt = nowIso;
          nextHr.salaryStructure = nextSal;
        }

        // Bank Account Info
        if (fields.bankName !== undefined) {
          nextBank.bankName = cleanStr(fields.bankName, 120);
          touchedBank = true;
        }
        if (fields.bankBranch !== undefined) {
          nextBank.branch = cleanStr(fields.bankBranch, 40);
          touchedBank = true;
        }
        if (fields.bankAccountNumber !== undefined) {
          nextBank.accountNumber = cleanStr(fields.bankAccountNumber, 40);
          touchedBank = true;
        }
        if (fields.bankIban !== undefined) {
          nextBank.iban = cleanStr(fields.bankIban, 50).toUpperCase();
          touchedBank = true;
        }
        if (fields.bankAccountHolderName !== undefined) {
          nextBank.accountHolderName = cleanStr(fields.bankAccountHolderName, 200);
          touchedBank = true;
        }
        if (fields.bankCustomerId !== undefined) {
          nextBank.customerId = cleanStr(fields.bankCustomerId, 40);
          touchedBank = true;
        }
        if (touchedBank) {
          nextHr.bankAccount = nextBank;
        }

        nextEmp.hrProfile = nextHr;
        nextEmp.updatedAt = nowIso;
        nextEmp.updatedBy = actor.effectiveUserName;
        return nextEmp;
      };

      for (const item of rawRows) {
        if (!item || typeof item !== "object") continue;
        const action = String(item.action || "").trim().toLowerCase();
        const fields = item.fields && typeof item.fields === "object" ? item.fields : {};
        if (Object.keys(fields).length === 0) continue;

        if (action === "create") {
          const nameAr = cleanStr(fields.nameAr, 200);
          if (!nameAr) {
            throw new HttpsError("invalid-argument", "nameAr is required for creating an employee.");
          }
          maxSeq += 1;
          const cat = cleanStr(fields.employeeCategory, 16).toLowerCase() === "pro" ? "pro" : "basic";
          const prefix = cat === "pro" ? "EMP" : "WOR";
          const padded = String(maxSeq).padStart(3, "0");
          let newCode = `${prefix}-${padded}`;
          while (existingById.has(newCode)) {
            maxSeq += 1;
            newCode = `${prefix}-${String(maxSeq).padStart(3, "0")}`;
          }
          const payload = applyFieldsToDoc({}, fields, true);
          payload.id = newCode;
          payload.employeeCode = newCode;
          if (!payload.nameEn) payload.nameEn = nameAr;
          tx.set(db.collection("employees").doc(newCode), payload);
          existingById.set(newCode, payload);
          createdIds.push(newCode);
        } else if (action === "merge") {
          const targetEmpId = cleanStr(item.targetEmpId, 120);
          if (!targetEmpId || !existingById.has(targetEmpId)) {
            throw new HttpsError("not-found", `Employee ${targetEmpId} not found.`);
          }
          const prevEmp = existingById.get(targetEmpId);
          const payload = applyFieldsToDoc(prevEmp, fields, false);
          tx.set(db.collection("employees").doc(targetEmpId), payload, { merge: true });
          existingById.set(targetEmpId, payload);
          updatedIds.push(targetEmpId);
        }
      }

      writeAuditLogInTx(tx, db, {
        action: "hr_bulk_import_employees",
        module: "hr",
        collectionName: "employees",
        docId: "bulk_import",
        actor,
        summary: `Bulk Excel import: ${createdIds.length} created, ${updatedIds.length} updated`,
        details: { createdCount: createdIds.length, updatedCount: updatedIds.length, createdIds, updatedIds },
      });

      return {
        ok: true,
        createdCount: createdIds.length,
        updatedCount: updatedIds.length,
        createdIds,
        updatedIds,
      };
    });
  }
);
