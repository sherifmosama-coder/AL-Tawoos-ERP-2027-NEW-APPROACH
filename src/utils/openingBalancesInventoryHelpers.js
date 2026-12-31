/**
 * Pure Inventory Opening Balances helpers (Raw Materials & Lots, WIP & Bulk Liquids, Finished Goods).
 * Shared by Phase 3 UI tabs, Excel import/export, and Node unit tests.
 */

export const OPENING_SUSPENSE_CODE = '20105';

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

export function isOpeningDataRecord(rec) {
  return Boolean(rec) && rec.recordKind !== 'tab_attachment' && rec.recordKind !== 'session_entry' && !rec.isDeleted;
}

/**
 * Flattens all active non-utility items across all variations (`items[].variations[]`).
 * Includes human-readable `specsLabel`, `packingLabel`, and `supplierName` so variations
 * are clearly labeled by specs, packing, and supplier instead of cryptic codes.
 */
export function flattenItemVariations(items = [], defaultWarehouse = 'WH-01', suppliersMap = {}) {
  const out = [];
  const sorted = (items || [])
    .filter((it) => it && !it.isDeleted && !it.isStocklessUtility)
    .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id), undefined, { numeric: true }));

  for (const it of sorted) {
    const itemCode = String(it.code || it.id || '').trim();
    if (!itemCode) continue;
    const variations =
      Array.isArray(it.variations) && it.variations.length > 0
        ? it.variations
        : [
            {
              suffix: 'A',
              variantCode: `${itemCode}-A`,
              smallUnit: it.smallUnit || 'قطعة',
              largeUnitName: it.largeUnitName || 'كرتونة',
              packagingRatio: Number(it.packagingRatio) || 1,
              openingWarehouse: defaultWarehouse,
              openingQtySmall: 0,
              openingUnitCost: Number(it.openingUnitCost || it.unitCost || 0),
              specs: Array.isArray(it.specs) ? it.specs : [],
              supplierId: it.supplierId || '',
              supplierName: it.supplierName || '',
            },
          ];

    for (const v of variations) {
      const suffix = String(v?.suffix || 'A').trim().toUpperCase();
      const variantCode = String(v?.variantCode || `${itemCode}-${suffix}`).trim();
      const variantKey = `${itemCode}::${suffix}`;
      const smallUnit = v?.smallUnit || it.smallUnit || 'وحدة';
      const largeUnitName = v?.largeUnitName || it.largeUnitName || '';
      const packagingRatio = Math.max(1, Number(v?.packagingRatio || it.packagingRatio) || 1);

      const rawSpecs = Array.isArray(v?.specs) ? v.specs : [];
      const specs = rawSpecs
        .filter((s) => s && String(s.label || '').trim() && String(s.value || '').trim())
        .sort((a, b) => (b.isIdentifier ? 1 : 0) - (a.isIdentifier ? 1 : 0))
        .map((s) => ({
          label: String(s.label).trim(),
          value: String(s.value).trim(),
          isIdentifier: Boolean(s.isIdentifier),
        }));
      const specsLabel = specs.map((s) => `${s.label}: ${s.value}`).join(' • ');

      const packingLabel =
        largeUnitName && packagingRatio > 1
          ? `${packagingRatio} ${smallUnit} / ${largeUnitName}`
          : largeUnitName || smallUnit;

      const supplierId = String(v?.supplierId || '').trim();
      const isInHouse =
        supplierId === 'IN_HOUSE' ||
        v?.supplierName === 'إنتاج داخلي' ||
        v?.supplierName === 'In-House Production';
      const supObj = supplierId && suppliersMap ? suppliersMap[supplierId] : null;
      const supplierNameAr = isInHouse
        ? 'إنتاج داخلي'
        : String(supObj?.name || supObj?.nameAr || v?.supplierName || '').trim();
      const supplierNameEn = isInHouse
        ? 'In-House'
        : String(supObj?.nameEn || supObj?.name || v?.supplierName || '').trim();

      out.push({
        variantKey,
        itemCode,
        suffix,
        variantCode,
        nameAr: it.nameAr || itemCode,
        nameEn: it.nameEn || it.nameAr || itemCode,
        flags: String(it.flags || '').toUpperCase(),
        smallUnit,
        largeUnitName,
        packagingRatio,
        specs,
        specsLabel,
        packingLabel,
        supplierId,
        isInHouse,
        supplierNameAr,
        supplierNameEn,
        defaultWarehouse: v?.openingWarehouse || defaultWarehouse,
        defaultUnitCost: Number(v?.openingUnitCost || it.openingUnitCost || it.unitCost || 0) || 0,
      });
    }
  }
  return out;
}

/**
 * Flattens all active finished products across all packaging options (`finished_products[].packagingOptions[]`).
 */
export function flattenFinishedGoodsOptions(products = [], defaultWarehouse = '') {
  const out = [];
  const sorted = (products || [])
    .filter((p) => p && !p.isDeleted)
    .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id), undefined, { numeric: true }));

  for (const prod of sorted) {
    const productCode = String(prod.code || prod.id || '').trim();
    if (!productCode) continue;
    const rawOpts = Array.isArray(prod.packagingOptions) && prod.packagingOptions.length > 0
      ? prod.packagingOptions
      : [
          {
            suffix: 'A',
            code: `${productCode}-A`,
            nameAr: prod.largeUnitName || 'كرتونة',
            nameEn: prod.largeUnitName || 'Carton',
            packagingRatio: Number(prod.packagingRatio) || 1,
          },
        ];
    const hasMultiOptions = rawOpts.length > 1;

    for (const opt of rawOpts) {
      const suffix = String(opt?.suffix || 'A').trim().toUpperCase();
      const optionCode = String(opt?.code || `${productCode}-${suffix}`).trim();
      const optionKey = `${productCode}::${suffix}`;
      out.push({
        optionKey,
        productId: prod.id || productCode,
        productCode,
        suffix,
        optionCode,
        hasMultiOptions,
        nameAr: prod.nameAr || productCode,
        nameEn: prod.nameEn || prod.nameAr || productCode,
        optionNameAr: opt?.nameAr || opt?.artworkNameAr || '',
        optionNameEn: opt?.nameEn || opt?.artworkNameEn || '',
        largeUnitName: opt?.largeUnitName || prod.largeUnitName || 'كرتونة',
        smallUnit: opt?.smallUnit || prod.smallUnit || 'عبوة',
        packagingRatio: Math.max(1, Number(opt?.packagingRatio || prod.packagingRatio) || 1),
        cartonsPerPallet: Number(opt?.cartonsPerPallet || prod.cartonsPerPallet || 0) || 0,
        defaultWarehouse: opt?.openingWarehouse || defaultWarehouse,
        defaultCostPerLarge: Number(opt?.openingCostPerLarge || 0) || 0,
      });
    }
  }
  return out;
}

export function computeRawLotValue(qtySmall, unitCost) {
  const q = Math.max(0, Number(qtySmall) || 0);
  const c = Math.max(0, Number(unitCost) || 0);
  return round2(q * c);
}

export function computeWipEntryValue(volumeLiters, unitCost) {
  const v = Math.max(0, Number(volumeLiters) || 0);
  const c = Math.max(0, Number(unitCost) || 0);
  return round2(v * c);
}

export function computeFgOptionValue(qtyLarge, costPerLarge) {
  const q = Math.max(0, Number(qtyLarge) || 0);
  const c = Math.max(0, Number(costPerLarge) || 0);
  return round2(q * c);
}

export function summarizeRawRecords(flattenedVars = [], lotRecords = []) {
  const activeLots = (lotRecords || []).filter(isOpeningDataRecord);
  const countedVariantKeys = new Set();
  let totalDebitEgp = 0;

  for (const lot of activeLots) {
    const qty = Math.max(0, Number(lot.qtySmall) || 0);
    const val = computeRawLotValue(qty, lot.unitCost);
    if (qty > 0 || val > 0) {
      if (lot.variantKey) countedVariantKeys.add(lot.variantKey);
      totalDebitEgp += val;
    }
  }

  totalDebitEgp = round2(totalDebitEgp);
  return {
    totalItems: flattenedVars.length,
    completedItems: countedVariantKeys.size,
    totalDebitEgp,
    totalCreditEgp: 0,
    netSuspenseDeltaEgp: totalDebitEgp,
    activeLotsCount: activeLots.length,
  };
}

export function summarizeWipRecords(wipRecords = []) {
  const active = (wipRecords || []).filter(isOpeningDataRecord);
  let completedItems = 0;
  let totalVolumeLiters = 0;
  let totalDebitEgp = 0;

  for (const r of active) {
    const vol = Math.max(0, Number(r.volumeLiters) || 0);
    const val = computeWipEntryValue(vol, r.unitCost);
    if (vol > 0 && String(r.materialCode || '').trim()) {
      completedItems += 1;
    }
    totalVolumeLiters = roundQty(totalVolumeLiters + vol);
    totalDebitEgp += val;
  }

  totalDebitEgp = round2(totalDebitEgp);
  return {
    totalItems: active.length,
    completedItems,
    totalVolumeLiters,
    totalDebitEgp,
    totalCreditEgp: 0,
    netSuspenseDeltaEgp: totalDebitEgp,
  };
}

export function summarizeFgRecords(flattenedOpts = [], recordsByOptionKey = {}) {
  let completedItems = 0;
  let totalLargeQty = 0;
  let totalDebitEgp = 0;

  for (const opt of flattenedOpts) {
    const rec = recordsByOptionKey[opt.optionKey];
    if (!isOpeningDataRecord(rec)) continue;
    const qtyL = Math.max(0, Number(rec.qtyLarge) || 0);
    const val = computeFgOptionValue(qtyL, rec.costPerLarge);
    if (qtyL > 0) completedItems += 1;
    totalLargeQty = roundQty(totalLargeQty + qtyL);
    totalDebitEgp += val;
  }

  totalDebitEgp = round2(totalDebitEgp);
  return {
    totalItems: flattenedOpts.length,
    completedItems,
    totalLargeQty,
    totalDebitEgp,
    totalCreditEgp: 0,
    netSuspenseDeltaEgp: totalDebitEgp,
  };
}

/**
 * Pure balanced JE builder for Inventory opening tabs (`raw_materials`, `wip_liquids`, `finished_goods`).
 * Offsets total inventory debit against Suspense `20105` credit so DR === CR.
 */
export function buildInventoryOpeningJeLines({
  tabId,
  records = [],
  accountingLinks = {},
}) {
  const glByTab = {
    raw_materials: {
      code: String(accountingLinks?.rawInventoryGlCode || '1020201'),
      nameAr: 'مخزون المواد الخام',
    },
    wip_liquids: {
      code: String(accountingLinks?.wipInventoryGlCode || '1020202'),
      nameAr: 'مخزون المواد تحت التشغيل',
    },
    finished_goods: {
      code: String(accountingLinks?.fgInventoryGlCode || '1020203'),
      nameAr: 'مخزون الإنتاج التام',
    },
  };

  const target = glByTab[tabId];
  if (!target) {
    return { lines: [], totalDebit: 0, totalCredit: 0, suspenseDelta: 0 };
  }

  const lines = [];
  let totalDebit = 0;

  for (const r of (records || []).filter(isOpeningDataRecord)) {
    let val = 0;
    let label = '';
    let subId = '';
    if (tabId === 'raw_materials') {
      val = computeRawLotValue(r.qtySmall, r.unitCost);
      label = `${r.variantCode || r.itemCode || ''} ${r.batchNo ? `(${r.batchNo})` : ''}`.trim();
      subId = String(r.variantCode || r.itemCode || '');
    } else if (tabId === 'wip_liquids') {
      val = computeWipEntryValue(r.volumeLiters, r.unitCost);
      label = `${r.materialNameAr || r.materialCode || ''} ${r.tankNumber ? `#${r.tankNumber}` : ''}`.trim();
      subId = String(r.materialCode || '');
    } else if (tabId === 'finished_goods') {
      val = computeFgOptionValue(r.qtyLarge, r.costPerLarge);
      label = `${r.optionCode || r.productCode || ''}`.trim();
      subId = String(r.optionCode || r.productCode || '');
    }

    if (val < 0.01) continue;
    totalDebit = round2(totalDebit + val);
    lines.push({
      accountCode: target.code,
      accountNameAr: target.nameAr,
      nature: 'debit',
      debit: val,
      credit: 0,
      subledgerType: 'inventory',
      subledgerId: subId,
      subledgerName: label,
      notes: r.notes || `رصيد افتتاحي ${label}`,
    });
  }

  if (totalDebit >= 0.01) {
    lines.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: 'تسوية الأرصدة الافتتاحية',
      nature: 'credit',
      debit: 0,
      credit: totalDebit,
      subledgerType: null,
      subledgerId: null,
      subledgerName: null,
      notes: `مقابل الأرصدة الافتتاحية (${tabId})`,
    });
  }

  return {
    lines,
    totalDebit,
    totalCredit: totalDebit,
    suspenseDelta: totalDebit,
  };
}
