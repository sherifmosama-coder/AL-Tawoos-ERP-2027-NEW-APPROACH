/**
 * Strategic Reserve Stock & Supplier Tolling (`تصنيع لدى الغير`) pure helpers.
 * Shared formula engine for client preview and tests.
 * Mirror kept in `functions/inventory/tollingHelpers.js` for Cloud Functions.
 */

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function roundQty(val, decimals = 3) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const f = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * f) / f;
}

/**
 * Returns true if an item is flagged as Strategic / Supplier-Bound (`S`).
 */
export function isStrategicItem(item) {
  if (!item) return false;
  if (Array.isArray(item.flags)) return item.flags.includes('S');
  if (typeof item.flags === 'string') return item.flags.toUpperCase().split(/[,\s]+/).includes('S');
  return String(item.code || item.id || '').toUpperCase().startsWith('S-');
}

/**
 * Returns the 4 standardized Egyptian legal custody acknowledgment clauses in Arabic
 * for `إذن تسليم وإقرار استلام خامات للتصنيع لدى الغير (عهدة أمانة)`.
 *
 * Clause 2 uses the exact approved wording, appending allowed scrap tolerance only when > 0.
 */
export function getCustodyLegalClausesAr(allowedScrapPct = 0) {
  const pct = Number(allowedScrapPct) || 0;
  const scrapTail = pct > 0 ? ` (فيما زاد عن نسبة السماح ${pct}%)` : '';
  return [
    {
      num: 1,
      title: 'طبيعة التسليم (عهدة أمانة)',
      body: 'إقرار بأن الخامات المسلمة ملك خالص لشركة الطاووس على سبيل الأمانة لغرض التصنيع فقط، ويُحظر التصرف فيها أو بيعها أو تسليمها للغير.',
    },
    {
      num: 2,
      title: 'الالتزام بالحفظ والتصنيع والمسؤولية عن الهالك',
      body: `التعهد بالمحافظة على الخامات من التلف أو الفقد أو السرقة، وتحمل التكلفة عن أي عجز أو هالك${scrapTail}.`,
    },
    {
      num: 3,
      title: 'الرد والتسليم النهائي',
      body: 'التعهد برد المنتجات المصنعة بالكامل مضافاً إليها المتبقي من الخامات غير المستخدمة في الموعد المحدد أو عند طلب الشركة دون تأخير.',
    },
    {
      num: 4,
      title: 'المسؤولية المدنية والجنائية',
      body: 'الإقرار بأن الامتناع عن الرد أو التبديد أو الاستخدام في غير الغرض المخصص يُعد جريمة «خيانة أمانة» وفق قانون العقوبات المصري، مع حق الشركة في الرجوع مدنياً وجنائياً وبكامل القيمة السوقية الاستبدالية.',
    },
  ];
}

/**
 * Computes exact 3-way quantity & financial reconciliation for a Tolling Output Receipt.
 *
 * Finalized Accounting Policy:
 * - Excess scrap deduction defaults to `fifo_cost` (zero variance); optional override `market_price`.
 * - Any contractual allowed scrap (`allowedScrapPct > 0`) is CAPITALIZED into `1020201` (raising bottle unit cost).
 * - VAT (14%) & WHT (1%) are computed on GROSS blowing service fee prior to scrap deduction.
 */
export function computeTollingSettlement({
  dispatchedQty = 0,
  goodOutputQty = 0,
  conversionRatio = 1,
  reportedScrapQty = 0,
  allowedScrapPct = 0,
  fifoUnitCost = 0,
  marketUnitPrice = 0,
  blowingFeePerUnit = 0,
  scrapDeductionBasis = 'fifo_cost',
  vatRate = 0,
  whtRate = 0,
}) {
  const safeRatio = Math.max(0.0001, Number(conversionRatio) || 1);
  const safeGoodOutput = Math.max(0, roundQty(goodOutputQty));
  const goodPreformsConsumed = roundQty(safeGoodOutput * safeRatio);
  const totalScrapQty = roundQty(Math.max(0, Number(reportedScrapQty) || 0));
  const safeAllowedPct = Math.max(0, Math.min(100, Number(allowedScrapPct) || 0));
  const safeFifo = Math.max(0, Number(fifoUnitCost) || 0);
  const safeMarket = Math.max(0, Number(marketUnitPrice) || 0);
  const safeBlowFee = Math.max(0, Number(blowingFeePerUnit) || 0);
  const safeVat = Math.max(0, Number(vatRate) || 0);
  const safeWht = Math.max(0, Number(whtRate) || 0);
  const safeDispatched = Math.max(0, roundQty(dispatchedQty));

  const maxAllowedScrapQty = roundQty((goodPreformsConsumed + totalScrapQty) * (safeAllowedPct / 100));
  const allowedScrapQty = roundQty(Math.min(totalScrapQty, maxAllowedScrapQty));
  const excessScrapQty = roundQty(Math.max(0, totalScrapQty - allowedScrapQty));
  const totalClearedPreforms = roundQty(goodPreformsConsumed + totalScrapQty);
  const remainingQty = roundQty(Math.max(0, safeDispatched - totalClearedPreforms));

  const goodPreformFifoValue = round2(goodPreformsConsumed * safeFifo);
  const allowedScrapFifoValue = round2(allowedScrapQty * safeFifo);
  const excessScrapFifoValue = round2(excessScrapQty * safeFifo);
  const totalClearedFifoValue = round2(totalClearedPreforms * safeFifo);

  const grossBlowingFee = round2(safeGoodOutput * safeBlowFee);
  const vatAmount = round2(grossBlowingFee * (safeVat / 100));
  const whtAmount = round2(grossBlowingFee * (safeWht / 100));

  const useMarketOverride = scrapDeductionBasis === 'market_price' && safeMarket > 0;
  const deductionUnitPrice = useMarketOverride ? safeMarket : safeFifo;
  const scrapDeductionAmount = round2(excessScrapQty * deductionUnitPrice);
  const scrapRecoveryVariance = round2(scrapDeductionAmount - excessScrapFifoValue);

  // Allowed scrap is capitalized into raw material inventory (raises bottle unit cost)
  const bottleTotalInventoryValue = round2(goodPreformFifoValue + allowedScrapFifoValue + grossBlowingFee);
  const bottleUnitCost = safeGoodOutput > 0 ? round2(bottleTotalInventoryValue / safeGoodOutput) : 0;

  const netSupplierPayable = round2(grossBlowingFee + vatAmount - whtAmount - scrapDeductionAmount);
  const hedgingSavings = round2(Math.max(0, (safeMarket - safeFifo) * goodPreformsConsumed));

  return {
    goodOutputQty: safeGoodOutput,
    conversionRatio: safeRatio,
    goodPreformsConsumed,
    totalScrapQty,
    allowedScrapPct: safeAllowedPct,
    maxAllowedScrapQty,
    allowedScrapQty,
    excessScrapQty,
    totalClearedPreforms,
    remainingQty,
    fifoUnitCost: safeFifo,
    marketUnitPrice: safeMarket,
    deductionUnitPrice,
    scrapDeductionBasis: useMarketOverride ? 'market_price' : 'fifo_cost',
    goodPreformFifoValue,
    allowedScrapFifoValue,
    excessScrapFifoValue,
    totalClearedFifoValue,
    grossBlowingFee,
    vatRate: safeVat,
    whtRate: safeWht,
    vatAmount,
    whtAmount,
    scrapDeductionAmount,
    scrapRecoveryVariance,
    bottleTotalInventoryValue,
    bottleUnitCost,
    netSupplierPayable,
    hedgingSavings,
  };
}

/**
 * Builds strictly balanced journal entry lines for a Tolling Output Receipt.
 */
export function buildTollingReceiptJournalLines(
  settlement,
  {
    rawGl = '1020201',
    heldBySupplierGl = '1020205',
    supplierApGl = '2020101',
    inputVatGl = '1020404',
    whtGl = '2020203',
    scrapVarianceGl = '3020102',
    supplierId = '',
    supplierName = '',
    outputItemCode = '',
    outputNameAr = '',
    docId = '',
  } = {}
) {
  const lines = [];

  if (settlement.bottleTotalInventoryValue > 0) {
    lines.push({
      accountCode: rawGl,
      accountNameAr: 'مخزون خامات ومواد تعبئة',
      nature: 'debit',
      debit: round2(settlement.bottleTotalInventoryValue),
      credit: 0,
      subledgerType: 'inventory',
      subledgerId: outputItemCode,
      subledgerName: outputNameAr || outputItemCode,
      notes: `استلام تصنيع لدى الغير ${docId} (${settlement.goodOutputQty} × ${settlement.bottleUnitCost})`,
    });
  }

  if (settlement.vatAmount > 0) {
    lines.push({
      accountCode: inputVatGl,
      accountNameAr: 'جاري مصلحة الضرائب - ض.ق.م مدخلات',
      nature: 'debit',
      debit: round2(settlement.vatAmount),
      credit: 0,
      notes: `ض.ق.م ${settlement.vatRate}% على أجر تصنيع ${docId}`,
    });
  }

  if (settlement.totalClearedFifoValue > 0) {
    lines.push({
      accountCode: heldBySupplierGl,
      accountNameAr: 'مخزون خامات لدى الغير — تصنيع',
      nature: 'credit',
      debit: 0,
      credit: round2(settlement.totalClearedFifoValue),
      subledgerType: 'supplier',
      subledgerId: supplierId,
      subledgerName: supplierName,
      notes: `إقفال عهدة خامات ${docId} (${settlement.totalClearedPreforms} وحدة × ${settlement.fifoUnitCost})`,
    });
  }

  if (settlement.whtAmount > 0) {
    lines.push({
      accountCode: whtGl,
      accountNameAr: 'مصلحة الضرائب - ضريبة الخصم والإضافة',
      nature: 'credit',
      debit: 0,
      credit: round2(settlement.whtAmount),
      notes: `ضريبة خصم ${settlement.whtRate}% على أجر تصنيع ${docId}`,
    });
  }

  if (Math.abs(settlement.netSupplierPayable) >= 0.01) {
    if (settlement.netSupplierPayable > 0) {
      lines.push({
        accountCode: supplierApGl,
        accountNameAr: 'الموردون',
        nature: 'credit',
        debit: 0,
        credit: round2(settlement.netSupplierPayable),
        subledgerType: 'supplier',
        subledgerId: supplierId,
        subledgerName: supplierName,
        notes: `صافي مستحق أجر تصنيع ${docId} بعد خصم الهالك`,
      });
    } else {
      lines.push({
        accountCode: supplierApGl,
        accountNameAr: 'الموردون',
        nature: 'debit',
        debit: round2(Math.abs(settlement.netSupplierPayable)),
        credit: 0,
        subledgerType: 'supplier',
        subledgerId: supplierId,
        subledgerName: supplierName,
        notes: `رصيد مدين على المورد (هالك أكبر من أجر التصنيع) ${docId}`,
      });
    }
  }

  if (Math.abs(settlement.scrapRecoveryVariance) >= 0.01) {
    if (settlement.scrapRecoveryVariance > 0) {
      lines.push({
        accountCode: scrapVarianceGl,
        accountNameAr: 'فروق استرداد هالك التصنيع لدى الغير',
        nature: 'credit',
        debit: 0,
        credit: round2(settlement.scrapRecoveryVariance),
        subledgerType: 'supplier',
        subledgerId: supplierId,
        subledgerName: supplierName,
        notes: `فرق استرداد هالك بالسعر السوقي ${docId}`,
      });
    } else {
      lines.push({
        accountCode: scrapVarianceGl,
        accountNameAr: 'فروق استرداد هالك التصنيع لدى الغير',
        nature: 'debit',
        debit: round2(Math.abs(settlement.scrapRecoveryVariance)),
        credit: 0,
        subledgerType: 'supplier',
        subledgerId: supplierId,
        subledgerName: supplierName,
        notes: `فرق هالك بسعر سوقي أقل من FIFO ${docId}`,
      });
    }
  }

  // Exact rounding guard (absorb any 0.01 float residue into rawGl debit/credit)
  const totalDebit = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const totalCredit = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const diff = round2(totalDebit - totalCredit);
  if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.05 && lines.length > 0) {
    const rawLine = lines.find((l) => l.accountCode === rawGl);
    if (rawLine) {
      rawLine.debit = round2(Math.max(0, rawLine.debit - diff));
    }
  }

  return lines;
}
