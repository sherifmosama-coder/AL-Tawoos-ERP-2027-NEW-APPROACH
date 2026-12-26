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

/**
 * 1. Save Salary Structure + append immutable salaryHistory entry.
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
    if (!employeeId || !rawStruct) {
      throw new HttpsError("invalid-argument", "employeeId and salaryStructure are required.");
    }

    const nowIso = new Date().toISOString();
    const nextStruct = {
      ...normalizeSalaryStructure(rawStruct),
      effectiveDate: toIsoDate(rawStruct.effectiveDate) || nowIso.slice(0, 10),
      updatedAt: nowIso,
    };
    const newGross = computeMonthlyGrossSalary(nextStruct);
    let historyEntry = null;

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

      const empData = empSnap.data() || {};
      const prevHr = empData.hrProfile && typeof empData.hrProfile === "object" ? empData.hrProfile : {};
      const prevStruct = normalizeSalaryStructure(prevHr.salaryStructure);
      const prevGross = computeMonthlyGrossSalary(prevStruct);
      const prevHistory = Array.isArray(prevHr.salaryHistory) ? prevHr.salaryHistory : [];

      historyEntry = {
        id: `SAL-${Date.now().toString(36).toUpperCase()}`,
        effectiveDate: nextStruct.effectiveDate,
        reason: reason || "Salary adjustment",
        contractArticles: nextStruct.contractArticles,
        prevGross,
        newGross,
        baseSalary: nextStruct.baseSalary,
        incentives: nextStruct.incentives,
        bonuses: nextStruct.bonuses,
        allowances: nextStruct.allowances,
        expenseBucket: nextStruct.expenseBucket,
        changedBy: actor.effectiveUserId,
        changedByName: actor.effectiveUserName,
        changedAt: nowIso,
      };

      tx.set(
        db.collection("employees").doc(employeeId),
        {
          hrProfile: {
            salaryStructure: nextStruct,
            salaryHistory: [historyEntry, ...prevHistory].slice(0, 100),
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
        summary: `Adjusted salary for ${employeeId}: ${prevGross} → ${newGross} (${nextStruct.expenseBucket})`,
        before: { gross: prevGross, baseSalary: prevStruct.baseSalary, expenseBucket: prevStruct.expenseBucket },
        after: { gross: newGross, baseSalary: nextStruct.baseSalary, expenseBucket: nextStruct.expenseBucket, reason },
      });
    });

    return { success: true, employeeId, salaryStructure: nextStruct, historyEntry };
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
      const [permsSnap, runSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canRun =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]);
      if (!canRun) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canRunPayroll permission.");
      }

      const prev = runSnap.exists ? runSnap.data() || null : null;
      if (prev && ["approved", "paid"].includes(String(prev.status || "").toLowerCase())) {
        throw new HttpsError(
          "failed-precondition",
          `Payroll run ${runId} is already ${prev.status} and cannot be edited as draft.`
        );
      }

      savedRun = {
        id: runId,
        monthKey,
        status: "draft",
        isTaxOfficial,
        lines: rawLines.map((l) => ({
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
          netEarnings: round2(l.netEarnings),
          companySiShare: round2(l.companySiShare),
          employeeSiShare: round2(l.employeeSiShare),
          totalSiPayable: round2(Number(l.companySiShare || 0) + Number(l.employeeSiShare || 0)),
          loanDeduction: round2(l.loanDeduction),
          netPay: round2(l.netPay),
        })),
        totals,
        notes,
        cashPaid: false,
        bankPaid: false,
        cashSettlementRef: "",
        bankSettlementRef: "",
        journalEntryId: "",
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
    const nowIso = new Date().toISOString();
    let approvedRun = null;
    let postedJeId = "";

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const [permsSnap, cfgSnap, runSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("system_config").doc("hr_config")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canRun =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]);
      if (!canRun) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canRunPayroll permission.");
      }
      if (!runSnap.exists) {
        throw new HttpsError("not-found", `Payroll run ${runId} not found.`);
      }
      const run = runSnap.data() || {};
      if (String(run.status || "").toLowerCase() !== "draft") {
        throw new HttpsError(
          "failed-precondition",
          `Only draft payroll runs can be approved (current status: ${run.status}).`
        );
      }

      const lines = Array.isArray(run.lines) ? run.lines : [];
      const loanLines = lines.filter((l) => Number(l?.loanDeduction || 0) > 0);
      const ledgerSnaps = await Promise.all(
        loanLines.map((l) => tx.get(db.collection("custody_ledger").doc(`CUST-${l.employeeId}`)))
      );

      // Build adjusted loan deductions capped against live custody_ledger balance
      const appliedLoanDeductions = [];
      const ledgerMap = new Map();
      loanLines.forEach((l, idx) => {
        const snap = ledgerSnaps[idx];
        const ledger = snap.exists ? snap.data() || {} : null;
        ledgerMap.set(l.employeeId, { snap, ledger });
      });

      const hrConfig = normalizeHrConfig(cfgSnap.exists ? cfgSnap.data() || {} : {});
      const jeEntry = buildPayrollAccrualJournalEntry({
        run,
        hrConfig,
        actorName: actor.effectiveUserName,
        entryDate: toIsoDate(data.entryDate) || getMonthBounds(run.monthKey).monthEnd,
      });

      try {
        assertBalancedJournalEntryServer(jeEntry);
      } catch (err) {
        throw new HttpsError("failed-precondition", `Payroll JE not balanced: ${err.message}`);
      }
      postedJeId = jeEntry.id;

      // WRITES
      tx.set(db.collection("journal_entries").doc(jeEntry.id), jeEntry);

      for (const l of loanLines) {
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
        tx.set(
          db.collection("custody_ledger").doc(`CUST-${l.employeeId}`),
          {
            currentAdvanceBalance: nextAdv,
            transactions: [newTxItem, ...existingTx].slice(0, 300),
            updatedAt: nowIso,
          },
          { merge: true }
        );
        appliedLoanDeductions.push({ employeeId: l.employeeId, amount: actualDed });
      }

      approvedRun = {
        ...run,
        status: "approved",
        journalEntryId: jeEntry.id,
        appliedLoanDeductions,
        approvedBy: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(db.collection("hr_payroll_runs").doc(runId), approvedRun, { merge: true });

      writeAuditLogInTx(tx, db, {
        action: "hr_payroll_approved",
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Approved payroll ${runId}, posted ${jeEntry.id} (Dr/Cr=${jeEntry.totalDebit}), deducted ${appliedLoanDeductions.length} loan(s)`,
        before: { status: "draft" },
        after: { status: "approved", journalEntryId: jeEntry.id, totalDebit: jeEntry.totalDebit },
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
      const canRun =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]);
      if (!canRun) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canRunPayroll permission.");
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
          status: "done",
          amount,
          currency: String(srcData.currency || "EGP"),
          date: paymentDate,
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
    if (!runId) {
      throw new HttpsError("invalid-argument", "runId is required.");
    }
    const nowIso = new Date().toISOString();
    let reversalJeId = "";

    await db.runTransaction(async (tx) => {
      const [permsSnap, runSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("permissions")),
        tx.get(db.collection("hr_payroll_runs").doc(runId)),
      ]);
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canRun =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "hr_payroll", ["canRunPayroll"]);
      if (!canRun) {
        throw new HttpsError("permission-denied", "Missing hr_payroll.canRunPayroll permission.");
      }
      if (!runSnap.exists) {
        throw new HttpsError("not-found", `Payroll run ${runId} not found.`);
      }
      const run = runSnap.data() || {};
      if (String(run.status || "").toLowerCase() !== "approved") {
        throw new HttpsError(
          "failed-precondition",
          `Only approved unpaid payroll runs can be reversed (current status: ${run.status}).`
        );
      }
      if (run.cashPaid || run.bankPaid) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot reverse a payroll run after cash/bank disbursement has occurred."
        );
      }

      const jeSnap = run.journalEntryId
        ? await tx.get(db.collection("journal_entries").doc(run.journalEntryId))
        : null;
      const applied = Array.isArray(run.appliedLoanDeductions) ? run.appliedLoanDeductions : [];
      const ledgerSnaps = await Promise.all(
        applied.map((a) => tx.get(db.collection("custody_ledger").doc(`CUST-${a.employeeId}`)))
      );

      if (jeSnap?.exists) {
        const revJe = buildServerReversalJournalEntry(
          jeSnap.data(),
          reason || `عكس مسير رواتب ${run.monthKey}`,
          actor.effectiveUserName
        );
        if (revJe) {
          reversalJeId = revJe.id;
          tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
        }
      }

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

      tx.set(
        db.collection("hr_payroll_runs").doc(runId),
        {
          status: "reversed",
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
        action: "hr_payroll_reversed",
        module: "hr",
        collectionName: "hr_payroll_runs",
        docId: runId,
        actor,
        summary: `Reversed payroll ${runId} (reversalJE=${reversalJeId})`,
        before: { status: "approved", journalEntryId: run.journalEntryId },
        after: { status: "reversed", reversalJeId, reason },
      });
    });

    return { success: true, runId, reversalJeId };
  }
);
