/**
 * Go-Live Opening Balances — Phase 4 Partners & Staff Posting Engine (Cloud Function).
 *
 * General Admin callable: `financePostOpeningPartnersTab`
 * Supported `tabId`: "clients" | "suppliers" | "staff_custodies"
 * Supported `action`: "post" | "unlock"
 *
 * Posts deterministic, idempotent sub-ledger records + balanced Journal Entries against Suspense `20105`:
 *  - clients         -> JE-OB-CLIENTS   (1020301 AR / 2020205 Advances + sales_invoices/OB-INV-* + client_advances/OB-CADV-*)
 *  - suppliers       -> JE-OB-SUPPLIERS (2020101 Raw AP / 2020102 Service AP / 1020407 Advances + goods_receipts/OB-BILL-*)
 *  - staff_custodies -> JE-OB-STAFF     (1020401 Custodies / 1020402 Loans + custodies_and_advances/OB-* + custody_ledger/CUST-*)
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
const CLIENTS_AR_CODE = "1020301";
const CLIENT_ADVANCES_CODE = "2020205";
const SUPPLIERS_RAW_AP_CODE = "2020101";
const SUPPLIERS_SERVICE_AP_CODE = "2020102";
const SUPPLIER_ADVANCES_CODE = "1020407";
const STAFF_CUSTODIES_CODE = "1020401";
const STAFF_LOANS_CODE = "1020402";

const JE_ID_BY_TAB = {
  clients: "JE-OB-CLIENTS",
  suppliers: "JE-OB-SUPPLIERS",
  staff_custodies: "JE-OB-STAFF",
};

function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function isOpeningDataRecord(rec) {
  return (
    Boolean(rec) &&
    rec.recordKind !== "tab_attachment" &&
    rec.recordKind !== "session_entry" &&
    rec.recordKind !== "serial_counters" &&
    !rec.isDeleted
  );
}

function cleanDate(val, fallback) {
  const s = String(val || "").trim();
  return s ? s.slice(0, 10) : fallback;
}

function appendSuspenseLine(lines, tabId) {
  const rawDebitEgp = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const rawCreditEgp = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const diff = round2(rawDebitEgp - rawCreditEgp);
  const out = [...lines];

  if (Math.abs(diff) > 0.009) {
    out.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: "تسوية الأرصدة الافتتاحية",
      accountNameEn: "Opening Balance Equity / Suspense",
      debit: diff < 0 ? Math.abs(diff) : 0,
      credit: diff > 0 ? diff : 0,
      memoAr: `تسوية الأرصدة الافتتاحية (${tabId})`,
      memoEn: `Opening balance suspense offset (${tabId})`,
    });
  }

  return {
    lines: out,
    totalDebit: round2(out.reduce((s, l) => s + (Number(l.debit) || 0), 0)),
    totalCredit: round2(out.reduce((s, l) => s + (Number(l.credit) || 0), 0)),
    rawDebitEgp,
    rawCreditEgp,
    suspenseDelta: diff,
  };
}

async function commitChunkedOps(db, ops = [], chunkSize = 350) {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + chunkSize)) {
      if (op.type === "set") {
        batch.set(op.ref, op.data, op.options || {});
      } else if (op.type === "delete") {
        batch.delete(op.ref);
      } else if (op.type === "update") {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
  }
}

export const financePostOpeningPartnersTab = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    if (!caller.isGeneralAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Only General Admin can approve, post, or unlock Opening Balances tabs."
      );
    }

    const data = request.data || {};
    const tabId = String(data.tabId || "").trim();
    const action = String(data.action || "post").trim();
    const reason = String(data.reason || "").trim().slice(0, 240);

    if (!["clients", "suppliers", "staff_custodies"].includes(tabId)) {
      throw new HttpsError("invalid-argument", `Unsupported partners tabId: ${tabId}`);
    }
    if (!["post", "unlock"].includes(action)) {
      throw new HttpsError("invalid-argument", `Unsupported action: ${action}`);
    }

    const actor = resolveActorIdentity(caller, data.currentUser);
    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const configRef = db.collection("system_config").doc("opening_balances_config");
    const sessionRef = db.collection("opening_balance_sessions").doc(tabId);

    const cfgSnap = await configRef.get();
    const config = cfgSnap.exists ? cfgSnap.data() || {} : {};
    if (config.isGloballyLocked === true) {
      throw new HttpsError(
        "failed-precondition",
        "Opening Balances Hub is globally locked. Reopen cutover from Balance Sheet & Closing tab first."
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
            tabId,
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
                reason: reason || "General Admin unlocked tab for post-posting adjustment",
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
          tab: `ob_${tabId}`,
          collectionName: "opening_balance_sessions",
          docId: tabId,
          summary: `Unlocked Opening Balances tab (${tabId}) for edit`,
          before: { status: prev.status || null },
          after: { status: "unlocked_for_edit" },
          nowIso,
        });
        return { success: true, tabId, status: "unlocked_for_edit" };
      });
    }

    // ─── POST & LOCK ───
    const cutoverDate = cleanDate(config.cutoverDate, getCairoTodayIso());
    const [sessionSnap, recordsSnap] = await Promise.all([
      sessionRef.get(),
      db.collection("opening_balance_records").where("tabId", "==", tabId).get(),
    ]);

    const prevSession = sessionSnap.exists ? sessionSnap.data() || {} : {};
    const nextVersion = (Number(prevSession.postedVersion) || 0) + 1;
    const activeRecords = recordsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter(isOpeningDataRecord);

    const jeId = JE_ID_BY_TAB[tabId];
    const jeLines = [];
    const writeOps = [];
    let completedItems = 0;

    // ═══ CLIENTS ═══
    if (tabId === "clients") {
      const [existingInvSnap, existingAdvSnap] = await Promise.all([
        db.collection("sales_invoices").where("originModule", "==", "opening_balances").get(),
        db.collection("client_advances").where("originModule", "==", "opening_balances").get(),
      ]);

      const existingInvMap = {};
      const prevClientIds = new Set();
      existingInvSnap.docs.forEach((d) => {
        existingInvMap[d.id] = { id: d.id, ref: d.ref, data: d.data() || {} };
        if (d.data()?.clientId) prevClientIds.add(String(d.data().clientId));
      });

      const existingAdvMap = {};
      existingAdvSnap.docs.forEach((d) => {
        existingAdvMap[d.id] = { id: d.id, ref: d.ref, data: d.data() || {} };
        if (d.data()?.clientId) prevClientIds.add(String(d.data().clientId));
      });

      const keptInvIds = new Set();
      const keptAdvIds = new Set();
      const byClient = {};

      for (const r of activeRecords) {
        const clientId = String(r.clientId || "").trim();
        if (!clientId) continue;
        const clientName = String(r.clientName || clientId).trim();
        if (!byClient[clientId]) {
          byClient[clientId] = { clientId, clientName, arTotal: 0, advTotal: 0 };
        }

        if (r.recordKind === "client_advance") {
          const amount = round2(Math.max(0, Number(r.amount) || 0));
          if (amount <= 0) continue;
          completedItems += 1;
          const advId = `OB-CADV-${r.id}`;
          keptAdvIds.add(advId);
          const existing = existingAdvMap[advId]?.data || null;
          const usedAmount = round2(Math.max(0, Number(existing?.usedAmount) || 0));
          if (usedAmount > amount + 0.01) {
            throw new HttpsError(
              "failed-precondition",
              `Cannot lower opening advance ${advId} (${amount}) below already-used amount (${usedAmount}).`
            );
          }
          const remainingAmount = round2(Math.max(0, amount - usedAmount));
          byClient[clientId].advTotal = round2(byClient[clientId].advTotal + amount);

          writeOps.push({
            type: "set",
            ref: db.collection("client_advances").doc(advId),
            data: {
              id: advId,
              isOpeningBalance: true,
              originModule: "opening_balances",
              clientId,
              clientName,
              amount,
              usedAmount,
              remainingAmount,
              status: remainingAmount <= 0.01 ? "exhausted" : "open",
              date: cleanDate(r.receivedDate, cutoverDate),
              referenceNumber: String(r.referenceNo || advId).trim(),
              notes: String(r.notes || "").trim(),
              updatedAt: nowIso,
              updatedBy: actor.effectiveUserName,
              createdAt: existing?.createdAt || nowIso,
            },
            options: { merge: true },
          });
        } else {
          const orig = round2(Math.max(0, Number(r.originalTotal) || 0));
          const prePaid = round2(Math.max(0, Number(r.preCutoverPaid) || 0));
          const openTotal = orig > 0 ? round2(Math.max(0, orig - prePaid)) : round2(Math.max(0, Number(r.remainingAmount) || 0));
          if (openTotal <= 0) continue;
          completedItems += 1;
          const invId = `OB-INV-${r.id}`;
          keptInvIds.add(invId);
          const existing = existingInvMap[invId]?.data || null;
          const paidAmount = round2(Math.max(0, Number(existing?.paidAmount) || 0));
          if (paidAmount > openTotal + 0.01) {
            throw new HttpsError(
              "failed-precondition",
              `Cannot lower opening invoice ${r.serialNo || invId} (${openTotal}) below already-collected amount (${paidAmount}).`
            );
          }
          const remainingAmount = round2(Math.max(0, openTotal - paidAmount));
          const paymentStatus =
            remainingAmount <= 0.01 ? "paid" : paidAmount > 0.01 ? "partially_paid" : "unpaid";
          const docType = ["Tawoos", "DeliveryNote", "PL"].includes(r.docType) ? r.docType : "Tawoos";
          const invDate = cleanDate(r.invoiceDate, cutoverDate);
          const dueDate = cleanDate(r.dueDate, invDate);
          byClient[clientId].arTotal = round2(byClient[clientId].arTotal + openTotal);

          writeOps.push({
            type: "set",
            ref: db.collection("sales_invoices").doc(invId),
            data: {
              id: invId,
              isOpeningBalance: true,
              originModule: "opening_balances",
              status: "issued",
              isLatestVersion: true,
              docType,
              serialNo: String(r.serialNo || invId).trim(),
              orderNo: String(r.serialNo || "OB-PRE-ERP").trim(),
              clientId,
              clientName,
              branchName: String(r.branchName || "").trim(),
              invoiceDate: invDate,
              dueDate,
              subtotal: openTotal,
              vatAmount: 0,
              grandTotal: openTotal,
              paidAmount,
              remainingAmount,
              paymentStatus,
              openingOriginalTotal: orig > 0 ? orig : openTotal,
              openingPreCutoverPaid: prePaid,
              notes: String(r.notes || "").trim(),
              modelSnapshot: {
                buyer: { clientId, name: clientName, branchName: String(r.branchName || "").trim() },
                totals: { grandTotal: openTotal, netTotal: openTotal },
              },
              updatedAt: nowIso,
              updatedBy: actor.effectiveUserName,
              createdAt: existing?.createdAt || nowIso,
            },
            options: { merge: true },
          });
        }
      }

      // Guard deletions of removed opening invoices & advances
      for (const [id, entry] of Object.entries(existingInvMap)) {
        if (keptInvIds.has(id)) continue;
        const paid = round2(Number(entry.data.paidAmount) || 0);
        if (paid > 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Opening invoice ${entry.data.serialNo || id} already has ${paid} EGP collected and cannot be removed.`
          );
        }
        writeOps.push({ type: "delete", ref: entry.ref });
      }
      for (const [id, entry] of Object.entries(existingAdvMap)) {
        if (keptAdvIds.has(id)) continue;
        const used = round2(Number(entry.data.usedAmount) || 0);
        if (used > 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Opening client advance ${id} already has ${used} EGP applied and cannot be removed.`
          );
        }
        writeOps.push({ type: "delete", ref: entry.ref });
      }

      // Update clients/{id}.openingBalance
      const touchedClientIds = new Set([...prevClientIds, ...Object.keys(byClient)]);
      for (const cid of touchedClientIds) {
        const entry = byClient[cid];
        const netBal = entry ? round2(entry.arTotal - entry.advTotal) : 0;
        writeOps.push({
          type: "set",
          ref: db.collection("clients").doc(cid),
          data: { openingBalance: netBal, openingBalanceCutoverDate: cutoverDate },
          options: { merge: true },
        });
      }

      Object.values(byClient)
        .sort((a, b) => a.clientId.localeCompare(b.clientId))
        .forEach((entry) => {
          if (entry.arTotal > 0.009) {
            jeLines.push({
              accountCode: CLIENTS_AR_CODE,
              accountNameAr: "العملاء",
              accountNameEn: "Trade Debtors / Customers",
              subledgerId: entry.clientId,
              subledgerName: entry.clientName,
              subledgerType: "client",
              debit: entry.arTotal,
              credit: 0,
              memoAr: `رصيد افتتاحي فواتير مفتوحة — ${entry.clientName}`,
              memoEn: `Opening unpaid invoices — ${entry.clientName}`,
            });
          }
          if (entry.advTotal > 0.009) {
            jeLines.push({
              accountCode: CLIENT_ADVANCES_CODE,
              accountNameAr: "دفعات مقدمة من العملاء",
              accountNameEn: "Customer Advances (Unearned Revenue)",
              subledgerId: entry.clientId,
              subledgerName: entry.clientName,
              subledgerType: "client",
              debit: 0,
              credit: entry.advTotal,
              memoAr: `رصيد افتتاحي دفعات مقدمة — ${entry.clientName}`,
              memoEn: `Opening customer advance — ${entry.clientName}`,
            });
          }
        });
    }

    // ═══ SUPPLIERS ═══
    if (tabId === "suppliers") {
      const [existingBillsSnap, settlementsSnap] = await Promise.all([
        db.collection("goods_receipts").where("originModule", "==", "opening_balances").get(),
        db.collection("dues_settlements").get(),
      ]);

      const settlementsById = {};
      settlementsSnap.docs.forEach((d) => {
        settlementsById[d.id] = d.data() || {};
      });

      const existingBillsMap = {};
      const prevSupplierIds = new Set();
      existingBillsSnap.docs.forEach((d) => {
        existingBillsMap[d.id] = { id: d.id, ref: d.ref, data: d.data() || {} };
        if (d.data()?.supplierId) prevSupplierIds.add(String(d.data().supplierId));
      });

      const keptBillIds = new Set();
      const bySupplier = {};

      for (const r of activeRecords) {
        const supplierId = String(r.supplierId || "").trim();
        if (!supplierId) continue;
        const supplierName = String(r.supplierName || supplierId).trim();
        if (!bySupplier[supplierId]) {
          bySupplier[supplierId] = { supplierId, supplierName, rawAp: 0, serviceAp: 0, advTotal: 0 };
        }

        if (r.recordKind === "supplier_advance") {
          const amount = round2(Math.max(0, Number(r.amount) || 0));
          if (amount <= 0) continue;
          completedItems += 1;
          bySupplier[supplierId].advTotal = round2(bySupplier[supplierId].advTotal + amount);
        } else {
          const orig = round2(Math.max(0, Number(r.originalTotal) || 0));
          const prePaid = round2(Math.max(0, Number(r.preCutoverPaid) || 0));
          const openTotal = orig > 0 ? round2(Math.max(0, orig - prePaid)) : round2(Math.max(0, Number(r.remainingAmount) || 0));
          if (openTotal <= 0) continue;
          completedItems += 1;
          const billId = `OB-BILL-${r.id}`;
          keptBillIds.add(billId);
          const stl = settlementsById[`${billId}-T1`];
          const paidOnBill = round2(Number(stl?.paidAmount) || 0);
          if (paidOnBill > openTotal + 0.01) {
            throw new HttpsError(
              "failed-precondition",
              `Cannot lower opening supplier bill ${r.billNumber || billId} (${openTotal}) below already-settled amount (${paidOnBill}).`
            );
          }

          const glCode =
            String(r.payableGlCode || "").trim() === SUPPLIERS_SERVICE_AP_CODE
              ? SUPPLIERS_SERVICE_AP_CODE
              : SUPPLIERS_RAW_AP_CODE;
          if (glCode === SUPPLIERS_SERVICE_AP_CODE) {
            bySupplier[supplierId].serviceAp = round2(bySupplier[supplierId].serviceAp + openTotal);
          } else {
            bySupplier[supplierId].rawAp = round2(bySupplier[supplierId].rawAp + openTotal);
          }

          const billDate = cleanDate(r.billDate, cutoverDate);
          const dueDate = cleanDate(r.dueDate, billDate);
          writeOps.push({
            type: "set",
            ref: db.collection("goods_receipts").doc(billId),
            data: {
              id: billId,
              isOpeningBalance: true,
              originModule: "opening_balances",
              docType: "opening_balance_bill",
              status: "approved",
              supplierId,
              supplierName,
              payableGlCode: glCode,
              receiptDate: billDate,
              explicitDueDate: dueDate,
              dueDate,
              taxInvoiceNumber: String(r.billNumber || "").trim(),
              taxInvoiceDate: billDate,
              isTaxOfficial: Boolean(r.isTaxOfficial),
              paymentTermsSnapshot: {
                tranchesCount: 1,
                tranches: [{ percent: 100, days: 0, baseDate: "delivery_date" }],
              },
              financials: {
                subtotal: openTotal,
                totalVat: 0,
                totalWht: 0,
                netPayable: openTotal,
                grandTotal: openTotal,
              },
              lines: [],
              notes: String(r.notes || "").trim(),
              updatedAt: nowIso,
              updatedBy: actor.effectiveUserName,
              createdAt: existingBillsMap[billId]?.data?.createdAt || nowIso,
            },
            options: { merge: true },
          });
        }
      }

      for (const [id, entry] of Object.entries(existingBillsMap)) {
        if (keptBillIds.has(id)) continue;
        const paidOnBill = round2(Number(settlementsById[`${id}-T1`]?.paidAmount) || 0);
        if (paidOnBill > 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Opening supplier bill ${entry.data.taxInvoiceNumber || id} already has ${paidOnBill} EGP settled and cannot be removed.`
          );
        }
        writeOps.push({ type: "delete", ref: entry.ref });
      }

      const touchedSupIds = new Set([...prevSupplierIds, ...Object.keys(bySupplier)]);
      for (const sid of touchedSupIds) {
        const entry = bySupplier[sid];
        const netBal = entry ? round2(entry.rawAp + entry.serviceAp - entry.advTotal) : 0;
        writeOps.push({
          type: "set",
          ref: db.collection("suppliers").doc(sid),
          data: { openingBalance: netBal, openingBalanceCutoverDate: cutoverDate },
          options: { merge: true },
        });
      }

      Object.values(bySupplier)
        .sort((a, b) => a.supplierId.localeCompare(b.supplierId))
        .forEach((entry) => {
          if (entry.rawAp > 0.009) {
            jeLines.push({
              accountCode: SUPPLIERS_RAW_AP_CODE,
              accountNameAr: "موردين خامات",
              accountNameEn: "Raw Material Suppliers",
              subledgerId: entry.supplierId,
              subledgerName: entry.supplierName,
              subledgerType: "supplier",
              debit: 0,
              credit: entry.rawAp,
              memoAr: `رصيد افتتاحي مورد خامات — ${entry.supplierName}`,
              memoEn: `Opening raw supplier bills — ${entry.supplierName}`,
            });
          }
          if (entry.serviceAp > 0.009) {
            jeLines.push({
              accountCode: SUPPLIERS_SERVICE_AP_CODE,
              accountNameAr: "موردين خدمات",
              accountNameEn: "Service Suppliers",
              subledgerId: entry.supplierId,
              subledgerName: entry.supplierName,
              subledgerType: "supplier",
              debit: 0,
              credit: entry.serviceAp,
              memoAr: `رصيد افتتاحي مورد خدمات — ${entry.supplierName}`,
              memoEn: `Opening service supplier bills — ${entry.supplierName}`,
            });
          }
          if (entry.advTotal > 0.009) {
            jeLines.push({
              accountCode: SUPPLIER_ADVANCES_CODE,
              accountNameAr: "دفعات مقدمة للموردين",
              accountNameEn: "Supplier Advances (Prepayments)",
              subledgerId: entry.supplierId,
              subledgerName: entry.supplierName,
              subledgerType: "supplier",
              debit: entry.advTotal,
              credit: 0,
              memoAr: `رصيد افتتاحي دفعات مقدمة — ${entry.supplierName}`,
              memoEn: `Opening supplier advance — ${entry.supplierName}`,
            });
          }
        });
    }

    // ═══ STAFF CUSTODIES & LOANS ═══
    if (tabId === "staff_custodies") {
      const existingSnap = await db
        .collection("custodies_and_advances")
        .where("originModule", "==", "opening_balances")
        .get();

      const existingMap = {};
      const affectedWorkerIds = new Set();
      existingSnap.docs.forEach((d) => {
        existingMap[d.id] = { id: d.id, ref: d.ref, data: d.data() || {} };
        if (d.data()?.workerId) affectedWorkerIds.add(String(d.data().workerId));
      });

      const keptIds = new Set();
      const byWorker = {};

      for (const r of activeRecords) {
        const workerId = String(r.workerId || "").trim();
        const amount = round2(Math.max(0, Number(r.amount) || 0));
        if (!workerId || amount <= 0) continue;
        completedItems += 1;
        const workerName = String(r.workerName || workerId).trim();
        const isLoan = r.recordKind === "staff_loan";
        const docId = `OB-${isLoan ? "LOAN" : "CUST"}-${r.id}`;
        keptIds.add(docId);
        affectedWorkerIds.add(workerId);

        const existing = existingMap[docId]?.data || null;
        const settledAmount = round2(Math.max(0, Number(existing?.settledAmount) || 0));
        if (settledAmount > amount + 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Cannot lower opening ${isLoan ? "loan" : "custody"} ${docId} (${amount}) below already-settled amount (${settledAmount}).`
          );
        }

        const remainingAmount = round2(Math.max(0, amount - settledAmount));
        const itemData = {
          id: docId,
          type: isLoan ? "salary_advance" : "custody_issue",
          workerId,
          workerName,
          originalAmount: amount,
          settledAmount,
          remainingAmount,
          status: remainingAmount <= 0.01 ? "settled" : settledAmount > 0.01 ? "partially_settled" : "active",
          sourceSafeId: "OPENING_BALANCE",
          issuedAt: cleanDate(r.issuedDate, cutoverDate),
          referenceNumber: String(r.referenceNo || docId).trim(),
          notes: String(r.notes || "").trim(),
          isOpeningBalance: true,
          originModule: "opening_balances",
          attachments: existing?.attachments || [],
          settlements: existing?.settlements || [],
          ...(isLoan ? { settlementMethod: existing?.settlementMethod || null, payrollMonth: existing?.payrollMonth || null, installments: existing?.installments || [] } : {}),
        };

        writeOps.push({
          type: "set",
          ref: db.collection("custodies_and_advances").doc(docId),
          data: itemData,
          options: { merge: true },
        });

        if (!byWorker[workerId]) {
          byWorker[workerId] = { workerId, workerName, custTotal: 0, loanTotal: 0, custMap: {}, loanMap: {} };
        }
        if (isLoan) {
          byWorker[workerId].loanTotal = round2(byWorker[workerId].loanTotal + amount);
          byWorker[workerId].loanMap[docId] = itemData;
        } else {
          byWorker[workerId].custTotal = round2(byWorker[workerId].custTotal + amount);
          byWorker[workerId].custMap[docId] = itemData;
        }
      }

      for (const [id, entry] of Object.entries(existingMap)) {
        if (keptIds.has(id)) continue;
        const settled = round2(Number(entry.data.settledAmount) || 0);
        if (settled > 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `Opening staff record ${id} already has ${settled} EGP settled and cannot be removed.`
          );
        }
        writeOps.push({ type: "delete", ref: entry.ref });
      }

      // Sync custody_ledger/CUST-{workerId} preserving all non-opening live records
      const ledgerSnaps = await Promise.all(
        Array.from(affectedWorkerIds).map((wid) =>
          db.collection("custody_ledger").doc(`CUST-${wid}`).get()
        )
      );
      ledgerSnaps.forEach((snap, idx) => {
        const wid = Array.from(affectedWorkerIds)[idx];
        const prev = snap.exists ? snap.data() || {} : {};
        const nextActiveCustodies = { ...(prev.activeCustodies || {}) };
        const nextActiveAdvances = { ...(prev.activeAdvances || {}) };

        Object.keys(nextActiveCustodies).forEach((k) => {
          if (nextActiveCustodies[k]?.originModule === "opening_balances") delete nextActiveCustodies[k];
        });
        Object.keys(nextActiveAdvances).forEach((k) => {
          if (nextActiveAdvances[k]?.originModule === "opening_balances") delete nextActiveAdvances[k];
        });

        const wEntry = byWorker[wid];
        if (wEntry) {
          Object.assign(nextActiveCustodies, wEntry.custMap);
          Object.assign(nextActiveAdvances, wEntry.loanMap);
        }

        const currentCustodyBalance = round2(
          Object.values(nextActiveCustodies).reduce((s, c) => s + (Number(c?.remainingAmount) || 0), 0)
        );
        const currentAdvanceBalance = round2(
          Object.values(nextActiveAdvances).reduce((s, a) => s + (Number(a?.remainingAmount) || 0), 0)
        );

        writeOps.push({
          type: "set",
          ref: db.collection("custody_ledger").doc(`CUST-${wid}`),
          data: {
            workerId: wid,
            workerName: wEntry?.workerName || prev.workerName || wid,
            activeCustodies: nextActiveCustodies,
            activeAdvances: nextActiveAdvances,
            currentCustodyBalance,
            currentAdvanceBalance,
            updatedAt: nowIso,
          },
          options: { merge: true },
        });
      });

      Object.values(byWorker)
        .sort((a, b) => a.workerId.localeCompare(b.workerId))
        .forEach((entry) => {
          if (entry.custTotal > 0.009) {
            jeLines.push({
              accountCode: STAFF_CUSTODIES_CODE,
              accountNameAr: "العهد",
              accountNameEn: "Employee Custodies and Advances",
              subledgerId: entry.workerId,
              subledgerName: entry.workerName,
              subledgerType: "worker",
              debit: entry.custTotal,
              credit: 0,
              memoAr: `رصيد افتتاحي عهدة موظف — ${entry.workerName}`,
              memoEn: `Opening employee custody — ${entry.workerName}`,
            });
          }
          if (entry.loanTotal > 0.009) {
            jeLines.push({
              accountCode: STAFF_LOANS_CODE,
              accountNameAr: "السلف",
              accountNameEn: "Staff Loans",
              subledgerId: entry.workerId,
              subledgerName: entry.workerName,
              subledgerType: "worker",
              debit: entry.loanTotal,
              credit: 0,
              memoAr: `رصيد افتتاحي سلفة موظف — ${entry.workerName}`,
              memoEn: `Opening staff loan — ${entry.workerName}`,
            });
          }
        });
    }

    // Balance against Suspense 20105 & write Journal Entry + Session metadata
    const balanced = appendSuspenseLine(jeLines, tabId);
    if (balanced.lines.length > 0) {
      writeOps.push({
        type: "set",
        ref: db.collection("journal_entries").doc(jeId),
        data: {
          id: jeId,
          entryNumber: jeId,
          originType: "opening_balance",
          sourceDocType: `opening_balances_${tabId}`,
          sourceDocId: `OB-${tabId.toUpperCase()}`,
          docLabelAr: `قيد الأرصدة الافتتاحية (${tabId})`,
          docLabelEn: `Opening Balances JE (${tabId})`,
          entryDate: cutoverDate,
          descriptionAr: `قيد ترحيل الأرصدة الافتتاحية لتبويب (${tabId}) — إصدار v${nextVersion}`,
          descriptionEn: `Opening Balances posted for ${tabId} (v${nextVersion})`,
          referenceNumber: `OB-${tabId.toUpperCase()}`,
          status: "posted",
          isTaxOfficial: true,
          lines: balanced.lines,
          totalDebit: balanced.totalDebit,
          totalCredit: balanced.totalCredit,
          postedVersion: nextVersion,
          updatedBy: actor.effectiveUserName,
          updatedAt: nowIso,
          createdAt: prevSession.approvedAt || nowIso,
        },
        options: { merge: false },
      });
    }

    const prevHistory = Array.isArray(prevSession.revisionHistory) ? prevSession.revisionHistory : [];
    writeOps.push({
      type: "set",
      ref: sessionRef,
      data: {
        tabId,
        status: "posted_locked",
        totalItems: activeRecords.length,
        completedItems,
        totalDebitEgp: balanced.rawDebitEgp,
        totalCreditEgp: balanced.rawCreditEgp,
        netSuspenseDeltaEgp: balanced.suspenseDelta,
        approvedBy: actor.effectiveUserId,
        approvedByName: actor.effectiveUserName,
        approvedAt: nowIso,
        postedJeId: jeId,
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
            totalDebitEgp: balanced.rawDebitEgp,
            totalCreditEgp: balanced.rawCreditEgp,
            jeId,
            at: nowIso,
          },
        ],
      },
      options: { merge: true },
    });

    await commitChunkedOps(db, writeOps, 350);

    await db.collection("audit_logs").add({
      actorId: actor.effectiveUserId,
      actorName: actor.effectiveUserName,
      action: "opening_balances_post",
      module: "opening_balances",
      tab: `ob_${tabId}`,
      collectionName: "journal_entries",
      docId: jeId,
      summary: `Posted Opening Balances tab (${tabId}) v${nextVersion} — DR ${balanced.rawDebitEgp} / CR ${balanced.rawCreditEgp} EGP`,
      createdAt: nowIso,
    });

    return {
      success: true,
      tabId,
      status: "posted_locked",
      jeId,
      postedVersion: nextVersion,
      totalDebitEgp: balanced.rawDebitEgp,
      totalCreditEgp: balanced.rawCreditEgp,
      suspenseDelta: balanced.suspenseDelta,
    };
  }
);
