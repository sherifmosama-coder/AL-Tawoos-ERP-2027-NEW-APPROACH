/**
 * Go-Live Opening Balances — Staff Annual Leave Carryover Posting Engine (Cloud Function).
 *
 * Callable: `openingBalancesPostStaffLeaves`
 *
 * Stores each employee's carried-over unused Annual leave days from the prior year
 * on `employees/{empId}.hrProfile.openingLeaveCarryover`.
 * - Strictly Annual leave only (NOT casual or sick).
 * - Strictly Encash-Only (NEVER usable for taking leave days).
 * - ZERO GL / ZERO Suspense `20105` impact until encashed through Payroll.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";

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

    await db.runTransaction(async (tx) => {
      const [cfgSnap, sessionSnap, recsSnap] = await Promise.all([
        tx.get(db.collection("system_config").doc("opening_balances_config")),
        tx.get(db.collection("opening_balance_sessions").doc("staff_leaves")),
        tx.get(db.collection("opening_balance_records").where("tabId", "==", "staff_leaves")),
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

      const sessionData = sessionSnap.exists ? sessionSnap.data() || {} : {};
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

      const empIds = Array.from(new Set(validRows.map((r) => r.employeeId)));
      const empSnaps = await Promise.all(
        empIds.map((id) => tx.get(db.collection("employees").doc(id)))
      );
      const empMap = new Map(empSnaps.map((s) => [s.id, s]));

      for (const row of validRows) {
        const snap = empMap.get(row.employeeId);
        if (!snap || !snap.exists) continue;
        const empData = snap.data() || {};
        const prev = empData?.hrProfile?.openingLeaveCarryover || {};
        const alreadyEncashed = Math.max(0, round2(Number(prev.encashedDays ?? 0) || 0));
        const pendingEncash = Math.max(0, round2(Number(prev.pendingEncashDays ?? 0) || 0));
        const committed = round2(alreadyEncashed + pendingEncash);

        if (row.days < committed - 0.001) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot lower opening carryover for ${empData.nameAr || row.employeeId} below already committed days (${committed}d).`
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
        }
      }

      tx.set(
        db.collection("opening_balance_sessions").doc("staff_leaves"),
        {
          tabId: "staff_leaves",
          status: "posted_locked",
          postedAt: nowIso,
          postedByName: actor.effectiveUserName,
          postedByUserId: actor.effectiveUserId,
          postedRowCount,
          totalDays,
          glImpact: 0,
          jeId: null,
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
        summary: `Posted Annual leave opening carryover for ${postedRowCount} employee(s), total ${totalDays} day(s) (Encash-only, 0 GL impact)`,
        after: { postedRowCount, totalDays, glImpact: 0 },
      });
    });

    return { success: true, jeId: "ZERO-GL", postedRowCount, totalDays, glImpact: 0 };
  }
);
