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
export function flattenItemVariations(
  items = [],
  defaultWarehouse = 'WH-01',
  suppliersMap = {},
  categoriesMap = {}
) {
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

      const categoryId = it.categoryId != null ? String(it.categoryId) : '';
      const catObj = categoryId && categoriesMap ? categoriesMap[categoryId] : null;
      const categoryNameAr = String(catObj?.nameAr || catObj?.name || it.categoryNameAr || 'غير مصنف').trim();
      const categoryNameEn = String(catObj?.nameEn || catObj?.name || it.categoryNameEn || 'Uncategorized').trim();

      out.push({
        variantKey,
        itemCode,
        suffix,
        variantCode,
        categoryId,
        categoryNameAr,
        categoryNameEn,
        nameAr: it.nameAr || itemCode,
        nameEn: it.nameEn || it.nameAr || itemCode,
        shortName: String(it.shortName || '').trim(),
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
        shortName: String(prod.shortName || '').trim(),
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

/**
 * Returns true when an opening balance row has quantity > 0 but missing/zero cost.
 */
export function isMissingOpeningCost(qty, cost) {
  return Number(qty) > 0 && !(Number(cost) > 0);
}

/**
 * Converts a short name / English name / code into a clean uppercase ASCII LOT slug.
 * e.g. "PET 1L 24g" -> "PET-1L-24G"
 */
export function sanitizeLotSlug(raw, fallback = 'ITEM') {
  const ascii = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
    .replace(/-+$/g, '');
  if (ascii) return ascii;
  const fb = String(fallback || 'ITEM')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
    .replace(/-+$/g, '');
  return fb || 'ITEM';
}

/**
 * Generates a unique human-readable opening LOT code in the format:
 *   OB-LOT-<SHORT_NAME>-<SEQ>   (e.g. OB-LOT-MAKKA-L24-01, OB-LOT-FG1-A-02)
 * Mutates nothing; callers should add the returned code to `existingCodesSet`
 * when generating multiple codes in a loop.
 */
export function generateUniqueOpeningLotCode(row = {}, existingCodesSet = new Set(), { prefix = 'OB-LOT' } = {}) {
  const fallback = row.variantCode || row.optionCode || row.itemCode || row.productCode || 'ITEM';
  const rawBase = row.shortName || row.nameEn || fallback;
  const slug = sanitizeLotSlug(rawBase, fallback);

  const taken = new Set();
  for (const c of existingCodesSet || []) {
    const norm = String(c || '').trim().toUpperCase();
    if (norm) taken.add(norm);
  }

  let seq = 1;
  while (seq < 10000) {
    const candidate = `${prefix}-${slug}-${String(seq).padStart(2, '0')}`;
    if (!taken.has(candidate.toUpperCase())) return candidate;
    seq += 1;
  }
  return `${prefix}-${slug}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

/**
 * Finds all normalized uppercase LOT codes appearing more than once (ignoring blanks).
 */
export function findDuplicateLotCodes(lotCodes = []) {
  const counts = new Map();
  for (const raw of lotCodes || []) {
    const norm = String(raw || '').trim().toUpperCase();
    if (!norm) continue;
    counts.set(norm, (counts.get(norm) || 0) + 1);
  }
  const dups = new Set();
  for (const [code, cnt] of counts.entries()) {
    if (cnt > 1) dups.add(code);
  }
  return dups;
}

/**
 * Looks up a warehouse's configured hex color from master data (`warehouses[].color`).
 */
export function getWarehouseColor(warehouses = [], whValue = '') {
  const key = String(whValue || '').trim();
  const match = (warehouses || []).find((w) => w && (w.code === key || w.id === key));
  const c = String(match?.color || match?.colorCode || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : '#64748b';
}

/**
 * Builds the canonical remote row list from `flattenedVars` + `remoteSavedRecords`,
 * then smart-merges local unsaved edits (`dirtyRowIds`) and soft-deletes (`removedIds`).
 * Untouched rows always pick up colleagues' latest saved changes; dirty local rows
 * (including newly added extra lots) are preserved untouched.
 */
export function mergeRemoteOpeningRawRecords({
  localRows = [],
  remoteSavedRecords = [],
  flattenedVars = [],
  dirtyRowIds = new Set(),
  removedIds = [],
  defaultWh = 'WH-01',
} = {}) {
  const dirtySet = dirtyRowIds instanceof Set ? dirtyRowIds : new Set(dirtyRowIds || []);
  const removedSet = new Set(removedIds || []);

  const byVariantKey = {};
  (remoteSavedRecords || []).forEach((r) => {
    if (!isOpeningDataRecord(r)) return;
    const k = r.variantKey || `${r.itemCode}::${r.suffix || 'A'}`;
    (byVariantKey[k] ||= []).push(r);
  });

  const localById = new Map();
  (localRows || []).forEach((r) => {
    if (r?.id) localById.set(r.id, r);
  });

  const remoteRows = [];
  (flattenedVars || []).forEach((v) => {
    const existingLots = byVariantKey[v.variantKey];
    if (existingLots && existingLots.length > 0) {
      existingLots.forEach((lot) => {
        remoteRows.push({
          ...v,
          ...lot,
          qtySmall: Number(lot.qtySmall) > 0 ? String(lot.qtySmall) : '',
          unitCost: Number(lot.unitCost) > 0 ? String(lot.unitCost) : '',
        });
      });
    } else {
      const safeKey = v.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_');
      const entityId = `${safeKey}_base`;
      remoteRows.push({
        id: `OBREC-raw_materials-${entityId}`,
        entityId,
        ...v,
        warehouse: v.defaultWarehouse || defaultWh,
        batchNo: '',
        expiryDate: '',
        qtySmall: '',
        unitCost: v.defaultUnitCost > 0 ? String(v.defaultUnitCost) : '',
        countBreakdown: null,
        notes: '',
        isExtraLot: false,
      });
    }
  });

  const mergedRows = [];
  const placedIds = new Set();
  let remoteChangedCount = 0;

  for (const r of remoteRows) {
    if (removedSet.has(r.id)) continue;
    if (dirtySet.has(r.id) && localById.has(r.id)) {
      mergedRows.push(localById.get(r.id));
    } else {
      const prev = localById.get(r.id);
      if (
        prev &&
        (String(prev.qtySmall ?? '') !== String(r.qtySmall ?? '') ||
          String(prev.unitCost ?? '') !== String(r.unitCost ?? '') ||
          String(prev.batchNo ?? '') !== String(r.batchNo ?? '') ||
          String(prev.warehouse ?? '') !== String(r.warehouse ?? '') ||
          String(prev.notes ?? '') !== String(r.notes ?? ''))
      ) {
        remoteChangedCount += 1;
      } else if (!prev && localById.size > 0) {
        remoteChangedCount += 1;
      }
      mergedRows.push(r);
    }
    placedIds.add(r.id);
  }

  // Keep newly added dirty local extra lots right after their parent variant if possible
  for (const lr of localRows || []) {
    if (!lr?.id || placedIds.has(lr.id) || removedSet.has(lr.id)) continue;
    if (!dirtySet.has(lr.id)) continue;
    const insertAfterIdx = mergedRows.reduce(
      (lastIdx, mr, idx) => (mr.variantKey === lr.variantKey ? idx : lastIdx),
      -1
    );
    if (insertAfterIdx >= 0) {
      mergedRows.splice(insertAfterIdx + 1, 0, lr);
    } else {
      mergedRows.push(lr);
    }
    placedIds.add(lr.id);
  }

  return { mergedRows, remoteChangedCount };
}

/**
 * Groups filtered opening raw material rows by Warehouse, Material Category,
 * or nested Warehouse -> Material Category.
 * Returns `null` when `groupMode === 'none'`.
 */
export function buildGroupedRawRows(
  filteredRows = [],
  {
    groupMode = 'none',
    warehouses = [],
    categoriesMap = {},
    isAr = true,
    defaultWh = 'WH-01',
  } = {}
) {
  if (!groupMode || groupMode === 'none') return null;

  const resolveWhLabel = (whCode) => {
    const match = (warehouses || []).find((w) => w && (w.code === whCode || w.id === whCode));
    if (match) {
      return isAr ? match.nameAr || match.code || match.id : match.nameEn || match.code || match.id;
    }
    return whCode;
  };

  const resolveCatLabel = (catId, fallbackRow) => {
    if (!catId || catId === '__uncat__') {
      return isAr ? 'غير مصنف' : 'Uncategorized';
    }
    const cat = categoriesMap?.[catId];
    if (cat) return isAr ? cat.nameAr || cat.name || catId : cat.nameEn || cat.name || catId;
    return isAr
      ? fallbackRow?.categoryNameAr || 'غير مصنف'
      : fallbackRow?.categoryNameEn || 'Uncategorized';
  };

  const sumRows = (list) =>
    round2(list.reduce((acc, r) => acc + computeRawLotValue(r.qtySmall, r.unitCost), 0));

  if (groupMode === 'warehouse') {
    const map = new Map();
    for (const r of filteredRows) {
      const code = r.warehouse || defaultWh;
      if (!map.has(code)) map.set(code, []);
      map.get(code).push(r);
    }
    return Array.from(map.entries()).map(([code, rows]) => ({
      key: `wh:${code}`,
      type: 'warehouse',
      code,
      label: resolveWhLabel(code),
      color: getWarehouseColor(warehouses, code),
      count: rows.length,
      subtotalEgp: sumRows(rows),
      rows,
    }));
  }

  if (groupMode === 'category') {
    const map = new Map();
    for (const r of filteredRows) {
      const catId = r.categoryId || '__uncat__';
      if (!map.has(catId)) map.set(catId, []);
      map.get(catId).push(r);
    }
    return Array.from(map.entries()).map(([catId, rows]) => ({
      key: `cat:${catId}`,
      type: 'category',
      code: catId === '__uncat__' ? '' : catId,
      label: resolveCatLabel(catId, rows[0]),
      color: '#4f46e5',
      count: rows.length,
      subtotalEgp: sumRows(rows),
      rows,
    }));
  }

  if (groupMode === 'warehouse_category') {
    const whMap = new Map();
    for (const r of filteredRows) {
      const code = r.warehouse || defaultWh;
      const catId = r.categoryId || '__uncat__';
      if (!whMap.has(code)) whMap.set(code, new Map());
      const catMap = whMap.get(code);
      if (!catMap.has(catId)) catMap.set(catId, []);
      catMap.get(catId).push(r);
    }
    return Array.from(whMap.entries()).map(([code, catMap]) => {
      const subgroups = Array.from(catMap.entries()).map(([catId, rows]) => ({
        key: `wh:${code}|cat:${catId}`,
        type: 'category',
        code: catId === '__uncat__' ? '' : catId,
        label: resolveCatLabel(catId, rows[0]),
        color: '#4f46e5',
        count: rows.length,
        subtotalEgp: sumRows(rows),
        rows,
      }));
      const allRows = subgroups.flatMap((sg) => sg.rows);
      return {
        key: `wh:${code}`,
        type: 'warehouse',
        code,
        label: resolveWhLabel(code),
        color: getWarehouseColor(warehouses, code),
        count: allRows.length,
        subtotalEgp: sumRows(allRows),
        subgroups,
      };
    });
  }

  return null;
}
