/**
 * Server-Side Atomic HR Salaries, Payroll Runs & GL Posting Engine (Drop 4)
 * - `hrSaveSalaryStructure`: updates salary structure + appends immutable `salaryHistory[]`.
 * - `hrSavePayrollDraft`: persists `hr_payroll_runs/PAY-${monthKey}` draft.
 * - `hrApprovePayrollRun`: posts balanced accrual `JE-PAY-${monthKey}` + deducts staff loans from `custody_ledger`.
 * - `hrDisbursePayrollRun`: settles cash (`cash_safes` + `cash_transactions` + JE) or bank (`corporate_banks` + `bank_transactions` + JE).
 * - `hrReversePayrollRun`: reverses approved-unpaid run, posts reversal JE, restores `custody_ledger` advances.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer } from "../finance/financeValidators.js";
import { buildServerReversalJournalEntry } from "../finance/journalEngine.js";
import { normalizeHrConfig, getMonthBounds } from "./hrDrop2And3Helpers.js";
import {
  normalizeSalaryStructure,
  getDayBeforeIsoDate,
  normalizeContinuousSalaryHistory,
  summarizeAllowanceItems,
  computeMonthlyGrossSalary,
  summarizePayrollLines,
  buildPayrollAccrualJournalEntry,
} from "./hrPayrollHelpers.js";

function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function toIsoDate(val) {
  return String(val || "").trim().slice(0, 10);
}

function getPayrollLineStatus(line, runStatus = "draft") {
  const ls = String(line?.lineStatus || "").toLowerCase();
  if (ls === "draft" || ls === "approved" || ls === "paid") return ls;
  const rs = String(runStatus || "draft").toLowerCase();
  if (rs === "draft" || rs === "reversed") return "draft";
  if (rs === "paid") return "paid";
  return "approved";
}

function derivePayrollRunStatus(lines = [], openChipCount = 0, paidChipCount = 0) {
  const list = Array.isArray(lines) ? lines : [];
  if (list.length === 0) return "draft";
  const hasDraft = list.some((l) => getPayrollLineStatus(l) === "draft");
  const hasLocked = list.some((l) => getPayrollLineStatus(l) !== "draft");
  if (!hasLocked) return "draft";
  if (hasDraft) return "partially_approved";
  if (openChipCount === 0 && paidChipCount > 0) return "paid";
  if (paidChipCount > 0) return "partially_paid";
  return "approved";
}

function buildSubsetReversalJe(baseJe, revId, reason, actorName) {
  const nowIso = new Date().toISOString();
  const invLines = (Array.isArray(baseJe.lines) ? baseJe.lines : []).map((l) => ({
    ...l,
    debit: round2(l.credit || 0),
    credit: round2(l.debit || 0),
    nature: Number(l.debit || 0) > 0 ? "credit" : "debit",
    notes: `${reason} (${l.notes || ""})`.trim(),
  }));
  return {
    ...baseJe,
    id: revId,
    entryNumber: revId,
    sourceDocType: "hr_payroll_reversal",
    entryDate: nowIso.slice(0, 10),
    descriptionAr: reason,
    descriptionEn: reason,
    status: "posted",
    isReversal: true,
    reversalOfJeId: baseJe.id || "",
    lines: invLines,
    totalDebit: round2(invLines.reduce((s, x) => s + Number(x.debit || 0), 0)),
    totalCredit: round2(invLines.reduce((s, x) => s + Number(x.credit || 0), 0)),
    createdAt: nowIso,
    createdByName: actorName,
  };
}

/**
 * Helper: apply a continuous salary structure update inside a Firestore transaction.
 * Closes the previous active history entry with `endDate = dayBefore(effectiveDate)`.
 */
function applyContinuousSalaryUpdateInTx(tx, db, { empSnap, rawStruct, paymentMethod, reason, actor, nowIso }) {
  const employeeId = empSnap.id;
  const empData = empSnap.data() || {};
  const prevHr = empData.hrProfile && typeof empData.hrProfile === "object" ? empData.hrProfile : {};
  const prevStruct = normalizeSalaryStructure(prevHr.salaryStructure);
  const prevGross = computeMonthlyGrossSalary(prevStruct);
  const prevAlw = summarizeAllowanceItems(prevStruct.allowanceItems);
  const prevPayMethod = prevHr.paymentMethod === "bank_transfer" ? "bank_transfer" : "cash";

  const nextStruct = {
    ...normalizeSalaryStructure({
      ...prevStruct,
      ...rawStruct,
      // Keep incentives/bonuses untouched (variable, not managed in Salary Structures)
      incentives: prevStruct.incentives,
      bonuses: prevStruct.bonuses,
    }),
    effectiveDate: toIsoDate(rawStruct.effectiveDate) || nowIso.slice(0, 10),
    endDate: "",
    updatedAt: nowIso,
  };
  const nextAlw = summarizeAllowanceItems(nextStruct.allowanceItems);
  const newGross = computeMonthlyGrossSalary(nextStruct);
  const nextPayMethod =
    paymentMethod === "bank_transfer" || paymentMethod === "cash"
      ? paymentMethod
      : prevPayMethod;

  // Continuous history: deduplicate same effectiveDate (latest edit wins) and recompute non-overlapping endDates
  const prevHistory = Array.isArray(prevHr.salaryHistory)
    ? prevHr.salaryHistory.map((h) => ({ ...h }))
    : [];

  const historyEntry = {
    id: `SAL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    effectiveDate: nextStruct.effectiveDate,
    endDate: "",
    reason: reason || "Salary adjustment",
    contractArticles: nextStruct.contractArticles,
    prevGross,
    newGross,
    baseSalary: nextStruct.baseSalary,
    monthlyAllowance: nextAlw.monthlyTotal,
    dailyAllowance: nextAlw.dailyRateTotal,
    allowances: nextAlw.monthlyTotal,
    allowanceItems: nextStruct.allowanceItems,
    expenseBucket: nextStruct.expenseBucket,
    paymentMethod: nextPayMethod,
    changedBy: actor.effectiveUserId,
    changedByName: actor.effectiveUserName,
    changedAt: nowIso,
  };

  const normalizedHistory = normalizeContinuousSalaryHistory([historyEntry, ...prevHistory]).slice(0, 150);

  tx.set(
    db.collection("employees").doc(employeeId),
    {
      hrProfile: {
        salaryStructure: nextStruct,
        paymentMethod: nextPayMethod,
        salaryHistory: normalizedHistory,
      },
      updatedAt: nowIso,
    },
    { merge: true }
  );

  writeAuditLogInTx(tx, db, {
    action: "hr_salary_adjusted",
    module: "hr",
    collectionName: "employees",
    docId: employeeId,
    actor,
    summary: `Adjusted salary for ${empData.employeeCode || employeeId}: Base ${prevStruct.baseSalary} → ${nextStruct.baseSalary}, Monthly Alw ${prevAlw.monthlyTotal} → ${nextAlw.monthlyTotal}, Daily Alw ${prevAlw.dailyRateTotal} → ${nextAlw.dailyRateTotal}`,
    before: {
      baseSalary: prevStruct.baseSalary,
      monthlyAllowance: prevAlw.monthlyTotal,
      dailyAllowance: prevAlw.dailyRateTotal,
      expenseBucket: prevStruct.expenseBucket,
      paymentMethod: prevPayMethod,
    },
    after: {
      baseSalary: nextStruct.baseSalary,
      monthlyAllowance: nextAlw.monthlyTotal,
      dailyAllowance: nextAlw.dailyRateTotal,
      expenseBucket: nextStruct.expenseBucket,
      paymentMethod: nextPayMethod,
      effectiveDate: nextStruct.effectiveDate,
      reason,
    },
  });

  return { salaryStructure: nextStruct, historyEntry, paymentMethod: nextPayMethod };
}

/**
 * 1. Save Salary Structure (General Admin applies immediately; others queue for Admin approval).
 */
export const hrSaveSalaryStructure = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const employeeId = String(data.employeeId || "").trim();
    const rawStruct = data.salaryStructure && typeof data.salaryStructure === "object" ? data.salaryStructure : null;
    const reason = String(data.reason || "").trim();
    const paymentMethod = data.paymentMethod ? String(data.paymentMethod) : undefined;
    if (!employeeId || !rawStruct) {
      throw new HttpsError("invalid-argument", "employeeId and salaryStructure are required.");
    }

    const nowIso = new Date().toISOString();
    let resultPayload = null;

    await db.runTransaction(async (tx) => {
      const [permsSnap, empSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("employees").doc(employeeId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canManageSalaries"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canManageSalaries permission.");
      }
      if (!empSnap.exists) {
        throw new HttpsError("not-found", `Employee ${employeeId} not found.`);
      }

      if (caller.isGeneralAdmin) {
        const applied = applyContinuousSalaryUpdateInTx(tx, db, {
          empSnap,
          rawStruct,
          paymentMethod,
          reason,
          actor,
          nowIso,
        });
        resultPayload = { success: true, pendingApproval: false, employeeId, ...applied };
      } else {
        const empData = empSnap.data() || {};
        const prevHr = empData.hrProfile && typeof empData.hrProfile === "object" ? empData.hrProfile : {};
        const prevStruct = normalizeSalaryStructure(prevHr.salaryStructure);
        const nextStruct = normalizeSalaryStructure({ ...prevStruct, ...rawStruct });
        const reqId = `SALREQ-${Date.now().toString(36).toUpperCase()}`;
        const reqDoc = {
          id: reqId,
          kind: "single",
          status: "pending",
          reason: reason || "Salary structure edit",
          effectiveDate: toIsoDate(rawStruct.effectiveDate) || nowIso.slice(0, 10),
          items: [
            {
              employeeId,
              employeeCode: String(empData.employeeCode || employeeId),
              employeeNameAr: String(empData.nameAr || empData.nameEn || employeeId),
              employeeNameEn: String(empData.nameEn || empData.nameAr || employeeId),
              before: {
                baseSalary: prevStruct.baseSalary,
                allowanceItems: prevStruct.allowanceItems,
                expenseBucket: prevStruct.expenseBucket,
                paymentMethod: prevHr.paymentMethod === "bank_transfer" ? "bank_transfer" : "cash",
              },
              after: {
                baseSalary: nextStruct.baseSalary,
                allowanceItems: nextStruct.allowanceItems,
                expenseBucket: nextStruct.expenseBucket,
                contractArticles: nextStruct.contractArticles,
                effectiveDate: toIsoDate(rawStruct.effectiveDate) || nowIso.slice(0, 10),
                paymentMethod:
                  paymentMethod === "bank_transfer" || paymentMethod === "cash"
                    ? paymentMethod
                    : prevHr.paymentMethod === "bank_transfer"
                    ? "bank_transfer"
                    : "cash",
              },
            },
          ],
          requestedBy: actor.effectiveUserId,
          requestedByName: actor.effectiveUserName,
          requestedAt: nowIso,
        };
        tx.set(db.collection("hr_salary_change_requests").doc(reqId), reqDoc);
        writeAuditLogInTx(tx, db, {
          action: "hr_salary_change_requested",
          module: "hr",
          collectionName: "hr_salary_change_requests",
          docId: reqId,
          actor,
          summary: `Requested salary edit for ${empData.employeeCode || employeeId} (pending General Admin approval)`,
          before: reqDoc.items[0].before,
          after: reqDoc.items[0].after,
        });
        resultPayload = { success: true, pendingApproval: true, requestId: reqId, request: reqDoc };
      }
    });

    return resultPayload;
  }
);

/**
 * 1B. Batch Salary Adjustment Mode (General Admin applies immediately; others queue for approval).
 */
export const hrBatchAdjustSalaryStructures = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const items = Array.isArray(data.items) ? data.items : [];
    const effectiveDate = toIsoDate(data.effectiveDate);
    const reason = String(data.reason || "").trim();
    if (items.length === 0) {
      throw new HttpsError("invalid-argument", "At least one employee adjustment is required.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      throw new HttpsError("invalid-argument", "Valid effectiveDate (YYYY-MM-DD) is required.");
    }
    if (!reason) {
      throw new HttpsError("invalid-argument", "Reason is mandatory for salary adjustments.");
    }

    const nowIso = new Date().toISOString();
    let resultPayload = null;

    await db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canManage =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canManageSalaries"]);
      if (!canManage) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canManageSalaries permission.");
      }

      const empSnaps = await Promise.all(
        items.map((it) => tx.get(db.collection("employees").doc(String(it.employeeId || "").trim())))
      );

      if (caller.isGeneralAdmin) {
        let count = 0;
        for (let i = 0; i < items.length; i += 1) {
          const empSnap = empSnaps[i];
          if (!empSnap?.exists) continue;
          const it = items[i];
          applyContinuousSalaryUpdateInTx(tx, db, {
            empSnap,
            rawStruct: {
              baseSalary: Number(it.newBaseSalary) || 0,
              allowanceItems: Array.isArray(it.newAllowanceItems) ? it.newAllowanceItems : undefined,
              expenseBucket: it.expenseBucket,
              effectiveDate,
            },
            paymentMethod: it.paymentMethod,
            reason,
            actor,
            nowIso,
          });
          count += 1;
        }
        resultPayload = { success: true, pendingApproval: false, count };
      } else {
        const reqItems = [];
        for (let i = 0; i < items.length; i += 1) {
          const empSnap = empSnaps[i];
          if (!empSnap?.exists) continue;
          const empData = empSnap.data() || {};
          const prevHr = empData.hrProfile && typeof empData.hrProfile === "object" ? empData.hrProfile : {};
          const prevStruct = normalizeSalaryStructure(prevHr.salaryStructure);
          const it = items[i];
          reqItems.push({
            employeeId: empSnap.id,
            employeeCode: String(empData.employeeCode || empSnap.id),
            employeeNameAr: String(empData.nameAr || empData.nameEn || empSnap.id),
            employeeNameEn: String(empData.nameEn || empData.nameAr || empSnap.id),
            before: {
              baseSalary: prevStruct.baseSalary,
              allowanceItems: prevStruct.allowanceItems,
              expenseBucket: prevStruct.expenseBucket,
              paymentMethod: prevHr.paymentMethod === "bank_transfer" ? "bank_transfer" : "cash",
            },
            after: {
              baseSalary: Math.max(0, round2(Number(it.newBaseSalary) || 0)),
              allowanceItems: Array.isArray(it.newAllowanceItems) ? it.newAllowanceItems : prevStruct.allowanceItems,
              expenseBucket: it.expenseBucket || prevStruct.expenseBucket,
              effectiveDate,
              paymentMethod:
                it.paymentMethod === "bank_transfer" || it.paymentMethod === "cash"
                  ? it.paymentMethod
                  : prevHr.paymentMethod === "bank_transfer"
                  ? "bank_transfer"
                  : "cash",
            },
          });
        }
        const reqId = `SALREQ-${Date.now().toString(36).toUpperCase()}`;
        const reqDoc = {
          id: reqId,
          kind: "batch",
          status: "pending",
          reason,
          effectiveDate,
          items: reqItems,
          requestedBy: actor.effectiveUserId,
          requestedByName: actor.effectiveUserName,
          requestedAt: nowIso,
        };
        tx.set(db.collection("hr_salary_change_requests").doc(reqId), reqDoc);
        writeAuditLogInTx(tx, db, {
          action: "hr_salary_batch_change_requested",
          module: "hr",
          collectionName: "hr_salary_change_requests",
          docId: reqId,
          actor,
          summary: `Requested batch salary adjustment for ${reqItems.length} employee(s) (effective ${effectiveDate})`,
          after: { count: reqItems.length, effectiveDate, reason },
        });
        resultPayload = { success: true, pendingApproval: true, requestId: reqId, request: reqDoc, count: reqItems.length };
      }
    });

    return resultPayload;
  }
);

/**
 * 1C. Approve / Reject pending salary change request (General Admin only).
 */
export const hrDecideSalaryChangeRequest = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const requestId = String(data.requestId || "").trim();
    const decision = String(data.decision || "").toLowerCase();
    const decisionNote = String(data.decisionNote || "").trim();
    if (!requestId || !["approved", "rejected"].includes(decision)) {
      throw new HttpsError("invalid-argument", "requestId and decision (approved|rejected) are required.");
    }

    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canApprove =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canApproveSalaries"]);
      if (!canApprove) {
        throw new HttpsError(
          "permission-denied",
          "Missing hr_payroll.canApproveSalaries permission."
        );
      }

      const reqRef = db.collection("hr_salary_change_requests").doc(requestId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists) {
        throw new HttpsError("not-found", `Salary change request ${requestId} not found.`);
      }
      const reqData = reqSnap.data() || {};
      if (reqData.status !== "pending") {
        throw new HttpsError("failed-precondition", `Request is already ${reqData.status}.`);
      }

      if (decision === "approved") {
        const items = Array.isArray(reqData.items) ? reqData.items : [];
        const empSnaps = await Promise.all(
          items.map((it) => tx.get(db.collection("employees").doc(String(it.employeeId || "").trim())))
        );
        for (let i = 0; i < items.length; i += 1) {
          const empSnap = empSnaps[i];
          if (!empSnap?.exists) continue;
          const it = items[i];
          applyContinuousSalaryUpdateInTx(tx, db, {
            empSnap,
            rawStruct: {
              ...it.after,
              effectiveDate: it.after?.effectiveDate || reqData.effectiveDate || nowIso.slice(0, 10),
            },
            paymentMethod: it.after?.paymentMethod,
            reason: reqData.reason || "Approved salary change",
            actor,
            nowIso,
          });
        }
      }

      tx.set(
        reqRef,
        {
          status: decision,
          decidedBy: actor.effectiveUserId,
          decidedByName: actor.effectiveUserName,
          decidedAt: nowIso,
          decisionNote,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: `hr_salary_change_${decision}`,
        module: "hr",
        collectionName: "hr_salary_change_requests",
        docId: requestId,
        actor,
        summary: `${decision === "approved" ? "Approved" : "Rejected"} salary change request ${requestId}`,
        before: { status: "pending" },
        after: { status: decision, decisionNote },
      });
    });

    return { success: true, requestId, decision };
  }
);

/**
 * 2. Save or update draft monthly payroll run (`hr_payroll_runs/PAY-${monthKey}`).
 */
export const hrSavePayrollDraft = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const monthKey = String(data.monthKey || "").trim().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      throw new HttpsError("invalid-argument", "Valid monthKey (YYYY-MM) is required.");
    }
    const rawLines = Array.isArray(data.lines) ? data.lines : [];
    if (rawLines.length === 0) {
      throw new HttpsError("invalid-argument", "At least one employee payroll line is required.");
    }

    const runId = `PAY-${monthKey}`;
    const nowIso = new Date().toISOString();
    const totals = summarizePayrollLines(rawLines);
    const isTaxOfficial = Boolean(data.isTaxOfficial);
    const notes = String(data.notes || "").trim();

    let savedRun = null;
    await db.runTransaction(async (tx) => {
      const loanCandidateIds = rawLines
        .filter((l) => Number(l?.loanDeduction || 0) > 0)
        .map((l) => String(l.employeeId || "").trim())
        .filter(Boolean);
      const [permsSnap, runSnap, ...ledgerSnaps] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
        ...loanCandidateIds.map((empId) => tx.get(db.collection("custody_ledger").doc(`CUST-${empId}`))),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canRun =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]);
      if (!canRun) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canRunPayroll permission.");
      }

      const prev = runSnap.exists ? runSnap.data() || null : null;
      const prevStatus = String(prev?.status || "draft").toLowerCase();
      if (prev && ["approved", "partially_paid", "paid"].includes(prevStatus)) {
        throw new HttpsError(
          "failed-precondition",
          `Payroll run ${runId} is already ${prev.status} and cannot be edited as draft.`
        );
      }

      // Preserve already approved/paid lines when run is partially_approved
      const lockedLineByEmp = new Map();
      if (prev && prevStatus === "partially_approved") {
        (Array.isArray(prev.lines) ? prev.lines : []).forEach((pl) => {
          const st = getPayrollLineStatus(pl, prevStatus);
          if (st === "approved" || st === "paid") {
            lockedLineByEmp.set(String(pl.employeeId), pl);
          }
        });
      }

      const prevLoanByEmp = new Map();
      (Array.isArray(prev?.lines) ? prev.lines : []).forEach((pl) => {
        if (pl?.employeeId) prevLoanByEmp.set(String(pl.employeeId), round2(pl.loanDeduction || 0));
      });
      const liveAdvByEmp = new Map();
      loanCandidateIds.forEach((empId, idx) => {
        const s = ledgerSnaps[idx];
        liveAdvByEmp.set(
          empId,
          s?.exists ? Math.max(0, round2(Number((s.data() || {}).currentAdvanceBalance || 0))) : 0
        );
      });

      const normalizedLines = rawLines.map((l) => {
        const empId = String(l.employeeId || "").trim();
        if (lockedLineByEmp.has(empId)) {
          return lockedLineByEmp.get(empId);
        }
        const netEarnings = round2(l.netEarnings);
        const employeeSiShare = round2(l.employeeSiShare);
        const reqLoan = Math.max(0, round2(l.loanDeduction));
        const prevLoan = prevLoanByEmp.has(empId) ? prevLoanByEmp.get(empId) : 0;

        if (!caller.isGeneralAdmin && Math.abs(reqLoan - prevLoan) > 0.01) {
          throw new HttpsError(
            "permission-denied",
            `Only General Admin can modify loan deductions (employee ${empId}).`
          );
        }

        const liveAdv = liveAdvByEmp.has(empId) ? liveAdvByEmp.get(empId) : 0;
        const maxAfford = Math.max(0, round2(netEarnings - employeeSiShare));
        const safeLoan = reqLoan > 0 ? round2(Math.min(reqLoan, liveAdv, maxAfford)) : 0;
        const netPay = round2(Math.max(0, netEarnings - employeeSiShare - safeLoan));

        const rawMethod = String(l.paymentMethod || "cash").toLowerCase();
        let paymentMethod = ["cash", "bank_transfer", "split"].includes(rawMethod) ? rawMethod : "cash";
        let cashPayAmount = 0;
        let bankPayAmount = 0;
        if (paymentMethod === "split") {
          const rawBank = l.bankPayAmount !== undefined ? Number(l.bankPayAmount) : netPay / 2;
          bankPayAmount = round2(Math.max(0, Math.min(netPay, Number.isFinite(rawBank) ? rawBank : 0)));
          cashPayAmount = round2(Math.max(0, netPay - bankPayAmount));
          if (bankPayAmount <= 0) paymentMethod = "cash";
          else if (cashPayAmount <= 0) paymentMethod = "bank_transfer";
        } else if (paymentMethod === "bank_transfer") {
          bankPayAmount = netPay;
          cashPayAmount = 0;
        } else {
          cashPayAmount = netPay;
          bankPayAmount = 0;
        }

        return {
          ...l,
          baseSalary: round2(l.baseSalary),
          incentives: round2(l.incentives),
          bonuses: round2(l.bonuses),
          allowances: round2(l.allowances),
          bonusAdjustment: round2(l.bonusAdjustment),
          overtimePay: round2(l.overtimePay),
          absenceDeduction: round2(l.absenceDeduction),
          lateDeduction: round2(l.lateDeduction),
          unpaidLeaveDeduction: round2(l.unpaidLeaveDeduction),
          otherDeductions: round2(l.otherDeductions),
          netEarnings,
          companySiShare: round2(l.companySiShare),
          employeeSiShare,
          totalSiPayable: round2(Number(l.companySiShare || 0) + employeeSiShare),
          loanDeduction: safeLoan,
          netPay,
          paymentMethod,
          cashPayAmount,
          bankPayAmount,
          paymentOverridden: Boolean(l.paymentOverridden),
          hasActiveSi: Boolean(l.hasActiveSi || Number(l.companySiShare || 0) > 0 || employeeSiShare > 0 || Number(l.insurableWage || 0) > 0),
          lineStatus: "draft",
        };
      });

      const normalizedTotals = summarizePayrollLines(normalizedLines);
      const nextStatus = prevStatus === "partially_approved"
        ? derivePayrollRunStatus(normalizedLines, Number(prev?.openChipCount || 0), Number(prev?.paidChipCount || 0))
        : "draft";
      savedRun = {
        ...(prev || {}),
        id: runId,
        monthKey,
        status: nextStatus,
        isTaxOfficial,
        lines: normalizedLines,
        totals: normalizedTotals,
        notes,
        cashPaid: Boolean(prev?.cashPaid),
        bankPaid: Boolean(prev?.bankPaid),
        cashSettlementRef: prev?.cashSettlementRef || "",
        bankSettlementRef: prev?.bankSettlementRef || "",
        journalEntryId: prev?.journalEntryId || "",
        journalEntryIds: Array.isArray(prev?.journalEntryIds) ? prev.journalEntryIds : (prev?.journalEntryId ? [prev.journalEntryId] : []),
        updatedAt: nowIso,
        updatedBy: actor.effectiveUserId,
        updatedByName: actor.effectiveUserName,
      };
      if (!prev) {
        savedRun.createdAt = nowIso;
        savedRun.createdBy = actor.effectiveUserId;
      }

      tx.set(db.collection("hr_payroll_runs").doc(runId), savedRun);

      writeAuditLogInTx(tx, db, {
        action: prev ? "hr_payroll_draft_updated" : "hr_payroll_draft_created",
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Saved payroll draft ${runId} (${totals.employeeCount} emp, net=${totals.totalNetPay})`,
        before: prev ? { status: prev.status, totalNetPay: prev.totals?.totalNetPay } : null,
        after: { status: "draft", totalNetPay: totals.totalNetPay, totalSiPayable: totals.totalSiPayable },
      });
    });

    return { success: true, runId, run: savedRun };
  }
);

/**
 * 3. Approve payroll run: posts balanced JE-PAY-${monthKey} & deducts staff loans from custody_ledger.
 */
export const hrApprovePayrollRun = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const runId = String(data.runId || "").trim();
    if (!runId) {
      throw new HttpsError("invalid-argument", "runId is required.");
    }
    const requestedEmpIds = Array.isArray(data.employeeIds)
      ? Array.from(new Set(data.employeeIds.map((x) => String(x || "").trim()).filter(Boolean)))
      : null;
    const nowIso = new Date().toISOString();
    let approvedRun = null;
    let postedJeId = "";

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const [permsSnap, cfgSnap, runSnap, existingChipsSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
        tx.get(db.collection("hr_payroll_chips").where("runId", "==", runId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canApprove =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canApprovePayroll"]);
      if (!canApprove) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canApprovePayroll permission.");
      }
      if (!runSnap.exists) {
        throw new HttpsError("not-found", `Payroll run ${runId} not found.`);
      }
      const run = runSnap.data() || {};
      const runStatus = String(run.status || "").toLowerCase();
      if (!["draft", "partially_approved", "approved", "partially_paid", "reversed"].includes(runStatus)) {
        throw new HttpsError(
          "failed-precondition",
          `Payroll run ${runId} cannot be approved in status: ${run.status}.`
        );
      }

      const allLines = Array.isArray(run.lines) ? run.lines : [];
      const draftLines = allLines.filter((l) => getPayrollLineStatus(l, runStatus) === "draft");
      const lines = requestedEmpIds && requestedEmpIds.length > 0
        ? draftLines.filter((l) => requestedEmpIds.includes(String(l.employeeId)))
        : draftLines;
      if (lines.length === 0) {
        throw new HttpsError(
          "failed-precondition",
          "No draft employee lines selected to approve."
        );
      }
      const targetEmpIdSet = new Set(lines.map((l) => String(l.employeeId)));
      const loanLines = lines.filter((l) => Number(l?.loanDeduction || 0) > 0);
      const [ledgerSnaps, advQuerySnaps, empSnaps, deptsSnap, monthEncSnap] = await Promise.all([
        Promise.all(
          loanLines.map((l) => tx.get(db.collection("custody_ledger").doc(`CUST-${l.employeeId}`)))
        ),
        Promise.all(
          loanLines.map((l) =>
            tx.get(
              db
                .collection("custodies_and_advances")
                .where("workerId", "==", String(l.employeeId))
                .where("type", "==", "salary_advance")
            )
          )
        ),
        Promise.all(
          lines.map((l) => tx.get(db.collection("employees").doc(String(l.employeeId))))
        ),
        tx.get(db.collection("departments")),
        tx.get(
          db
            .collection("hr_leave_encashments")
            .where("paymentMonthKey", "==", run.monthKey)
        ),
      ]);

      const deptMap = new Map();
      deptsSnap.docs.forEach((d) => {
        deptMap.set(d.id, d.data() || {});
      });
      const empMap = new Map();
      lines.forEach((l, idx) => {
        const snap = empSnaps[idx];
        empMap.set(String(l.employeeId), snap?.exists ? snap.data() || {} : {});
      });

      // Re-verify loan deductions against live custody_ledger balance so JE, chips, and loan ledger stay 100% consistent
      const appliedLoanDeductions = [];
      const ledgerMap = new Map();
      loanLines.forEach((l, idx) => {
        const snap = ledgerSnaps[idx];
        const ledger = snap.exists ? snap.data() || {} : null;
        ledgerMap.set(l.employeeId, { snap, ledger });
      });

      const reconciledLines = lines.map((l) => {
        const reqLoan = Math.max(0, round2(Number(l?.loanDeduction || 0)));
        if (reqLoan <= 0) return l;
        const entry = ledgerMap.get(l.employeeId);
        const liveAdv = entry?.snap?.exists && entry.ledger
          ? Math.max(0, round2(Number(entry.ledger.currentAdvanceBalance || 0)))
          : 0;
        const netEarnings = round2(Number(l?.netEarnings || 0));
        const empSi = round2(Number(l?.employeeSiShare || 0));
        const safeLoan = round2(Math.min(reqLoan, liveAdv, Math.max(0, round2(netEarnings - empSi))));
        if (Math.abs(safeLoan - reqLoan) <= 0.009) return l;
        const nextNetPay = round2(Math.max(0, netEarnings - empSi - safeLoan));
        const hasSplit = l.cashPayAmount !== undefined || l.bankPayAmount !== undefined;
        let nextBank = hasSplit ? round2(Number(l.bankPayAmount || 0)) : (l.paymentMethod === "bank_transfer" ? nextNetPay : 0);
        if (nextBank > nextNetPay) nextBank = nextNetPay;
        const nextCash = round2(Math.max(0, nextNetPay - nextBank));
        return {
          ...l,
          loanDeduction: safeLoan,
          netPay: nextNetPay,
          bankPayAmount: nextBank,
          cashPayAmount: nextCash,
        };
      });
      const effectiveRun = { ...run, lines: reconciledLines, totals: summarizePayrollLines(reconciledLines) };

      const prevJeIds = Array.isArray(run.journalEntryIds)
        ? run.journalEntryIds.filter(Boolean)
        : (run.journalEntryId ? [run.journalEntryId] : []);
      const isFullFirstBatch = prevJeIds.length === 0 && reconciledLines.length === allLines.length;
      const batchJeId = isFullFirstBatch
        ? `JE-PAY-${run.monthKey}`
        : `JE-PAY-${run.monthKey}-B${prevJeIds.length + 1}-${Date.now().toString(36).toUpperCase().slice(-4)}`;

      const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});

      // Collect approved opening-carryover leave encashments for target employees in this month
      // so JE clears DR 2020305 (opening liability) and expenses ONLY the raise variance!
      const encDocsToClear = (monthEncSnap?.docs || []).filter((d) => {
        const enc = d.data() || {};
        return (
          enc.sourceType === "opening_carryover" &&
          String(enc.status || "").toLowerCase() === "approved" &&
          !enc.payrollJeCleared &&
          targetEmpIdSet.has(String(enc.employeeId || "")) &&
          round2(Number(enc.openingLiabilityClearEgp || 0)) > 0
        );
      });
      const openingLeaveClearItems = encDocsToClear.map((d) => {
        const enc = d.data() || {};
        const empId = String(enc.employeeId || "");
        const matchedLine = reconciledLines.find((l) => String(l.employeeId) === empId);
        return {
          encashmentId: d.id,
          employeeId: empId,
          employeeNameAr: String(enc.employeeNameAr || matchedLine?.employeeNameAr || empId),
          employeeNameEn: String(enc.employeeNameEn || matchedLine?.employeeNameEn || empId),
          expenseBucket: matchedLine?.expenseBucket || "admin",
          days: round2(Number(enc.days || 0)),
          year: Number(enc.carryoverYear || 0) || null,
          encashAmountEgp: round2(Number(enc.amountEgp || 0)),
          liabilityClearEgp: round2(Number(enc.openingLiabilityClearEgp || 0)),
          raiseVarianceEgp: round2(
            enc.raiseVarianceEgp !== undefined
              ? Number(enc.raiseVarianceEgp)
              : Number(enc.amountEgp || 0) - Number(enc.openingLiabilityClearEgp || 0)
          ),
        };
      });

      const jeEntry = buildPayrollAccrualJournalEntry({
        run: effectiveRun,
        hrConfig,
        actorName: actor.effectiveUserName,
        entryDate: toIsoDate(data.entryDate) || getMonthBounds(run.monthKey).monthEnd,
        openingLeaveClearItems,
      });
      jeEntry.id = batchJeId;
      jeEntry.entryNumber = batchJeId;

      try {
        assertBalancedJournalEntryServer(jeEntry);
      } catch (err) {
        throw new HttpsError("failed-precondition", `Payroll JE not balanced: ${err.message}`);
      }
      postedJeId = jeEntry.id;

      // WRITES
      tx.set(db.collection("journal_entries").doc(jeEntry.id), jeEntry);
      encDocsToClear.forEach((d) => {
        tx.set(
          d.ref,
          {
            payrollJeCleared: true,
            payrollJeClearedId: jeEntry.id,
            payrollJeClearedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      const appliedAdvanceAllocations = [];
      for (let i = 0; i < loanLines.length; i += 1) {
        const l = loanLines[i];
        const entry = ledgerMap.get(l.employeeId);
        if (!entry?.snap?.exists || !entry.ledger) continue;
        const currAdv = Math.max(0, round2(Number(entry.ledger.currentAdvanceBalance || 0)));
        const requested = Math.max(0, round2(Number(l.loanDeduction || 0)));
        const actualDed = round2(Math.min(currAdv, requested));
        if (actualDed <= 0) continue;

        const nextAdv = round2(currAdv - actualDed);
        const existingTx = Array.isArray(entry.ledger.transactions) ? entry.ledger.transactions : [];
        const newTxItem = {
          id: `PAYDED-${run.monthKey}-${l.employeeId}`,
          type: "payroll_deduction",
          typeAr: "خصم سلفة من مسير الرواتب",
          amount: actualDed,
          direction: "out",
          payrollRunId: runId,
          date: jeEntry.entryDate,
          notes: `استقطاع قسط سلفة من رواتب ${run.monthKey}`,
          createdAt: nowIso,
          createdBy: actor.effectiveUserName,
        };

        // Allocate actualDed across open Advances in `custodies_and_advances` (scheduled for monthKey first, then FIFO)
        const activeAdvances = { ...(entry.ledger.activeAdvances || {}) };
        const openAdvDocs = (advQuerySnaps[i]?.docs || [])
          .map((d) => ({ ref: d.ref, id: d.id, data: d.data() || {} }))
          .filter((a) => !["reversed", "settled", "draft"].includes(String(a.data.status || "")))
          .sort((a, b) => {
            const aHas = (Array.isArray(a.data.installments) ? a.data.installments : []).some(
              (ins) => ins && ins.status === "scheduled" && ins.monthKey === run.monthKey
            );
            const bHas = (Array.isArray(b.data.installments) ? b.data.installments : []).some(
              (ins) => ins && ins.status === "scheduled" && ins.monthKey === run.monthKey
            );
            if (aHas !== bHas) return aHas ? -1 : 1;
            return String(a.data.issuedAt || "").localeCompare(String(b.data.issuedAt || ""));
          });

        let toAllocate = actualDed;
        for (const advWrap of openAdvDocs) {
          if (toAllocate <= 0.005) break;
          const adv = advWrap.data;
          const origAmt = round2(Number(adv.originalAmount || 0));
          const settledSoFar = round2(Number(adv.settledAmount || 0));
          const remAmt = Math.max(0, round2(origAmt - settledSoFar));
          if (remAmt <= 0.005) continue;

          const alloc = round2(Math.min(toAllocate, remAmt));
          toAllocate = round2(toAllocate - alloc);

          const settlementId = `PAYDED-${run.monthKey}-${l.employeeId}`;
          const prevSettlements = Array.isArray(adv.settlements) ? adv.settlements : [];
          const nextSettlements = [
            ...prevSettlements,
            {
              settlementId,
              type: "payroll_deduction",
              status: "active",
              amount: alloc,
              payrollRunId: runId,
              payrollMonth: run.monthKey,
              jeId: jeEntry.id,
              date: nowIso,
              notes: `استقطاع من مسير رواتب ${run.monthKey}`,
            },
          ];

          const prevInsts = Array.isArray(adv.installments) ? adv.installments : [];
          let matchedInstId = null;
          const nextInsts = prevInsts.map((ins) => {
            if (
              !matchedInstId &&
              ins &&
              ins.status === "scheduled" &&
              String(ins.monthKey || "").slice(0, 7) === run.monthKey
            ) {
              matchedInstId = ins.id || "";
              return {
                ...ins,
                status: "deducted",
                deductedAmount: alloc,
                payrollRunId: runId,
                deductedAt: nowIso,
              };
            }
            return ins;
          });

          const nextSettled = round2(settledSoFar + alloc);
          const nextRem = Math.max(0, round2(origAmt - nextSettled));
          const nextAdvStatus = nextRem <= 0.01 ? "settled" : "partially_settled";
          const advPatch = {
            settlements: nextSettlements,
            installments: nextInsts,
            settledAmount: nextSettled,
            remainingAmount: nextRem,
            status: nextAdvStatus,
            updatedAt: nowIso,
          };
          tx.set(advWrap.ref, advPatch, { merge: true });
          activeAdvances[advWrap.id] = { ...(activeAdvances[advWrap.id] || adv), ...advPatch };
          appliedAdvanceAllocations.push({
            employeeId: l.employeeId,
            advanceId: advWrap.id,
            settlementId,
            installmentId: matchedInstId,
            amount: alloc,
          });
        }

        tx.set(
          db.collection("custody_ledger").doc(`CUST-${l.employeeId}`),
          {
            currentAdvanceBalance: nextAdv,
            activeAdvances,
            transactions: [newTxItem, ...existingTx].slice(0, 300),
            updatedAt: nowIso,
          },
          { merge: true }
        );
        appliedLoanDeductions.push({ employeeId: l.employeeId, amount: actualDed });
      }

      // Create employee-level payable payroll chips (hr_payroll_chips)
      // Split employees (cashPayAmount > 0 && bankPayAmount > 0) produce 2 separate chips (-CASH and -BANK).
      const accruedCode = hrConfig.glLinks.accruedWagesAccountCode || "2020301";
      let createdChipCount = 0;
      for (const l of reconciledLines) {
        const netPay = round2(Number(l?.netPay || 0));
        if (netPay <= 0) continue;
        const empId = String(l.employeeId);
        const empDoc = empMap.get(empId) || {};
        const deptId = String(
          l.departmentId ||
            empDoc.departmentId ||
            (Array.isArray(empDoc.departmentIds) ? empDoc.departmentIds[0] : "") ||
            ""
        );
        const deptDoc = deptMap.get(deptId) || {};
        const collar = String(
          empDoc?.hrProfile?.collar ||
            empDoc?.collar ||
            (empDoc?.employeeType === "worker" || empDoc?.isWorker ? "basic" : "pro")
        ).toLowerCase() === "basic" ? "basic" : "pro";

        const hasExplicitSplit = l.cashPayAmount !== undefined || l.bankPayAmount !== undefined;
        const cashAmt = hasExplicitSplit
          ? round2(Math.max(0, Number(l.cashPayAmount || 0)))
          : (String(l.paymentMethod || empDoc?.hrProfile?.paymentMethod || "cash") === "bank_transfer" ? 0 : netPay);
        const bankAmt = hasExplicitSplit
          ? round2(Math.max(0, Number(l.bankPayAmount || 0)))
          : (String(l.paymentMethod || empDoc?.hrProfile?.paymentMethod || "cash") === "bank_transfer" ? netPay : 0);

        const chipSpecs = [];
        if (cashAmt > 0 && bankAmt > 0) {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}-CASH`, channel: "cash", amount: cashAmt, isSplitPart: true });
          chipSpecs.push({ id: `CHIP-${runId}-${empId}-BANK`, channel: "bank", amount: bankAmt, isSplitPart: true });
        } else if (bankAmt > 0) {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}`, channel: "bank", amount: bankAmt, isSplitPart: false });
        } else {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}`, channel: "cash", amount: cashAmt || netPay, isSplitPart: false });
        }

        for (const spec of chipSpecs) {
          tx.set(db.collection("hr_payroll_chips").doc(spec.id), {
            id: spec.id,
            runId,
            monthKey: run.monthKey,
            employeeId: empId,
            employeeCode: String(l.employeeCode || empDoc.employeeCode || empId),
            employeeNameAr: String(l.employeeNameAr || empDoc.nameAr || empDoc.nameEn || empId),
            employeeNameEn: String(l.employeeNameEn || empDoc.nameEn || empDoc.nameAr || empId),
            departmentId: deptId,
            departmentNameAr: String(deptDoc.nameAr || deptDoc.name || deptId || "غير محدد"),
            departmentNameEn: String(deptDoc.nameEn || deptDoc.name || deptId || "Unassigned"),
            collar,
            expenseBucket: String(l.expenseBucket || "cogs_labor"),
            glAccountCode: accruedCode,
            defaultChannel: spec.channel,
            isSplitPart: spec.isSplitPart,
            netPay: spec.amount,
            status: "open",
            isTaxOfficial: Boolean(run.isTaxOfficial),
            paidChannel: null,
            paidRefId: null,
            paidJeId: null,
            paidAt: null,
            paidBy: null,
            paidByName: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          createdChipCount += 1;
        }
      }

      const reconciledByEmp = new Map(reconciledLines.map((l) => [String(l.employeeId), l]));
      const nextAllLines = allLines.map((l) => {
        const eid = String(l.employeeId);
        if (!targetEmpIdSet.has(eid)) {
          return { ...l, lineStatus: getPayrollLineStatus(l, runStatus) };
        }
        const rec = reconciledByEmp.get(eid) || l;
        return {
          ...rec,
          lineStatus: "approved",
          approvedJeId: jeEntry.id,
          approvedBy: actor.effectiveUserId,
          approvedByName: actor.effectiveUserName,
          approvedAt: nowIso,
        };
      });

      const prevLoans = Array.isArray(run.appliedLoanDeductions) ? run.appliedLoanDeductions : [];
      const prevAllocs = Array.isArray(run.appliedAdvanceAllocations) ? run.appliedAdvanceAllocations : [];
      const nextLoans = [...prevLoans, ...appliedLoanDeductions.map((x) => ({ ...x, approvedJeId: jeEntry.id }))];
      const nextAllocs = [...prevAllocs, ...appliedAdvanceAllocations.map((x) => ({ ...x, approvedJeId: jeEntry.id }))];
      const nextJeIds = [...prevJeIds, jeEntry.id];

      const existingOpenChips = existingChipsSnap.docs.filter((d) => {
        const c = d.data() || {};
        return String(c.status || "").toLowerCase() === "open" && !targetEmpIdSet.has(String(c.employeeId || ""));
      }).length;
      const existingPaidChips = existingChipsSnap.docs.filter(
        (d) => String((d.data() || {}).status || "").toLowerCase() === "paid"
      ).length;
      const nextOpenChipCount = existingOpenChips + createdChipCount;
      const nextStatus = derivePayrollRunStatus(nextAllLines, nextOpenChipCount, existingPaidChips);

      approvedRun = {
        ...run,
        lines: nextAllLines,
        totals: summarizePayrollLines(nextAllLines),
        status: nextStatus,
        journalEntryId: jeEntry.id,
        journalEntryIds: nextJeIds,
        appliedLoanDeductions: nextLoans,
        appliedAdvanceAllocations: nextAllocs,
        chipCount: nextOpenChipCount + existingPaidChips,
        openChipCount: nextOpenChipCount,
        paidChipCount: existingPaidChips,
        paidTotal: Number(run.paidTotal || 0),
        approvedBy: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("hr_payroll_runs").doc(runId), approvedRun, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: isFullFirstBatch ? "hr_payroll_approved" : "hr_payroll_batch_approved",
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Approved ${reconciledLines.length}/${allLines.length} employee line(s) in ${runId}, posted ${jeEntry.id} (Dr/Cr=${jeEntry.totalDebit}), created ${createdChipCount} chip(s), deducted ${appliedLoanDeductions.length} loan(s)`,
        before: { status: runStatus },
        after: { status: nextStatus, journalEntryId: jeEntry.id, totalDebit: jeEntry.totalDebit, chipCount: createdChipCount, employeeIds: Array.from(targetEmpIdSet) },
      });
    });

    return { success: true, runId, journalEntryId: postedJeId, run: approvedRun };
  }
);

/**
 * 4. Disburse approved payroll run via Cash Safe (`cash`) or Corporate Bank (`bank`).
 */
export const hrDisbursePayrollRun = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const runId = String(data.runId || "").trim();
    const channel = String(data.channel || "").toLowerCase();
    const safeId = String(data.safeId || "").trim();
    const bankAccountId = String(data.bankAccountId || "").trim();
    const paymentDate = toIsoDate(data.paymentDate) || new Date().toISOString().slice(0, 10);
    const referenceNumber = String(data.referenceNumber || "").trim();

    if (!runId || !["cash", "bank"].includes(channel)) {
      throw new HttpsError("invalid-argument", "runId and channel ('cash' | 'bank') are required.");
    }
    if (channel === "cash" && !safeId) {
      throw new HttpsError("invalid-argument", "safeId is required for cash disbursement.");
    }
    if (channel === "bank" && !bankAccountId) {
      throw new HttpsError("invalid-argument", "bankAccountId is required for bank disbursement.");
    }

    const nowIso = new Date().toISOString();
    let resultRefId = "";
    let resultJeId = "";
    let nextStatus = "approved";

    await db.runTransaction(async (tx) => {
      const targetDocRef =
        channel === "cash"
          ? db.collection("cash_safes").doc(safeId)
          : db.collection("corporate_banks").doc(bankAccountId);

      const [permsSnap, cfgSnap, runSnap, sourceSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
        tx.get(targetDocRef),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canDisburse =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canDisbursePayroll"]);
      if (!canDisburse) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canDisbursePayroll permission.");
      }
      if (!runSnap.exists) {
        throw new HttpsError("not-found", `Payroll run ${runId} not found.`);
      }
      if (!sourceSnap.exists) {
        throw new HttpsError("not-found", `${channel === "cash" ? "Safe" : "Bank account"} not found.`);
      }

      const run = runSnap.data() || {};
      if (String(run.status || "").toLowerCase() !== "approved") {
        throw new HttpsError(
          "failed-precondition",
          `Payroll run ${runId} must be approved before disbursement (status: ${run.status}).`
        );
      }
      if (channel === "cash" && run.cashPaid) {
        throw new HttpsError("already-exists", "Cash payroll channel is already disbursed.");
      }
      if (channel === "bank" && run.bankPaid) {
        throw new HttpsError("already-exists", "Bank payroll channel is already disbursed.");
      }

      const totals = run.totals || summarizePayrollLines(run.lines);
      const amount = round2(channel === "cash" ? totals.cashNetTotal : totals.bankNetTotal);
      if (amount <= 0) {
        throw new HttpsError("failed-precondition", `No net payable amount for ${channel} channel.`);
      }

      const runMonthKeyForEnc = String(runId || "").replace(/^PAY-/, "").slice(0, 7);
      const pendingEncSnap = /^\d{4}-\d{2}$/.test(runMonthKeyForEnc)
        ? await tx.get(
            db.collection("hr_leave_encashments")
              .where("paymentMonthKey", "==", runMonthKeyForEnc)
              .where("status", "==", "approved")
              .where("paymentStatus", "==", "unpaid")
          )
        : null;

      const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const accruedCode = hrConfig.glLinks.accruedWagesAccountCode || "2020301";
      const srcData = sourceSnap.data() || {};
      const currBal = round2(Number(srcData.currentBalance ?? srcData.balance ?? 0));
      const nextBal = round2(currBal - amount);

      const creditCode = channel === "cash" ? "1020101" : "1020103";
      const creditNameAr = channel === "cash" ? "النقدية بالخزينة" : "النقدية بالبنوك";
      const creditNameEn = channel === "cash" ? "Cash on Hand" : "Cash at Banks";
      const jeId = `JE-PAY-${run.monthKey}-${channel.toUpperCase()}`;
      resultJeId = jeId;

      const jeLines = [
        {
          accountCode: accruedCode,
          accountNameAr: "أجور مستحقة",
          accountNameEn: "Accrued Wages and Salaries",
          nature: "debit",
          debit: amount,
          credit: 0,
          subledgerType: null,
          subledgerId: null,
          subledgerName: null,
          notes: `صرف رواتب ${run.monthKey} (${channel === "cash" ? "نقدي" : "تحويل بنكي"})`,
        },
        {
          accountCode: creditCode,
          accountNameAr: creditNameAr,
          accountNameEn: creditNameEn,
          nature: "credit",
          debit: 0,
          credit: amount,
          subledgerType: channel === "cash" ? "safe" : "bank",
          subledgerId: channel === "cash" ? safeId : bankAccountId,
          subledgerName: String(srcData.nameAr || srcData.name || srcData.bankName || (channel === "cash" ? safeId : bankAccountId)),
          notes: referenceNumber || `صرف مسير رواتب ${run.monthKey}`,
        },
      ];
      const jePayload = {
        id: jeId,
        entryNumber: jeId,
        sourceDocType: "hr_payroll_payment",
        sourceDocId: runId,
        docLabelAr: channel === "cash" ? "قيد صرف رواتب نقدي" : "قيد صرف رواتب تحويل بنكي",
        docLabelEn: channel === "cash" ? "Cash Payroll Disbursement JE" : "Bank Payroll Disbursement JE",
        entryDate: paymentDate,
        accountingMonth: run.monthKey,
        referenceNumber: referenceNumber || runId,
        descriptionAr: `سداد رواتب شهر ${run.monthKey} عبر ${channel === "cash" ? "الخزينة" : "البنك"}`,
        descriptionEn: `Payroll disbursement ${run.monthKey} via ${channel}`,
        status: "posted",
        lines: jeLines,
        totalDebit: amount,
        totalCredit: amount,
        isBalanced: true,
        isTaxOfficial: Boolean(run.isTaxOfficial),
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.effectiveUserName,
      };
      assertBalancedJournalEntryServer(jePayload);
      tx.set(db.collection("journal_entries").doc(jeId), jePayload);

      if (channel === "cash") {
        resultRefId = `VCH-PAY-${run.monthKey}-CASH`;
        tx.set(
          targetDocRef,
          { currentBalance: nextBal, updatedAt: nowIso },
          { merge: true }
        );
        tx.set(db.collection("cash_transactions").doc(resultRefId), {
          id: resultRefId,
          voucherNumber: resultRefId,
          safeId,
          type: "disbursement",
          status: "approved",
          amount,
          currency: String(srcData.currency || "EGP"),
          date: paymentDate,
          accountingMonth: run.monthKey,
          glAccountCode: accruedCode,
          glAccountNameAr: "أجور مستحقة",
          counterpartyName: `مسير رواتب ${run.monthKey}`,
          description: `صرف رواتب نقدي لشهر ${run.monthKey}`,
          referenceNumber: referenceNumber || runId,
          journalEntryId: jeId,
          payrollRunId: runId,
          isTaxOfficial: Boolean(run.isTaxOfficial),
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
        });
      } else {
        resultRefId = `BNK-PAY-${run.monthKey}-BANK`;
        tx.set(
          targetDocRef,
          { currentBalance: nextBal, updatedAt: nowIso },
          { merge: true }
        );
        tx.set(db.collection("bank_transactions").doc(resultRefId), {
          id: resultRefId,
          txNumber: resultRefId,
          bankAccountId,
          type: "transfer_out",
          tranxType: "transfer_out",
          status: "done",
          amount,
          debit: 0,
          credit: amount,
          currency: String(srcData.currency || "EGP"),
          date: paymentDate,
          postingDate: paymentDate,
          expectedValueDate: paymentDate,
          valueDate: paymentDate,
          accountingMonth: run.monthKey,
          glAccountCode: accruedCode,
          glAccountNameAr: "أجور مستحقة",
          counterpartyName: `مسير رواتب ${run.monthKey}`,
          description: `تحويل بنكي لرواتب شهر ${run.monthKey}`,
          referenceNumber: referenceNumber || runId,
          journalEntryId: jeId,
          payrollRunId: runId,
          isTaxOfficial: Boolean(run.isTaxOfficial),
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
        });
      }

      const cashPaid = channel === "cash" ? true : Boolean(run.cashPaid);
      const bankPaid = channel === "bank" ? true : Boolean(run.bankPaid);
      const cashDone = cashPaid || round2(totals.cashNetTotal) <= 0;
      const bankDone = bankPaid || round2(totals.bankNetTotal) <= 0;
      nextStatus = cashDone && bankDone ? "paid" : "approved";

      tx.set(
        db.collection("hr_payroll_runs").doc(runId),
        {
          cashPaid,
          bankPaid,
          ...(channel === "cash" ? { cashSettlementRef: resultRefId, cashSafeId: safeId, cashJeId: jeId } : {}),
          ...(channel === "bank" ? { bankPaidAt: nowIso, bankSettlementRef: resultRefId, bankAccountId, bankJeId: jeId } : {}),
          status: nextStatus,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      // Mark approved unpaid Annual leave encashments for paid employees in this run month as Paid
      if (pendingEncSnap && !pendingEncSnap.empty) {
        const paidEmpIds = new Set(
          (Array.isArray(run.lines) ? run.lines : [])
            .filter((l) => {
              if (channel === "cash") return round2(l.cashPayAmount ?? l.cashAmount ?? (l.paymentMethod === "cash" ? l.netPay : 0)) > 0;
              return round2(l.bankPayAmount ?? l.bankAmount ?? (l.paymentMethod === "bank_transfer" ? l.netPay : 0)) > 0;
            })
            .map((l) => String(l.employeeId || ""))
            .filter(Boolean)
        );
        for (const encDoc of pendingEncSnap.docs) {
          const enc = encDoc.data() || {};
          if (!paidEmpIds.has(String(enc.employeeId || ""))) continue;
          tx.set(
            encDoc.ref,
            {
              paymentStatus: "paid",
              paidAt: nowIso,
              paidByName: actor.effectiveUserName,
              paidViaPayrollMonth: run.monthKey,
              paidViaRefId: resultRefId,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: `hr_payroll_disbursed_${channel}`,
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Disbursed ${channel} payroll ${runId}: ${amount} EGP (${resultRefId}, ${jeId})`,
        before: { status: run.status, cashPaid: Boolean(run.cashPaid), bankPaid: Boolean(run.bankPaid) },
        after: { status: nextStatus, cashPaid, bankPaid, refId: resultRefId },
      });
    });

    return { success: true, runId, channel, refId: resultRefId, journalEntryId: resultJeId, status: nextStatus };
  }
);

/**
 * 5. Reverse approved-unpaid payroll run: posts reversal JE and restores custody_ledger advances.
 */
export const hrReversePayrollRun = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const runId = String(data.runId || "").trim();
    const reason = String(data.reason || "").trim();
    const requestedEmpIds = Array.isArray(data.employeeIds)
      ? Array.from(new Set(data.employeeIds.map((x) => String(x || "").trim()).filter(Boolean)))
      : null;
    if (!runId) {
      throw new HttpsError("invalid-argument", "runId is required.");
    }
    const nowIso = new Date().toISOString();
    let reversalJeId = "";

    await db.runTransaction(async (tx) => {
      const [permsSnap, cfgSnap, runSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canReverse =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canReversePayroll"]);
      if (!canReverse) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canReversePayroll permission.");
      }
      if (!runSnap.exists) {
        throw new HttpsError("not-found", `Payroll run ${runId} not found.`);
      }
      const run = runSnap.data() || {};
      const runStatus = String(run.status || "").toLowerCase();
      if (!["approved", "partially_approved", "partially_paid"].includes(runStatus)) {
        throw new HttpsError(
          "failed-precondition",
          `Only approved or partially approved/paid runs can be reversed (current status: ${run.status}).`
        );
      }

      const allLines = Array.isArray(run.lines) ? run.lines : [];
      const allApprovedLines = allLines.filter((l) => getPayrollLineStatus(l, runStatus) === "approved");
      const targetLines = requestedEmpIds && requestedEmpIds.length > 0
        ? allApprovedLines.filter((l) => requestedEmpIds.includes(String(l.employeeId)))
        : allApprovedLines;
      if (targetLines.length === 0) {
        throw new HttpsError("failed-precondition", "No reversible approved unpaid employee lines found.");
      }
      const targetEmpIdSet = new Set(targetLines.map((l) => String(l.employeeId)));
      const isFullLegacyReverse =
        !requestedEmpIds &&
        allLines.every((l) => getPayrollLineStatus(l, runStatus) === "approved") &&
        (Array.isArray(run.journalEntryIds) ? run.journalEntryIds.length <= 1 : true);

      const [jeSnap, chipsSnap, monthEncRevSnap] = await Promise.all([
        isFullLegacyReverse && run.journalEntryId
          ? tx.get(db.collection("journal_entries").doc(run.journalEntryId))
          : Promise.resolve(null),
        tx.get(db.collection("hr_payroll_chips").where("runId", "==", runId)),
        tx.get(
          db
            .collection("hr_leave_encashments")
            .where("paymentMonthKey", "==", run.monthKey)
        ),
      ]);

      const targetChips = chipsSnap.docs.filter((d) => targetEmpIdSet.has(String((d.data() || {}).employeeId || "")));
      const hasPaidTargetChip = targetChips.some(
        (d) => String((d.data() || {}).status || "").toLowerCase() === "paid"
      );
      if (hasPaidTargetChip) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot reverse employee(s) who already have disbursed/paid payroll chips."
        );
      }

      const allApplied = Array.isArray(run.appliedLoanDeductions) ? run.appliedLoanDeductions : [];
      const allAppliedAllocs = Array.isArray(run.appliedAdvanceAllocations) ? run.appliedAdvanceAllocations : [];
      const applied = allApplied.filter((a) => targetEmpIdSet.has(String(a.employeeId)));
      const appliedAllocs = allAppliedAllocs.filter((al) => targetEmpIdSet.has(String(al.employeeId)));
      const remainingLoans = allApplied.filter((a) => !targetEmpIdSet.has(String(a.employeeId)));
      const remainingAllocs = allAppliedAllocs.filter((al) => !targetEmpIdSet.has(String(al.employeeId)));

      const [ledgerSnaps, allocAdvSnaps] = await Promise.all([
        Promise.all(
          applied.map((a) => tx.get(db.collection("custody_ledger").doc(`CUST-${a.employeeId}`)))
        ),
        Promise.all(
          appliedAllocs.map((al) => tx.get(db.collection("custodies_and_advances").doc(String(al.advanceId))))
        ),
      ]);

      const encDocsToUnmark = (monthEncRevSnap?.docs || []).filter((d) => {
        const enc = d.data() || {};
        return (
          enc.sourceType === "opening_carryover" &&
          enc.payrollJeCleared === true &&
          targetEmpIdSet.has(String(enc.employeeId || ""))
        );
      });

      if (isFullLegacyReverse && jeSnap?.exists) {
        const revJe = buildServerReversalJournalEntry(
          jeSnap.data(),
          reason || `عكس مسير رواتب ${run.monthKey}`,
          actor.effectiveUserName
        );
        if (revJe) {
          reversalJeId = revJe.id;
          tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
        }
      } else {
        const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
        const revLeaveClearItems = encDocsToUnmark.map((d) => {
          const enc = d.data() || {};
          const empId = String(enc.employeeId || "");
          const matchedLine = targetLines.find((l) => String(l.employeeId) === empId);
          return {
            encashmentId: d.id,
            employeeId: empId,
            employeeNameAr: String(enc.employeeNameAr || matchedLine?.employeeNameAr || empId),
            employeeNameEn: String(enc.employeeNameEn || matchedLine?.employeeNameEn || empId),
            expenseBucket: matchedLine?.expenseBucket || "admin",
            days: round2(Number(enc.days || 0)),
            year: Number(enc.carryoverYear || 0) || null,
            encashAmountEgp: round2(Number(enc.amountEgp || 0)),
            liabilityClearEgp: round2(Number(enc.openingLiabilityClearEgp || 0)),
            raiseVarianceEgp: round2(
              enc.raiseVarianceEgp !== undefined
                ? Number(enc.raiseVarianceEgp)
                : Number(enc.amountEgp || 0) - Number(enc.openingLiabilityClearEgp || 0)
            ),
          };
        });
        const subsetJe = buildPayrollAccrualJournalEntry({
          run: { ...run, lines: targetLines, totals: summarizePayrollLines(targetLines) },
          hrConfig,
          actorName: actor.effectiveUserName,
          entryDate: nowIso.slice(0, 10),
          openingLeaveClearItems: revLeaveClearItems,
        });
        const tag = targetLines.length === 1
          ? String(targetLines[0].employeeCode || targetLines[0].employeeId).replace(/[^A-Za-z0-9]/g, "")
          : "PART";
        const revId = `JE-REV-PAY-${run.monthKey}-${tag}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
        const revJe = buildSubsetReversalJe(
          subsetJe,
          revId,
          reason || `عكس استحقاق راتب (${targetLines.length === 1 ? targetLines[0].employeeNameAr || targetLines[0].employeeId : `${targetLines.length} موظف`}) - ${run.monthKey}`,
          actor.effectiveUserName
        );
        reversalJeId = revJe.id;
        tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
      }

      encDocsToUnmark.forEach((d) => {
        tx.set(
          d.ref,
          {
            payrollJeCleared: false,
            payrollJeClearedId: null,
            payrollJeClearedAt: null,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      applied.forEach((a, idx) => {
        const snap = ledgerSnaps[idx];
        if (!snap?.exists) return;
        const ledger = snap.data() || {};
        const amt = round2(Number(a.amount || 0));
        if (amt <= 0) return;
        const currAdv = round2(Number(ledger.currentAdvanceBalance || 0));
        const existingTx = Array.isArray(ledger.transactions) ? ledger.transactions : [];
        tx.set(
          db.collection("custody_ledger").doc(`CUST-${a.employeeId}`),
          {
            currentAdvanceBalance: round2(currAdv + amt),
            transactions: [
              {
                id: `PAYREV-${run.monthKey}-${a.employeeId}`,
                type: "payroll_deduction_reversal",
                typeAr: "إلغاء خصم سلفة (عكس مسير رواتب)",
                amount: amt,
                direction: "in",
                payrollRunId: runId,
                date: nowIso.slice(0, 10),
                notes: reason || `عكس مسير رواتب ${run.monthKey}`,
                createdAt: nowIso,
                createdBy: actor.effectiveUserName,
              },
              ...existingTx,
            ].slice(0, 300),
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      // Revert nested payroll_deduction settlement sub-records & scheduled installments on `custodies_and_advances`
      appliedAllocs.forEach((al, idx) => {
        const snap = allocAdvSnaps[idx];
        if (!snap?.exists) return;
        const adv = snap.data() || {};
        const nextSettlements = (Array.isArray(adv.settlements) ? adv.settlements : []).map((s) =>
          s && s.payrollRunId === runId && s.settlementId === al.settlementId
            ? { ...s, status: "reversed", reversedAt: nowIso, reversalReason: reason || `Reversed ${runId}` }
            : s
        );
        const nextInsts = (Array.isArray(adv.installments) ? adv.installments : []).map((ins) =>
          ins && (ins.id === al.installmentId || (ins.payrollRunId === runId && ins.status === "deducted"))
            ? { ...ins, status: "scheduled", deductedAmount: 0, payrollRunId: null, deductedAt: null }
            : ins
        );
        const nextSettled = round2(
          nextSettlements
            .filter((s) => String(s.status || "active") !== "reversed")
            .reduce((sum, s) => sum + Number(s.amount || 0), 0)
        );
        const nextRem = Math.max(0, round2(Number(adv.originalAmount || 0) - nextSettled));
        const nextStatus = nextRem <= 0.01 ? "settled" : nextSettled > 0.01 ? "partially_settled" : "active";
        tx.set(
          snap.ref,
          { settlements: nextSettlements, installments: nextInsts, settledAmount: nextSettled, remainingAmount: nextRem, status: nextStatus, updatedAt: nowIso },
          { merge: true }
        );
      });

      targetChips.forEach((d) => {
        if (String((d.data() || {}).status || "").toLowerCase() === "open") {
          tx.set(
            d.ref,
            { status: "reversed", reversedAt: nowIso, reversalJeId, updatedAt: nowIso },
            { merge: true }
          );
        }
      });

      const nextLines = allLines.map((l) => {
        if (!targetEmpIdSet.has(String(l.employeeId))) {
          return { ...l, lineStatus: getPayrollLineStatus(l, runStatus) };
        }
        return {
          ...l,
          lineStatus: "draft",
          approvedJeId: null,
          approvedAt: null,
          approvedBy: null,
          approvedByName: null,
        };
      });

      const remainingOpenChips = chipsSnap.docs.filter((d) => {
        const c = d.data() || {};
        return String(c.status || "").toLowerCase() === "open" && !targetEmpIdSet.has(String(c.employeeId || ""));
      }).length;
      const remainingPaidChips = chipsSnap.docs.filter(
        (d) => String((d.data() || {}).status || "").toLowerCase() === "paid"
      ).length;
      const nextStatus = isFullLegacyReverse
        ? "reversed"
        : derivePayrollRunStatus(nextLines, remainingOpenChips, remainingPaidChips);

      tx.set(
        db.collection("hr_payroll_runs").doc(runId),
        {
          lines: nextLines,
          status: nextStatus,
          appliedLoanDeductions: remainingLoans,
          appliedAdvanceAllocations: remainingAllocs,
          openChipCount: remainingOpenChips,
          chipCount: remainingOpenChips + remainingPaidChips,
          reversalJeId,
          reversedBy: actor.effectiveUserId,
          reversedByName: actor.effectiveUserName,
          reversedAt: nowIso,
          reversalReason: reason,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: isFullLegacyReverse ? "hr_payroll_reversed" : "hr_payroll_employee_reversed",
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Reversed ${targetLines.length} employee line(s) in ${runId} (reversalJE=${reversalJeId})`,
        before: { status: runStatus, employeeIds: Array.from(targetEmpIdSet) },
        after: { status: nextStatus, reversalJeId, reason },
      });
    });

    return { success: true, runId, reversalJeId };
  }
);

/**
 * 6. Disburse selected employee-level payroll chips via Cash Safe or Corporate Bank.
 * Always clears Accrued Wages (2020301) against Cash on Hand (1020101) / Cash at Banks (1020103).
 * Supports `mode: 'combined'` (1 voucher + 1 JE) or `mode: 'per_employee'` (1 voucher + 1 JE per chip).
 */
export const hrDisbursePayrollChips = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const channel = String(data.channel || "").toLowerCase();
    const safeId = String(data.safeId || "").trim();
    const bankAccountId = String(data.bankAccountId || "").trim();
    const chipIds = Array.from(
      new Set((Array.isArray(data.chipIds) ? data.chipIds : []).map((x) => String(x || "").trim()).filter(Boolean))
    );
    const mode = String(data.mode || "combined").toLowerCase() === "per_employee" ? "per_employee" : "combined";
    const paymentDate = toIsoDate(data.paymentDate) || new Date().toISOString().slice(0, 10);
    const referenceNumber = String(data.referenceNumber || "").trim();
    const notes = String(data.notes || "").trim();
    const overrideConfirmed = Boolean(data.overrideConfirmed);

    if (!["cash", "bank"].includes(channel)) {
      throw new HttpsError("invalid-argument", "channel must be 'cash' or 'bank'.");
    }
    if (channel === "cash" && !safeId) {
      throw new HttpsError("invalid-argument", "safeId is required for cash disbursement.");
    }
    if (channel === "bank" && !bankAccountId) {
      throw new HttpsError("invalid-argument", "bankAccountId is required for bank disbursement.");
    }
    if (chipIds.length === 0) {
      throw new HttpsError("invalid-argument", "At least one payroll chip must be selected.");
    }

    const nowIso = new Date().toISOString();
    const stamp = Date.now().toString(36).toUpperCase();
    const createdRefs = [];
    const createdJes = [];
    let totalDisbursed = 0;

    await db.runTransaction(async (tx) => {
      const targetDocRef =
        channel === "cash"
          ? db.collection("cash_safes").doc(safeId)
          : db.collection("corporate_banks").doc(bankAccountId);

      const [permsSnap, cfgSnap, sourceSnap, chipSnaps] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(targetDocRef),
        Promise.all(chipIds.map((cid) => tx.get(db.collection("hr_payroll_chips").doc(cid)))),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canDisburse =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canDisbursePayroll"]);
      if (!canDisburse) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canDisbursePayroll permission.");
      }
      if (!sourceSnap.exists) {
        throw new HttpsError("not-found", `${channel === "cash" ? "Safe" : "Bank account"} not found.`);
      }

      const chips = [];
      const mismatchedIds = [];
      const runIdSet = new Set();

      for (const snap of chipSnaps) {
        if (!snap.exists) {
          throw new HttpsError("not-found", `Payroll chip ${snap.id} not found.`);
        }
        const chip = { id: snap.id, ...(snap.data() || {}) };
        if (String(chip.status || "").toLowerCase() !== "open") {
          throw new HttpsError(
            "failed-precondition",
            `Payroll chip ${chip.id} (${chip.employeeNameAr || chip.employeeId}) is not open (status: ${chip.status}).`
          );
        }
        const amt = round2(Number(chip.netPay || 0));
        if (amt <= 0) {
          throw new HttpsError("failed-precondition", `Payroll chip ${chip.id} has zero payable amount.`);
        }
        if (String(chip.defaultChannel || "cash") !== channel) {
          mismatchedIds.push(chip.id);
        }
        chips.push({ ...chip, netPay: amt });
        if (chip.runId) runIdSet.add(String(chip.runId));
      }

      if (mismatchedIds.length > 0 && !overrideConfirmed) {
        throw new HttpsError(
          "failed-precondition",
          `CHANNEL_MISMATCH: ${mismatchedIds.length} selected chip(s) have a different default payment channel. Please confirm override.`
        );
      }

      // Read all affected parent runs and ALL their chips so we can compute exact run status
      const runIds = Array.from(runIdSet);
      const chipMonthKeys = Array.from(new Set(chips.map((c) => String(c.monthKey || "").trim()).filter((m) => /^\d{4}-\d{2}$/.test(m))));
      const [runSnaps, runChipsSnaps, encSnaps] = await Promise.all([
        Promise.all(runIds.map((rid) => tx.get(db.collection("hr_payroll_runs").doc(rid)))),
        Promise.all(runIds.map((rid) => tx.get(db.collection("hr_payroll_chips").where("runId", "==", rid)))),
        Promise.all(
          chipMonthKeys.map((mk) =>
            tx.get(
              db.collection("hr_leave_encashments")
                .where("paymentMonthKey", "==", mk)
                .where("status", "==", "approved")
                .where("paymentStatus", "==", "unpaid")
            )
          )
        ),
      ]);

      const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const accruedCode = hrConfig.glLinks.accruedWagesAccountCode || "2020301";
      const srcData = sourceSnap.data() || {};
      const srcName = String(
        srcData.nameAr || srcData.name || srcData.bankName || (channel === "cash" ? safeId : bankAccountId)
      );
      const currency = String(srcData.currency || "EGP");
      const creditCode = channel === "cash" ? "1020101" : "1020103";
      const creditNameAr = channel === "cash" ? "النقدية بالخزينة" : "النقدية بالبنوك";
      const creditNameEn = channel === "cash" ? "Cash on Hand" : "Cash at Banks";
      const monthKeyFallback = chips[0]?.monthKey || paymentDate.slice(0, 7);

      const postSingleDisbursement = (groupChips, suffix) => {
        const amount = round2(groupChips.reduce((s, c) => s + Number(c.netPay || 0), 0));
        const isSingle = groupChips.length === 1;
        const firstChip = groupChips[0];
        const refPrefix = channel === "cash" ? "VCH-PAY" : "BNK-PAY";
        const refId = `${refPrefix}-${monthKeyFallback}-${suffix}`;
        const jeId = `JE-PAY-${monthKeyFallback}-${channel.toUpperCase()}-${suffix}`;
        const empLabel = isSingle
          ? `${firstChip.employeeNameAr || firstChip.employeeId} (${firstChip.employeeCode || firstChip.employeeId})`
          : `${groupChips.length} موظفين (${monthKeyFallback})`;

        const jePayload = {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "hr_payroll_payment",
          sourceDocId: firstChip.runId || refId,
          docLabelAr: channel === "cash" ? "قيد صرف رواتب نقدي" : "قيد صرف رواتب تحويل بنكي",
          docLabelEn: channel === "cash" ? "Cash Payroll Disbursement JE" : "Bank Payroll Disbursement JE",
          entryDate: paymentDate,
          accountingMonth: firstChip.monthKey || monthKeyFallback,
          referenceNumber: referenceNumber || refId,
          descriptionAr: `صرف رواتب ${empLabel} عبر ${srcName}`,
          descriptionEn: `Payroll disbursement for ${isSingle ? firstChip.employeeNameEn : `${groupChips.length} employees`} via ${channel}`,
          status: "posted",
          lines: [
            {
              accountCode: accruedCode,
              accountNameAr: "أجور مستحقة",
              accountNameEn: "Accrued Wages and Salaries",
              nature: "debit",
              debit: amount,
              credit: 0,
              subledgerType: null,
              subledgerId: null,
              subledgerName: null,
              notes: notes || `صرف شرائح رواتب: ${empLabel}`,
            },
            {
              accountCode: creditCode,
              accountNameAr: creditNameAr,
              accountNameEn: creditNameEn,
              nature: "credit",
              debit: 0,
              credit: amount,
              subledgerType: channel === "cash" ? "safe" : "bank",
              subledgerId: channel === "cash" ? safeId : bankAccountId,
              subledgerName: srcName,
              notes: referenceNumber || notes || `صرف رواتب ${empLabel}`,
            },
          ],
          totalDebit: amount,
          totalCredit: amount,
          isBalanced: true,
          isTaxOfficial: groupChips.every((c) => Boolean(c.isTaxOfficial)),
          linkedPayrollChipIds: groupChips.map((c) => c.id),
          payrollRunIds: Array.from(new Set(groupChips.map((c) => c.runId).filter(Boolean))),
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserName,
        };
        assertBalancedJournalEntryServer(jePayload);
        tx.set(db.collection("journal_entries").doc(jeId), jePayload);

        const commonTxFields = {
          id: refId,
          amount,
          currency,
          date: paymentDate,
          accountingMonth: firstChip.monthKey || monthKeyFallback,
          glAccountCode: accruedCode,
          glAccountNameAr: "أجور مستحقة",
          counterpartyName: isSingle ? (firstChip.employeeNameAr || firstChip.employeeNameEn) : `مسير رواتب (${groupChips.length} موظفين)`,
          description: notes || `صرف رواتب ${empLabel}`,
          referenceNumber: referenceNumber || refId,
          journalEntryId: jeId,
          payrollRunId: firstChip.runId || null,
          payrollRunIds: Array.from(new Set(groupChips.map((c) => c.runId).filter(Boolean))),
          linkedPayrollChipIds: groupChips.map((c) => c.id),
          linkedEmployeeIds: groupChips.map((c) => c.employeeId),
          linkedDepartments: Array.from(new Set(groupChips.map((c) => c.departmentNameAr).filter(Boolean))),
          linkedExpenseBuckets: Array.from(new Set(groupChips.map((c) => c.expenseBucket).filter(Boolean))),
          isTaxOfficial: groupChips.every((c) => Boolean(c.isTaxOfficial)),
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserId,
          createdByName: actor.effectiveUserName,
        };

        if (channel === "cash") {
          tx.set(db.collection("cash_transactions").doc(refId), {
            ...commonTxFields,
            voucherNumber: refId,
            safeId,
            type: "disbursement",
            status: "approved",
          });
        } else {
          tx.set(db.collection("bank_transactions").doc(refId), {
            ...commonTxFields,
            txNumber: refId,
            bankAccountId,
            type: "transfer_out",
            tranxType: "transfer_out",
            debit: 0,
            credit: amount,
            postingDate: paymentDate,
            expectedValueDate: paymentDate,
            status: "done",
            valueDate: paymentDate,
          });
        }

        groupChips.forEach((c) => {
          tx.set(
            db.collection("hr_payroll_chips").doc(c.id),
            {
              status: "paid",
              paidChannel: channel,
              paidRefId: refId,
              paidJeId: jeId,
              paidAccountId: channel === "cash" ? safeId : bankAccountId,
              paidAccountName: srcName,
              paidDate: paymentDate,
              paidAt: nowIso,
              paidBy: actor.effectiveUserId,
              paidByName: actor.effectiveUserName,
              channelOverridden: String(c.defaultChannel || "cash") !== channel,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        });

        createdRefs.push(refId);
        createdJes.push(jeId);
        return amount;
      };

      if (mode === "per_employee") {
        chips.forEach((c, idx) => {
          const suffix = `${stamp}-${idx + 1}-${String(c.employeeCode || c.employeeId).replace(/[^A-Za-z0-9]/g, "")}`;
          totalDisbursed = round2(totalDisbursed + postSingleDisbursement([c], suffix));
        });
      } else {
        totalDisbursed = round2(postSingleDisbursement(chips, `${stamp}-GRP`));
      }

      const currBal = round2(Number(srcData.currentBalance ?? srcData.balance ?? 0));
      tx.set(
        targetDocRef,
        { currentBalance: round2(currBal - totalDisbursed), updatedAt: nowIso },
        { merge: true }
      );

      // Update affected payroll runs
      const paidChipIdSet = new Set(chips.map((c) => c.id));
      runIds.forEach((rid, idx) => {
        const runSnap = runSnaps[idx];
        if (!runSnap?.exists) return;
        const allChips = runChipsSnaps[idx].docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        let openCount = 0;
        let paidCount = 0;
        let paidTotal = 0;
        let cashOpen = 0;
        let bankOpen = 0;
        allChips.forEach((c) => {
          const isPaidNow = paidChipIdSet.has(c.id) || String(c.status || "").toLowerCase() === "paid";
          if (isPaidNow) {
            paidCount += 1;
            paidTotal = round2(paidTotal + Number(c.netPay || 0));
          } else if (String(c.status || "").toLowerCase() === "open") {
            openCount += 1;
            if (String(c.defaultChannel || "cash") === "cash") cashOpen += 1;
            else bankOpen += 1;
          }
        });
        const runData = runSnap.data() || {};
        const empChipStatus = new Map();
        allChips.forEach((c) => {
          const eid = String(c.employeeId || "");
          if (!eid) return;
          const st = paidChipIdSet.has(c.id) ? "paid" : String(c.status || "").toLowerCase();
          if (st === "reversed") return;
          if (!empChipStatus.has(eid)) empChipStatus.set(eid, { total: 0, paid: 0 });
          const rec = empChipStatus.get(eid);
          rec.total += 1;
          if (st === "paid") rec.paid += 1;
        });
        const nextLines = (Array.isArray(runData.lines) ? runData.lines : []).map((l) => {
          const info = empChipStatus.get(String(l.employeeId || ""));
          if (info && info.total > 0 && info.paid === info.total) {
            return { ...l, lineStatus: "paid" };
          }
          return l;
        });
        const nextRunStatus = derivePayrollRunStatus(nextLines, openCount, paidCount);
        tx.set(
          db.collection("hr_payroll_runs").doc(rid),
          {
            lines: nextLines,
            status: nextRunStatus,
            chipCount: allChips.length,
            openChipCount: openCount,
            paidChipCount: paidCount,
            paidTotal,
            cashPaid: cashOpen === 0 && paidCount > 0,
            bankPaid: bankOpen === 0 && paidCount > 0,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      // Mark approved unpaid Annual leave encashments for disbursed employees/months as Paid
      const disbursedEmpMonthPairs = new Set(
        chips.map((c) => `${String(c.employeeId || "")}__${String(c.monthKey || "")}`)
      );
      for (const eSnap of encSnaps) {
        if (!eSnap || eSnap.empty) continue;
        for (const encDoc of eSnap.docs) {
          const enc = encDoc.data() || {};
          const pairKey = `${String(enc.employeeId || "")}__${String(enc.paymentMonthKey || "")}`;
          if (!disbursedEmpMonthPairs.has(pairKey)) continue;
          tx.set(
            encDoc.ref,
            {
              paymentStatus: "paid",
              paidAt: nowIso,
              paidByName: actor.effectiveUserName,
              paidViaPayrollMonth: enc.paymentMonthKey,
              paidViaRefId: createdRefs[0] || chipIds[0],
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      writeAuditLogInTx(tx, db, {
        action: `hr_payroll_chips_disbursed_${channel}`,
        module: "hr",
        collectionName: "hr_payroll_chips",
        docId: createdRefs[0] || chipIds[0],
        actor,
        summary: `Disbursed ${chips.length} chip(s) via ${channel} (${mode}): ${totalDisbursed} EGP (${createdRefs.join(", ")})`,
        before: { openChipIds: chipIds },
        after: { channel, mode, totalDisbursed, refs: createdRefs, jes: createdJes, overrideConfirmed },
      });
    });

    return {
      success: true,
      channel,
      mode,
      count: chipIds.length,
      totalDisbursed,
      refs: createdRefs,
      journalEntryIds: createdJes,
    };
  }
);

/**
 * 7. Link an existing standalone Accrued Wages (2020301) Cash/Bank voucher to open payroll chips.
 */
export const hrLinkVoucherToPayrollChips = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const channel = String(data.channel || "").toLowerCase();
    const voucherId = String(data.voucherId || "").trim();
    const chipIds = Array.from(
      new Set((Array.isArray(data.chipIds) ? data.chipIds : []).map((x) => String(x || "").trim()).filter(Boolean))
    );

    if (!["cash", "bank"].includes(channel) || !voucherId || chipIds.length === 0) {
      throw new HttpsError("invalid-argument", "channel, voucherId, and chipIds are required.");
    }

    const nowIso = new Date().toISOString();
    let totalChipsAmount = 0;

    await db.runTransaction(async (tx) => {
      const voucherCol = channel === "cash" ? "cash_transactions" : "bank_transactions";
      const voucherRef = db.collection(voucherCol).doc(voucherId);
      const [permsSnap, cfgSnap, voucherSnap, chipSnaps] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(voucherRef),
        Promise.all(chipIds.map((cid) => tx.get(db.collection("hr_payroll_chips").doc(cid)))),
      ]);

      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canDisburse =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canDisbursePayroll"]);
      if (!canDisburse) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canDisbursePayroll permission.");
      }
      if (!voucherSnap.exists) {
        throw new HttpsError("not-found", `Voucher ${voucherId} not found in ${voucherCol}.`);
      }
      const voucher = voucherSnap.data() || {};
      if ((Array.isArray(voucher.linkedPayrollChipIds) && voucher.linkedPayrollChipIds.length > 0) || voucher.payrollRunId) {
        throw new HttpsError("already-exists", `Voucher ${voucherId} is already linked to payroll.`);
      }

      const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const accruedCode = hrConfig.glLinks.accruedWagesAccountCode || "2020301";
      const vGl = String(voucher.glAccountCode || voucher.accountCode || "").trim();
      if (vGl && vGl !== accruedCode) {
        throw new HttpsError(
          "failed-precondition",
          `Voucher GL (${vGl}) must match Accrued Wages (${accruedCode}).`
        );
      }

      const chips = [];
      const runIdSet = new Set();
      for (const snap of chipSnaps) {
        if (!snap.exists) {
          throw new HttpsError("not-found", `Payroll chip ${snap.id} not found.`);
        }
        const chip = { id: snap.id, ...(snap.data() || {}) };
        if (String(chip.status || "").toLowerCase() !== "open") {
          throw new HttpsError("failed-precondition", `Payroll chip ${chip.id} is not open.`);
        }
        totalChipsAmount = round2(totalChipsAmount + Number(chip.netPay || 0));
        chips.push(chip);
        if (chip.runId) runIdSet.add(String(chip.runId));
      }

      const voucherAmount = round2(Number(voucher.amount || 0));
      if (Math.abs(voucherAmount - totalChipsAmount) > 0.05) {
        throw new HttpsError(
          "failed-precondition",
          `Amount mismatch: voucher is ${voucherAmount} EGP, selected chips total ${totalChipsAmount} EGP.`
        );
      }

      const runIds = Array.from(runIdSet);
      const [runSnaps, runChipsSnaps] = await Promise.all([
        Promise.all(runIds.map((rid) => tx.get(db.collection("hr_payroll_runs").doc(rid)))),
        Promise.all(runIds.map((rid) => tx.get(db.collection("hr_payroll_chips").where("runId", "==", rid)))),
      ]);

      tx.set(
        voucherRef,
        {
          payrollRunId: runIds[0] || null,
          payrollRunIds: runIds,
          linkedPayrollChipIds: chips.map((c) => c.id),
          linkedEmployeeIds: chips.map((c) => c.employeeId),
          linkedDepartments: Array.from(new Set(chips.map((c) => c.departmentNameAr).filter(Boolean))),
          linkedExpenseBuckets: Array.from(new Set(chips.map((c) => c.expenseBucket).filter(Boolean))),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      chips.forEach((c) => {
        tx.set(
          db.collection("hr_payroll_chips").doc(c.id),
          {
            status: "paid",
            paidChannel: channel,
            paidRefId: voucherId,
            paidJeId: voucher.journalEntryId || null,
            paidDate: String(voucher.date || nowIso.slice(0, 10)),
            paidAt: nowIso,
            paidBy: actor.effectiveUserId,
            paidByName: actor.effectiveUserName,
            linkedLate: true,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      const paidChipIdSet = new Set(chips.map((c) => c.id));
      runIds.forEach((rid, idx) => {
        const runSnap = runSnaps[idx];
        if (!runSnap?.exists) return;
        const allChips = runChipsSnaps[idx].docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        let openCount = 0;
        let paidCount = 0;
        let paidTotal = 0;
        let cashOpen = 0;
        let bankOpen = 0;
        allChips.forEach((c) => {
          const isPaidNow = paidChipIdSet.has(c.id) || String(c.status || "").toLowerCase() === "paid";
          if (isPaidNow) {
            paidCount += 1;
            paidTotal = round2(paidTotal + Number(c.netPay || 0));
          } else if (String(c.status || "").toLowerCase() === "open") {
            openCount += 1;
            if (String(c.defaultChannel || "cash") === "cash") cashOpen += 1;
            else bankOpen += 1;
          }
        });
        const runData = runSnap.data() || {};
        const empChipStatus = new Map();
        allChips.forEach((c) => {
          const eid = String(c.employeeId || "");
          if (!eid) return;
          const st = paidChipIdSet.has(c.id) ? "paid" : String(c.status || "").toLowerCase();
          if (st === "reversed") return;
          if (!empChipStatus.has(eid)) empChipStatus.set(eid, { total: 0, paid: 0 });
          const rec = empChipStatus.get(eid);
          rec.total += 1;
          if (st === "paid") rec.paid += 1;
        });
        const nextLines = (Array.isArray(runData.lines) ? runData.lines : []).map((l) => {
          const info = empChipStatus.get(String(l.employeeId || ""));
          if (info && info.total > 0 && info.paid === info.total) {
            return { ...l, lineStatus: "paid" };
          }
          return l;
        });
        const nextRunStatus = derivePayrollRunStatus(nextLines, openCount, paidCount);
        tx.set(
          db.collection("hr_payroll_runs").doc(rid),
          {
            lines: nextLines,
            status: nextRunStatus,
            chipCount: allChips.length,
            openChipCount: openCount,
            paidChipCount: paidCount,
            paidTotal,
            cashPaid: cashOpen === 0 && paidCount > 0,
            bankPaid: bankOpen === 0 && paidCount > 0,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });

      writeAuditLogInTx(tx, db, {
        action: "hr_payroll_voucher_linked",
        module: "hr",
        collectionName: voucherCol,
        docId: voucherId,
        actor,
        summary: `Linked existing ${channel} voucher ${voucherId} (${voucherAmount} EGP) to ${chips.length} payroll chip(s)`,
        before: { linkedPayrollChipIds: [] },
        after: { linkedPayrollChipIds: chips.map((c) => c.id), totalChipsAmount },
      });
    });

    return { success: true, voucherId, channel, count: chipIds.length, totalChipsAmount };
  }
);

/**
 * 8. Idempotent backfill: creates missing `hr_payroll_chips` for already-approved payroll runs.
 */
export const hrBackfillPayrollChips = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const targetRunId = String(data.runId || "").trim();
    const nowIso = new Date().toISOString();

    const [permsSnap, cfgSnap, runsSnap, empsSnap, deptsSnap, chipsSnap] = await Promise.all([
      db.collection("system_config").doc("permissions").get(),
      db.collection("system_config").doc("hr_config").get(),
      targetRunId
        ? db.collection("hr_payroll_runs").doc(targetRunId).get().then((s) => (s.exists ? [s] : []))
        : db.collection("hr_payroll_runs").where("status", "in", ["approved", "partially_paid"]).get().then((s) => s.docs),
      db.collection("employees").get(),
      db.collection("departments").get(),
      targetRunId
        ? db.collection("hr_payroll_chips").where("runId", "==", targetRunId).get()
        : db.collection("hr_payroll_chips").get(),
    ]);

    const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
    const allowed =
      caller.isGeneralAdmin ||
      hasServerModuleAction(permsData, caller, "hr_payroll", ["canApprovePayroll", "canDisbursePayroll", "canRunPayroll"]);
    if (!allowed) {
      throw new HttpsError("permission-denied", "Missing hr_payroll permission to backfill payroll chips.");
    }

    const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
    const accruedCode = hrConfig.glLinks.accruedWagesAccountCode || "2020301";
    const empMap = new Map();
    empsSnap.docs.forEach((d) => empMap.set(d.id, d.data() || {}));
    const deptMap = new Map();
    deptsSnap.docs.forEach((d) => deptMap.set(d.id, d.data() || {}));
    const existingChipIds = new Set(chipsSnap.docs.map((d) => d.id));

    let createdCount = 0;
    let touchedRuns = 0;
    const batch = db.batch();

    for (const runDoc of runsSnap) {
      const run = runDoc.data() || {};
      const status = String(run.status || "").toLowerCase();
      if (!["approved", "partially_paid"].includes(status)) continue;
      const runId = runDoc.id;
      const lines = Array.isArray(run.lines) ? run.lines : [];
      let runChipTotal = 0;
      let runCreated = 0;

      for (const l of lines) {
        const netPay = round2(Number(l?.netPay || 0));
        if (netPay <= 0) continue;
        const empId = String(l.employeeId);
        const empDoc = empMap.get(empId) || {};
        const deptId = String(
          l.departmentId ||
            empDoc.departmentId ||
            (Array.isArray(empDoc.departmentIds) ? empDoc.departmentIds[0] : "") ||
            ""
        );
        const deptDoc = deptMap.get(deptId) || {};
        const collar =
          String(
            empDoc?.hrProfile?.collar ||
              empDoc?.collar ||
              (empDoc?.employeeType === "worker" || empDoc?.isWorker ? "basic" : "pro")
          ).toLowerCase() === "basic"
            ? "basic"
            : "pro";

        const hasExplicitSplit = l.cashPayAmount !== undefined || l.bankPayAmount !== undefined;
        const cashAmt = hasExplicitSplit
          ? round2(Math.max(0, Number(l.cashPayAmount || 0)))
          : (String(l.paymentMethod || empDoc?.hrProfile?.paymentMethod || "cash") === "bank_transfer" ? 0 : netPay);
        const bankAmt = hasExplicitSplit
          ? round2(Math.max(0, Number(l.bankPayAmount || 0)))
          : (String(l.paymentMethod || empDoc?.hrProfile?.paymentMethod || "cash") === "bank_transfer" ? netPay : 0);

        const chipSpecs = [];
        if (cashAmt > 0 && bankAmt > 0) {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}-CASH`, channel: "cash", amount: cashAmt, isSplitPart: true });
          chipSpecs.push({ id: `CHIP-${runId}-${empId}-BANK`, channel: "bank", amount: bankAmt, isSplitPart: true });
        } else if (bankAmt > 0) {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}`, channel: "bank", amount: bankAmt, isSplitPart: false });
        } else {
          chipSpecs.push({ id: `CHIP-${runId}-${empId}`, channel: "cash", amount: cashAmt || netPay, isSplitPart: false });
        }

        for (const spec of chipSpecs) {
          runChipTotal += 1;
          const chipId = spec.id;
          if (existingChipIds.has(chipId)) continue;
          const defaultChannel = spec.channel;
          const alreadyPaid =
            (defaultChannel === "cash" && Boolean(run.cashPaid)) ||
            (defaultChannel === "bank" && Boolean(run.bankPaid));

          batch.set(db.collection("hr_payroll_chips").doc(chipId), {
            id: chipId,
            runId,
            monthKey: run.monthKey || runId.replace(/^PAY-/, ""),
            employeeId: empId,
            employeeCode: String(l.employeeCode || empDoc.employeeCode || empId),
            employeeNameAr: String(l.employeeNameAr || empDoc.nameAr || empDoc.nameEn || empId),
            employeeNameEn: String(l.employeeNameEn || empDoc.nameEn || empDoc.nameAr || empId),
            departmentId: deptId,
            departmentNameAr: String(deptDoc.nameAr || deptDoc.name || deptId || "غير محدد"),
            departmentNameEn: String(deptDoc.nameEn || deptDoc.name || deptId || "Unassigned"),
            collar,
            expenseBucket: String(l.expenseBucket || "cogs_labor"),
            glAccountCode: accruedCode,
            defaultChannel,
            isSplitPart: spec.isSplitPart,
            netPay: spec.amount,
            status: alreadyPaid ? "paid" : "open",
            isTaxOfficial: Boolean(run.isTaxOfficial),
            paidChannel: alreadyPaid ? defaultChannel : null,
            paidRefId: alreadyPaid ? (defaultChannel === "cash" ? run.cashSettlementRef || null : run.bankSettlementRef || null) : null,
            paidJeId: alreadyPaid ? (defaultChannel === "cash" ? run.cashJeId || null : run.bankJeId || null) : null,
            paidAt: alreadyPaid ? nowIso : null,
            paidBy: alreadyPaid ? actor.effectiveUserId : null,
            paidByName: alreadyPaid ? actor.effectiveUserName : null,
            backfilled: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          existingChipIds.add(chipId);
          createdCount += 1;
          runCreated += 1;
        }
      }

      if (runCreated > 0 || !run.chipCount) {
        batch.set(
          db.collection("hr_payroll_runs").doc(runId),
          {
            chipCount: runChipTotal,
            openChipCount: runChipTotal - Number(run.paidChipCount || 0),
            updatedAt: nowIso,
          },
          { merge: true }
        );
        touchedRuns += 1;
      }
    }

    if (createdCount > 0 || touchedRuns > 0) {
      await batch.commit();
    }

    return { success: true, createdCount, touchedRuns };
  }
);
