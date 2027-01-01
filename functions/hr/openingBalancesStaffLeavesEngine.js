/**
 * Go-Live Opening Balances — Staff Annual Leave Carryover Posting Engine (Cloud Function).
 *
 * Callable: `openingBalancesPostStaffLeaves`
 *
 * Stores each employee's carried-over unused Annual leave days from the prior year
 * on `employees/{empId}.hrProfile.openingLeaveCarryover` AND posts balanced opening
 * Journal Entry `JE-OB-STAFF-LEAVES` on the cutover date:
 *   - DR `20105`   Opening Balance Equity / Suspense  = totalLiabilityEgp
 *   - CR `2020306` Accrued Leave Carryover (per worker) = baseSalary / 30 × days
 *
 * Future Payroll encashments proportionally clear `2020306` and expense ONLY any
 * salary raise variance above the cutover base salary.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { normalizeSalaryStructure } from "./hrPayrollHelpers.js";
import { computeLeaveEncashmentAmount } from "./hrDrop2And3Helpers.js";
import { getCairoTodayIso } from "../finance/bankTransactionHelpers.js";

const OPENING_SUSPENSE_CODE = "20105";
const OPENING_LEAVE_LIABILITY_CODE = "2020306";
const JE_ID = "JE-OB-STAFF-LEAVES";

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function isOpeningAdminServer(caller, configData = {}) {
  if (caller.isGeneralAdmin) return true;
  const assigned = configData?.assignedUsers || configData?.delegatedUsers || {};
  const userEntry = assigned[caller.uid] || assigned[caller.userId] || null;
  if (!userEntry) return false;
  if (Array.isArray(userEntry)) return userEntry.includes("staff_leaves");
  if (Array.isArray(userEntry.tabs)) return userEntry.tabs.includes("staff_leaves");
  if (userEntry.staff_leaves === true) return true;
  return false;
}

export const openingBalancesPostStaffLeaves = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const action = String(data.action || "post").toLowerCase();

    if (action === "unlock") {
      if (!caller.isGeneralAdmin) {
        throw new HttpsError("permission-denied", "Only General Admin can unlock opening balances.");
      }
      await db.runTransaction(async (tx) => {
        const cfgSnap = await tx.get(db.collection("system_config").doc("opening_balances_config"));
        if (cfgSnap.exists && cfgSnap.data()?.isGloballyLocked) {
          throw new HttpsError("failed-precondition", "Opening balances cutover is globally locked.");
        }
        tx.set(
          db.collection("opening_balance_sessions").doc("staff_leaves"),
          { tabId: "staff_leaves", status: "in_progress", unlockedAt: nowIso, unlockedByName: actor.effectiveUserName, updatedAt: nowIso },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          action: "ob_staff_leaves_unlocked",
          module: "opening_balances",
          collectionName: "opening_balance_sessions",
          docId: "staff_leaves",
          actor,
          summary: "Unlocked Staff Annual Leave Carryover opening tab for editing",
        });
      });
      return { success: true, status: "in_progress" };
    }

    let postedRowCount = 0;
    let totalDays = 0;
    let totalLiabilityEgp = 0;
    let postedJeId = null;

    await db.runTransaction(async (tx) => {
      const [cfgSnap, sessionSnap, recsSnap, liabCoaSnap, prevJeSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("opening_balances_config")),
        tx.get(db.collection("opening_balance_sessions").doc("staff_leaves")),
        tx.get(db.collection("opening_balance_records").where("tabId", "==", "staff_leaves")),
        tx.get(db.collection("chart_of_accounts").doc(OPENING_LEAVE_LIABILITY_CODE)),
        tx.get(db.collection("journal_entries").doc(JE_ID)),
      ]);

      const cfgData = cfgSnap.exists ? cfgSnap.data() || {} : {};
      if (cfgData.isGloballyLocked) {
        throw new HttpsError("failed-precondition", "Opening balances cutover is globally locked.");
      }
      if (!isOpeningAdminServer(caller, cfgData)) {
        throw new HttpsError(
          "permission-denied",
          "You do not have permission to post Staff Leave Carryover opening balances."
        );
      }

      const cutoverDate = String(cfgData.cutoverDate || "").slice(0, 10) || getCairoTodayIso();
      const sessionData = sessionSnap.exists ? sessionSnap.data() || {} : {};
      const nextVersion = (Number(sessionData.postedVersion) || 0) + 1;

      const recordRows = recsSnap.docs
        .map((d) => d.data() || {})
        .filter((r) => r.recordKind === "staff_leave_carryover" && !r.isDeleted && r.employeeId);
      const inputRows = Array.isArray(data.rows)
        ? data.rows
        : recordRows.length > 0
          ? recordRows
          : Array.isArray(sessionData.draftRows)
            ? sessionData.draftRows
            : [];

      const validRows = inputRows
        .map((r) => ({
          employeeId: String(r?.employeeId || "").trim(),
          year: Number(r?.year || 0) || (new Date().getFullYear() - 1),
          days: Math.max(0, round2(Number(r?.days ?? 0) || 0)),
          note: String(r?.note || "").trim().slice(0, 300),
        }))
        .filter((r) => r.employeeId);

      const prevJeWorkerIds = prevJeSnap.exists
        ? Array.from(
            new Set(
              (Array.isArray(prevJeSnap.data()?.lines) ? prevJeSnap.data().lines : [])
                .filter((l) => l && l.accountCode === OPENING_LEAVE_LIABILITY_CODE && l.subledgerId)
                .map((l) => String(l.subledgerId).trim())
                .filter(Boolean)
            )
          )
        : [];
      const rowEmpIds = Array.from(new Set(validRows.map((r) => r.employeeId)));
      const empIds = Array.from(new Set([...rowEmpIds, ...prevJeWorkerIds]));
      const rowEmpIdSet = new Set(rowEmpIds);
      const empSnaps = await Promise.all(
        empIds.map((id) => tx.get(db.collection("employees").doc(id)))
      );
      const empMap = new Map(empSnaps.map((s) => [s.id, s]));

      const creditLines = [];

      // Clear any employee previously booked in JE-OB-STAFF-LEAVES who is now omitted (0 days)
      for (const prevId of prevJeWorkerIds) {
        if (rowEmpIdSet.has(prevId)) continue;
        const snap = empMap.get(prevId);
        if (!snap || !snap.exists) continue;
        const empData = snap.data() || {};
        const prev = empData?.hrProfile?.openingLeaveCarryover || {};
        const committed = round2(
          Math.max(0, Number(prev.encashedDays ?? 0) || 0) +
          Math.max(0, Number(prev.pendingEncashDays ?? 0) || 0)
        );
        const clearedLiabilityEgp = Math.max(0, round2(Number(prev.clearedLiabilityEgp ?? 0) || 0));
        if (committed > 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot clear opening carryover for ${empData.nameAr || prevId} because ${committed}d is already committed.`
          );
        }
        if (clearedLiabilityEgp > 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot clear opening leave liability for ${empData.nameAr || prevId} because ${clearedLiabilityEgp} EGP is already cleared.`
          );
        }
        tx.set(
          db.collection("employees").doc(prevId),
          {
            hrProfile: {
              openingLeaveCarryover: {
                year: Number(prev.year || 0) || (new Date().getFullYear() - 1),
                days: 0,
                encashedDays: 0,
                pendingEncashDays: 0,
                openingBaseSalary: 0,
                openingDailyRate: 0,
                openingLiabilityEgp: 0,
                clearedLiabilityEgp: 0,
                jeId: null,
                note: "",
                postedAt: nowIso,
                postedByName: actor.effectiveUserName,
                postedByUserId: actor.effectiveUserId,
              },
            },
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      for (const row of validRows) {
        const snap = empMap.get(row.employeeId);
        if (!snap || !snap.exists) continue;
        const empData = snap.data() || {};
        const prev = empData?.hrProfile?.openingLeaveCarryover || {};
        const alreadyEncashed = Math.max(0, round2(Number(prev.encashedDays ?? 0) || 0));
        const pendingEncash = Math.max(0, round2(Number(prev.pendingEncashDays ?? 0) || 0));
        const clearedLiabilityEgp = Math.max(0, round2(Number(prev.clearedLiabilityEgp ?? 0) || 0));
        const committed = round2(alreadyEncashed + pendingEncash);

        if (row.days < committed - 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot lower opening carryover for ${empData.nameAr || row.employeeId} below already committed days (${committed}d).`
          );
        }

        const baseSalary = normalizeSalaryStructure(empData?.hrProfile?.salaryStructure).baseSalary;
        const dailyRate = round2(baseSalary / 30);
        const openingLiabilityEgp = row.days > 0 ? computeLeaveEncashmentAmount(baseSalary, row.days) : 0;

        if (openingLiabilityEgp < clearedLiabilityEgp - 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot lower opening leave liability for ${empData.nameAr || row.employeeId} (${openingLiabilityEgp} EGP) below already cleared amount (${clearedLiabilityEgp} EGP).`
          );
        }

        tx.set(
          db.collection("employees").doc(row.employeeId),
          {
            hrProfile: {
              openingLeaveCarryover: {
                year: row.year,
                days: row.days,
                encashedDays: alreadyEncashed,
                pendingEncashDays: pendingEncash,
                openingBaseSalary: baseSalary,
                openingDailyRate: dailyRate,
                openingLiabilityEgp,
                clearedLiabilityEgp,
                jeId: openingLiabilityEgp > 0 ? JE_ID : null,
                note: row.note,
                postedAt: nowIso,
                postedByName: actor.effectiveUserName,
                postedByUserId: actor.effectiveUserId,
              },
            },
            updatedAt: nowIso,
          },
          { merge: true }
        );

        if (row.days > 0) {
          postedRowCount += 1;
          totalDays = round2(totalDays + row.days);
          totalLiabilityEgp = round2(totalLiabilityEgp + openingLiabilityEgp);

          if (openingLiabilityEgp > 0) {
            const empLabel = String(empData.nameAr || empData.nameEn || row.employeeId);
            creditLines.push({
              accountCode: OPENING_LEAVE_LIABILITY_CODE,
              accountNameAr: "مخصص رصيد الإجازات المرحّل",
              accountNameEn: "Accrued Leave Carryover",
              nature: "credit",
              debit: 0,
              credit: openingLiabilityEgp,
              subledgerType: "worker",
              subledgerId: row.employeeId,
              subledgerName: empLabel,
              memoAr: `إثبات التزام إجازات سنوية مرحّلة (${row.year}) — ${row.days} يوم × ${dailyRate.toFixed(2)} ج.م/يوم (أساسي ${baseSalary.toFixed(2)})`,
              memoEn: `Opening leave carryover liability (${row.year}) — ${row.days}d × ${dailyRate.toFixed(2)} EGP/d (base ${baseSalary.toFixed(2)})`,
              notes: `إثبات التزام إجازات سنوية مرحّلة (${row.year}) — ${row.days} يوم × ${dailyRate.toFixed(2)} ج.م/يوم`,
            });
          }
        }
      }

      // Ensure COA account 2020306 exists server-side (idempotent)
      if (!liabCoaSnap.exists) {
        tx.set(db.collection("chart_of_accounts").doc(OPENING_LEAVE_LIABILITY_CODE), {
          code: OPENING_LEAVE_LIABILITY_CODE,
          nameAr: "مخصص رصيد الإجازات المرحّل",
          nameEn: "Accrued Leave Carryover",
          level: 4,
          type: "sub",
          parentCode: "20203",
          statement: "balance_sheet",
          reportCategory: "current_liabilities",
          statementEffect: "add",
          nature: "credit",
          cashFlowCategory: "operating",
          subType: "accrual",
          requiresCostCenter: false,
          displayOrder: 58.5,
          descriptionAr: "التزام مستحق لمقابل الإجازات السنوية المرحّلة من سنوات سابقة (يُقفل عند الصرف في الرواتب مع تحميل فرق زيادة الراتب فقط على المصروف)",
          descriptionEn: "Accrued liability for prior-year encashable Annual leave carryover (cleared on Payroll encashment; only salary raise variance is expensed)",
          isSystemAccount: true,
          createdAt: nowIso,
        });
      }

      // Post deterministic balanced opening JE (DR 20105 / CR 2020306),
      // or remove stale JE-OB-STAFF-LEAVES cleanly when total liability is reset to 0.
      if (totalLiabilityEgp > 0) {
        postedJeId = JE_ID;
        const jeLines = [
          {
            accountCode: OPENING_SUSPENSE_CODE,
            accountNameAr: "تسوية الأرصدة الافتتاحية",
            accountNameEn: "Opening Balance Equity / Suspense",
            nature: "debit",
            debit: totalLiabilityEgp,
            credit: 0,
            memoAr: `تسوية الأرصدة الافتتاحية — مخصص رصيد الإجازات السنوية المرحّل (${postedRowCount} موظف، ${totalDays} يوم)`,
            memoEn: `Opening balance suspense offset — Accrued Leave Carryover (${postedRowCount} emp, ${totalDays}d)`,
            notes: `تسوية الأرصدة الافتتاحية (الإجازات المرحّلة)`,
          },
          ...creditLines,
        ];

        tx.set(
          db.collection("journal_entries").doc(JE_ID),
          {
            id: JE_ID,
            entryNumber: JE_ID,
            originType: "opening_balance",
            sourceDocType: "opening_balances_staff_leaves",
            sourceDocId: "OB-STAFF-LEAVES",
            docLabelAr: "قيد الأرصدة الافتتاحية (مخصص الإجازات المرحّلة)",
            docLabelEn: "Opening Balances JE (Accrued Leave Carryover)",
            entryDate: cutoverDate,
            descriptionAr: `إثبات التزام الأرصدة الافتتاحية للإجازات السنوية المرحّلة (${postedRowCount} موظف، ${totalDays} يوم) بتقييم الراتب الأساسي في تاريخ القطع — إصدار v${nextVersion}`,
            descriptionEn: `Opening Balances liability for Annual leave carryover (${postedRowCount} employees, ${totalDays} days) valued at cutover base salary (v${nextVersion})`,
            referenceNumber: "OB-STAFF-LEAVES",
            status: "posted",
            isTaxOfficial: true,
            lines: jeLines,
            totalDebit: totalLiabilityEgp,
            totalCredit: totalLiabilityEgp,
            postedVersion: nextVersion,
            updatedBy: actor.effectiveUserName,
            updatedAt: nowIso,
            createdAt: sessionData.postedAt || nowIso,
          },
          { merge: false }
        );
      } else if (prevJeSnap.exists) {
        tx.delete(db.collection("journal_entries").doc(JE_ID));
      }

      tx.set(
        db.collection("opening_balance_sessions").doc("staff_leaves"),
        {
          tabId: "staff_leaves",
          status: "posted_locked",
          postedAt: nowIso,
          approvedAt: nowIso,
          postedByName: actor.effectiveUserName,
          approvedByName: actor.effectiveUserName,
          postedByUserId: actor.effectiveUserId,
          postedRowCount,
          completedItems: postedRowCount,
          totalItems: empIds.length,
          totalDays,
          totalDebitEgp: 0,
          totalCreditEgp: totalLiabilityEgp,
          netSuspenseDeltaEgp: round2(-totalLiabilityEgp),
          glImpact: totalLiabilityEgp,
          postedJeId,
          jeId: postedJeId,
          postedVersion: nextVersion,
          draftRows: validRows,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      writeAuditLogInTx(tx, db, {
        action: "ob_staff_leaves_posted",
        module: "opening_balances",
        collectionName: "opening_balance_sessions",
        docId: "staff_leaves",
        actor,
        summary: `Posted Annual leave opening carryover for ${postedRowCount} employee(s), ${totalDays} day(s) → ${totalLiabilityEgp} EGP liability (CR 2020306 / DR 20105, JE ${postedJeId || "NONE"})`,
        after: { postedRowCount, totalDays, totalLiabilityEgp, jeId: postedJeId },
      });
    });

    return {
      success: true,
      jeId: postedJeId || "NONE",
      postedRowCount,
      totalDays,
      totalLiabilityEgp,
      glImpact: totalLiabilityEgp,
    };
  }
);
