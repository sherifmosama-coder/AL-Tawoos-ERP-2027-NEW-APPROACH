/**
 * Pure Journal Entry Builders for Raw Materials Direct Stock Adjustments
 * and Physical Stock Count Reconciliations (`I2`).
 */

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export function buildDirectRawAdjustmentJournalEntry({
  adjId,
  receiptPayload = {},
  ledgerPayload = {},
  financialImpact = 0,
  affectSupplierBalance = false,
  supplierId = "",
  isTaxOfficial = false,
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  const variance = Number(ledgerPayload.variance ?? receiptPayload?.lines?.[0]?.variance ?? 0);
  const unitPrice = Number(ledgerPayload.unitPrice ?? receiptPayload?.lines?.[0]?.unitPrice ?? 0);
  const rawImpact = Number(financialImpact || ledgerPayload.financialImpact || variance * unitPrice || 0);
  const absAmount = r2(Math.abs(rawImpact));
  if (variance === 0 || absAmount < 0.01 || !adjId) return null;

  const isSurplus = variance > 0;
  const rmCode =
    accountingLinks?.rawMaterialsInventoryAccount?.primaryCode ||
    accountingLinks?.rawMaterialsInventoryAccount?.code ||
    "1020201";
  const rmNameAr = accountingLinks?.rawMaterialsInventoryAccount?.nameAr || "مخزون المواد الخام";

  const supCode =
    accountingLinks?.suppliersAccount?.primaryCode ||
    accountingLinks?.suppliersAccount?.code ||
    "2020101";
  const supNameAr = accountingLinks?.suppliersAccount?.nameAr || "موردين خامات";

  const surplusCode =
    accountingLinks?.rawStocktakeSurplusAccount?.primaryCode ||
    accountingLinks?.cashDiscrepancyAccount?.primaryCode ||
    "4010204";
  const surplusNameAr = "أرباح وفروق تسوية الجرد والمخزون";

  const shortageCode =
    accountingLinks?.rawStocktakeShortageAccount?.primaryCode ||
    "3020209";
  const shortageNameAr = "عجز وفروق تسوية جرد المخزون";

  const itemName = ledgerPayload.materialNameAr || ledgerPayload.variantCode || ledgerPayload.itemId || "خامة";
  const lotNo = ledgerPayload.lotNumber || "-";
  const entryDate = String(receiptPayload.receiptDate || ledgerPayload.receiptDate || nowIso.slice(0, 10)).slice(0, 10);
  const linkToSupplier = Boolean(affectSupplierBalance && supplierId);
  const supplierName = String(ledgerPayload.supplierName || receiptPayload.supplierName || supplierId || "").trim();

  const jeId = `JE-RADJ-${adjId}`;
  const lines = [];

  if (isSurplus) {
    lines.push({
      accountCode: rmCode,
      accountNameAr: rmNameAr,
      nature: "debit",
      debit: absAmount,
      credit: 0,
      subledgerId: null,
      subledgerName: null,
      subledgerType: null,
      notes: `زيادة رصيد خامات تسوية مباشرة (${itemName} • لوط ${lotNo})`,
    });
    lines.push({
      accountCode: linkToSupplier ? supCode : surplusCode,
      accountNameAr: linkToSupplier ? supNameAr : surplusNameAr,
      nature: "credit",
      debit: 0,
      credit: absAmount,
      subledgerType: linkToSupplier ? "supplier" : null,
      subledgerId: linkToSupplier ? supplierId : null,
      subledgerName: linkToSupplier ? supplierName : null,
      notes: linkToSupplier
        ? `تعديل رصيد المورد عن تسوية زيادة خامات (${adjId})`
        : `أرباح تسوية زيادة جرد خامات (${adjId})`,
    });
  } else {
    lines.push({
      accountCode: linkToSupplier ? supCode : shortageCode,
      accountNameAr: linkToSupplier ? supNameAr : shortageNameAr,
      nature: "debit",
      debit: absAmount,
      credit: 0,
      subledgerType: linkToSupplier ? "supplier" : null,
      subledgerId: linkToSupplier ? supplierId : null,
      subledgerName: linkToSupplier ? supplierName : null,
      notes: linkToSupplier
        ? `خصم عجز خامات على حساب المورد (${adjId})`
        : `مصروف عجز تسوية جرد خامات (${adjId})`,
    });
    lines.push({
      accountCode: rmCode,
      accountNameAr: rmNameAr,
      nature: "credit",
      debit: 0,
      credit: absAmount,
      subledgerId: null,
      subledgerName: null,
      subledgerType: null,
      notes: `تخفيض رصيد خامات بعجز تسوية مباشرة (${itemName} • لوط ${lotNo})`,
    });
  }

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "raw_stock_adjustment",
    sourceDocId: adjId,
    docLabelAr: isSurplus ? "قيد تسوية زيادة خامات مباشرة" : "قيد تسوية عجز خامات مباشرة",
    docLabelEn: isSurplus ? "Direct Raw Material Surplus Adjustment" : "Direct Raw Material Deficit Adjustment",
    entryDate,
    descriptionAr: `تسوية مخزنية مباشرة (${adjId}) — ${itemName} (${isSurplus ? "+" : ""}${variance})`,
    descriptionEn: `Direct raw stock adjustment (${adjId}): ${variance}`,
    referenceNumber: adjId,
    supplierId: linkToSupplier ? supplierId : "",
    supplierName: linkToSupplier ? supplierName : "",
    subLedgerId: linkToSupplier ? supplierId : "",
    subLedgerName: linkToSupplier ? supplierName : "",
    status: "posted",
    isReversed: false,
    isTaxOfficial: Boolean(isTaxOfficial || receiptPayload.isTaxOfficial),
    financials: {
      surplusValue: isSurplus ? absAmount : 0,
      shortageValue: isSurplus ? 0 : absAmount,
      variance,
    },
    lines,
    totalDebit: absAmount,
    totalCredit: absAmount,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildRawStockCountBatchJournalEntry({
  sessionId,
  todayCompact,
  todayStr,
  surplusTotal = 0,
  shortageTotal = 0,
  approvedCount = 0,
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
  jeIdOverride = "",
} = {}) {
  const surplusVal = r2(Math.max(0, surplusTotal));
  const shortageVal = r2(Math.max(0, shortageTotal));
  if ((surplusVal < 0.01 && shortageVal < 0.01) || !sessionId) return null;

  const rmCode =
    accountingLinks?.rawMaterialsInventoryAccount?.primaryCode ||
    accountingLinks?.rawMaterialsInventoryAccount?.code ||
    "1020201";
  const rmNameAr = accountingLinks?.rawMaterialsInventoryAccount?.nameAr || "مخزون المواد الخام";

  const surplusCode =
    accountingLinks?.rawStocktakeSurplusAccount?.primaryCode ||
    accountingLinks?.cashDiscrepancyAccount?.primaryCode ||
    "4010204";
  const surplusNameAr = "أرباح وفروق تسوية الجرد والمخزون";

  const shortageCode =
    accountingLinks?.rawStocktakeShortageAccount?.primaryCode ||
    "3020209";
  const shortageNameAr = "عجز وفروق تسوية جرد المخزون";

  const lines = [];
  if (surplusVal >= 0.01) {
    lines.push({
      accountCode: rmCode,
      accountNameAr: rmNameAr,
      nature: "debit",
      debit: surplusVal,
      credit: 0,
      notes: `فائض جرد خامات فعلي (جلسة ${sessionId})`,
    });
    lines.push({
      accountCode: surplusCode,
      accountNameAr: surplusNameAr,
      nature: "credit",
      debit: 0,
      credit: surplusVal,
      notes: `أرباح تسوية فائض جرد خامات (جلسة ${sessionId})`,
    });
  }
  if (shortageVal >= 0.01) {
    lines.push({
      accountCode: shortageCode,
      accountNameAr: shortageNameAr,
      nature: "debit",
      debit: shortageVal,
      credit: 0,
      notes: `مصروف تسوية عجز جرد خامات (جلسة ${sessionId})`,
    });
    lines.push({
      accountCode: rmCode,
      accountNameAr: rmNameAr,
      nature: "credit",
      debit: 0,
      credit: shortageVal,
      notes: `تخفيض مخزون الخامات بعجز الجرد (جلسة ${sessionId})`,
    });
  }

  const totalDebit = r2(surplusVal + shortageVal);
  const stamp = nowIso.replace(/[-:.TZ]/g, "").slice(8, 14);
  const jeId = jeIdOverride || `JE-RST-${todayCompact}-${sessionId}-${stamp}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "raw_stock_count",
    sourceDocId: sessionId,
    docLabelAr: "قيد تسوية فروقات جرد المواد الخام",
    docLabelEn: "Raw Material Physical Stock Count Variance JE",
    entryDate: String(todayStr || nowIso.slice(0, 10)).slice(0, 10),
    descriptionAr: `تسوية فروقات جرد المواد الخام (جلسة ${sessionId} • ${approvedCount} بند) — فائض: ${surplusVal} ج.م | عجز: ${shortageVal} ج.م`,
    descriptionEn: `Raw material stock count variance (${sessionId}): +${surplusVal} / -${shortageVal}`,
    referenceNumber: sessionId,
    status: "posted",
    isReversed: false,
    isTaxOfficial: false,
    financials: {
      surplusValue: surplusVal,
      shortageValue: shortageVal,
      netVarianceValue: r2(surplusVal - shortageVal),
      approvedCount,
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
