/**
 * Go-Live Opening Balances — Phase 5 Closing & Reconciliation Engine (Cloud Function).
 *
 * General Admin callable: `financePostOpeningBalanceSheetTab`
 * Supported `action`:
 *  - "post"           -> Posts `JE-OB-BS-EQUITY` balanced against `20105`, syncs cutover serial counters
 *  - "unlock"         -> Unlocks `balance_sheet` session for admin edits (blocked if globally locked)
 *  - "lock_cutover"   -> Globally locks the Opening Balances hub & auto-disables delegated access
 *  - "reopen_cutover" -> Reopens the globally locked hub for General Admin adjustments
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { getCairoTodayIso } from "./bankTransactionHelpers.js";

const OPENING_SUSPENSE_CODE = "20105";
const TAB_ID = "balance_sheet";
const JE_ID = "JE-OB-BS-EQUITY";

const COUNTER_DOC_BY_KEY = {
  sales_order: "cutover_sales_order",
  purchase_order: "cutover_purchase_order",
  goods_receipt: "cutover_goods_receipt",
  cash_voucher: "cutover_cash_voucher",
  bank_tx: "cutover_bank_tx",
};

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

async function computeGlobalSuspense(db) {
  const snap = await db.collection("opening_balance_sessions").get();
  let totalDebit = 0;
  let totalCredit = 0;
  let postedTabsCount = 0;

  snap.docs.forEach((d) => {
    const data = d.data() || {};
    totalDebit += Number(data.totalDebitEgp) || 0;
    totalCredit += Number(data.totalCreditEgp) || 0;
    if (data.status === "posted_locked") postedTabsCount += 1;
  });

  totalDebit = round2(totalDebit);
  totalCredit = round2(totalCredit);
  const suspense20105 = round2(totalDebit - totalCredit);
  return {
    totalDebit,
    totalCredit,
    suspense20105,
    isZeroBalanced: Math.abs(suspense20105) < 0.01,
    postedTabsCount,
  };
}

export const financePostOpeningBalanceSheetTab = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can post, unlock, or globally lock Opening Balances."
      );
    }

    const data = request.data || {};
    const action = String(data.action || "post").trim();
    const reason = String(data.reason || "").trim().slice(0, 240);
    const forceLockWithVariance = Boolean(data.forceLockWithVariance);

    if (!["post", "unlock", "lock_cutover", "reopen_cutover"].includes(action)) {
      throw new HttpsError("invalid-argument", `Unsupported action: ${action}`);
    }

    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const configRef = db.collection("system_config").doc("opening_balances_config");
    const sessionRef = db.collection("opening_balance_sessions").doc(TAB_ID);

    // ─── REOPEN CUTOVER ───
    if (action === "reopen_cutover") {
      await configRef.set(
        {
          isGloballyLocked: false,
          reopenedAt: nowIso,
          reopenedBy: actor.effectiveUserId,
          reopenedByName: actor.effectiveUserName,
        },
        { merge: true }
      );
      await db.collection("audit_logs").add({
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        action: "opening_balances_reopen_cutover",
        module: "opening_balances",
        tab: "ob_balance_sheet",
        collectionName: "system_config",
        docId: "opening_balances_config",
        summary: `Reopened globally locked Opening Balances hub${reason ? `: ${reason}` : ""}`,
        createdAt: nowIso,
      });
      return { success: true, isGloballyLocked: false };
    }

    // ─── COMPLETE CUTOVER & LOCK HUB ───
    if (action === "lock_cutover") {
      const globalRecon = await computeGlobalSuspense(db);
      if (!globalRecon.isZeroBalanced && !forceLockWithVariance) {
        throw new HttpsError(
          "failed-precondition",
          `Suspense 20105 is not zero (${globalRecon.suspense20105} EGP). Reconcile to 0.00 before locking cutover.`
        );
      }

      await configRef.set(
        {
          isGloballyLocked: true,
          delegatedAccessEnabled: false,
          lockedAt: nowIso,
          lockedBy: actor.effectiveUserId,
          lockedByName: actor.effectiveUserName,
          finalSuspense20105: globalRecon.suspense20105,
        },
        { merge: true }
      );

      await db.collection("audit_logs").add({
        actorId: actor.effectiveUserId,
        actorName: actor.effectiveUserName,
        action: "opening_balances_lock_cutover",
        module: "opening_balances",
        tab: "ob_balance_sheet",
        collectionName: "system_config",
        docId: "opening_balances_config",
        summary: `Locked Opening Balances hub & disabled delegated access (20105 = ${globalRecon.suspense20105} EGP)`,
        createdAt: nowIso,
      });

      return {
        success: true,
        isGloballyLocked: true,
        delegatedAccessEnabled: false,
        ...globalRecon,
      };
    }

    const cfgSnap = await configRef.get();
    const config = cfgSnap.exists ? cfgSnap.data() || {} : {};
    if (config.isGloballyLocked === true) {
      throw new HttpsError(
        "failed-precondition",
        "Opening Balances Hub is globally locked. Reopen cutover first."
      );
    }

    // ─── UNLOCK FOR EDIT ───
    if (action === "unlock") {
      return db.runTransaction(async (tx) => {
        const sessionSnap = await tx.get(sessionRef);
        const prev = sessionSnap.exists ? sessionSnap.data() || {} : {};
        const prevHistory = Array.isArray(prev.revisionHistory) ? prev.revisionHistory : [];
        tx.set(
          sessionRef,
          {
            tabId: TAB_ID,
            status: "unlocked_for_edit",
            lastActiveUserId: actor.effectiveUserId,
            lastActiveUserName: actor.effectiveUserName,
            lastSavedAt: nowIso,
            revisionHistory: [
              ...prevHistory.slice(-29),
              {
                action: "unlocked_for_edit",
                actorId: actor.effectiveUserId,
                actorName: actor.effectiveUserName,
                reason: reason || "General Admin unlocked Balance Sheet tab for edit",
                at: nowIso,
              },
            ],
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          actor,
          action: "opening_balances_unlock",
          module: "opening_balances",
          tab: "ob_balance_sheet",
          collectionName: "opening_balance_sessions",
          docId: TAB_ID,
          summary: "Unlocked Opening Balances Balance Sheet tab for edit",
          before: { status: prev.status || null },
          after: { status: "unlocked_for_edit" },
          nowIso,
        });
        return { success: true, tabId: TAB_ID, status: "unlocked_for_edit" };
      });
    }

    // ─── POST BALANCE SHEET & SERIAL COUNTERS ───
    const cutoverDate = String(config.cutoverDate || "").slice(0, 10) || getCairoTodayIso();
    const [sessionSnap, recordsSnap, invoicesSnap] = await Promise.all([
      sessionRef.get(),
      db.collection("opening_balance_records").where("tabId", "==", TAB_ID).get(),
      db.collection("sales_invoices").get(),
    ]);

    const prevSession = sessionSnap.exists ? sessionSnap.data() || {} : {};
    const nextVersion = (Number(prevSession.postedVersion) || 0) + 1;

    const allDocs = recordsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => r.recordKind !== "tab_attachment" && r.recordKind !== "session_entry" && !r.isDeleted);

    const bsRows = allDocs.filter((r) => r.recordKind !== "serial_counters");
    const serialRec = allDocs.find((r) => r.recordKind === "serial_counters") || null;

    const lines = [];
    let completedItems = 0;

    for (const r of bsRows) {
      const code = String(r.accountCode || "").trim();
      if (!code) continue;
      if (code === OPENING_SUSPENSE_CODE) {
        throw new HttpsError(
          "invalid-argument",
          "Account 20105 (Opening Balance Suspense) is auto-calculated and cannot be posted manually."
        );
      }
      const debit = round2(Math.max(0, Number(r.debit) || 0));
      const credit = round2(Math.max(0, Number(r.credit) || 0));
      if (debit <= 0 && credit <= 0) continue;
      if (debit > 0 && credit > 0) {
        throw new HttpsError(
          "invalid-argument",
          `Account ${code} cannot have both Debit and Credit positive on the same row.`
        );
      }
      completedItems += 1;
      lines.push({
        accountCode: code,
        accountNameAr: String(r.nameAr || code),
        accountNameEn: String(r.nameEn || r.nameAr || code),
        debit,
        credit,
        memoAr: String(r.notes || `رصيد افتتاحي — ${r.nameAr || code}`),
        memoEn: String(r.notes || `Opening balance — ${r.nameEn || code}`),
      });
    }

    const rawDebitEgp = round2(lines.reduce((s, l) => s + l.debit, 0));
    const rawCreditEgp = round2(lines.reduce((s, l) => s + l.credit, 0));
    const diff = round2(rawDebitEgp - rawCreditEgp);

    const balancedLines = [...lines];
    if (Math.abs(diff) > 0.009) {
      balancedLines.push({
        accountCode: OPENING_SUSPENSE_CODE,
        accountNameAr: "تسوية الأرصدة الافتتاحية",
        accountNameEn: "Opening Balance Equity / Suspense",
        debit: diff < 0 ? Math.abs(diff) : 0,
        credit: diff > 0 ? diff : 0,
        memoAr: "تسوية الأرصدة الافتتاحية (الميزانية والإقفال)",
        memoEn: "Opening balance suspense offset (balance_sheet)",
      });
    }

    // Validate & sync starting document serial counters
    let syncedCounters = null;
    if (serialRec && serialRec.counters && typeof serialRec.counters === "object") {
      const c = serialRec.counters;
      let maxLiveTax = 0;
      let maxLiveDn = 0;

      invoicesSnap.docs.forEach((d) => {
        const inv = d.data() || {};
        if (inv.isOpeningBalance) return;
        const num = parseInt(String(inv.serialNo || "").replace(/\D+/g, ""), 10);
        if (!Number.isFinite(num) || num <= 0) return;
        if (inv.docType === "DeliveryNote") {
          if (num > maxLiveDn) maxLiveDn = num;
        } else if (num > maxLiveTax) {
          maxLiveTax = num;
        }
      });

      const reqTax = c.tax_invoice !== "" && c.tax_invoice !== undefined ? Math.floor(Number(c.tax_invoice)) : null;
      const reqDn = c.delivery_note !== "" && c.delivery_note !== undefined ? Math.floor(Number(c.delivery_note)) : null;

      if (reqTax !== null && Number.isFinite(reqTax) && reqTax > 0 && maxLiveTax > 0 && reqTax <= maxLiveTax) {
        throw new HttpsError(
          "failed-precondition",
          `Tax Invoice starting serial (${reqTax}) must exceed highest live Tax Invoice serial (${maxLiveTax}).`
        );
      }
      if (reqDn !== null && Number.isFinite(reqDn) && reqDn > 0 && maxLiveDn > 0 && reqDn <= maxLiveDn) {
        throw new HttpsError(
          "failed-precondition",
          `Delivery Note starting serial (${reqDn}) must exceed highest live Delivery Note serial (${maxLiveDn}).`
        );
      }

      syncedCounters = c;
    }

    const batch = db.batch();

    if (balancedLines.length > 0) {
      batch.set(
        db.collection("journal_entries").doc(JE_ID),
        {
          id: JE_ID,
          entryNumber: JE_ID,
          originType: "opening_balance",
          sourceDocType: `opening_balances_${TAB_ID}`,
          sourceDocId: "OB-BALANCE-SHEET",
          docLabelAr: "قيد الأرصدة الافتتاحية (الميزانية وحقوق الملكية)",
          docLabelEn: "Opening Balances JE (Balance Sheet & Equity)",
          entryDate: cutoverDate,
          descriptionAr: `قيد الأرصدة الافتتاحية للأصول الثابتة وحقوق الملكية — إصدار v${nextVersion}`,
          descriptionEn: `Opening Balances posted for Balance Sheet & Equity (v${nextVersion})`,
          referenceNumber: "OB-BS-EQUITY",
          status: "posted",
          isTaxOfficial: true,
          lines: balancedLines,
          totalDebit: round2(balancedLines.reduce((s, l) => s + l.debit, 0)),
          totalCredit: round2(balancedLines.reduce((s, l) => s + l.credit, 0)),
          postedVersion: nextVersion,
          updatedBy: actor.effectiveUserName,
          updatedAt: nowIso,
          createdAt: prevSession.approvedAt || nowIso,
        },
        { merge: false }
      );
    }

    if (syncedCounters) {
      const profilePatch = {};
      if (syncedCounters.tax_invoice !== "" && Number(syncedCounters.tax_invoice) > 0) {
        profilePatch.taxStartingSerial = Math.floor(Number(syncedCounters.tax_invoice));
      }
      if (syncedCounters.taxSerialPrefix) {
        profilePatch.taxSerialPrefix = String(syncedCounters.taxSerialPrefix).trim();
      }
      if (syncedCounters.delivery_note !== "" && Number(syncedCounters.delivery_note) > 0) {
        profilePatch.dnStartingSerial = Math.floor(Number(syncedCounters.delivery_note));
      }
      if (syncedCounters.dnSerialPrefix) {
        profilePatch.dnSerialPrefix = String(syncedCounters.dnSerialPrefix).trim();
      }
      if (Object.keys(profilePatch).length > 0) {
        batch.set(db.collection("system_config").doc("company_profile"), profilePatch, { merge: true });
      }

      batch.set(
        configRef,
        { cutoverSerialCounters: syncedCounters, serialsSyncedAt: nowIso },
        { merge: true }
      );

      for (const [key, docId] of Object.entries(COUNTER_DOC_BY_KEY)) {
        const val = syncedCounters[key];
        if (val !== "" && val !== undefined && Number(val) > 0) {
          batch.set(
            db.collection("system_counters").doc(docId),
            {
              key,
              startingSerial: Math.floor(Number(val)),
              cutoverDate,
              updatedBy: actor.effectiveUserName,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }
    }

    const prevHistory = Array.isArray(prevSession.revisionHistory) ? prevSession.revisionHistory : [];
    batch.set(
      sessionRef,
      {
        tabId: TAB_ID,
        status: "posted_locked",
        totalItems: bsRows.length,
        completedItems,
        totalDebitEgp: rawDebitEgp,
        totalCreditEgp: rawCreditEgp,
        netSuspenseDeltaEgp: diff,
        approvedBy: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        postedJeId: JE_ID,
        postedVersion: nextVersion,
        lastActiveUserId: actor.effectiveUserId,
        lastActiveUserName: actor.effectiveUserName,
        lastSavedAt: nowIso,
        isPaused: false,
        revisionHistory: [
          ...prevHistory.slice(-29),
          {
            action: "posted_locked",
            version: nextVersion,
            actorId: actor.effectiveUserId,
            actorName: actor.effectiveUserName,
            totalDebitEgp: rawDebitEgp,
            totalCreditEgp: rawCreditEgp,
            jeId: JE_ID,
            at: nowIso,
          },
        ],
      },
      { merge: true }
    );

    await batch.commit();

    const globalRecon = await computeGlobalSuspense(db);

    await db.collection("audit_logs").add({
      actorId: actor.effectiveUserId,
      actorName: actor.effectiveUserName,
      action: "opening_balances_post",
      module: "opening_balances",
      tab: "ob_balance_sheet",
      collectionName: "journal_entries",
      docId: JE_ID,
      summary: `Posted Balance Sheet & Equity v${nextVersion} — DR ${rawDebitEgp} / CR ${rawCreditEgp} EGP (Global 20105 = ${globalRecon.suspense20105})`,
      createdAt: nowIso,
    });

    return {
      success: true,
      tabId: TAB_ID,
      status: "posted_locked",
      jeId: JE_ID,
      postedVersion: nextVersion,
      totalDebitEgp: rawDebitEgp,
      totalCreditEgp: rawCreditEgp,
      suspenseDelta: diff,
      globalReconciliation: globalRecon,
    };
  }
);
