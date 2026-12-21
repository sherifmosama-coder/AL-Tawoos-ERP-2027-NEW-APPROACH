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

export function buildSparePartsConsumptionJournalEntry({
  voucherId,
  processedLines = [],
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  if (!voucherId || !Array.isArray(processedLines) || processedLines.length === 0) return null;

  let totalCost = 0;
  processedLines.forEach((l) => {
    const qty = Math.abs(Number(l?.qty) || 0);
    const unitCost = Math.max(0, Number(l?.unitCost) || 0);
    totalCost = r2(totalCost + r2(qty * unitCost));
  });
  if (totalCost < 0.01) return null;

  const expenseCode =
    accountingLinks?.maintenanceExpenseAccount?.primaryCode ||
    accountingLinks?.maintenanceExpenseAccount?.code ||
    "3010204";
  const expenseNameAr = accountingLinks?.maintenanceExpenseAccount?.nameAr || "مصروف صيانة وتشغيل";

  const rmCode =
    accountingLinks?.rawMaterialsInventoryAccount?.primaryCode ||
    accountingLinks?.rawMaterialsInventoryAccount?.code ||
    "1020201";
  const rmNameAr = accountingLinks?.rawMaterialsInventoryAccount?.nameAr || "مخزون المواد الخام وقطع الغيار";

  const firstDate = String(processedLines[0]?.issueDate || nowIso.slice(0, 10)).slice(0, 10);
  const itemsLabel = processedLines
    .slice(0, 3)
    .map((l) => l.materialNameAr || l.variantCode || l.itemId)
    .join(" + ");
  const jeId = `JE-XISS-${voucherId}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "spare_parts_issue",
    sourceDocId: voucherId,
    docLabelAr: "قيد صرف قطع غيار ومستلزمات صيانة",
    docLabelEn: "Spare Parts & Maintenance Consumption JE",
    entryDate: firstDate,
    descriptionAr: `صرف قطع غيار (${voucherId}) — ${itemsLabel}${processedLines.length > 3 ? ` (+${processedLines.length - 3})` : ""}`,
    descriptionEn: `Spare parts consumption (${voucherId})`,
    referenceNumber: voucherId,
    status: "posted",
    isReversed: false,
    isTaxOfficial: false,
    financials: { totalCost },
    lines: [
      {
        accountCode: expenseCode,
        accountNameAr: expenseNameAr,
        nature: "debit",
        debit: totalCost,
        credit: 0,
        notes: `تحميل مصروف صيانة وقطع غيار (${voucherId})`,
      },
      {
        accountCode: rmCode,
        accountNameAr: rmNameAr,
        nature: "credit",
        debit: 0,
        credit: totalCost,
        notes: `تخفيض رصيد مخزون قطع الغيار (${voucherId})`,
      },
    ],
    totalDebit: totalCost,
    totalCredit: totalCost,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildFloorCleanoutJournalEntry({
  cleanoutId = "",
  materialCode,
  materialNameAr = "",
  retiredActiveTanks = [],
  scrappedVolume = 0,
  flushedVolume = 0,
  fallbackUnitCost = 0,
  reason = "",
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  if (!materialCode) return null;

  let totalCost = 0;
  if (Array.isArray(retiredActiveTanks) && retiredActiveTanks.length > 0) {
    retiredActiveTanks.forEach((t) => {
      const vol = Math.max(0, Number(t?.drainedLiters ?? t?.remainingVolume ?? 0));
      const uc = Number(t?.unitCost || 0) > 0 ? Number(t.unitCost) : Math.max(0, Number(fallbackUnitCost || 0));
      totalCost = r2(totalCost + r2(vol * uc));
    });
  }
  if (totalCost < 0.01) {
    const totalVol = Math.max(0, Number(scrappedVolume || 0)) + Math.max(0, Number(flushedVolume || 0));
    totalCost = r2(totalVol * Math.max(0, Number(fallbackUnitCost || 0)));
  }
  if (totalCost < 0.01) return null;

  const scrapExpenseCode =
    accountingLinks?.rawStocktakeShortageAccount?.primaryCode || "3020209";
  const scrapExpenseNameAr = "هالك وخسائر غسيل خزانات التشغيل (CIP)";

  const wipCode =
    accountingLinks?.wipInventoryAccount?.primaryCode ||
    accountingLinks?.wipInventoryAccount?.code ||
    "1020202";
  const wipNameAr = accountingLinks?.wipInventoryAccount?.nameAr || "مخزون المواد تحت التشغيل";

  const stamp = nowIso.replace(/[-:.TZ]/g, "").slice(0, 14);
  const jeId = cleanoutId ? `JE-CIP-${cleanoutId}` : `JE-CIP-${materialCode}-${stamp}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "cip_cleanout_scrap",
    sourceDocId: cleanoutId || materialCode,
    docLabelAr: "قيد تخريد وهالك غسيل خزانات الصالة (CIP)",
    docLabelEn: "Floor Vessel CIP Cleanout & Scrap JE",
    entryDate: nowIso.slice(0, 10),
    descriptionAr: `غسيل وتصفية خزان ${materialNameAr || materialCode} (هالك: ${scrappedVolume} لتر • تصريف: ${flushedVolume} لتر)${reason ? ` — ${reason}` : ""}`,
    descriptionEn: `CIP Cleanout ${materialCode}: scrapped=${scrappedVolume}L, flushed=${flushedVolume}L`,
    referenceNumber: cleanoutId || `CIP-${materialCode}`,
    status: "posted",
    isReversed: false,
    isTaxOfficial: false,
    financials: { totalCost, scrappedVolume, flushedVolume },
    lines: [
      {
        accountCode: scrapExpenseCode,
        accountNameAr: scrapExpenseNameAr,
        nature: "debit",
        debit: totalCost,
        credit: 0,
        notes: `خسائر/هالك تصفية وغسيل خزان ${materialCode}`,
      },
      {
        accountCode: wipCode,
        accountNameAr: wipNameAr,
        nature: "credit",
        debit: 0,
        credit: totalCost,
        notes: `تخفيض رصيد تحت التشغيل بغسيل خزان ${materialCode}`,
      },
    ],
    totalDebit: totalCost,
    totalCredit: totalCost,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

export function buildFaultyFgScrapJournalEntry({
  voucherId,
  voucher = {},
  resolvedCostTotal = 0,
  accountingLinks = {},
  actorName = "System",
  nowIso = new Date().toISOString(),
} = {}) {
  if (!voucherId) return null;
  if (voucher.sourceType && voucher.sourceType !== "fg_warehouse") return null;

  let scrapCost = r2(Math.max(0, Number(resolvedCostTotal || 0)));
  if (scrapCost < 0.01) {
    const items = Array.isArray(voucher.items) && voucher.items.length > 0 ? voucher.items : [voucher];
    items.forEach((it) => {
      const qtyLarge = Number(it?.qtyLarge || 0);
      const ratio = Math.max(1, Number(it?.packagingRatio || 1));
      const effLarge = qtyLarge > 0 ? qtyLarge : Number(it?.qtySmall || 0) / ratio;
      const unitCost = Math.max(0, Number(it?.costPerLarge || it?.unitCost || 0));
      scrapCost = r2(scrapCost + r2(effLarge * unitCost));
    });
  }
  if (scrapCost < 0.01) return null;

  const shortageCode =
    accountingLinks?.fgStocktakeShortageAccount?.primaryCode ||
    accountingLinks?.fgStocktakeShortageAccount?.code ||
    "3020210";
  const shortageNameAr = "عجز وهالك ومعدوم المنتج التام";
  const fgCode =
    accountingLinks?.finishedGoodsInventoryAccount?.primaryCode ||
    accountingLinks?.finishedGoodsInventoryAccount?.code ||
    "1020203";
  const fgNameAr = accountingLinks?.finishedGoodsInventoryAccount?.nameAr || "مخزون الإنتاج التام";
  const jeId = `JE-FLT-SCRAP-${voucherId}`;

  return {
    id: jeId,
    entryNumber: jeId,
    sourceDocType: "faulty_fg_scrap",
    sourceDocId: voucherId,
    docLabelAr: "قيد تخريد وإعدام منتج تام معيب من المخزن",
    docLabelEn: "Faulty Finished Goods Scrap Write-Off JE",
    entryDate: String(voucher.returnDate || nowIso.slice(0, 10)).slice(0, 10),
    descriptionAr: `تخريد وإعدام بضاعة معيبة مسحوبة من مخزن التام (إذن ${voucherId})`,
    descriptionEn: `Scrapped faulty FG pulled from warehouse (${voucherId})`,
    referenceNumber: voucherId,
    status: "posted",
    isReversed: false,
    isTaxOfficial: false,
    financials: { totalCost: scrapCost },
    lines: [
      {
        accountCode: shortageCode,
        accountNameAr: shortageNameAr,
        nature: "debit",
        debit: scrapCost,
        credit: 0,
        notes: `إعدام وتخريد منتج تام معيب (${voucherId})`,
      },
      {
        accountCode: fgCode,
        accountNameAr: fgNameAr,
        nature: "credit",
        debit: 0,
        credit: scrapCost,
        notes: `تخفيض مخزون الإنتاج التام بإعدام معيب (${voucherId})`,
      },
    ],
    totalDebit: scrapCost,
    totalCredit: scrapCost,
    isBalanced: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorName,
  };
}

