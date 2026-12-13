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

export function evaluateDeliveryNoteTaxTransformation(orderDocs = []) {
  const active = (Array.isArray(orderDocs) ? orderDocs : []).filter((d) => {
    if (!d) return false;
    const st = String(d.status || "issued").toLowerCase();
    return st !== "voided" && st !== "superseded" && d.isLatestVersion !== false;
  });

  const dnDocs = active.filter((d) => d.docType === "DeliveryNote");
  const taxDocs = active.filter((d) => d.docType === "Tawoos" || d.docType === "PL");

  const dnTotal = r2(
    dnDocs.reduce((sum, d) => sum + Math.abs(extractInvoiceGlTotals(d).grandTotal), 0)
  );
  const endorsedTaxTotal = r2(
    taxDocs.reduce((sum, d) => sum + Math.abs(extractInvoiceGlTotals(d).grandTotal), 0)
  );

  if (taxDocs.length === 0) {
    return {
      hasTaxDocs: false,
      suppressFull: false,
      isPartial: false,
      residualScale: 1,
      residualAmount: dnTotal,
      dnTotal,
      endorsedTaxTotal: 0,
    };
  }

  if (dnDocs.length === 0) {
    return {
      hasTaxDocs: true,
      suppressFull: true,
      isPartial: false,
      residualScale: 0,
      residualAmount: 0,
      dnTotal: 0,
      endorsedTaxTotal,
    };
  }

  const hasPartialFlag = taxDocs.some(
    (d) => String(d.transformationMode || "").toLowerCase() === "partial"
  );
  if ((hasPartialFlag || endorsedTaxTotal > 0.01) && dnTotal > 0.01 && endorsedTaxTotal < dnTotal - 0.01) {
    const residualAmount = r2(Math.max(0, dnTotal - endorsedTaxTotal));
    const residualScale = residualAmount / dnTotal;
    const isPartial = residualScale > 0.001;
    return {
      hasTaxDocs: true,
      suppressFull: !isPartial,
      isPartial,
      residualScale: isPartial ? residualScale : 0,
      residualAmount: isPartial ? residualAmount : 0,
      dnTotal,
      endorsedTaxTotal,
    };
  }

  return {
    hasTaxDocs: true,
    suppressFull: true,
    isPartial: false,
    residualScale: 0,
    residualAmount: 0,
    dnTotal,
    endorsedTaxTotal,
  };
}

export function shouldSuppressDeliveryNoteGl(orderDocs = []) {
  return evaluateDeliveryNoteTaxTransformation(orderDocs).suppressFull;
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
  const transformInfo = evaluateDeliveryNoteTaxTransformation(active);
  const billableDocs = active.filter((d) => !(transformInfo.suppressFull && d.docType === "DeliveryNote"));

  let totalInvoicedAmount = 0;
  let paidAmount = 0;
  billableDocs.forEach((d) => {
    const totals = extractInvoiceGlTotals(d);
    const scale =
      transformInfo.isPartial && d.docType === "DeliveryNote" ? transformInfo.residualScale : 1;
    const gt = r2(totals.grandTotal * scale);
    totalInvoicedAmount = r2(totalInvoicedAmount + gt);
    const docPaid =
      d.paidAmount !== undefined && d.paidAmount !== null
        ? Number(d.paidAmount)
        : computeInvoicePaymentRollup(totals.grandTotal, d.paymentAllocations || []).paidAmount;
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
  {
    accountingLinks = {},
    actorName = "System",
    nowIso = new Date().toISOString(),
    isReturnOrder = false,
    residualScale = 1,
  } = {}
) {
  const docId = String(invData.docId || invData.id || "").trim();
  if (!docId) {
    throw new Error("Invoice docId is required to build a sales journal entry.");
  }

  const docType = String(invData.docType || "Tawoos").trim();
  const isDN = docType === "DeliveryNote";
  const isTaxOfficial = !isDN;
  const effScale = isDN && residualScale > 0 && residualScale < 0.9999 ? Number(residualScale) : 1;
  const isPartialResidual = isDN && effScale < 0.9999;

  const rawTotals = extractInvoiceGlTotals(invData);
  const netTotal = r2(Math.abs(rawTotals.netTotal) * effScale);
  const vatTotal = r2(Math.abs(rawTotals.vatTotal) * effScale);
  const whtTotal = r2(Math.abs(rawTotals.whtTotal) * effScale);
  const grandTotal = r2(Math.abs(rawTotals.grandTotal) * effScale);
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

  const revenueCode = isReturnOrder
    ? accountingLinks?.salesReturnsAccount?.primaryCode ||
      accountingLinks?.salesReturnsAccount?.code ||
      "4010102"
    : accountingLinks?.salesRevenueAccount?.primaryCode ||
      accountingLinks?.salesRevenueAccount?.code ||
      "4010101";
  const revenueNameAr = isReturnOrder
    ? accountingLinks?.salesReturnsAccount?.nameAr || "مرتجعات ومسموحات المبيعات"
    : accountingLinks?.salesRevenueAccount?.nameAr || "إيراد مبيعات إنتاج تام";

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

  const lines = isReturnOrder
    ? [
        {
          accountCode: revenueCode,
          accountNameAr: revenueNameAr,
          nature: "debit",
          debit: effectiveNetTotal,
          credit: 0,
          subledgerId: null,
          subledgerName: null,
          subledgerType: null,
          notes: `مرتجع مبيعات (إشعار دائن) #${serialClean} (أمر ${orderNo})`,
        },
        ...(vatTotal > 0
          ? [
              {
                accountCode: outputVatCode,
                accountNameAr: outputVatNameAr,
                nature: "debit",
                debit: vatTotal,
                credit: 0,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `عكس ض.ق.م مخرجات 14% — مرتجع #${serialClean}`,
              },
            ]
          : []),
        {
          accountCode: clientsCode,
          accountNameAr: clientsNameAr,
          nature: "credit",
          debit: 0,
          credit: grandTotal,
          subledgerId: clientId,
          subledgerName: clientName || null,
          subledgerType: clientId ? "client" : null,
          notes: `خصم مرتجع مبيعات لحساب العميل #${serialClean} (أمر ${orderNo})`,
        },
        ...(whtTotal > 0
          ? [
              {
                accountCode: whtRecCode,
                accountNameAr: whtRecNameAr,
                nature: "credit",
                debit: 0,
                credit: whtTotal,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `عكس ضريبة أ.ت.ص 1% — مرتجع #${serialClean}`,
              },
            ]
          : []),
      ]
    : [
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
        ...(whtTotal > 0
          ? [
              {
                accountCode: whtRecCode,
                accountNameAr: whtRecNameAr,
                nature: "debit",
                debit: whtTotal,
                credit: 0,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `ضريبة أ.ت.ص 1% مستقطعة — فاتورة #${serialClean}`,
              },
            ]
          : []),
        {
          accountCode: revenueCode,
          accountNameAr: revenueNameAr,
          nature: "credit",
          debit: 0,
          credit: effectiveNetTotal,
          subledgerId: null,
          subledgerName: null,
          subledgerType: null,
          notes: `${isDN ? "إيراد مبيعات إذن تسليم" : "إيراد مبيعات فاتورة ضريبية"} #${serialClean}`,
        },
        ...(vatTotal > 0
          ? [
              {
                accountCode: outputVatCode,
                accountNameAr: outputVatNameAr,
                nature: "credit",
                debit: 0,
                credit: vatTotal,
                subledgerId: null,
                subledgerName: null,
                subledgerType: null,
                notes: `ض.ق.م مخرجات 14% — فاتورة #${serialClean}`,
              },
            ]
          : []),
      ];

  const totalDebit = r2(lines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCredit = r2(lines.reduce((s, l) => s + Number(l.credit || 0), 0));
  const jeId = `JE-SINV-${docId}`;
  const etaSt = String(invData.etaStatus || "").toLowerCase();

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: isReturnOrder
      ? "sales_return_credit_note"
      : isPartialResidual
      ? "sales_delivery_note_partial_residual"
      : "sales_invoice",
    sourceDocId: docId,
    orderId: String(invData.orderId || "").trim(),
    orderNo,
    docType,
    docLabelAr: isReturnOrder
      ? "إشعار دائن / مرتجع مبيعات عملاء"
      : isPartialResidual
      ? "متبقي إذن تسليم (تحويل ضريبي جزئي)"
      : isDN
      ? "إذن تسليم مبيعات"
      : "فاتورة مبيعات ضريبية",
    docLabelEn: isReturnOrder
      ? "Sales Return Credit Note"
      : isPartialResidual
      ? "Delivery Note Residual (Partial Tax Transform)"
      : isDN
      ? "Sales Delivery Note"
      : "Tax Sales Invoice",
    entryDate,
    descriptionAr: isReturnOrder
      ? `قيد مرتجع مبيعات وإشعار دائن #${serialClean} — ${clientName || "عميل"} (أمر ${orderNo})`
      : isPartialResidual
      ? `قيد متبقي إذن تسليم #${serialClean} بعد تحويل ضريبي جزئي (${Math.round(effScale * 100)}%) — ${clientName || "عميل"} (أمر ${orderNo})`
      : `${isDN ? "قيد إثبات مبيعات إذن تسليم" : "قيد إثبات مبيعات فاتورة ضريبية"} #${serialClean} — ${clientName || "عميل"} (أمر ${orderNo})`,
    descriptionEn: isReturnOrder
      ? `Sales Return Credit Note #${serialClean} — ${clientName || "Client"} (SO-${orderNo})`
      : `${isDN ? "Sales Delivery Note" : "Tax Invoice"} #${serialClean} — ${clientName || "Client"} (SO-${orderNo})`,
    referenceNumber: isReturnOrder
      ? `CN-RET-${serialClean}`
      : isDN
      ? `DN-${serialClean}`
      : `INV-${serialClean}`,
    clientId: clientId || "",
    clientName,
    subLedgerId: clientId || "",
    subLedgerName: clientName,
    ...(isReturnOrder
      ? { creditNoteNumber: serialClean, creditNoteDate: entryDate }
      : {
          taxInvoiceNumber: isTaxOfficial ? serialClean : "",
          taxInvoiceDate: isTaxOfficial ? entryDate : "",
          deliveryNoteNumber: isDN ? serialClean : "",
        }),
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

export function computeInvoiceCogsFromTrip(
  invData = {},
  { tripSkuCostsByCol = {}, fallbackOpeningCostsByCode = {} } = {}
) {
  const lines = Array.isArray(invData.modelSnapshot?.lines)
    ? invData.modelSnapshot.lines
    : Array.isArray(invData.lines)
    ? invData.lines
    : [];

  let totalCogs = 0;
  const lineBreakdown = [];

  lines.forEach((line) => {
    if (!line) return;
    // Verified: qty, bonus, totalQty in Tawoos sales orders & invoices are already in LARGE UNITS (cartons)
    const qtyCartons = Math.max(
      0,
      Number(
        line.totalQty !== undefined
          ? line.totalQty
          : Number(line.qty || 0) + Number(line.bonus || 0)
      )
    );
    if (qtyCartons <= 0) return;

    const prodCode = String(
      line.productCode || line.code || line.productId || ""
    ).trim();
    const prodId = String(line.productId || prodCode).trim();
    const optSuffix = String(
      line.packagingOptionSuffix || line.optionSuffix || "A"
    ).trim();

    let unitCostPerLarge = 0;
    let costSource = "none";

    const exactKey = `${prodCode}::${optSuffix}`;
    if (
      tripSkuCostsByCol?.[exactKey] &&
      Number(tripSkuCostsByCol[exactKey].weightedCostPerLarge || 0) > 0
    ) {
      unitCostPerLarge = Number(tripSkuCostsByCol[exactKey].weightedCostPerLarge);
      costSource = "trip_pallet_exact";
    } else if (tripSkuCostsByCol && typeof tripSkuCostsByCol === "object") {
      const matchedEntry = Object.values(tripSkuCostsByCol).find(
        (entry) =>
          entry &&
          Number(entry.weightedCostPerLarge || 0) > 0 &&
          ((prodCode && String(entry.productCode || "") === prodCode) ||
            (prodId && String(entry.productId || "") === prodId))
      );
      if (matchedEntry) {
        unitCostPerLarge = Number(matchedEntry.weightedCostPerLarge);
        costSource = "trip_pallet_sku_fallback";
      }
    }

    if (unitCostPerLarge <= 0) {
      const obCost =
        Number(fallbackOpeningCostsByCode?.[exactKey] || 0) ||
        Number(fallbackOpeningCostsByCode?.[prodCode] || 0) ||
        Number(fallbackOpeningCostsByCode?.[prodId] || 0) ||
        0;
      if (obCost > 0) {
        unitCostPerLarge = obCost;
        costSource = "opening_stock_fallback";
      }
    }

    const lineCogs = r2(qtyCartons * unitCostPerLarge);
    if (lineCogs > 0) {
      totalCogs = r2(totalCogs + lineCogs);
    }

    lineBreakdown.push({
      productCode: prodCode,
      productId: prodId,
      optionSuffix: optSuffix,
      qtyCartons,
      unitCostPerLarge,
      lineCogs,
      costSource,
    });
  });

  return {
    totalCogs: r2(totalCogs),
    lineBreakdown,
  };
}

function resolveSalesCogsAccount(accountingLinks = {}) {
  return (
    accountingLinks?.cogsAccount?.primaryCode ||
    accountingLinks?.cogsAccount?.code ||
    accountingLinks?.rawMaterialsPurchasesAccount?.primaryCode ||
    accountingLinks?.rawMaterialsPurchasesAccount?.code ||
    "3010101"
  );
}

export function buildSalesCogsJournalEntry(
  invData = {},
  {
    totalCogs = 0,
    lineBreakdown = [],
    accountingLinks = {},
    actorName = "System",
    nowIso = new Date().toISOString(),
    residualScale = 1,
  } = {}
) {
  const docType = String(invData.docType || "Tawoos").trim();
  const isDN = docType === "DeliveryNote";
  const effScale = isDN && residualScale > 0 && residualScale < 0.9999 ? Number(residualScale) : 1;
  const cogsAmt = r2(totalCogs * effScale);
  if (cogsAmt <= 0) return null;

  const docId = String(invData.docId || invData.id || "").trim();
  if (!docId) {
    throw new Error("Invoice docId is required to build a sales COGS journal entry.");
  }

  const isTaxOfficial = !isDN;

  const cogsCode = resolveSalesCogsAccount(accountingLinks);
  const cogsNameAr = "تكلفة البضاعة المباعة (المبيعات)";

  const fgInvCode =
    accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
    accountingLinks?.finishedGoodsInventoryAccount?.code ||
    "1020203";
  const fgInvNameAr =
    accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";

  const clientId = invData.clientId ? String(invData.clientId).trim() : null;
  const clientName = String(
    invData.clientName || invData.modelSnapshot?.buyer?.nameAr || ""
  ).trim();
  const serialClean = String(invData.serialNo || "").trim();
  const orderNo = String(invData.orderNo || invData.orderId || "").trim();
  const entryDate = String(invData.invoiceDate || nowIso.slice(0, 10)).slice(0, 10);
  const jeId = `JE-COGS-${docId}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "sales_invoice_cogs",
    sourceDocId: docId,
    orderId: String(invData.orderId || "").trim(),
    orderNo,
    docType,
    docLabelAr: isDN ? "قيد تكلفة مبيعات (إذن تسليم)" : "قيد تكلفة البضاعة المباعة (ضريبي)",
    docLabelEn: isDN ? "COGS Recognition (Delivery Note)" : "COGS Recognition (Tax Invoice)",
    entryDate,
    descriptionAr: `إثبات تكلفة البضاعة المباعة — ${isDN ? "إذن تسليم" : "فاتورة"} #${serialClean} (${clientName || "عميل"} • أمر ${orderNo})`,
    descriptionEn: `COGS for ${isDN ? "Delivery Note" : "Tax Invoice"} #${serialClean} — ${clientName || "Client"} (SO-${orderNo})`,
    referenceNumber: isDN ? `COGS-DN-${serialClean}` : `COGS-INV-${serialClean}`,
    clientId: clientId || "",
    clientName,
    subLedgerId: clientId || "",
    subLedgerName: clientName,
    status: "posted",
    isTaxOfficial,
    cogsBreakdown: lineBreakdown,
    financials: { totalCogs: cogsAmt },
    lines: [
      {
        accountCode: cogsCode,
        accountNameAr: cogsNameAr,
        nature: "debit",
        debit: cogsAmt,
        credit: 0,
        subledgerId: null,
        subledgerName: null,
        subledgerType: null,
        notes: `تكلفة مبيعات #${serialClean} (أمر ${orderNo})`,
      },
      {
        accountCode: fgInvCode,
        accountNameAr: fgInvNameAr,
        nature: "credit",
        debit: 0,
        credit: cogsAmt,
        subledgerId: null,
        subledgerName: null,
        subledgerType: null,
        notes: `صرف مخزون إنتاج تام بتكلفة الباليتات — #${serialClean}`,
      },
    ],
    totalDebit: cogsAmt,
    totalCredit: cogsAmt,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildSalesCogsAdjustmentJournalEntry(
  invData = {},
  {
    deltaCogs = 0,
    prevCogs = 0,
    nextCogs = 0,
    lineBreakdown = [],
    accountingLinks = {},
    actorName = "System",
    nowIso = new Date().toISOString(),
    jeIdOverride = "",
  } = {}
) {
  const delta = r2(deltaCogs);
  if (Math.abs(delta) < 0.01) return null;

  const docId = String(invData.docId || invData.id || "").trim();
  if (!docId) {
    throw new Error("Invoice docId is required to build a COGS adjustment JE.");
  }

  const docType = String(invData.docType || "Tawoos").trim();
  const isTaxOfficial = docType !== "DeliveryNote";
  const isIncrease = delta > 0;
  const absAmt = r2(Math.abs(delta));

  const cogsCode = resolveSalesCogsAccount(accountingLinks);
  const cogsNameAr = "تكلفة البضاعة المباعة (المبيعات)";
  const fgInvCode =
    accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
    accountingLinks?.finishedGoodsInventoryAccount?.code ||
    "1020203";
  const fgInvNameAr =
    accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";

  const clientId = invData.clientId ? String(invData.clientId).trim() : null;
  const clientName = String(invData.clientName || invData.modelSnapshot?.buyer?.nameAr || "").trim();
  const serialClean = String(invData.serialNo || "").trim();
  const orderNo = String(invData.orderNo || invData.orderId || "").trim();
  const stamp = nowIso.replace(/[-:.TZ]/g, "").slice(8, 14);
  const jeId = jeIdOverride || `JE-COGS-ADJ-${docId}-${stamp}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "sales_invoice_cogs_adjustment",
    sourceDocId: docId,
    orderId: String(invData.orderId || "").trim(),
    orderNo,
    docType,
    docLabelAr: "قيد تسوية تكلفة المبيعات بعد تخصيص الباليتات",
    docLabelEn: "Deferred Pallet / Pending Stock COGS Adjustment",
    entryDate: nowIso.slice(0, 10),
    descriptionAr: `تسوية تكلفة مبيعات #${serialClean} (أمر ${orderNo}) من ${r2(prevCogs)} إلى ${r2(nextCogs)} (${isIncrease ? "+" : "-"}${absAmt} ج.م)`,
    descriptionEn: `COGS adjustment for #${serialClean} (SO-${orderNo}): ${r2(prevCogs)} -> ${r2(nextCogs)}`,
    referenceNumber: `COGS-ADJ-${serialClean || docId}`,
    clientId: clientId || "",
    clientName,
    subLedgerId: clientId || "",
    subLedgerName: clientName,
    status: "posted",
    isTaxOfficial,
    cogsBreakdown: lineBreakdown,
    financials: { deltaCogs: delta, prevCogs: r2(prevCogs), nextCogs: r2(nextCogs) },
    lines: isIncrease
      ? [
          {
            accountCode: cogsCode,
            accountNameAr: cogsNameAr,
            nature: "debit",
            debit: absAmt,
            credit: 0,
            notes: `زيادة تكلفة المبيعات بعد تخصيص باليتات #${serialClean}`,
          },
          {
            accountCode: fgInvCode,
            accountNameAr: fgInvNameAr,
            nature: "credit",
            debit: 0,
            credit: absAmt,
            notes: `تسوية مخزون التام بتكلفة الباليتات الفعلية #${serialClean}`,
          },
        ]
      : [
          {
            accountCode: fgInvCode,
            accountNameAr: fgInvNameAr,
            nature: "debit",
            debit: absAmt,
            credit: 0,
            notes: `رد فرق تكلفة مخزون التام بعد تخصيص باليتات #${serialClean}`,
          },
          {
            accountCode: cogsCode,
            accountNameAr: cogsNameAr,
            nature: "credit",
            debit: 0,
            credit: absAmt,
            notes: `تخفيض تكلفة المبيعات بتكلفة الباليتات الفعلية #${serialClean}`,
          },
        ],
    totalDebit: absAmt,
    totalCredit: absAmt,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildSalesReturnOrderCreditNoteJournalEntry(
  orderData = {},
  { accountingLinks = {}, actorName = "System", nowIso = new Date().toISOString() } = {}
) {
  const orderId = String(orderData.id || "").trim();
  if (!orderId) return null;

  const rawTotals = extractInvoiceGlTotals(orderData);
  const netTotal = Math.abs(rawTotals.netTotal);
  const vatTotal = Math.abs(rawTotals.vatTotal);
  const whtTotal = Math.abs(rawTotals.whtTotal);
  const grandTotal = Math.abs(rawTotals.grandTotal);
  if (grandTotal <= 0 && netTotal <= 0) return null;

  const serialClean = String(orderData.serial || orderId).trim();
  const isTaxOfficial = orderData.hasTax !== false && orderData.isTaxOfficial !== false;

  const syntheticInv = {
    docId: orderId,
    id: orderId,
    orderId,
    orderNo: serialClean,
    serialNo: serialClean,
    docType: isTaxOfficial ? "Tawoos" : "DeliveryNote",
    invoiceDate: orderData.invoiceDate || orderData.loadingDate || nowIso.slice(0, 10),
    clientId: orderData.clientId || "",
    clientName: orderData.clientName || orderData.clientNameAr || "",
    totals: { netTotal, vatTotal, whtTotal, grandTotal },
  };
  const je = buildSalesInvoiceJournalEntry(syntheticInv, {
    accountingLinks,
    actorName,
    nowIso,
    isReturnOrder: true,
  });
  je.id = `JE-SRET-ORD-${orderId}`;
  je.entryNumber = je.id;
  je.isTaxOfficial = isTaxOfficial;
  return je;
}

export function buildSalesReturnCogsJournalEntry(
  docOrOrderData = {},
  {
    jeId = "",
    totalCogs = 0,
    lineBreakdown = [],
    accountingLinks = {},
    actorName = "System",
    nowIso = new Date().toISOString(),
  } = {}
) {
  const cogsAmt = r2(totalCogs);
  if (cogsAmt <= 0) return null;

  const sourceId = String(docOrOrderData.docId || docOrOrderData.id || "").trim();
  if (!sourceId) return null;

  const docType = String(docOrOrderData.docType || "").trim();
  const isTaxOfficial =
    docType !== ""
      ? docType !== "DeliveryNote"
      : docOrOrderData.hasTax !== false && docOrOrderData.isTaxOfficial !== false;

  const cogsCode = resolveSalesCogsAccount(accountingLinks);
  const cogsNameAr = "تكلفة البضاعة المباعة (المبيعات)";
  const fgInvCode =
    accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
    accountingLinks?.finishedGoodsInventoryAccount?.code ||
    "1020203";
  const fgInvNameAr =
    accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";

  const clientId = docOrOrderData.clientId ? String(docOrOrderData.clientId).trim() : null;
  const clientName = String(
    docOrOrderData.clientName || docOrOrderData.clientNameAr || docOrOrderData.modelSnapshot?.buyer?.nameAr || ""
  ).trim();
  const serialClean = String(docOrOrderData.serialNo || docOrOrderData.serial || sourceId).trim();
  const orderNo = String(docOrOrderData.orderNo || docOrOrderData.orderId || serialClean).trim();
  const entryDate = String(
    docOrOrderData.invoiceDate || docOrOrderData.loadingDate || nowIso.slice(0, 10)
  ).slice(0, 10);
  const resolvedJeId = jeId || `JE-RET-COGS-${sourceId}`;

  return {
    id: resolvedJeId,
    entryNumber: resolvedJeId,
    sourceDocType: "sales_return_cogs",
    sourceDocId: sourceId,
    orderId: String(docOrOrderData.orderId || sourceId).trim(),
    orderNo,
    docType: docType || (isTaxOfficial ? "Tawoos" : "DeliveryNote"),
    docLabelAr: "قيد رد تكلفة البضاعة المرتجعة للمخزن التام",
    docLabelEn: "Sales Return FG Inventory & COGS Reversal",
    entryDate,
    descriptionAr: `رد تكلفة مرتجع مبيعات إلى مخزون التام — أمر #${orderNo} (${clientName || "عميل"})`,
    descriptionEn: `Sales return COGS reversal to FG inventory — SO-${orderNo}`,
    referenceNumber: `RET-COGS-${serialClean}`,
    clientId: clientId || "",
    clientName,
    subLedgerId: clientId || "",
    subLedgerName: clientName,
    status: "posted",
    isTaxOfficial,
    cogsBreakdown: lineBreakdown,
    financials: { totalCogs: cogsAmt },
    lines: [
      {
        accountCode: fgInvCode,
        accountNameAr: fgInvNameAr,
        nature: "debit",
        debit: cogsAmt,
        credit: 0,
        notes: `رد بضاعة مرتجعة من العميل إلى مخزون الإنتاج التام — أمر ${orderNo}`,
      },
      {
        accountCode: cogsCode,
        accountNameAr: cogsNameAr,
        nature: "credit",
        debit: 0,
        credit: cogsAmt,
        notes: `تخفيض تكلفة البضاعة المباعة بمرتجع المبيعات — أمر ${orderNo}`,
      },
    ],
    totalDebit: cogsAmt,
    totalCredit: cogsAmt,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildReturnWriteOffJournalEntry({
  tripId,
  existing = {},
  payload = {},
  fallbackCostsByCol = {},
  reason = "",
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  const retByCol = payload?.returnByCol || existing?.returnByCol || {};
  const cols =
    Array.isArray(payload?.columns) && payload.columns.length > 0
      ? payload.columns
      : Array.isArray(existing?.columns)
      ? existing.columns
      : [];
  const tripCosts = {
    ...(existing?.tripSkuCostsByCol || {}),
    ...(payload?.tripSkuCostsByCol || {}),
  };

  let shortageVal = 0;
  let surplusVal = 0;

  Object.entries(retByCol).forEach(([colKey, cell]) => {
    if (!cell) return;
    const expectedTotal =
      Number(cell.expectedExtras || 0) + Number(cell.expectedClientReturns || 0);
    const receivedTotal =
      Number(cell.whReceivedExtras || 0) + Number(cell.whReceivedClientReturns || 0);
    const diffQty = expectedTotal - receivedTotal; // positive = missing stock (shortage), negative = extra stock (surplus)
    if (Math.abs(diffQty) <= 0.001) return;

    const col = cols.find((c) => c?.colKey === colKey) || {};
    const skuCode = String(colKey).split("::")[0] || "";
    const unitCost =
      Number(tripCosts[colKey]?.weightedCostPerLarge || 0) ||
      Number(col.weightedCostPerLarge || 0) ||
      Number(fallbackCostsByCol[colKey] || 0) ||
      Number(fallbackCostsByCol[skuCode] || 0) ||
      0;
    if (unitCost <= 0) return;

    const lineVal = r2(Math.abs(diffQty) * unitCost);
    if (diffQty > 0) shortageVal = r2(shortageVal + lineVal);
    else surplusVal = r2(surplusVal + lineVal);
  });

  if (shortageVal < 0.01 && surplusVal < 0.01) return null;

  const fgInvCode =
    accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
    accountingLinks?.finishedGoodsInventoryAccount?.code ||
    "1020203";
  const fgInvNameAr =
    accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";
  const shortageCode =
    accountingLinks?.fgStocktakeShortageAccount?.primaryCode ||
    accountingLinks?.fgStocktakeShortageAccount?.code ||
    "3020210";
  const shortageNameAr = "عجز وفروق تسوية مرتجعات ومخزون المنتج التام";
  const surplusCode =
    accountingLinks?.fgStocktakeSurplusAccount?.primaryCode ||
    accountingLinks?.fgStocktakeSurplusAccount?.code ||
    "4010205";
  const surplusNameAr = "أرباح وفروق تسوية مرتجعات ومخزون المنتج التام";

  const lines = [];
  if (shortageVal >= 0.01) {
    lines.push({
      accountCode: shortageCode,
      accountNameAr: shortageNameAr,
      nature: "debit",
      debit: shortageVal,
      credit: 0,
      notes: `إعدام / تسوية عجز مرتجع رحلة #${payload.loadingOrderNumber || tripId}${reason ? ` — ${reason}` : ""}`,
    });
    lines.push({
      accountCode: fgInvCode,
      accountNameAr: fgInvNameAr,
      nature: "credit",
      debit: 0,
      credit: shortageVal,
      notes: `تخفيض مخزون التام بقيمة العجز المفقود في المرتجع (${tripId})`,
    });
  }
  if (surplusVal >= 0.01) {
    lines.push({
      accountCode: fgInvCode,
      accountNameAr: fgInvNameAr,
      nature: "debit",
      debit: surplusVal,
      credit: 0,
      notes: `إثبات زيادة فعلية مستلمة بمرتجع رحلة #${payload.loadingOrderNumber || tripId}`,
    });
    lines.push({
      accountCode: surplusCode,
      accountNameAr: surplusNameAr,
      nature: "credit",
      debit: 0,
      credit: surplusVal,
      notes: `أرباح فروقات استلام مرتجع رحلة (${tripId})`,
    });
  }

  const totalDebit = r2(shortageVal + surplusVal);
  const jeId = `JE-RET-WO-${tripId}`;
  const entryDate = String(
    payload.stockReturnDate || payload.loadingDate || existing.loadingDate || nowIso.slice(0, 10)
  ).slice(0, 10);

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "truck_return_writeoff",
    sourceDocId: tripId,
    docLabelAr: "قيد تسوية وإعدام فروقات مرتجع رحلة",
    docLabelEn: "Truck Return Discrepancy Write-Off JE",
    entryDate,
    descriptionAr: `تسوية إدارية لفروقات مرتجع تحميل #${payload.loadingOrderNumber || tripId} — عجز: ${shortageVal} ج.م | زيادة: ${surplusVal} ج.م`,
    descriptionEn: `Return discrepancy write-off for trip ${tripId}: Shortage=${shortageVal}, Surplus=${surplusVal}`,
    referenceNumber: `RET-WO-${payload.loadingOrderNumber || tripId}`,
    status: "posted",
    isReversed: false,
    isTaxOfficial: false,
    financials: {
      shortageValue: shortageVal,
      surplusValue: surplusVal,
    },
    lines,
    totalDebit,
    totalCredit: totalDebit,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}
