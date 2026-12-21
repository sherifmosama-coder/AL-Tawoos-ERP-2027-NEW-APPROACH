/**
 * Server-Side Client Many-to-Many Settlement Engine (`me-central1`)
 * - Allocates 1 or more Cleared Bank Receipts (`bank_transactions` status === 'done'),
 *   Posted Cash Collections (`cash_transactions`), Open Customer Advances (`client_advances`),
 *   and optional Contract Deductions (`client_contracts` deductions -> 3020108)
 *   across 1 or more Open `sales_invoices` inside a single atomic Firestore `runTransaction`.
 * - Tracks `allocatedAmount`, `unallocatedAmount`, and `settlementRefs` on source receipts.
 * - Rolls up payment totals & status onto parent `sales_orders`.
 * - Supports full atomic reversal (`financeReverseClientManyToManySettlement`).
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
  prepareSequentialCounterFromSnap,
} from "../shared/serverAuthAndAudit.js";
import { assertBalancedJournalEntryServer } from "./financeValidators.js";
import { buildServerReversalJournalEntry } from "./journalEngine.js";
import {
  r2,
  extractInvoiceGlTotals,
  computeInvoicePaymentRollup,
  computeOrderPaymentRollup,
} from "../sales/salesAccountingHelpers.js";
import { ensureCustomerAdvancesCoaExists } from "../sales/salesAccountingEngine.js";

function normalizeSourceList(raw = []) {
  const map = new Map();
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    if (!item) return;
    const sourceType = String(item.sourceType || "").trim();
    const sourceId = String(item.sourceId || "").trim();
    const amount = r2(Number(item.amount) || 0);
    if (!["bank_tx", "cash_tx", "advance"].includes(sourceType) || !sourceId || amount <= 0) return;
    const key = `${sourceType}::${sourceId}`;
    const prev = map.get(key);
    map.set(key, {
      sourceType,
      sourceId,
      amount: r2((prev?.amount || 0) + amount),
      label: String(item.label || prev?.label || sourceId).trim(),
    });
  });
  return Array.from(map.values());
}

function normalizeDeductionList(raw = []) {
  const map = new Map();
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    if (!item) return;
    const deductionId = String(item.deductionId || item.id || "").trim();
    const amount = r2(Number(item.amount) || 0);
    if (!deductionId || amount <= 0) return;
    const prev = map.get(deductionId);
    map.set(deductionId, {
      deductionId,
      voucherCode: String(item.voucherCode || prev?.voucherCode || deductionId).trim(),
      amount: r2((prev?.amount || 0) + amount),
      baseDoc: item.baseDoc || prev?.baseDoc || null,
    });
  });
  return Array.from(map.values());
}

function normalizeTargetList(raw = []) {
  const map = new Map();
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    if (!item) return;
    const docId = String(item.docId || item.id || "").trim();
    const amount = r2(Number(item.amount) || 0);
    if (!docId || amount <= 0) return;
    const prev = map.get(docId);
    map.set(docId, {
      docId,
      amount: r2((prev?.amount || 0) + amount),
    });
  });
  return Array.from(map.values());
}

function patchOrderInvoicingSlices(ord, orderDocs, nowIso) {
  const curInv = ord.invoicing || {};
  const patchSlice = (sl) => {
    const m = orderDocs.find((d) => d.id === sl.docId);
    return m
      ? {
          ...sl,
          paidAmount: Number(m.paidAmount || 0),
          remainingAmount: Number(m.remainingAmount ?? 0),
          paymentStatus: m.paymentStatus || "unpaid",
        }
      : sl;
  };
  const nextInvoicing = {
    ...curInv,
    slices: (Array.isArray(curInv.slices) ? curInv.slices : []).map(patchSlice),
    lastUpdatedAt: nowIso,
  };
  ["tawoos", "pl", "deliveryNote"].forEach((k) => {
    if (curInv[k]?.docId) nextInvoicing[k] = patchSlice(curInv[k]);
  });
  return nextInvoicing;
}

export const financeApplyClientManyToManySettlement = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);

    const clientId = String(data.clientId || "").trim();
    const clientName = String(data.clientName || "").trim();
    const settlementDate = String(data.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const notes = String(data.notes || "").trim();

    const sources = normalizeSourceList(data.sources);
    const deductions = normalizeDeductionList(data.deductions);
    const targets = normalizeTargetList(data.targets);

    if (!clientId) {
      throw new HttpsError("invalid-argument", "Client ID is required.");
    }
    if (targets.length === 0) {
      throw new HttpsError("invalid-argument", "At least one target sales invoice must be selected.");
    }
    if (sources.length === 0 && deductions.length === 0) {
      throw new HttpsError("invalid-argument", "At least one receipt, advance, or contract deduction source is required.");
    }

    const totalSources = r2(sources.reduce((s, x) => s + x.amount, 0));
    const totalDeductions = r2(deductions.reduce((s, x) => s + x.amount, 0));
    const totalAvailable = r2(totalSources + totalDeductions);
    const totalTargets = r2(targets.reduce((s, x) => s + x.amount, 0));

    if (Math.abs(totalAvailable - totalTargets) > 0.05) {
      throw new HttpsError(
        "invalid-argument",
        `Total allocated to invoices (${totalTargets.toFixed(2)} EGP) must match selected sources + deductions (${totalAvailable.toFixed(2)} EGP).`
      );
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();
    const dateCompact = settlementDate.replace(/-/g, "");

    // Prefetch target invoice docs to discover affected sales_orders & all sibling invoices before tx
    const targetInvPreSnaps = await Promise.all(
      targets.map((t) => db.collection("sales_invoices").doc(t.docId).get())
    );
    const orderIdSet = new Set();
    targetInvPreSnaps.forEach((s) => {
      if (s.exists && s.data()?.orderId) {
        orderIdSet.add(String(s.data().orderId));
      }
    });
    const orderIds = Array.from(orderIdSet);
    const siblingQueries = await Promise.all(
      orderIds.map((oid) => db.collection("sales_invoices").where("orderId", "==", oid).get())
    );
    const allInvoiceIdSet = new Set(targets.map((t) => t.docId));
    const siblingIdsByOrderId = {};
    orderIds.forEach((oid, idx) => {
      const docs = siblingQueries[idx]?.docs || [];
      siblingIdsByOrderId[oid] = docs.map((d) => d.id);
      docs.forEach((d) => allInvoiceIdSet.add(d.id));
    });
    const allInvoiceIds = Array.from(allInvoiceIdSet);

    const hasAdvanceSource = sources.some((s) => s.sourceType === "advance");
    let advCode = "2020205";
    let advNameAr = "دفعات مقدمة من العملاء";
    if (hasAdvanceSource) {
      const advCoa = await ensureCustomerAdvancesCoaExists(db);
      advCode = advCoa.code || advCode;
      advNameAr = advCoa.nameAr || advNameAr;
    }

    const bankSourceIds = sources.filter((s) => s.sourceType === "bank_tx").map((s) => s.sourceId);
    const cashSourceIds = sources.filter((s) => s.sourceType === "cash_tx").map((s) => s.sourceId);
    const advSourceIds = sources.filter((s) => s.sourceType === "advance").map((s) => s.sourceId);
    const dedIds = deductions.map((d) => d.deductionId);

    const result = await db.runTransaction(async (tx) => {
      // ─── READ PHASE (ALL tx.get BEFORE WRITES) ───
      const counterRef = db.collection("system_counters").doc(`client_stl_${dateCompact}`);
      const coaClientsRef = db.collection("chart_of_accounts").doc("1020301");
      const coaContractExpRef = db.collection("chart_of_accounts").doc("3020108");

      const [
        counterSnap,
        coaClientsSnap,
        coaContractExpSnap,
        bankSnaps,
        cashSnaps,
        advSnaps,
        dedSnaps,
        invSnaps,
        ordSnaps,
      ] = await Promise.all([
        tx.get(counterRef),
        tx.get(coaClientsRef),
        tx.get(coaContractExpRef),
        Promise.all(bankSourceIds.map((id) => tx.get(db.collection("bank_transactions").doc(id)))),
        Promise.all(cashSourceIds.map((id) => tx.get(db.collection("cash_transactions").doc(id)))),
        Promise.all(advSourceIds.map((id) => tx.get(db.collection("client_advances").doc(id)))),
        Promise.all(dedIds.map((id) => tx.get(db.collection("client_contracts").doc(id)))),
        Promise.all(allInvoiceIds.map((id) => tx.get(db.collection("sales_invoices").doc(id)))),
        Promise.all(orderIds.map((oid) => tx.get(db.collection("sales_orders").doc(oid)))),
      ]);

      const { nextSeq, applyCounterWrite } = prepareSequentialCounterFromSnap(counterSnap, counterRef, nowIso);
      const stlId = `STL-${dateCompact}-${String(nextSeq).padStart(3, "0")}`;
      const stlRef = db.collection("client_settlements").doc(stlId);

      const bankMap = new Map(bankSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const cashMap = new Map(cashSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const advMap = new Map(advSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const dedMap = new Map(dedSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const invMap = new Map(invSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, docId: s.id, ref: s.ref, ...s.data() }]));
      const ordMap = new Map(ordSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));

      // Validate sources
      const enrichedSources = [];
      let cashBankTotal = 0;
      let advanceTotal = 0;
      let directAdvanceReclassTotal = 0;

      for (const src of sources) {
        if (src.sourceType === "bank_tx") {
          const txDoc = bankMap.get(src.sourceId);
          if (!txDoc || txDoc.isDeleted) {
            throw new HttpsError("not-found", `Bank transaction ${src.sourceId} was not found.`);
          }
          if (txDoc.status !== "done") {
            throw new HttpsError(
              "failed-precondition",
              `Bank receipt ${src.sourceId} has status '${txDoc.status}'. Only cleared ('Done') receipts can settle invoices.`
            );
          }
          const grossAmt = r2(Number(txDoc.debit) || 0);
          if (grossAmt <= 0) {
            throw new HttpsError("failed-precondition", `Bank transaction ${src.sourceId} is not a receipt (Debit <= 0).`);
          }
          if (txDoc.partnerId && String(txDoc.partnerId) !== clientId) {
            throw new HttpsError("failed-precondition", `Bank receipt ${src.sourceId} belongs to a different partner.`);
          }
          const alreadyAlloc = r2(Number(txDoc.allocatedAmount) || 0);
          const avail = r2(
            txDoc.unallocatedAmount !== undefined ? Number(txDoc.unallocatedAmount) : Math.max(0, grossAmt - alreadyAlloc)
          );
          if (src.amount > avail + 0.05) {
            throw new HttpsError(
              "failed-precondition",
              `Requested ${src.amount} EGP from bank receipt ${src.sourceId} exceeds unallocated balance (${avail} EGP).`
            );
          }
          cashBankTotal = r2(cashBankTotal + src.amount);
          if (String(txDoc.counterAccountCode || "").trim() === advCode) {
            directAdvanceReclassTotal = r2(directAdvanceReclassTotal + src.amount);
          }
          enrichedSources.push({
            ...src,
            grossAmt,
            prevAllocated: alreadyAlloc,
            label: `${txDoc.bankAccountNameAr || txDoc.bankAccountId || "Bank"} (${txDoc.refNumber || txDoc.chequeSerial || src.sourceId})`,
          });
        } else if (src.sourceType === "cash_tx") {
          const v = cashMap.get(src.sourceId);
          if (!v) {
            throw new HttpsError("not-found", `Cash voucher ${src.sourceId} was not found.`);
          }
          if (v.status !== "posted") {
            throw new HttpsError(
              "failed-precondition",
              `Cash voucher ${src.sourceId} must be posted before allocating (current: ${v.status}).`
            );
          }
          const vMainAcc = String(v.mainAccount || "").trim();
          const isValidClientCashInflow =
            v.direction === "in" &&
            (v.type === "collection" ||
              Boolean(v.clientAllocation?.clientId) ||
              vMainAcc === "1020301" ||
              vMainAcc === "2020205" ||
              vMainAcc.startsWith("10203"));
          if (!isValidClientCashInflow) {
            throw new HttpsError("failed-precondition", `Cash voucher ${src.sourceId} is not a valid client cash receipt.`);
          }
          const vClientId = String(v.clientAllocation?.clientId || v.subAccountId || "");
          if (vClientId && vClientId !== clientId) {
            throw new HttpsError("failed-precondition", `Cash voucher ${src.sourceId} belongs to another client.`);
          }
          const grossAmt = r2(Number(v.amountInEGP ?? v.amount) || 0);
          const alreadyAlloc = r2(Number(v.allocatedAmount) || 0);
          const avail = r2(
            v.unallocatedAmount !== undefined ? Number(v.unallocatedAmount) : Math.max(0, grossAmt - alreadyAlloc)
          );
          if (src.amount > avail + 0.05) {
            throw new HttpsError(
              "failed-precondition",
              `Requested ${src.amount} EGP from cash voucher ${src.sourceId} exceeds unallocated balance (${avail} EGP).`
            );
          }
          cashBankTotal = r2(cashBankTotal + src.amount);
          if (vMainAcc === advCode) {
            directAdvanceReclassTotal = r2(directAdvanceReclassTotal + src.amount);
          }
          enrichedSources.push({
            ...src,
            grossAmt,
            prevAllocated: alreadyAlloc,
            label: `${v.safeNameAr || v.safeId || "Cash"} (${src.sourceId})`,
          });
        } else if (src.sourceType === "advance") {
          const adv = advMap.get(src.sourceId);
          if (!adv) {
            throw new HttpsError("not-found", `Customer advance ${src.sourceId} was not found.`);
          }
          if (adv.status === "reversed" || adv.status === "closed") {
            throw new HttpsError("failed-precondition", `Customer advance ${src.sourceId} is ${adv.status}.`);
          }
          if (adv.clientId && String(adv.clientId) !== clientId) {
            throw new HttpsError("failed-precondition", `Customer advance ${src.sourceId} belongs to another client.`);
          }
          const avail = r2(Number(adv.remainingAmount) || 0);
          if (src.amount > avail + 0.05) {
            throw new HttpsError(
              "failed-precondition",
              `Requested ${src.amount} EGP from advance ${src.sourceId} exceeds remaining (${avail} EGP).`
            );
          }
          advanceTotal = r2(advanceTotal + src.amount);
          enrichedSources.push({
            ...src,
            label: `Customer Advance (${src.sourceId})`,
          });
        }
      }

      // Validate contract deductions
      let deductTotal = 0;
      const enrichedDeductions = [];
      for (const ded of deductions) {
        const existingDed = dedMap.get(ded.deductionId);
        const rawBase = existingDed || (ded.baseDoc ? { ...ded.baseDoc, id: ded.deductionId } : null);
        if (!rawBase) {
          throw new HttpsError("not-found", `Contract deduction ${ded.deductionId} not found.`);
        }
        if (rawBase.clientId && String(rawBase.clientId) !== clientId) {
          throw new HttpsError("failed-precondition", `Deduction ${ded.deductionId} belongs to another client.`);
        }
        const expectedAmt = r2(Number(rawBase.expectedAmount) || 0);
        const alreadySettled = r2(
          (Array.isArray(rawBase.settlements) ? rawBase.settlements : [])
            .filter((s) => !s?.reversed)
            .reduce((sum, s) => sum + (Number(s?.appliedAmount) || 0), 0)
        );
        const remaining = r2(Math.max(0, expectedAmt - alreadySettled));
        if (expectedAmt > 0 && ded.amount > remaining + 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Deduction ${rawBase.voucherCode || ded.deductionId} remaining balance (${remaining} EGP) is less than ${ded.amount} EGP.`
          );
        }
        deductTotal = r2(deductTotal + ded.amount);
        enrichedDeductions.push({
          ...ded,
          voucherCode: rawBase.voucherCode || ded.voucherCode || ded.deductionId,
          rawBase,
          isPersisted: Boolean(existingDed),
        });
      }

      // Validate target invoices
      const targetDetails = [];
      for (const t of targets) {
        const inv = invMap.get(t.docId);
        if (!inv) {
          throw new HttpsError("not-found", `Sales invoice ${t.docId} not found.`);
        }
        if (inv.clientId && String(inv.clientId) !== clientId) {
          throw new HttpsError("failed-precondition", `Invoice #${inv.serialNo} does not belong to this client.`);
        }
        const totals = extractInvoiceGlTotals(inv);
        const rollup = computeInvoicePaymentRollup(totals.grandTotal, inv.paymentAllocations || []);
        if (t.amount > rollup.remainingAmount + 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Allocation (${t.amount} EGP) exceeds remaining (${rollup.remainingAmount} EGP) on #${inv.serialNo || inv.id}.`
          );
        }
        targetDetails.push({ ...t, inv, totals });
      }

      // ─── WRITE PHASE (NO READS AFTER THIS POINT) ───
      applyCounterWrite();

      const targetSerialSummary = targetDetails
        .map((t) => `${t.inv.serialNo || t.docId} (${t.amount.toFixed(2)})`)
        .join(", ");
      const sourceSummaryLabel = [
        ...enrichedSources.map((s) => s.label),
        ...enrichedDeductions.map((d) => `Deduction ${d.voucherCode}`),
      ].join(" + ");

      // 1. Update bank_transactions & cash_transactions & client_advances
      for (const src of enrichedSources) {
        const refEntry = {
          settlementId: stlId,
          date: settlementDate,
          amount: src.amount,
          invoiceSerials: targetSerialSummary,
          createdAt: nowIso,
        };
        if (src.sourceType === "bank_tx") {
          const txDoc = bankMap.get(src.sourceId);
          const nextAlloc = r2(src.prevAllocated + src.amount);
          const nextUnalloc = r2(Math.max(0, src.grossAmt - nextAlloc));
          const nextRefs = [...(Array.isArray(txDoc.settlementRefs) ? txDoc.settlementRefs : []), refEntry];
          tx.update(txDoc.ref, {
            allocatedAmount: nextAlloc,
            unallocatedAmount: nextUnalloc,
            settlementRefs: nextRefs,
            updatedAt: nowIso,
          });
        } else if (src.sourceType === "cash_tx") {
          const v = cashMap.get(src.sourceId);
          const nextAlloc = r2(src.prevAllocated + src.amount);
          const nextUnalloc = r2(Math.max(0, src.grossAmt - nextAlloc));
          const nextRefs = [...(Array.isArray(v.settlementRefs) ? v.settlementRefs : []), refEntry];
          tx.update(v.ref, {
            allocatedAmount: nextAlloc,
            unallocatedAmount: nextUnalloc,
            settlementRefs: nextRefs,
            updatedAt: nowIso,
          });
        } else if (src.sourceType === "advance") {
          const adv = advMap.get(src.sourceId);
          const nextApplied = r2((Number(adv.appliedAmount) || 0) + src.amount);
          const nextRemaining = r2(Math.max(0, (Number(adv.remainingAmount) || 0) - src.amount));
          const nextStatus = nextRemaining <= 0.01 ? "applied" : "partial";
          const nextStls = [
            ...(Array.isArray(adv.settlements) ? adv.settlements : []),
            {
              id: stlId,
              settlementId: stlId,
              date: settlementDate,
              amount: src.amount,
              allocations: targetDetails.map((t) => ({
                docId: t.docId,
                serialNo: t.inv.serialNo || "",
                amount: t.amount,
              })),
              reversed: false,
              createdAt: nowIso,
              createdByName: actor.effectiveUserName,
            },
          ];
          tx.update(adv.ref, {
            appliedAmount: nextApplied,
            remainingAmount: nextRemaining,
            status: nextStatus,
            settlements: nextStls,
            updatedAt: nowIso,
          });
        }
      }

      // 2. Update contract deductions in `client_contracts`
      for (const ded of enrichedDeductions) {
        const dedRef = db.collection("client_contracts").doc(ded.deductionId);
        const prevList = Array.isArray(ded.rawBase.settlements) ? ded.rawBase.settlements : [];
        const newEntry = {
          id: stlId,
          settlementId: stlId,
          date: settlementDate,
          collectionRef: sourceSummaryLabel,
          invoiceRefs: targetSerialSummary,
          appliedAmount: ded.amount,
          actualDeducted: ded.amount,
          variance: 0,
          notes,
          reversed: false,
          createdAt: nowIso,
          createdByName: actor.effectiveUserName,
        };
        const nextList = [...prevList, newEntry];
        const totalSettledOnDed = r2(
          nextList.filter((s) => !s?.reversed).reduce((s, e) => s + (Number(e?.appliedAmount) || 0), 0)
        );
        const expectedAmt = r2(Number(ded.rawBase.expectedAmount) || 0);
        const nextStatus =
          expectedAmt > 0 && expectedAmt - totalSettledOnDed <= 0.01 ? "settled" : "partially_settled";

        if (ded.isPersisted) {
          tx.update(dedRef, {
            settlements: nextList,
            settledAmount: totalSettledOnDed,
            remainingAmount: r2(Math.max(0, expectedAmt - totalSettledOnDed)),
            status: nextStatus,
            updatedAt: nowIso,
          });
        } else {
          const cleanBase = { ...(ded.rawBase || {}) };
          delete cleanBase.isPersisted;
          tx.set(
            dedRef,
            {
              ...cleanBase,
              id: ded.deductionId,
              recordType: "deduction",
              settlements: nextList,
              settledAmount: totalSettledOnDed,
              remainingAmount: r2(Math.max(0, expectedAmt - totalSettledOnDed)),
              status: nextStatus,
              createdAt: cleanBase.createdAt || nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      // 3. Update target `sales_invoices` and roll up to parent `sales_orders`
      const enrichedTargets = [];
      for (const t of targetDetails) {
        const { inv, totals } = t;
        const newAllocEntry = {
          id: `ALLOC-${stlId}-${inv.id}`,
          settlementId: stlId,
          voucherId: stlId,
          source: "client_many_to_many",
          date: settlementDate,
          amount: t.amount,
          sourcesBreakdown: sourceSummaryLabel,
          reversed: false,
          createdAt: nowIso,
          createdByName: actor.effectiveUserName,
        };
        const nextAllocList = [...(Array.isArray(inv.paymentAllocations) ? inv.paymentAllocations : []), newAllocEntry];
        const nextRollup = computeInvoicePaymentRollup(totals.grandTotal, nextAllocList);

        inv.paymentAllocations = nextAllocList;
        inv.paidAmount = nextRollup.paidAmount;
        inv.remainingAmount = nextRollup.remainingAmount;
        inv.paymentStatus = nextRollup.paymentStatus;

        tx.update(inv.ref, {
          paymentAllocations: nextAllocList,
          paidAmount: nextRollup.paidAmount,
          remainingAmount: nextRollup.remainingAmount,
          paymentStatus: nextRollup.paymentStatus,
          lastPaymentAt: nowIso,
          updatedAt: nowIso,
        });

        enrichedTargets.push({
          docId: inv.id,
          orderId: inv.orderId || "",
          orderNo: inv.orderNo || "",
          serialNo: inv.serialNo || "",
          docType: inv.docType || "",
          amount: t.amount,
          paymentStatusAfter: nextRollup.paymentStatus,
        });
      }

      for (const oid of orderIds) {
        const ord = ordMap.get(oid);
        if (!ord) continue;
        const orderDocs = (siblingIdsByOrderId[oid] || []).map((id) => invMap.get(id)).filter(Boolean);
        const ordRollup = computeOrderPaymentRollup(orderDocs);
        tx.update(ord.ref, {
          paymentStatus: ordRollup.paymentStatus,
          paidAmount: ordRollup.paidAmount,
          remainingAmount: ordRollup.remainingAmount,
          totalInvoicedAmount: ordRollup.totalInvoicedAmount,
          invoicing: patchOrderInvoicingSlices(ord, orderDocs, nowIso),
        });
      }

      // 4. Optional GL Journal Entry `JE-STL-{stlId}` when Advances (2020205 — incl. unlinked in-advance receipts) or Deductions (3020108) are used
      const totalAdvanceReclass = r2(advanceTotal + directAdvanceReclassTotal);
      const nonCashTotal = r2(totalAdvanceReclass + deductTotal);
      let jeId = null;
      if (nonCashTotal > 0.01) {
        jeId = `JE-${stlId}`;
        const clientsCode = coaClientsSnap.exists ? coaClientsSnap.id : "1020301";
        const clientsNameAr = coaClientsSnap.exists ? coaClientsSnap.data()?.nameAr || "العملاء" : "العملاء";
        const contractExpCode = "3020108";
        const contractExpNameAr = coaContractExpSnap.exists
          ? coaContractExpSnap.data()?.nameAr || "مصروف عقود وخصومات العملاء"
          : "مصروف عقود وخصومات العملاء";

        if (deductTotal > 0.01 && !coaContractExpSnap.exists) {
          tx.set(
            coaContractExpRef,
            {
              code: contractExpCode,
              nameAr: contractExpNameAr,
              nameEn: "Customer Contracts Expense",
              level: 4,
              type: "sub",
              parentCode: "30201",
              parentAccountId: "30201",
              statement: "income_statement",
              reportCategory: "operating_expenses",
              nature: "debit",
              isActive: true,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }

        const lines = [];
        if (totalAdvanceReclass > 0.01) {
          lines.push({
            accountCode: advCode,
            accountNameAr: advNameAr,
            nature: "debit",
            debit: totalAdvanceReclass,
            credit: 0,
            subledgerId: clientId,
            subledgerName: clientName || null,
            subledgerType: "client",
            notes: `تطبيق دفعات مقدمة في التسوية ${stlId}`,
          });
        }
        if (deductTotal > 0.01) {
          lines.push({
            accountCode: contractExpCode,
            accountNameAr: contractExpNameAr,
            nature: "debit",
            debit: deductTotal,
            credit: 0,
            subledgerId: clientId,
            subledgerName: clientName || null,
            subledgerType: "client",
            notes: `إثبات خصومات عقود العملاء بالتسوية ${stlId}`,
          });
        }
        lines.push({
          accountCode: clientsCode,
          accountNameAr: clientsNameAr,
          nature: "credit",
          debit: 0,
          credit: nonCashTotal,
          subledgerId: clientId,
          subledgerName: clientName || null,
          subledgerType: "client",
          notes: `تسوية مستحقات العميل (${stlId}): ${targetSerialSummary}`,
        });

        const anyTaxInvoice = enrichedTargets.some((t) => t.docType !== "DeliveryNote");
        const jePayload = {
          id: jeId,
          entryNumber: jeId,
          sourceDocType: "client_settlement",
          sourceDocId: stlId,
          settlementId: stlId,
          docLabelAr: "قيد تسوية مستحقات عملاء (دفعات / خصومات عقود)",
          docLabelEn: "Client Receivables Settlement Journal Entry",
          entryDate: settlementDate,
          descriptionAr: `تسوية مستحقات العميل ${clientName || clientId} (${stlId}) — فواتير: ${targetSerialSummary}`,
          descriptionEn: `Client settlement ${stlId} for ${clientName || clientId}`,
          referenceNumber: stlId,
          clientId,
          clientName,
          subLedgerId: clientId,
          subLedgerName: clientName,
          status: "posted",
          isTaxOfficial: anyTaxInvoice,
          lines,
          totalDebit: nonCashTotal,
          totalCredit: nonCashTotal,
          isBalanced: true,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: actor.effectiveUserName,
        };
        assertBalancedJournalEntryServer(jePayload);
        tx.set(db.collection("journal_entries").doc(jeId), jePayload);
      }

      // 5. Persist canonical `client_settlements/{stlId}` doc
      const settlementDoc = {
        id: stlId,
        clientId,
        clientName,
        settlementDate,
        notes,
        sources: enrichedSources.map(({ grossAmt, prevAllocated, ...rest }) => rest),
        deductions: enrichedDeductions.map(({ deductionId, voucherCode, amount }) => ({
          deductionId,
          voucherCode,
          amount,
        })),
        targets: enrichedTargets,
        cashBankTotal,
        advanceTotal,
        deductTotal,
        totalSettled: totalTargets,
        jeId: jeId || "",
        status: "active",
        createdBy: actor.effectiveUserId,
        createdByName: actor.effectiveUserName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(stlRef, settlementDoc);

      writeAuditLogInTx(tx, db, {
        action: "client_many_to_many_settled",
        module: "finance",
        collectionName: "client_settlements",
        docId: stlId,
        actor,
        summary: `Settled ${totalTargets.toFixed(2)} EGP across ${enrichedTargets.length} invoice(s) for ${clientName || clientId} (${stlId})`,
        before: null,
        after: settlementDoc,
      });

      return settlementDoc;
    });

    return { success: true, settlement: result };
  }
);

export const financeReverseClientManyToManySettlement = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const settlementId = String(data.settlementId || "").trim();
    const reason = String(data.reason || "").trim() || "عكس تسوية مستحقات العميل";

    if (!settlementId) {
      throw new HttpsError("invalid-argument", "Settlement ID is required.");
    }

    const db = getFirestore();
    const nowIso = new Date().toISOString();

    const preSnap = await db.collection("client_settlements").doc(settlementId).get();
    if (!preSnap.exists) {
      throw new HttpsError("not-found", `Settlement ${settlementId} not found.`);
    }
    const preDoc = preSnap.data() || {};
    if (preDoc.status !== "active") {
      throw new HttpsError("failed-precondition", `Settlement ${settlementId} is already ${preDoc.status}.`);
    }

    const sources = Array.isArray(preDoc.sources) ? preDoc.sources : [];
    const deductions = Array.isArray(preDoc.deductions) ? preDoc.deductions : [];
    const targets = Array.isArray(preDoc.targets) ? preDoc.targets : [];

    const orderIdSet = new Set(targets.map((t) => String(t.orderId || "").trim()).filter(Boolean));
    const targetInvPreSnaps = await Promise.all(
      targets.map((t) => db.collection("sales_invoices").doc(t.docId).get())
    );
    targetInvPreSnaps.forEach((s) => {
      if (s.exists && s.data()?.orderId) orderIdSet.add(String(s.data().orderId));
    });
    const orderIds = Array.from(orderIdSet);
    const siblingQueries = await Promise.all(
      orderIds.map((oid) => db.collection("sales_invoices").where("orderId", "==", oid).get())
    );
    const allInvoiceIdSet = new Set(targets.map((t) => t.docId));
    const siblingIdsByOrderId = {};
    orderIds.forEach((oid, idx) => {
      const docs = siblingQueries[idx]?.docs || [];
      siblingIdsByOrderId[oid] = docs.map((d) => d.id);
      docs.forEach((d) => allInvoiceIdSet.add(d.id));
    });
    const allInvoiceIds = Array.from(allInvoiceIdSet);

    const bankIds = sources.filter((s) => s.sourceType === "bank_tx").map((s) => s.sourceId);
    const cashIds = sources.filter((s) => s.sourceType === "cash_tx").map((s) => s.sourceId);
    const advIds = sources.filter((s) => s.sourceType === "advance").map((s) => s.sourceId);
    const dedIds = deductions.map((d) => d.deductionId).filter(Boolean);

    await db.runTransaction(async (tx) => {
      // ─── READ PHASE ───
      const stlRef = db.collection("client_settlements").doc(settlementId);
      const jeRef = preDoc.jeId ? db.collection("journal_entries").doc(preDoc.jeId) : null;

      const [stlSnap, jeSnap, bankSnaps, cashSnaps, advSnaps, dedSnaps, invSnaps, ordSnaps] = await Promise.all([
        tx.get(stlRef),
        jeRef ? tx.get(jeRef) : Promise.resolve(null),
        Promise.all(bankIds.map((id) => tx.get(db.collection("bank_transactions").doc(id)))),
        Promise.all(cashIds.map((id) => tx.get(db.collection("cash_transactions").doc(id)))),
        Promise.all(advIds.map((id) => tx.get(db.collection("client_advances").doc(id)))),
        Promise.all(dedIds.map((id) => tx.get(db.collection("client_contracts").doc(id)))),
        Promise.all(allInvoiceIds.map((id) => tx.get(db.collection("sales_invoices").doc(id)))),
        Promise.all(orderIds.map((oid) => tx.get(db.collection("sales_orders").doc(oid)))),
      ]);

      if (!stlSnap.exists || stlSnap.data()?.status !== "active") {
        throw new HttpsError("failed-precondition", `Settlement ${settlementId} is no longer active.`);
      }
      const stl = { id: stlSnap.id, ...stlSnap.data() };

      const bankMap = new Map(bankSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const cashMap = new Map(cashSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const advMap = new Map(advSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const dedMap = new Map(dedSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));
      const invMap = new Map(invSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, docId: s.id, ref: s.ref, ...s.data() }]));
      const ordMap = new Map(ordSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ref: s.ref, ...s.data() }]));

      // ─── WRITE PHASE ───
      // 1. Restore sources
      for (const src of stl.sources || []) {
        if (src.sourceType === "bank_tx") {
          const txDoc = bankMap.get(src.sourceId);
          if (!txDoc) continue;
          const gross = r2(Number(txDoc.debit) || 0);
          const nextAlloc = r2(Math.max(0, (Number(txDoc.allocatedAmount) || 0) - (Number(src.amount) || 0)));
          const nextUnalloc = r2(Math.max(0, gross - nextAlloc));
          const nextRefs = (Array.isArray(txDoc.settlementRefs) ? txDoc.settlementRefs : []).filter(
            (r) => r?.settlementId !== settlementId
          );
          tx.update(txDoc.ref, {
            allocatedAmount: nextAlloc,
            unallocatedAmount: nextUnalloc,
            settlementRefs: nextRefs,
            updatedAt: nowIso,
          });
        } else if (src.sourceType === "cash_tx") {
          const v = cashMap.get(src.sourceId);
          if (!v) continue;
          const gross = r2(Number(v.amountInEGP ?? v.amount) || 0);
          const nextAlloc = r2(Math.max(0, (Number(v.allocatedAmount) || 0) - (Number(src.amount) || 0)));
          const nextUnalloc = r2(Math.max(0, gross - nextAlloc));
          const nextRefs = (Array.isArray(v.settlementRefs) ? v.settlementRefs : []).filter(
            (r) => r?.settlementId !== settlementId
          );
          tx.update(v.ref, {
            allocatedAmount: nextAlloc,
            unallocatedAmount: nextUnalloc,
            settlementRefs: nextRefs,
            updatedAt: nowIso,
          });
        } else if (src.sourceType === "advance") {
          const adv = advMap.get(src.sourceId);
          if (!adv) continue;
          const origAmt = r2(Number(adv.originalAmount) || 0);
          const nextApplied = r2(Math.max(0, (Number(adv.appliedAmount) || 0) - (Number(src.amount) || 0)));
          const nextRem = r2(Math.max(0, origAmt - nextApplied));
          const nextStatus = nextApplied <= 0.01 ? "open" : nextRem <= 0.01 ? "applied" : "partial";
          const nextStls = (Array.isArray(adv.settlements) ? adv.settlements : []).map((st) =>
            st?.id === settlementId || st?.settlementId === settlementId
              ? { ...st, reversed: true, reversalReason: reason, reversedAt: nowIso }
              : st
          );
          tx.update(adv.ref, {
            appliedAmount: nextApplied,
            remainingAmount: nextRem,
            status: nextStatus,
            settlements: nextStls,
            updatedAt: nowIso,
          });
        }
      }

      // 2. Restore contract deductions
      for (const ded of stl.deductions || []) {
        const dedDoc = dedMap.get(ded.deductionId);
        if (!dedDoc) continue;
        const nextList = (Array.isArray(dedDoc.settlements) ? dedDoc.settlements : []).filter(
          (s) => s?.id !== settlementId && s?.settlementId !== settlementId
        );
        const totalSettledOnDed = r2(
          nextList.filter((s) => !s?.reversed).reduce((s, e) => s + (Number(e?.appliedAmount) || 0), 0)
        );
        const expectedAmt = r2(Number(dedDoc.expectedAmount) || 0);
        const nextStatus =
          totalSettledOnDed <= 0.01
            ? "open"
            : expectedAmt > 0 && expectedAmt - totalSettledOnDed <= 0.01
              ? "settled"
              : "partially_settled";
        tx.update(dedDoc.ref, {
          settlements: nextList,
          settledAmount: totalSettledOnDed,
          remainingAmount: r2(Math.max(0, expectedAmt - totalSettledOnDed)),
          status: nextStatus,
          updatedAt: nowIso,
        });
      }

      // 3. Reverse allocations on target sales_invoices and roll up sales_orders
      for (const t of stl.targets || []) {
        const inv = invMap.get(t.docId);
        if (!inv) continue;
        const totals = extractInvoiceGlTotals(inv);
        const nextAllocList = (Array.isArray(inv.paymentAllocations) ? inv.paymentAllocations : []).map((a) =>
          a?.settlementId === settlementId || a?.id === `ALLOC-${settlementId}-${inv.id}`
            ? { ...a, reversed: true, reversedAt: nowIso, reversalReason: reason }
            : a
        );
        const nextRollup = computeInvoicePaymentRollup(totals.grandTotal, nextAllocList);

        inv.paymentAllocations = nextAllocList;
        inv.paidAmount = nextRollup.paidAmount;
        inv.remainingAmount = nextRollup.remainingAmount;
        inv.paymentStatus = nextRollup.paymentStatus;

        tx.update(inv.ref, {
          paymentAllocations: nextAllocList,
          paidAmount: nextRollup.paidAmount,
          remainingAmount: nextRollup.remainingAmount,
          paymentStatus: nextRollup.paymentStatus,
          updatedAt: nowIso,
        });
      }

      for (const oid of orderIds) {
        const ord = ordMap.get(oid);
        if (!ord) continue;
        const orderDocs = (siblingIdsByOrderId[oid] || []).map((id) => invMap.get(id)).filter(Boolean);
        const ordRollup = computeOrderPaymentRollup(orderDocs);
        tx.update(ord.ref, {
          paymentStatus: ordRollup.paymentStatus,
          paidAmount: ordRollup.paidAmount,
          remainingAmount: ordRollup.remainingAmount,
          totalInvoicedAmount: ordRollup.totalInvoicedAmount,
          invoicing: patchOrderInvoicingSlices(ord, orderDocs, nowIso),
        });
      }

      // 4. Reverse GL JE if present
      if (jeSnap?.exists) {
        const jeData = { id: jeSnap.id, ...jeSnap.data() };
        if (jeData.status !== "reversed" && !jeData.isReversed) {
          const revJe = buildServerReversalJournalEntry(jeData, reason, actor.effectiveUserName);
          tx.update(jeRef, {
            status: "reversed",
            isReversed: true,
            reversalReason: reason,
            reversedBy: actor.effectiveUserName,
            reversedAt: nowIso,
            updatedAt: nowIso,
          });
          if (revJe) {
            tx.set(db.collection("journal_entries").doc(revJe.id), revJe);
          }
        }
      }

      // 5. Mark settlement doc reversed
      const revPatch = {
        status: "reversed",
        reversalReason: reason,
        reversedBy: actor.effectiveUserId,
        reversedByName: actor.effectiveUserName,
        reversedAt: nowIso,
        updatedAt: nowIso,
      };
      tx.update(stlRef, revPatch);

      writeAuditLogInTx(tx, db, {
        action: "client_many_to_many_reversed",
        module: "finance",
        collectionName: "client_settlements",
        docId: settlementId,
        actor,
        summary: `Reversed client settlement ${settlementId}: ${reason}`,
        before: { status: stl.status, totalSettled: stl.totalSettled },
        after: revPatch,
      });
    });

    return { success: true, settlementId, status: "reversed" };
  }
);
