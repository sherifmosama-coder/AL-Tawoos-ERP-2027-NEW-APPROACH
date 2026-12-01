/**
 * Server-Side Client Receivables, Multi-Invoice Cash/Bank Receipt Allocation,
 * Customer Advances (2020205) & Manual Advance Settlement Engine (`me-central1`).
 *
 * Strictly enforces Firestore Transaction read-before-write ordering and balanced
 * double-entry bookkeeping (`Total Debit === Total Credit`).
 */

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import {
  assertErpCaller,
  resolveActorIdentity,
  writeAuditLogInTx,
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

function normalizeAllocationsList(rawList = []) {
  const map = new Map();
  (Array.isArray(rawList) ? rawList : []).forEach((item) => {
    if (!item) return;
    const docId = String(item.docId || item.id || "").trim();
    const amt = r2(Number(item.amount || 0));
    if (!docId || !Number.isFinite(amt) || amt <= 0) return;
    map.set(docId, r2((map.get(docId) || 0) + amt));
  });
  return Array.from(map.entries()).map(([docId, amount]) => ({ docId, amount }));
}

export async function prefetchClientAllocationContext(db, clientAllocation) {
  if (!clientAllocation || typeof clientAllocation !== "object") return null;
  const mode = clientAllocation.mode === "advance" ? "advance" : "invoices";
  const allocations = mode === "invoices" ? normalizeAllocationsList(clientAllocation.allocations) : [];

  const targetIds = allocations.map((a) => a.docId);
  const targetSnaps =
    targetIds.length > 0
      ? await Promise.all(targetIds.map((id) => db.collection("sales_invoices").doc(id).get()))
      : [];

  const orderIdSet = new Set();
  targetSnaps.forEach((s) => {
    if (s.exists && s.data()?.orderId) orderIdSet.add(String(s.data().orderId));
  });

  const orderIds = Array.from(orderIdSet);
  const siblingSnaps =
    orderIds.length > 0
      ? await Promise.all(
          orderIds.map((oid) => db.collection("sales_invoices").where("orderId", "==", oid).get())
        )
      : [];

  const allInvoiceIdSet = new Set(targetIds);
  const siblingIdsByOrderId = {};
  orderIds.forEach((oid, idx) => {
    const docs = siblingSnaps[idx]?.docs || [];
    siblingIdsByOrderId[oid] = docs.map((d) => d.id);
    docs.forEach((d) => allInvoiceIdSet.add(d.id));
  });

  const linksSnap = await db.collection("system_config").doc("accounting_links").get();

  return {
    mode,
    clientId: String(clientAllocation.clientId || "").trim(),
    allocations,
    targetIds,
    orderIds,
    allInvoiceIds: Array.from(allInvoiceIdSet),
    siblingIdsByOrderId,
    accountingLinks: linksSnap.exists ? linksSnap.data() : {},
  };
}

export async function readClientAllocationSnapsInTx(tx, db, { voucherId, prefetch }) {
  if (!prefetch) return null;
  const advRef = db.collection("client_advances").doc(`ADV-${voucherId}`);
  const remJeRef = db.collection("journal_entries").doc(`JE-ADV-REM-${voucherId}`);
  const invRefs = prefetch.allInvoiceIds.map((id) => db.collection("sales_invoices").doc(id));
  const ordRefs = prefetch.orderIds.map((oid) => db.collection("sales_orders").doc(oid));

  const [advSnap, remJeSnap, invSnaps, ordSnaps] = await Promise.all([
    tx.get(advRef),
    tx.get(remJeRef),
    Promise.all(invRefs.map((r) => tx.get(r))),
    Promise.all(ordRefs.map((r) => tx.get(r))),
  ]);

  const invMap = new Map();
  invSnaps.forEach((s) => {
    if (s.exists) invMap.set(s.id, { id: s.id, docId: s.id, ref: s.ref, ...s.data() });
  });
  const ordMap = new Map();
  ordSnaps.forEach((s) => {
    if (s.exists) ordMap.set(s.id, { id: s.id, ref: s.ref, ...s.data() });
  });

  return {
    advRef,
    advSnap,
    remJeRef,
    remJeSnap,
    invMap,
    ordMap,
  };
}

export function applyClientAllocationWritesInTx(
  tx,
  db,
  {
    voucherId,
    voucherDate,
    safeId,
    safeName,
    amountInEGP,
    clientId,
    clientName,
    prefetch,
    preRead,
    actor,
    nowIso,
  }
) {
  if (!prefetch || !preRead) return null;

  const effClientId = prefetch.clientId || String(clientId || "").trim();
  const mode = prefetch.mode;
  const totalAmount = r2(Number(amountInEGP || 0));
  const accountingLinks = prefetch.accountingLinks || {};
  const clientsCode =
    accountingLinks?.clientsAccount?.primaryCode ||
    accountingLinks?.clientsAccount?.code ||
    "1020301";
  const clientsNameAr = accountingLinks?.clientsAccount?.nameAr || "العملاء";
  const advCode =
    accountingLinks?.customerAdvancesAccount?.primaryCode ||
    accountingLinks?.customerAdvancesAccount?.code ||
    "2020205";
  const advNameAr =
    accountingLinks?.customerAdvancesAccount?.nameAr || "دفعات مقدمة من العملاء";

  if (mode === "advance") {
    const advId = `ADV-${voucherId}`;
    tx.set(preRead.advRef, {
      id: advId,
      voucherId,
      clientId: effClientId,
      clientName: clientName || "",
      date: voucherDate,
      safeId,
      safeName,
      accountCode: advCode,
      originalAmount: totalAmount,
      appliedAmount: 0,
      remainingAmount: totalAmount,
      status: "open",
      settlements: [],
      sourceType: "direct_advance",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: actor.effectiveUserId,
      createdByName: actor.effectiveUserName,
    });
    return {
      mode: "advance",
      clientId: effClientId,
      advanceId: advId,
      advanceAmount: totalAmount,
      allocations: [],
    };
  }

  // Mode === 'invoices': allocate across 1..N invoices, creating advance if overpayment remainder > 0.01
  const allocations = prefetch.allocations || [];
  let sumAlloc = 0;
  const enrichedAllocations = [];

  for (const item of allocations) {
    const inv = preRead.invMap.get(item.docId);
    if (!inv) {
      throw new HttpsError("not-found", `Invoice ${item.docId} does not exist.`);
    }
    const st = String(inv.status || "issued").toLowerCase();
    if (st === "voided" || st === "superseded" || inv.isLatestVersion === false) {
      throw new HttpsError(
        "failed-precondition",
        `Invoice #${inv.serialNo} is voided or superseded and cannot receive payment.`
      );
    }
    if (effClientId && inv.clientId && String(inv.clientId) !== effClientId) {
      throw new HttpsError(
        "failed-precondition",
        `Invoice #${inv.serialNo} does not belong to the selected client.`
      );
    }

    const totals = extractInvoiceGlTotals(inv);
    const existingRollup = computeInvoicePaymentRollup(
      totals.grandTotal,
      inv.paymentAllocations || []
    );
    if (item.amount > existingRollup.remainingAmount + 0.05) {
      throw new HttpsError(
        "failed-precondition",
        `Allocation (${item.amount} EGP) exceeds remaining balance (${existingRollup.remainingAmount} EGP) on #${inv.serialNo}.`
      );
    }
    sumAlloc = r2(sumAlloc + item.amount);

    const newAllocEntry = {
      id: `ALLOC-${voucherId}-${inv.id}`,
      voucherId,
      source: "cash_voucher",
      date: voucherDate,
      amount: item.amount,
      safeId,
      safeName,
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

    enrichedAllocations.push({
      docId: inv.id,
      orderId: inv.orderId || "",
      orderNo: inv.orderNo || "",
      serialNo: inv.serialNo || "",
      docType: inv.docType || "",
      amount: item.amount,
      paymentStatusAfter: nextRollup.paymentStatus,
    });
  }

  if (sumAlloc > totalAmount + 0.05) {
    throw new HttpsError(
      "failed-precondition",
      `Allocated total (${sumAlloc} EGP) exceeds voucher receipt amount (${totalAmount} EGP).`
    );
  }

  // Roll up paymentStatus onto every affected parent sales_orders doc (leaving fulfillmentStatus intact)
  for (const oid of prefetch.orderIds) {
    const ord = preRead.ordMap.get(oid);
    if (!ord) continue;
    const orderDocs = (prefetch.siblingIdsByOrderId[oid] || [])
      .map((id) => preRead.invMap.get(id))
      .filter(Boolean);
    const ordRollup = computeOrderPaymentRollup(orderDocs);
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

    tx.update(ord.ref, {
      paymentStatus: ordRollup.paymentStatus,
      paidAmount: ordRollup.paidAmount,
      remainingAmount: ordRollup.remainingAmount,
      totalInvoicedAmount: ordRollup.totalInvoicedAmount,
      invoicing: nextInvoicing,
    });
  }

  // If receipt exceeds allocated invoice totals, record remainder as Customer Advance (2020205)
  const remainder = r2(totalAmount - sumAlloc);
  let advanceId = null;
  if (remainder > 0.01) {
    advanceId = `ADV-${voucherId}`;
    tx.set(preRead.advRef, {
      id: advanceId,
      voucherId,
      clientId: effClientId,
      clientName: clientName || "",
      date: voucherDate,
      safeId,
      safeName,
      accountCode: advCode,
      originalAmount: remainder,
      appliedAmount: 0,
      remainingAmount: remainder,
      status: "open",
      settlements: [],
      sourceType: "overpayment_remainder",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: actor.effectiveUserId,
      createdByName: actor.effectiveUserName,
    });

    // Reclassify unallocated credit from 1020301 -> 2020205 (since cash voucher credited 1020301 for full totalAmount)
    const anyTaxAllocated = enrichedAllocations.some((a) => a.docType !== "DeliveryNote");
    const remJe = {
      id: `JE-ADV-REM-${voucherId}`,
      entryNumber: `JE-ADV-REM-${voucherId}`,
      sourceDocType: "client_advance_reclass",
      sourceDocId: voucherId,
      voucherId,
      advanceId,
      docLabelAr: "إعادة تصنيف فائض تحصيل كدفعة مقدمة",
      docLabelEn: "Reclassify Overpayment to Customer Advance",
      entryDate: voucherDate,
      descriptionAr: `تحويل فائض تحصيل السند ${voucherId} (${remainder} ج.م) إلى دفعة مقدمة من العميل ${clientName || ""}`,
      descriptionEn: `Reclassify receipt ${voucherId} overpayment (${remainder} EGP) to Customer Advance`,
      referenceNumber: voucherId,
      clientId: effClientId,
      clientName: clientName || "",
      subLedgerId: effClientId,
      subLedgerName: clientName || "",
      status: "posted",
      isTaxOfficial: anyTaxAllocated,
      lines: [
        {
          accountCode: clientsCode,
          accountNameAr: clientsNameAr,
          nature: "debit",
          debit: remainder,
          credit: 0,
          subledgerId: effClientId,
          subledgerName: clientName || null,
          subledgerType: effClientId ? "client" : null,
          notes: `إعادة تصنيف فائض السند ${voucherId} من حساب العميل لدفعات مقدمة`,
        },
        {
          accountCode: advCode,
          accountNameAr: advNameAr,
          nature: "credit",
          debit: 0,
          credit: remainder,
          subledgerId: effClientId,
          subledgerName: clientName || null,
          subledgerType: effClientId ? "client" : null,
          notes: `دفعة مقدمة متبقية من السند ${voucherId} (${advanceId})`,
        },
      ],
      totalDebit: remainder,
      totalCredit: remainder,
      isBalanced: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: actor.effectiveUserName,
    };
    assertBalancedJournalEntryServer(remJe);
    tx.set(preRead.remJeRef, remJe);
  }

  return {
    mode: "invoices",
    clientId: effClientId,
    allocations: enrichedAllocations,
    totalAllocated: sumAlloc,
    advanceId,
    advanceAmount: remainder > 0.01 ? remainder : 0,
  };
}

export async function prefetchClientReversalContext(db, voucherId, voucherData) {
  const alloc = voucherData?.clientAllocation;
  if (!alloc || typeof alloc !== "object") return null;

  const allocItems = Array.isArray(alloc.allocations) ? alloc.allocations : [];
  const docIds = Array.from(new Set(allocItems.map((a) => String(a.docId || "").trim()).filter(Boolean)));
  const orderIdSet = new Set(
    allocItems.map((a) => String(a.orderId || "").trim()).filter(Boolean)
  );

  // Ensure all orderIds are discovered if omitted on allocation items
  const invSnaps =
    docIds.length > 0
      ? await Promise.all(docIds.map((id) => db.collection("sales_invoices").doc(id).get()))
      : [];
  invSnaps.forEach((s) => {
    if (s.exists && s.data()?.orderId) orderIdSet.add(String(s.data().orderId));
  });

  const orderIds = Array.from(orderIdSet);
  const siblingSnaps =
    orderIds.length > 0
      ? await Promise.all(
          orderIds.map((oid) => db.collection("sales_invoices").where("orderId", "==", oid).get())
        )
      : [];

  const allInvoiceIdSet = new Set(docIds);
  const siblingIdsByOrderId = {};
  orderIds.forEach((oid, idx) => {
    const docs = siblingSnaps[idx]?.docs || [];
    siblingIdsByOrderId[oid] = docs.map((d) => d.id);
    docs.forEach((d) => allInvoiceIdSet.add(d.id));
  });

  return {
    voucherId,
    targetIds: docIds,
    orderIds,
    allInvoiceIds: Array.from(allInvoiceIdSet),
    siblingIdsByOrderId,
  };
}

export async function readClientReversalSnapsInTx(tx, db, prefetch) {
  if (!prefetch) return null;
  const advRef = db.collection("client_advances").doc(`ADV-${prefetch.voucherId}`);
  const remJeRef = db.collection("journal_entries").doc(`JE-ADV-REM-${prefetch.voucherId}`);
  const revRemJeRef = db.collection("journal_entries").doc(`JE-REV-ADV-REM-${prefetch.voucherId}`);
  const invRefs = prefetch.allInvoiceIds.map((id) => db.collection("sales_invoices").doc(id));
  const ordRefs = prefetch.orderIds.map((oid) => db.collection("sales_orders").doc(oid));

  const [advSnap, remJeSnap, revRemJeSnap, invSnaps, ordSnaps] = await Promise.all([
    tx.get(advRef),
    tx.get(remJeRef),
    tx.get(revRemJeRef),
    Promise.all(invRefs.map((r) => tx.get(r))),
    Promise.all(ordRefs.map((r) => tx.get(r))),
  ]);

  const invMap = new Map();
  invSnaps.forEach((s) => {
    if (s.exists) invMap.set(s.id, { id: s.id, docId: s.id, ref: s.ref, ...s.data() });
  });
  const ordMap = new Map();
  ordSnaps.forEach((s) => {
    if (s.exists) ordMap.set(s.id, { id: s.id, ref: s.ref, ...s.data() });
  });

  return {
    advRef,
    advSnap,
    remJeRef,
    remJeSnap,
    revRemJeRef,
    revRemJeSnap,
    invMap,
    ordMap,
  };
}

export function applyClientReversalWritesInTx(
  tx,
  db,
  { voucherId, preRead, prefetch, actor, reason, nowIso }
) {
  if (!prefetch || !preRead) return;

  if (preRead.advSnap.exists) {
    const advData = preRead.advSnap.data() || {};
    if (Number(advData.appliedAmount || 0) > 0.01) {
      throw new HttpsError(
        "failed-precondition",
        "لا يمكن عكس هذا السند لأنه يحتوي على دفعة مقدمة تم تسويتها بالفعل على فواتير. يجب عكس تسوية الدفعة المقدمة أولاً."
      );
    }
    tx.update(preRead.advRef, {
      status: "reversed",
      remainingAmount: 0,
      reversedAt: nowIso,
      reversalReason: reason || "Voucher reversed",
      updatedAt: nowIso,
    });
  }

  if (preRead.remJeSnap.exists && !preRead.revRemJeSnap.exists) {
    const origJe = { id: preRead.remJeSnap.id, ...preRead.remJeSnap.data() };
    const revJe = buildServerReversalJournalEntry(
      origJe,
      reason || `عكس سند ${voucherId}`,
      actor.effectiveUserName
    );
    if (revJe) {
      revJe.id = `JE-REV-ADV-REM-${voucherId}`;
      revJe.entryNumber = revJe.id;
      revJe.clientId = origJe.clientId || "";
      revJe.clientName = origJe.clientName || "";
      revJe.subLedgerId = origJe.clientId || "";
      revJe.subLedgerName = origJe.clientName || "";
      assertBalancedJournalEntryServer(revJe);
      tx.set(preRead.revRemJeRef, revJe);
    }
  }

  for (const id of prefetch.targetIds) {
    const inv = preRead.invMap.get(id);
    if (!inv) continue;
    const totals = extractInvoiceGlTotals(inv);
    const nextAllocs = (Array.isArray(inv.paymentAllocations) ? inv.paymentAllocations : []).map(
      (a) =>
        a && a.voucherId === voucherId
          ? { ...a, reversed: true, reversedAt: nowIso }
          : a
    );
    const nextRollup = computeInvoicePaymentRollup(totals.grandTotal, nextAllocs);
    inv.paymentAllocations = nextAllocs;
    inv.paidAmount = nextRollup.paidAmount;
    inv.remainingAmount = nextRollup.remainingAmount;
    inv.paymentStatus = nextRollup.paymentStatus;

    tx.update(inv.ref, {
      paymentAllocations: nextAllocs,
      paidAmount: nextRollup.paidAmount,
      remainingAmount: nextRollup.remainingAmount,
      paymentStatus: nextRollup.paymentStatus,
      updatedAt: nowIso,
    });
  }

  for (const oid of prefetch.orderIds) {
    const ord = preRead.ordMap.get(oid);
    if (!ord) continue;
    const orderDocs = (prefetch.siblingIdsByOrderId[oid] || [])
      .map((id) => preRead.invMap.get(id))
      .filter(Boolean);
    const ordRollup = computeOrderPaymentRollup(orderDocs);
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

    tx.update(ord.ref, {
      paymentStatus: ordRollup.paymentStatus,
      paidAmount: ordRollup.paidAmount,
      remainingAmount: ordRollup.remainingAmount,
      totalInvoicedAmount: ordRollup.totalInvoicedAmount,
      invoicing: nextInvoicing,
    });
  }
}

export const financeApplyClientAdvanceToInvoices = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const advanceId = String(data.advanceId || "").trim();
    const settlementDate = String(data.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const notes = String(data.notes || "").trim();
    const allocations = normalizeAllocationsList(data.allocations);

    if (!advanceId) {
      throw new HttpsError("invalid-argument", "advanceId is required.");
    }
    if (allocations.length === 0) {
      throw new HttpsError("invalid-argument", "At least one invoice allocation is required.");
    }

    const db = getFirestore();
    await ensureCustomerAdvancesCoaExists(db);

    const prefetch = await prefetchClientAllocationContext(db, {
      mode: "invoices",
      allocations,
    });
    const nowIso = new Date().toISOString();
    const settlementId = `SET-${advanceId.replace(/^ADV-/, "")}-${Date.now()}`;

    const result = await db.runTransaction(async (tx) => {
      const advRef = db.collection("client_advances").doc(advanceId);
      const advSnap = await tx.get(advRef);
      if (!advSnap.exists) {
        throw new HttpsError("not-found", `Customer Advance ${advanceId} not found.`);
      }
      const advData = advSnap.data() || {};
      if (advData.status !== "open") {
        throw new HttpsError("failed-precondition", "This advance is no longer open for settlement.");
      }

      const preRead = await readClientAllocationSnapsInTx(tx, db, {
        voucherId: advData.voucherId || advanceId,
        prefetch: { ...prefetch, clientId: advData.clientId },
      });

      const totalToApply = r2(allocations.reduce((s, a) => s + Number(a.amount || 0), 0));
      const availAdvance = r2(Number(advData.remainingAmount || 0));
      if (totalToApply > availAdvance + 0.05) {
        throw new HttpsError(
          "failed-precondition",
          `Total allocated (${totalToApply} EGP) exceeds open advance balance (${availAdvance} EGP).`
        );
      }

      const enrichedAllocs = [];
      for (const item of allocations) {
        const inv = preRead.invMap.get(item.docId);
        if (!inv) {
          throw new HttpsError("not-found", `Invoice ${item.docId} not found.`);
        }
        const st = String(inv.status || "issued").toLowerCase();
        if (st === "voided" || st === "superseded" || inv.isLatestVersion === false) {
          throw new HttpsError("failed-precondition", `Invoice #${inv.serialNo} is voided or superseded.`);
        }
        if (advData.clientId && String(inv.clientId) !== String(advData.clientId)) {
          throw new HttpsError("failed-precondition", `Invoice #${inv.serialNo} belongs to a different client.`);
        }
        const totals = extractInvoiceGlTotals(inv);
        const curRollup = computeInvoicePaymentRollup(totals.grandTotal, inv.paymentAllocations || []);
        if (item.amount > curRollup.remainingAmount + 0.05) {
          throw new HttpsError(
            "failed-precondition",
            `Amount (${item.amount} EGP) exceeds remaining (${curRollup.remainingAmount} EGP) on #${inv.serialNo}.`
          );
        }

        const nextAllocs = [
          ...(Array.isArray(inv.paymentAllocations) ? inv.paymentAllocations : []),
          {
            id: `ALLOC-${settlementId}-${inv.id}`,
            settlementId,
            advanceId,
            voucherId: advData.voucherId || "",
            source: "advance_settlement",
            date: settlementDate,
            amount: item.amount,
            reversed: false,
            createdAt: nowIso,
            createdByName: actor.effectiveUserName,
          },
        ];
        const nextRollup = computeInvoicePaymentRollup(totals.grandTotal, nextAllocs);
        inv.paymentAllocations = nextAllocs;
        inv.paidAmount = nextRollup.paidAmount;
        inv.remainingAmount = nextRollup.remainingAmount;
        inv.paymentStatus = nextRollup.paymentStatus;

        tx.update(inv.ref, {
          paymentAllocations: nextAllocs,
          paidAmount: nextRollup.paidAmount,
          remainingAmount: nextRollup.remainingAmount,
          paymentStatus: nextRollup.paymentStatus,
          lastPaymentAt: nowIso,
          updatedAt: nowIso,
        });

        enrichedAllocs.push({
          docId: inv.id,
          orderId: inv.orderId || "",
          orderNo: inv.orderNo || "",
          serialNo: inv.serialNo || "",
          docType: inv.docType || "",
          amount: item.amount,
        });
      }

      for (const oid of prefetch.orderIds) {
        const ord = preRead.ordMap.get(oid);
        if (!ord) continue;
        const orderDocs = (prefetch.siblingIdsByOrderId[oid] || [])
          .map((id) => preRead.invMap.get(id))
          .filter(Boolean);
        const ordRollup = computeOrderPaymentRollup(orderDocs);
        tx.update(ord.ref, {
          paymentStatus: ordRollup.paymentStatus,
          paidAmount: ordRollup.paidAmount,
          remainingAmount: ordRollup.remainingAmount,
          totalInvoicedAmount: ordRollup.totalInvoicedAmount,
        });
      }

      const nextApplied = r2(Number(advData.appliedAmount || 0) + totalToApply);
      const nextRemaining = r2(Math.max(0, Number(advData.originalAmount || 0) - nextApplied));
      const nextStatus = nextRemaining <= 0.01 ? "settled" : "open";
      const jeId = `JE-ADV-${settlementId}`;

      const nextSettlements = [
        ...(Array.isArray(advData.settlements) ? advData.settlements : []),
        {
          settlementId,
          jeId,
          date: settlementDate,
          totalAmount: totalToApply,
          allocations: enrichedAllocs,
          notes,
          reversed: false,
          createdAt: nowIso,
          createdByName: actor.effectiveUserName,
        },
      ];

      tx.update(advRef, {
        appliedAmount: nextApplied,
        remainingAmount: nextRemaining,
        status: nextStatus,
        settlements: nextSettlements,
        updatedAt: nowIso,
      });

      const accountingLinks = prefetch.accountingLinks || {};
      const clientsCode =
        accountingLinks?.clientsAccount?.primaryCode ||
        accountingLinks?.clientsAccount?.code ||
        "1020301";
      const clientsNameAr = accountingLinks?.clientsAccount?.nameAr || "العملاء";
      const advCode =
        accountingLinks?.customerAdvancesAccount?.primaryCode ||
        accountingLinks?.customerAdvancesAccount?.code ||
        "2020205";
      const advNameAr =
        accountingLinks?.customerAdvancesAccount?.nameAr || "دفعات مقدمة من العملاء";
      const anyTaxAllocated = enrichedAllocs.some((a) => a.docType !== "DeliveryNote");
      const serialsSummary = enrichedAllocs.map((a) => `#${a.serialNo} (${a.amount})`).join(", ");

      const jeDoc = {
        id: jeId,
        entryNumber: jeId,
        sourceDocType: "client_advance_settlement",
        sourceDocId: settlementId,
        advanceId,
        voucherId: advData.voucherId || "",
        docLabelAr: "تسوية دفعة مقدمة على فواتير",
        docLabelEn: "Customer Advance Settlement",
        entryDate: settlementDate,
        descriptionAr: `تسوية دفعة مقدمة (${advanceId}) لصالح ${advData.clientName || "العميل"} على فواتير: ${serialsSummary}${notes ? ` | ${notes}` : ""}`,
        descriptionEn: `Applied Customer Advance (${advanceId}) for ${advData.clientName || "Client"} to: ${serialsSummary}`,
        referenceNumber: advData.voucherId || advanceId,
        clientId: advData.clientId || "",
        clientName: advData.clientName || "",
        subLedgerId: advData.clientId || "",
        subLedgerName: advData.clientName || "",
        allocations: enrichedAllocs,
        status: "posted",
        isTaxOfficial: anyTaxAllocated,
        lines: [
          {
            accountCode: advCode,
            accountNameAr: advNameAr,
            nature: "debit",
            debit: totalToApply,
            credit: 0,
            subledgerId: advData.clientId || null,
            subledgerName: advData.clientName || null,
            subledgerType: advData.clientId ? "client" : null,
            notes: `تخفيض الدفعة المقدمة ${advanceId}`,
          },
          {
            accountCode: clientsCode,
            accountNameAr: clientsNameAr,
            nature: "credit",
            debit: 0,
            credit: totalToApply,
            subledgerId: advData.clientId || null,
            subledgerName: advData.clientName || null,
            subledgerType: advData.clientId ? "client" : null,
            notes: `سداد فواتير من الدفعة المقدمة: ${serialsSummary}`,
          },
        ],
        totalDebit: totalToApply,
        totalCredit: totalToApply,
        isBalanced: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.effectiveUserName,
      };
      assertBalancedJournalEntryServer(jeDoc);
      tx.set(db.collection("journal_entries").doc(jeId), jeDoc);

      writeAuditLogInTx(tx, db, {
        action: "CLIENT_ADVANCE_SETTLED",
        module: "finance",
        collectionName: "client_advances",
        docId: advanceId,
        actor,
        summary: `Settled ${totalToApply} EGP from advance ${advanceId} onto ${serialsSummary}`,
      });

      return {
        success: true,
        advanceId,
        settlementId,
        jeId,
        appliedAmount: totalToApply,
        remainingAdvance: nextRemaining,
        advanceStatus: nextStatus,
      };
    });

    return result;
  }
);

export const financeReverseClientAdvanceSettlement = onCall(
  { region: "me-central1", cors: true, maxInstances: 10 },
  async (request) => {
    const caller = assertErpCaller(request);
    const data = request.data || {};
    const actor = resolveActorIdentity(caller, data.currentUser);
    const advanceId = String(data.advanceId || "").trim();
    const settlementId = String(data.settlementId || "").trim();
    const reason = String(data.reason || "").trim();

    if (!advanceId || !settlementId) {
      throw new HttpsError("invalid-argument", "advanceId and settlementId are required.");
    }

    const db = getFirestore();
    const advPreSnap = await db.collection("client_advances").doc(advanceId).get();
    if (!advPreSnap.exists) {
      throw new HttpsError("not-found", `Advance ${advanceId} not found.`);
    }
    const advPreData = advPreSnap.data() || {};
    const targetSet = (Array.isArray(advPreData.settlements) ? advPreData.settlements : []).find(
      (s) => s.settlementId === settlementId && !s.reversed
    );
    if (!targetSet) {
      throw new HttpsError("failed-precondition", "Active settlement not found or already reversed.");
    }

    const prefetch = await prefetchClientAllocationContext(db, {
      mode: "invoices",
      allocations: targetSet.allocations || [],
    });
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const advRef = db.collection("client_advances").doc(advanceId);
      const advSnap = await tx.get(advRef);
      const advData = advSnap.data() || {};
      const jeId = targetSet.jeId || `JE-ADV-${settlementId}`;
      const jeRef = db.collection("journal_entries").doc(jeId);
      const revJeRef = db.collection("journal_entries").doc(`JE-REV-${jeId}`);

      const [jeSnap, revJeSnap, preRead] = await Promise.all([
        tx.get(jeRef),
        tx.get(revJeRef),
        readClientAllocationSnapsInTx(tx, db, { voucherId: settlementId, prefetch }),
      ]);

      if (jeSnap.exists && !revJeSnap.exists) {
        const revJe = buildServerReversalJournalEntry(
          { id: jeSnap.id, ...jeSnap.data() },
          reason || `عكس تسوية الدفعة المقدمة ${settlementId}`,
          actor.effectiveUserName
        );
        if (revJe) {
          revJe.id = `JE-REV-${jeId}`;
          revJe.entryNumber = revJe.id;
          revJe.clientId = advData.clientId || "";
          revJe.clientName = advData.clientName || "";
          revJe.subLedgerId = advData.clientId || "";
          revJe.subLedgerName = advData.clientName || "";
          assertBalancedJournalEntryServer(revJe);
          tx.set(revJeRef, revJe);
        }
      }

      for (const item of targetSet.allocations || []) {
        const inv = preRead.invMap.get(item.docId);
        if (!inv) continue;
        const totals = extractInvoiceGlTotals(inv);
        const nextAllocs = (Array.isArray(inv.paymentAllocations) ? inv.paymentAllocations : []).map(
          (a) =>
            a && a.settlementId === settlementId
              ? { ...a, reversed: true, reversedAt: nowIso }
              : a
        );
        const nextRollup = computeInvoicePaymentRollup(totals.grandTotal, nextAllocs);
        inv.paymentAllocations = nextAllocs;
        inv.paidAmount = nextRollup.paidAmount;
        inv.remainingAmount = nextRollup.remainingAmount;
        inv.paymentStatus = nextRollup.paymentStatus;

        tx.update(inv.ref, {
          paymentAllocations: nextAllocs,
          paidAmount: nextRollup.paidAmount,
          remainingAmount: nextRollup.remainingAmount,
          paymentStatus: nextRollup.paymentStatus,
          updatedAt: nowIso,
        });
      }

      for (const oid of prefetch.orderIds) {
        const ord = preRead.ordMap.get(oid);
        if (!ord) continue;
        const orderDocs = (prefetch.siblingIdsByOrderId[oid] || [])
          .map((id) => preRead.invMap.get(id))
          .filter(Boolean);
        const ordRollup = computeOrderPaymentRollup(orderDocs);
        tx.update(ord.ref, {
          paymentStatus: ordRollup.paymentStatus,
          paidAmount: ordRollup.paidAmount,
          remainingAmount: ordRollup.remainingAmount,
          totalInvoicedAmount: ordRollup.totalInvoicedAmount,
        });
      }

      const nextSettlements = (Array.isArray(advData.settlements) ? advData.settlements : []).map(
        (s) =>
          s.settlementId === settlementId
            ? { ...s, reversed: true, reversedAt: nowIso, reversalReason: reason }
            : s
      );
      const nextApplied = r2(
        nextSettlements.filter((s) => !s.reversed).reduce((sum, s) => sum + Number(s.totalAmount || 0), 0)
      );
      const nextRemaining = r2(Math.max(0, Number(advData.originalAmount || 0) - nextApplied));
      tx.update(advRef, {
        appliedAmount: nextApplied,
        remainingAmount: nextRemaining,
        status: nextRemaining > 0.01 ? "open" : "settled",
        settlements: nextSettlements,
        updatedAt: nowIso,
      });

      writeAuditLogInTx(tx, db, {
        action: "CLIENT_ADVANCE_SETTLEMENT_REVERSED",
        module: "finance",
        collectionName: "client_advances",
        docId: advanceId,
        actor,
        summary: `Reversed settlement ${settlementId} on advance ${advanceId}`,
      });
    });

    return { success: true, advanceId, settlementId };
  }
);
