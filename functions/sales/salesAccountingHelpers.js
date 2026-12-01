/**
 * Pure Sales GL & Receivables Calculation Helpers (Node & Cloud Functions compatible)
 *
 * Implements:
 *  - Balanced Double-Entry Sales Recognition Journal (`JE-SINV-{docId}`):
 *      Dr. Clients AR (1020301, subledgerId = clientId) ...... grandTotal
 *      Dr. WHT 1% Receivable (1020405, if whtTotal > 0) ...... whtTotal
 *      Cr. Sales Revenue (4010101) ........................... netTotal
 *      Cr. Output VAT 14% (2020201, if vatTotal > 0) ......... vatTotal
 *  - Internal Tax Transformation double-count guard (`shouldSuppressDeliveryNoteGl`)
 *  - Independent `paymentStatus` / `paidAmount` / `remainingAmount` rollups
 */

export const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export function extractInvoiceGlTotals(invData = {}) {
  const totals = invData.totals || invData.modelSnapshot?.totals || {};
  const lines = Array.isArray(invData.modelSnapshot?.lines)
    ? invData.modelSnapshot.lines
    : Array.isArray(invData.lines)
      ? invData.lines
      : [];

  let netTotal = Number(totals.netTotal ?? totals.netAmount ?? NaN);
  let vatTotal = Number(totals.vatTotal ?? NaN);
  let whtTotal = Number(totals.whtTotal ?? NaN);
  let grandTotal = Number(totals.grandTotal ?? totals.totalAmount ?? NaN);

  if (
    !Number.isFinite(netTotal) ||
    !Number.isFinite(vatTotal) ||
    !Number.isFinite(whtTotal) ||
    !Number.isFinite(grandTotal)
  ) {
    let sNet = 0;
    let sVat = 0;
    let sWht = 0;
    let sGrand = 0;
    lines.forEach((l) => {
      const ln = Number(l.netAmount || 0);
      const lv = Number(l.vatAmount || 0);
      const lw = Number(l.whtAmount || 0);
      const lg = Number(l.lineTotal ?? ln + lv - lw);
      sNet += ln;
      sVat += lv;
      sWht += lw;
      sGrand += lg;
    });
    if (!Number.isFinite(netTotal)) netTotal = sNet;
    if (!Number.isFinite(vatTotal)) vatTotal = sVat;
    if (!Number.isFinite(whtTotal)) whtTotal = sWht;
    if (!Number.isFinite(grandTotal)) grandTotal = sGrand;
  }

  return {
    netTotal: r2(netTotal),
    vatTotal: r2(vatTotal),
    whtTotal: r2(whtTotal),
    grandTotal: r2(grandTotal),
  };
}

export function shouldSuppressDeliveryNoteGl(orderDocs = []) {
  return (Array.isArray(orderDocs) ? orderDocs : []).some((d) => {
    if (!d) return false;
    const st = String(d.status || "issued").toLowerCase();
    if (st === "voided" || st === "superseded" || d.isLatestVersion === false) return false;
    return d.docType === "Tawoos" || d.docType === "PL";
  });
}

export function computeInvoicePaymentRollup(grandTotal, allocations = []) {
  const gt = r2(Math.max(0, Number(grandTotal || 0)));
  const paid = r2(
    (Array.isArray(allocations) ? allocations : [])
      .filter((a) => a && !a.reversed)
      .reduce((sum, a) => sum + Math.max(0, Number(a.amount || 0)), 0)
  );
  const clampedPaid = Math.min(gt, paid);
  const remaining = r2(Math.max(0, gt - paid));
  let paymentStatus = "unpaid";
  if (gt > 0 && remaining <= 0.01) {
    paymentStatus = "paid";
  } else if (paid > 0.01) {
    paymentStatus = "partially_paid";
  }
  return {
    grandTotal: gt,
    paidAmount: r2(paid),
    clampedPaidAmount: r2(clampedPaid),
    remainingAmount: remaining,
    paymentStatus,
  };
}

export function computeOrderPaymentRollup(activeOrderInvoices = []) {
  const active = (Array.isArray(activeOrderInvoices) ? activeOrderInvoices : []).filter((d) => {
    if (!d) return false;
    const st = String(d.status || "issued").toLowerCase();
    return st !== "voided" && st !== "superseded" && d.isLatestVersion !== false;
  });
  const suppressDn = shouldSuppressDeliveryNoteGl(active);
  const billableDocs = active.filter((d) => !(suppressDn && d.docType === "DeliveryNote"));

  let totalInvoicedAmount = 0;
  let paidAmount = 0;
  billableDocs.forEach((d) => {
    const totals = extractInvoiceGlTotals(d);
    const gt = totals.grandTotal;
    totalInvoicedAmount = r2(totalInvoicedAmount + gt);
    const docPaid =
      d.paidAmount !== undefined && d.paidAmount !== null
        ? Number(d.paidAmount)
        : computeInvoicePaymentRollup(gt, d.paymentAllocations || []).paidAmount;
    paidAmount = r2(paidAmount + Math.max(0, docPaid));
  });

  const remainingAmount = r2(Math.max(0, totalInvoicedAmount - paidAmount));
  let paymentStatus = "unpaid";
  if (totalInvoicedAmount > 0 && remainingAmount <= 0.01) {
    paymentStatus = "paid";
  } else if (paidAmount > 0.01) {
    paymentStatus = "partially_paid";
  }

  return {
    totalInvoicedAmount,
    paidAmount,
    remainingAmount,
    paymentStatus,
  };
}

export function buildSalesInvoiceJournalEntry(
  invData = {},
  { accountingLinks = {}, actorName = "System", nowIso = new Date().toISOString() } = {}
) {
  const docId = String(invData.docId || invData.id || "").trim();
  if (!docId) {
    throw new Error("Invoice docId is required to build a sales journal entry.");
  }

  const docType = String(invData.docType || "Tawoos").trim();
  const isDN = docType === "DeliveryNote";
  const isTaxOfficial = !isDN;

  const { netTotal, vatTotal, whtTotal, grandTotal } = extractInvoiceGlTotals(invData);
  if (grandTotal <= 0 && netTotal <= 0) {
    throw new Error(`Invoice ${docId} has zero amount and cannot be posted to GL.`);
  }

  const clientsCode =
    accountingLinks?.clientsAccount?.primaryCode ||
    accountingLinks?.clientsAccount?.code ||
    "1020301";
  const clientsNameAr =
    accountingLinks?.clientsAccount?.nameAr || "العملاء";

  const whtRecCode =
    accountingLinks?.whtReceivableAccount?.primaryCode ||
    accountingLinks?.whtReceivableAccount?.code ||
    "1020405";
  const whtRecNameAr =
    accountingLinks?.whtReceivableAccount?.nameAr || "ضريبة أرباح تجارية وصناعية";

  const revenueCode =
    accountingLinks?.salesRevenueAccount?.primaryCode ||
    accountingLinks?.salesRevenueAccount?.code ||
    "4010101";
  const revenueNameAr =
    accountingLinks?.salesRevenueAccount?.nameAr || "إيراد مبيعات إنتاج تام";

  const outputVatCode =
    accountingLinks?.outputVatAccount?.primaryCode ||
    accountingLinks?.outputVatAccount?.code ||
    "2020201";
  const outputVatNameAr =
    accountingLinks?.outputVatAccount?.nameAr || "ضريبة قيمة مضافة مخرجات";

  // Check arithmetic consistency: grandTotal + whtTotal === netTotal + vatTotal
  const debitTarget = r2(grandTotal + whtTotal);
  const creditRaw = r2(netTotal + vatTotal);
  const diff = r2(debitTarget - creditRaw);
  let effectiveNetTotal = netTotal;
  if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.05) {
    effectiveNetTotal = r2(netTotal + diff);
  } else if (Math.abs(diff) > 0.05) {
    throw new Error(
      `Invoice ${docId} totals are out of balance: AR (${grandTotal}) + WHT (${whtTotal}) != Net (${netTotal}) + VAT (${vatTotal}).`
    );
  }

  const clientId = invData.clientId ? String(invData.clientId).trim() : null;
  const clientName = String(
    invData.clientName || invData.modelSnapshot?.buyer?.nameAr || ""
  ).trim();
  const serialClean = String(invData.serialNo || "").trim();
  const orderNo = String(invData.orderNo || invData.orderId || "").trim();
  const entryDate = String(invData.invoiceDate || nowIso.slice(0, 10)).slice(0, 10);

  const lines = [
    {
      accountCode: clientsCode,
      accountNameAr: clientsNameAr,
      nature: "debit",
      debit: grandTotal,
      credit: 0,
      subledgerId: clientId,
      subledgerName: clientName || null,
      subledgerType: clientId ? "client" : null,
      notes: `${isDN ? "إذن تسليم" : "فاتورة مبيعات"} #${serialClean} (أمر ${orderNo})`,
    },
  ];

  if (whtTotal > 0) {
    lines.push({
      accountCode: whtRecCode,
      accountNameAr: whtRecNameAr,
      nature: "debit",
      debit: whtTotal,
      credit: 0,
      subledgerId: null,
      subledgerName: null,
      subledgerType: null,
      notes: `ضريبة أ.ت.ص 1% مستقطعة — فاتورة #${serialClean}`,
    });
  }

  lines.push({
    accountCode: revenueCode,
    accountNameAr: revenueNameAr,
    nature: "credit",
    debit: 0,
    credit: effectiveNetTotal,
    subledgerId: null,
    subledgerName: null,
    subledgerType: null,
    notes: `${isDN ? "إيراد مبيعات إذن تسليم" : "إيراد مبيعات فاتورة ضريبية"} #${serialClean}`,
  });

  if (vatTotal > 0) {
    lines.push({
      accountCode: outputVatCode,
      accountNameAr: outputVatNameAr,
      nature: "credit",
      debit: 0,
      credit: vatTotal,
      subledgerId: null,
      subledgerName: null,
      subledgerType: null,
      notes: `ض.ق.م مخرجات 14% — فاتورة #${serialClean}`,
    });
  }

  const totalDebit = r2(lines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCredit = r2(lines.reduce((s, l) => s + Number(l.credit || 0), 0));
  const jeId = `JE-SINV-${docId}`;
  const etaSt = String(invData.etaStatus || "").toLowerCase();

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "sales_invoice",
    sourceDocId: docId,
    orderId: String(invData.orderId || "").trim(),
    orderNo,
    docType,
    docLabelAr: isDN ? "إذن تسليم مبيعات" : "فاتورة مبيعات ضريبية",
    docLabelEn: isDN ? "Sales Delivery Note" : "Tax Sales Invoice",
    entryDate,
    descriptionAr: `${isDN ? "قيد إثبات مبيعات إذن تسليم" : "قيد إثبات مبيعات فاتورة ضريبية"} #${serialClean} — ${clientName || "عميل"} (أمر ${orderNo})`,
    descriptionEn: `${isDN ? "Sales Delivery Note" : "Tax Invoice"} #${serialClean} — ${clientName || "Client"} (SO-${orderNo})`,
    referenceNumber: isDN ? `DN-${serialClean}` : `INV-${serialClean}`,
    clientId: clientId || "",
    clientName,
    subLedgerId: clientId || "",
    subLedgerName: clientName,
    taxInvoiceNumber: isTaxOfficial ? serialClean : "",
    taxInvoiceDate: isTaxOfficial ? entryDate : "",
    deliveryNoteNumber: isDN ? serialClean : "",
    status: "posted",
    isTaxOfficial,
    etaPortalRegistered: etaSt === "valid" || etaSt === "external_valid",
    financials: {
      netTotal: effectiveNetTotal,
      vatTotal,
      whtTotal,
      grandTotal,
    },
    lines,
    totalDebit,
    totalCredit,
    isBalanced: Math.abs(totalDebit - totalCredit) < 0.01,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}
