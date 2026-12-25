/**
 * Server-Side GL Routing, Re-Classification & Accounting Month Override Engine
 *
 * Allows accountants (with `gl_routing.canRoute` / `gl_routing.canChangePeriod`)
 * to classify pending Suspense (1020499) transactions or re-route already-routed
 * Cash Vouchers, Bank Transactions, and Custody Expense Settlements — updating
 * linked Journal Entries atomically while preserving physical cash/value dates.
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  hasServerModuleAction,
  writeAuditLogInTx,
} from "../shared/serverAuthAndAudit.js";
import { buildBankJournalEntryPayload } from "./bankTransactionHelpers.js";

export const SUSPENSE_GL_CODE = "1020499";

export const EMPLOYEE_REIMBURSEMENT_GL_CODE = "2020305";

export const EMPLOYEE_REIMBURSEMENT_GL_DOC = {
  id: EMPLOYEE_REIMBURSEMENT_GL_CODE,
  code: EMPLOYEE_REIMBURSEMENT_GL_CODE,
  nameAr: "مستحقات رد عهد للعاملين",
  nameEn: "Due to Employees — Custody Reimbursements",
  level: "4",
  accountType: "sub",
  type: "sub",
  parentCode: "20203",
  statement: "balance_sheet",
  reportCategory: "current_liability",
  statementEffect: "add",
  nature: "credit",
  cashFlowCategory: "operating",
  subType: "worker",
  isActive: true,
  isSystemProtected: true,
};

export async function ensureEmployeeReimbursementGlExists(db) {
  const ref = db.collection("chart_of_accounts").doc(EMPLOYEE_REIMBURSEMENT_GL_CODE);
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set(
      { ...EMPLOYEE_REIMBURSEMENT_GL_DOC, createdAt: new Date().toISOString() },
      { merge: true }
    );
  }
}

export const SUSPENSE_GL_DOC = {
  id: SUSPENSE_GL_CODE,
  code: SUSPENSE_GL_CODE,
  nameAr: "حساب معلق — بانتظار التوجيه المحاسبي",
  nameEn: "Suspense — Pending GL Classification",
  level: "4",
  accountType: "sub",
  parentCode: "10204",
  statement: "balance_sheet",
  reportCategory: "current_asset",
  effect: "add",
  nature: "debit",
  cashFlowCategory: "operating",
  subledgerType: "asset",
  isSystem: true,
  isActive: true,
};

function round2(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

/**
 * Pure server helper matching `src/utils/glRoutingHelpers.js`.
 */
export function resolveEffectiveAccountingDateServer(physicalDateIso = "", accountingMonth = "") {
  const phys = String(physicalDateIso || "").trim().slice(0, 10);
  const targetMonth = String(accountingMonth || "").trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return phys;

  const physMonth = /^\d{4}-\d{2}-\d{2}$/.test(phys) ? phys.slice(0, 7) : "";
  if (!physMonth || physMonth === targetMonth) {
    return phys || `${targetMonth}-01`;
  }
  if (targetMonth < physMonth) {
    const [y, m] = targetMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${targetMonth}-${String(lastDay).padStart(2, "0")}`;
  }
  return `${targetMonth}-01`;
}

/**
 * Strictly allows active, non-deleted CURRENT bank accounts for custody/advance releases.
 */
export function isEligibleCustodyBankAccountServer(bankDoc = {}) {
  if (!bankDoc || typeof bankDoc !== "object") return false;
  if (bankDoc.isDeleted === true || bankDoc.isActive === false) return false;
  if (Boolean(bankDoc.isInvestmentFund)) return false;
  const type = String(bankDoc.accountType || "current").trim().toLowerCase();
  const cat = String(bankDoc.accountCategory || "").trim().toLowerCase();
  if (cat === "fund" || cat === "overdraft" || cat === "loan") return false;
  return type === "current";
}

/**
 * Ensures Suspense GL `1020499` exists in `chart_of_accounts`.
 */
export async function ensureSuspenseGlExists(db) {
  const ref = db.collection("chart_of_accounts").doc(SUSPENSE_GL_CODE);
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set(
      { ...SUSPENSE_GL_DOC, createdAt: new Date().toISOString() },
      { merge: true }
    );
  }
}

/**
 * Transactional Cloud Function: route or re-route a transaction's GL account,
 * sub-account/subledger, and optional Accounting Month (`YYYY-MM`).
 */
export const financeRouteTransactionGl = onCall(
  { region: "me-central1" },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();

    const sourceType = String(data.sourceType || "").trim();
    const docId = String(data.docId || "").trim();
    const settlementId = String(data.settlementId || "").trim();
    const targetAccountCode = String(data.accountCode || "").trim();
    const targetAccountNameAr = String(data.accountNameAr || targetAccountCode).trim();
    const targetParentCode = String(data.parentAccountCode || "").trim() || null;
    const subAccountId = String(data.subAccountId || "").trim() || null;
    const subAccountName = String(data.subAccountName || "").trim();
    const costCenterId = String(data.costCenterId || "").trim() || "";
    const costCenterName = String(data.costCenterName || "").trim() || "";
    const accountingMonth = String(data.accountingMonth || "").trim().slice(0, 7);
    const routingNotes = String(data.notes || "").trim();

    if (!["cash_voucher", "bank_tx", "custody_settlement"].includes(sourceType)) {
      throw new HttpsError("invalid-argument", `Unsupported sourceType: ${sourceType}`);
    }
    if (!docId || !targetAccountCode) {
      throw new HttpsError("invalid-argument", "docId and accountCode are required.");
    }
    if (accountingMonth && !/^\d{4}-\d{2}$/.test(accountingMonth)) {
      throw new HttpsError("invalid-argument", "accountingMonth must use YYYY-MM format.");
    }

    if (targetAccountCode === SUSPENSE_GL_CODE) {
      await ensureSuspenseGlExists(db);
    }

    const nowIso = new Date().toISOString();
    const nextStatus = targetAccountCode === SUSPENSE_GL_CODE ? "unclassified" : "routed";

    await db.runTransaction(async (tx) => {
      // ALL READS FIRST
      const permsSnap = await tx.get(db.collection("system_config").doc("permissions"));
      const permsData = permsSnap.exists ? permsSnap.data() || {} : {};
      const canRoute =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "gl_routing", ["canRoute"]);
      const canChangePeriod =
        caller.isGeneralAdmin ||
        hasServerModuleAction(permsData, caller, "gl_routing", ["canChangePeriod"]);
      if (!canRoute) {
        throw new HttpsError("permission-denied", "Missing gl_routing.canRoute permission.");
      }

      if (sourceType === "cash_voucher") {
        const vRef = db.collection("cash_transactions").doc(docId);
        const vSnap = await tx.get(vRef);
        if (!vSnap.exists) {
          throw new HttpsError("not-found", `Cash voucher ${docId} not found.`);
        }
        const prev = vSnap.data() || {};
        const physicalDate = String(prev.date || prev.createdAt || nowIso).slice(0, 10);
        const prevMonth = String(prev.accountingMonth || physicalDate.slice(0, 7)).slice(0, 7);
        const nextMonth = accountingMonth || prevMonth;
        if (nextMonth !== prevMonth && !canChangePeriod) {
          throw new HttpsError(
            "permission-denied",
            "Missing gl_routing.canChangePeriod permission to change accounting month."
          );
        }
        const effectiveAccountingDate = resolveEffectiveAccountingDateServer(physicalDate, nextMonth);

        const historyEntry = {
          at: nowIso,
          by: actor.effectiveUserName,
          byUserId: actor.effectiveUserId,
          fromAccount: prev.mainAccount || SUSPENSE_GL_CODE,
          toAccount: targetAccountCode,
          toAccountNameAr: targetAccountNameAr,
          fromSubAccount: prev.subAccountName || prev.subAccountId || "",
          toSubAccount: subAccountName || subAccountId || "",
          fromCostCenter: prev.costCenterName || prev.costCenterId || "",
          toCostCenter: costCenterName || costCenterId || "",
          fromMonth: prevMonth,
          toMonth: nextMonth,
          notes: routingNotes || "",
        };
        const prevHistory = Array.isArray(prev.glRoutingHistory) ? prev.glRoutingHistory : [];
        const glRoutingHistory = [historyEntry, ...prevHistory].slice(0, 50);

        const patch = {
          mainAccount: targetAccountCode,
          parentAccountCode: targetParentCode,
          mainAccountAr: targetAccountNameAr,
          subAccountId,
          subAccountName,
          costCenterId,
          costCenterName,
          accountingMonth: nextMonth,
          effectiveAccountingDate,
          glRoutingStatus: nextStatus,
          glRoutedBy: actor.effectiveUserName,
          glRoutedByUserId: actor.effectiveUserId,
          glRoutedAt: nowIso,
          glRoutingNotes: routingNotes || prev.glRoutingNotes || "",
          glRoutingHistory,
          updatedAt: nowIso,
        };
        tx.update(vRef, patch);

        writeAuditLogInTx(tx, db, {
          action: "gl_routing_cash_voucher",
          module: "finance",
          collectionName: "cash_transactions",
          docId,
          actor,
          summary: `Routed cash voucher ${docId}: ${prev.mainAccount || SUSPENSE_GL_CODE} -> ${targetAccountCode} (${nextMonth})`,
          before: {
            mainAccount: prev.mainAccount || "",
            subAccountId: prev.subAccountId || null,
            costCenterId: prev.costCenterId || "",
            accountingMonth: prevMonth,
            effectiveAccountingDate: prev.effectiveAccountingDate || physicalDate,
          },
          after: {
            mainAccount: targetAccountCode,
            subAccountId,
            costCenterId,
            accountingMonth: nextMonth,
            effectiveAccountingDate,
          },
        });
        return;
      }

      if (sourceType === "bank_tx") {
        const bTxRef = db.collection("bank_transactions").doc(docId);
        const accLinksRef = db.collection("system_config").doc("accounting_links");
        const [bTxSnap, accLinksSnap] = await Promise.all([
          tx.get(bTxRef),
          tx.get(accLinksRef),
        ]);
        if (!bTxSnap.exists) {
          throw new HttpsError("not-found", `Bank transaction ${docId} not found.`);
        }
        const prev = bTxSnap.data() || {};
        const bankSnap = prev.bankAccountId
          ? await tx.get(db.collection("corporate_banks").doc(prev.bankAccountId))
          : null;
        const jeRef = db.collection("journal_entries").doc(`JE-BNK-${docId}`);
        const jeSnap = await tx.get(jeRef);

        const physicalDate = String(prev.valueDate || prev.postingDate || nowIso).slice(0, 10);
        const prevMonth = String(prev.accountingMonth || physicalDate.slice(0, 7)).slice(0, 7);
        const nextMonth = accountingMonth || prevMonth;
        if (nextMonth !== prevMonth && !canChangePeriod) {
          throw new HttpsError(
            "permission-denied",
            "Missing gl_routing.canChangePeriod permission to change accounting month."
          );
        }
        const effectiveAccountingDate = resolveEffectiveAccountingDateServer(physicalDate, nextMonth);

        const historyEntry = {
          at: nowIso,
          by: actor.effectiveUserName,
          byUserId: actor.effectiveUserId,
          fromAccount: prev.counterAccountCode || SUSPENSE_GL_CODE,
          toAccount: targetAccountCode,
          toAccountNameAr: targetAccountNameAr,
          fromSubAccount: prev.subAccountName || prev.subAccountId || "",
          toSubAccount: subAccountName || subAccountId || "",
          fromCostCenter: prev.costCenterName || prev.costCenterId || "",
          toCostCenter: costCenterName || costCenterId || "",
          fromMonth: prevMonth,
          toMonth: nextMonth,
          notes: routingNotes || "",
        };
        const prevHistory = Array.isArray(prev.glRoutingHistory) ? prev.glRoutingHistory : [];
        const glRoutingHistory = [historyEntry, ...prevHistory].slice(0, 50);

        const nextTxDoc = {
          ...prev,
          counterAccountCode: targetAccountCode,
          counterAccountNameAr: targetAccountNameAr,
          subAccountId,
          subAccountName,
          costCenterId,
          costCenterName,
          accountingMonth: nextMonth,
          effectiveAccountingDate,
          glRoutingStatus: nextStatus,
          glRoutedBy: actor.effectiveUserName,
          glRoutedByUserId: actor.effectiveUserId,
          glRoutedAt: nowIso,
          glRoutingNotes: routingNotes || prev.glRoutingNotes || "",
          glRoutingHistory,
          updatedAt: nowIso,
        };
        tx.update(bTxRef, {
          counterAccountCode: nextTxDoc.counterAccountCode,
          counterAccountNameAr: nextTxDoc.counterAccountNameAr,
          subAccountId: nextTxDoc.subAccountId,
          subAccountName: nextTxDoc.subAccountName,
          costCenterId: nextTxDoc.costCenterId,
          costCenterName: nextTxDoc.costCenterName,
          accountingMonth: nextTxDoc.accountingMonth,
          effectiveAccountingDate: nextTxDoc.effectiveAccountingDate,
          glRoutingStatus: nextTxDoc.glRoutingStatus,
          glRoutedBy: nextTxDoc.glRoutedBy,
          glRoutedByUserId: nextTxDoc.glRoutedByUserId,
          glRoutedAt: nextTxDoc.glRoutedAt,
          glRoutingNotes: nextTxDoc.glRoutingNotes,
          glRoutingHistory,
          updatedAt: nowIso,
        });

        // Rebuild linked JE if present or transaction is Done
        if (jeSnap.exists || prev.status === "done") {
          const accountDoc = bankSnap?.exists ? { id: bankSnap.id, ...bankSnap.data() } : {};
          const accountingLinks = accLinksSnap.exists ? accLinksSnap.data() || {} : {};
          const mode = prev.status === "done" ? "cleared" : "notes_transit";
          const rebuilt = buildBankJournalEntryPayload({
            txDoc: nextTxDoc,
            accountDoc,
            accountingLinks,
            actorName: actor.effectiveUserName,
            nowIso,
            mode,
          });
          if (rebuilt) {
            rebuilt.entryDate = effectiveAccountingDate;
            rebuilt.physicalDate = physicalDate;
            rebuilt.accountingMonth = nextMonth;
            rebuilt.costCenterId = costCenterId;
            rebuilt.costCenterName = costCenterName;
            rebuilt.glRoutingStatus = nextStatus;
            tx.set(jeRef, rebuilt, { merge: false });
          }
        }

        writeAuditLogInTx(tx, db, {
          action: "gl_routing_bank_tx",
          module: "finance",
          collectionName: "bank_transactions",
          docId,
          actor,
          summary: `Routed bank tx ${docId}: ${prev.counterAccountCode || SUSPENSE_GL_CODE} -> ${targetAccountCode} (${nextMonth})`,
          before: {
            counterAccountCode: prev.counterAccountCode || "",
            costCenterId: prev.costCenterId || "",
            accountingMonth: prevMonth,
            effectiveAccountingDate: prev.effectiveAccountingDate || physicalDate,
          },
          after: {
            counterAccountCode: targetAccountCode,
            costCenterId,
            accountingMonth: nextMonth,
            effectiveAccountingDate,
          },
        });
        return;
      }

      // sourceType === "custody_settlement"
      const ssotRef = db.collection("custodies_and_advances").doc(docId);
      const ssotSnap = await tx.get(ssotRef);
      if (!ssotSnap.exists) {
        throw new HttpsError("not-found", `Custody record ${docId} not found.`);
      }
      const ssot = ssotSnap.data() || {};
      const settlements = Array.isArray(ssot.settlements) ? [...ssot.settlements] : [];
      const idx = settlements.findIndex(
        (s) => String(s?.settlementId || s?.id || s?.voucherId || "") === settlementId
      );
      if (idx === -1) {
        throw new HttpsError("not-found", `Settlement ${settlementId} not found on ${docId}.`);
      }

      const targetSettlement = { ...settlements[idx] };
      const jeId = `JE-CSET-${settlementId}`;
      const jeRef = db.collection("journal_entries").doc(jeId);
      const jeSnap = await tx.get(jeRef);

      const physicalDate = String(targetSettlement.date || nowIso).slice(0, 10);
      const prevMonth = String(targetSettlement.accountingMonth || physicalDate.slice(0, 7)).slice(0, 7);
      const nextMonth = accountingMonth || prevMonth;
      if (nextMonth !== prevMonth && !canChangePeriod) {
        throw new HttpsError(
          "permission-denied",
          "Missing gl_routing.canChangePeriod permission to change accounting month."
        );
      }
      const effectiveAccountingDate = resolveEffectiveAccountingDateServer(physicalDate, nextMonth);

      const lineIndex =
        typeof data.lineIndex === "number" && data.lineIndex >= 0 ? data.lineIndex : null;
      const items = Array.isArray(targetSettlement.items)
        ? targetSettlement.items.map((it) => ({ ...it }))
        : [];

      const prevItemsSummary = items.map((it) => it.accountCode || SUSPENSE_GL_CODE);

      const prevItemRef = lineIndex !== null && items[lineIndex] ? items[lineIndex] : null;
      const historyEntry = {
        at: nowIso,
        by: actor.effectiveUserName,
        byUserId: actor.effectiveUserId,
        lineIndex,
        fromAccount: prevItemRef?.accountCode || prevItemsSummary[0] || SUSPENSE_GL_CODE,
        toAccount: targetAccountCode,
        toAccountNameAr: targetAccountNameAr,
        fromSubAccount: prevItemRef?.subAccountName || prevItemRef?.subAccountId || "",
        toSubAccount: subAccountName || subAccountId || "",
        fromCostCenter: prevItemRef?.costCenterName || prevItemRef?.costCenterId || targetSettlement.costCenterName || "",
        toCostCenter: costCenterName || costCenterId || "",
        fromMonth: prevMonth,
        toMonth: nextMonth,
        notes: routingNotes || "",
      };
      const prevSettleHistory = Array.isArray(targetSettlement.glRoutingHistory) ? targetSettlement.glRoutingHistory : [];

      if (items.length > 0) {
        if (lineIndex !== null && items[lineIndex]) {
          items[lineIndex] = {
            ...items[lineIndex],
            accountCode: targetAccountCode,
            accountNameAr: targetAccountNameAr,
            subAccountId,
            subAccountName,
            costCenterId,
            costCenterName,
            glRoutingStatus: nextStatus,
          };
        } else {
          items.forEach((it, i) => {
            items[i] = {
              ...it,
              accountCode: targetAccountCode,
              accountNameAr: targetAccountNameAr,
              subAccountId,
              subAccountName,
              costCenterId,
              costCenterName,
              glRoutingStatus: nextStatus,
            };
          });
        }
      }

      const anyUnclassified = items.some(
        (it) => String(it?.accountCode || "").trim() === SUSPENSE_GL_CODE
      );
      targetSettlement.items = items;
      targetSettlement.accountCode = items.length === 1 ? targetAccountCode : targetSettlement.accountCode || targetAccountCode;
      if (items.length === 0 || lineIndex === null) {
        targetSettlement.costCenterId = costCenterId;
        targetSettlement.costCenterName = costCenterName;
      }
      targetSettlement.accountingMonth = nextMonth;
      targetSettlement.effectiveAccountingDate = effectiveAccountingDate;
      targetSettlement.glRoutingStatus = anyUnclassified ? "unclassified" : "routed";
      targetSettlement.glRoutedBy = actor.effectiveUserName;
      targetSettlement.glRoutedAt = nowIso;
      targetSettlement.glRoutingNotes = routingNotes || targetSettlement.glRoutingNotes || "";
      targetSettlement.glRoutingHistory = [historyEntry, ...prevSettleHistory].slice(0, 50);
      settlements[idx] = targetSettlement;

      tx.update(ssotRef, {
        settlements,
        updatedAt: nowIso,
      });

      // Rebuild balanced JE-CSET-{settlementId} preserving any overspent credit lines
      const totalAmt = round2(Number(targetSettlement.amount) || 0);
      if (totalAmt > 0 && (jeSnap.exists || items.length > 0)) {
        const debitLines = (items.length > 0
          ? items
          : [{ description: targetSettlement.notes || "Custody expense", amount: totalAmt, accountCode: targetAccountCode, accountNameAr: targetAccountNameAr, subAccountId, subAccountName, costCenterId, costCenterName }]
        )
          .filter((it) => Number(it.amount) > 0)
          .map((it) => ({
            accountCode: String(it.accountCode || SUSPENSE_GL_CODE).trim(),
            accountNameAr: it.accountNameAr || it.accountCode || SUSPENSE_GL_CODE,
            nature: "debit",
            debit: round2(Number(it.amount) || 0),
            credit: 0,
            subledgerType: it.subAccountId ? "coa_sub_account" : "other",
            subledgerId: it.subAccountId || "",
            subledgerName: it.subAccountName || "",
            costCenterId: it.costCenterId || "",
            costCenterName: it.costCenterName || "",
            notes: it.description || targetSettlement.notes || "",
          }));
        const sumDebits = round2(debitLines.reduce((s, l) => s + l.debit, 0));
        if (sumDebits > 0) {
          const priorJeLines = jeSnap.exists && Array.isArray(jeSnap.data()?.lines) ? jeSnap.data().lines : [];
          const priorCreditLines = priorJeLines.filter((l) => Number(l.credit) > 0);
          const creditSum = round2(priorCreditLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
          const creditLines =
            priorCreditLines.length > 0 && Math.abs(creditSum - sumDebits) < 0.02
              ? priorCreditLines
              : [
                  {
                    accountCode: "1020401",
                    accountNameAr: "العهد",
                    nature: "credit",
                    debit: 0,
                    credit: sumDebits,
                    subledgerType: "worker",
                    subledgerId: ssot.workerId || "",
                    subledgerName: ssot.workerName || "",
                    notes: targetSettlement.notes || "",
                  },
                ];
          tx.set(jeRef, {
            id: jeId,
            entryNumber: jeId,
            sourceDocType: "custody_settlement",
            sourceDocId: docId,
            settlementId,
            entryDate: effectiveAccountingDate,
            physicalDate,
            accountingMonth: nextMonth,
            descriptionAr: `تسوية عهدة ${docId} — ${ssot.workerName || ""}`,
            descriptionEn: `Custody settlement ${docId} — ${ssot.workerName || ""}`,
            status: "posted",
            isTaxOfficial: false,
            glRoutingStatus: anyUnclassified ? "unclassified" : "routed",
            totalDebit: sumDebits,
            totalCredit: sumDebits,
            isBalanced: true,
            lines: [...debitLines, ...creditLines],
            updatedAt: nowIso,
            updatedBy: actor.effectiveUserName,
            createdAt: jeSnap.exists ? jeSnap.data()?.createdAt || nowIso : nowIso,
          });
        }
      }

      writeAuditLogInTx(tx, db, {
        action: "gl_routing_custody_settlement",
        module: "finance",
        collectionName: "custodies_and_advances",
        docId,
        actor,
        summary: `Routed custody settlement ${settlementId} on ${docId} -> ${targetAccountCode} (${nextMonth})`,
        before: { items: prevItemsSummary, accountingMonth: prevMonth },
        after: { targetAccountCode, costCenterId, lineIndex, accountingMonth: nextMonth, effectiveAccountingDate },
      });
    });

    return { success: true, sourceType, docId, glRoutingStatus: nextStatus };
  }
);
