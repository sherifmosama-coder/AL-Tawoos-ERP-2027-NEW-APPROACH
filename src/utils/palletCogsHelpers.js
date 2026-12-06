/**
 * Pallet Allocation & Weighted Cost Helpers (Frontend ESM Module)
 * Keep in sync with functions/sales/palletCogsHelpers.js
 */

export function roundQty(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 1000) / 1000;
}

export function roundMoney(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function computeTripSkuWeightedCost({ allocations = [] } = {}) {
  let totalQtyLarge = 0;
  let totalCost = 0;

  (Array.isArray(allocations) ? allocations : []).forEach((alloc) => {
    const qty = Math.max(0, Number(alloc?.pickedQtyLarge || 0));
    const unitCost = Math.max(0, Number(alloc?.costPerLarge || 0));
    if (qty <= 0) return;
    totalQtyLarge += qty;
    totalCost += qty * unitCost;
  });

  const roundedQty = roundQty(totalQtyLarge);
  const roundedCost = roundMoney(totalCost);
  const weightedCostPerLarge =
    roundedQty > 0 ? Math.round((totalCost / roundedQty) * 10000) / 10000 : 0;

  return {
    totalQtyLarge: roundedQty,
    totalCost: roundedCost,
    weightedCostPerLarge,
  };
}

export function resolveProductCatalogCost(prod = null, optSuffix = 'A') {
  if (!prod) return 0;
  const opts = Array.isArray(prod.packagingOptions) ? prod.packagingOptions : [];
  const matched =
    optSuffix === 'ANY'
      ? opts.find((o) => Number(o?.openingCostPerLarge || 0) > 0) || opts[0]
      : opts.find((o) => String(o?.suffix || 'A').trim() === String(optSuffix || 'A').trim()) || opts[0];
  return Math.max(
    0,
    Number(
      matched?.openingCostPerLarge ||
        matched?.costPerLarge ||
        prod?.openingCostPerLarge ||
        prod?.costPerLarge ||
        0
    )
  );
}

/**
 * Computes weighted average cost across ALL existing available stock for a SKU
 * (used when bypassing manual pallet picking or when stock is partially available).
 * Falls back to `fallbackCatalogCost` when zero stock with cost is on hand.
 */
export function computeAllExistingStockWeightedCost({
  availableLots = [],
  fallbackCatalogCost = 0,
} = {}) {
  let totalStockQty = 0;
  let totalStockValue = 0;

  (Array.isArray(availableLots) ? availableLots : []).forEach((lot) => {
    const qty = Math.max(0, Number(lot?.remainingQtyLarge || 0));
    const unitCost = Math.max(0, Number(lot?.costPerLarge || 0));
    if (qty <= 0) return;
    totalStockQty += qty;
    totalStockValue += qty * unitCost;
  });

  const roundedQty = roundQty(totalStockQty);
  if (roundedQty > 0 && totalStockValue > 0) {
    return {
      totalStockQtyLarge: roundedQty,
      weightedCostPerLarge: Math.round((totalStockValue / roundedQty) * 10000) / 10000,
      usedFallback: false,
    };
  }
  const fb = Math.max(0, Number(fallbackCatalogCost || 0));
  return {
    totalStockQtyLarge: roundedQty,
    weightedCostPerLarge: fb > 0 ? Math.round(fb * 10000) / 10000 : 0,
    usedFallback: fb > 0,
  };
}

/**
 * Allocates up to `targetQtyLarge` in FIFO order from `availableLots`.
 * Returns exact allocations + any remaining `shortfallQtyLarge`.
 */
export function allocateFifoLots({ availableLots = [], targetQtyLarge = 0 } = {}) {
  let remaining = roundQty(Math.max(0, Number(targetQtyLarge || 0)));
  const allocations = [];
  let allocatedQtyLarge = 0;

  for (const lot of Array.isArray(availableLots) ? availableLots : []) {
    if (remaining <= 0.0001) break;
    const avail = roundQty(Math.max(0, Number(lot?.remainingQtyLarge || 0)));
    if (avail <= 0.0001) continue;
    const take = roundQty(Math.min(remaining, avail));
    if (take <= 0.0001) continue;

    const unitCost = Math.max(0, Number(lot?.costPerLarge || 0));
    allocations.push({
      palletId: String(lot.palletId || ''),
      lotType: lot.lotType || (String(lot.palletId || '').startsWith('OB-') ? 'opening' : 'pallet'),
      palletNumber: lot.palletNumber || '',
      orderNumber: lot.orderNumber || '',
      batchRangeDisplay: lot.batchRangeDisplay || '',
      pickedQtyLarge: take,
      costPerLarge: unitCost,
      totalCost: roundMoney(take * unitCost),
    });
    allocatedQtyLarge = roundQty(allocatedQtyLarge + take);
    remaining = roundQty(Math.max(0, remaining - take));
  }

  return {
    allocations,
    allocatedQtyLarge,
    shortfallQtyLarge: remaining,
  };
}

/**
 * Builds the live available pallets + Opening Balance lot list per column (`productCode::optionSuffix`)
 * from `stagedPallets` + `finishedProducts` (`openingCostPerLarge` / `openingLotTracking`).
 * When editing an existing dispatch doc, previously allocated quantities from THAT same dispatch
 * are added back to each lot's selectable remaining quantity so editing doesn't block itself.
 */
export function buildAvailableLotsByCol({
  columns = [],
  stagedPallets = [],
  finishedProducts = [],
  existingDispatch = null,
} = {}) {
  const prevPickedByColAndPallet = {};
  (Array.isArray(existingDispatch?.columns) ? existingDispatch.columns : []).forEach((c) => {
    const ck = String(c?.colKey || '');
    if (!ck) return;
    if (!prevPickedByColAndPallet[ck]) prevPickedByColAndPallet[ck] = {};
    (Array.isArray(c?.palletAllocations) ? c.palletAllocations : []).forEach((a) => {
      if (a?.palletId) {
        prevPickedByColAndPallet[ck][String(a.palletId)] = roundQty(
          (prevPickedByColAndPallet[ck][String(a.palletId)] || 0) + Number(a.pickedQtyLarge || 0)
        );
      }
    });
  });

  const prodsByCode = {};
  (Array.isArray(finishedProducts) ? finishedProducts : []).forEach((p) => {
    const code = String(p?.code || p?.id || '').trim();
    if (code) prodsByCode[code] = p;
  });

  const result = {};
  (Array.isArray(columns) ? columns : []).forEach((col) => {
    const ck = String(col?.colKey || '').trim();
    if (!ck) return;
    const prodCode = String(col?.productCode || '').trim();
    const optSuffix = String(col?.optionSuffix || 'A').trim();
    const prod = prodsByCode[prodCode] || null;
    const prevMap = prevPickedByColAndPallet[ck] || {};
    const lots = [];

    // 1. Opening Balance Lot (`OB-{optionCode}`) if configured on product option
    if (prod) {
      const rawOpts =
        Array.isArray(prod.packagingOptions) && prod.packagingOptions.length > 0
          ? prod.packagingOptions
          : [{ suffix: 'A', optionCode: `${prodCode}-A`, packagingRatio: prod.packagingRatio || 1 }];
      const matchingOpts =
        optSuffix === 'ANY'
          ? rawOpts
          : rawOpts.filter((o) => String(o?.suffix || 'A').trim() === optSuffix);

      matchingOpts.forEach((opt) => {
        const optionCode = String(opt?.optionCode || `${prodCode}-${opt?.suffix || 'A'}`).trim();
        const obPalletId = `OB-${optionCode}`;
        const ratio = Math.max(1, Number(opt?.packagingRatio || prod.packagingRatio || 1));
        const obQtyLarge =
          Number(opt?.openingQtyLarge || 0) > 0
            ? Number(opt.openingQtyLarge)
            : Number(opt?.openingQtySmall || 0) > 0
            ? roundQty(Number(opt.openingQtySmall) / ratio)
            : 0;
        const tracking = prod.openingLotTracking?.[optionCode] || {};
        const dispatched = Math.max(0, Number(tracking.dispatchedQtyLarge || 0));
        const returned = Math.max(0, Number(tracking.returnedQtyLarge || 0));
        const baseRem =
          tracking.remainingQtyLarge !== undefined
            ? Math.max(0, Number(tracking.remainingQtyLarge || 0))
            : roundQty(Math.max(0, obQtyLarge - dispatched + returned));
        const prevPicked = Number(prevMap[obPalletId] || 0);
        const selectableRem = roundQty(baseRem + prevPicked);
        if (obQtyLarge > 0 && selectableRem > 0) {
          lots.push({
            palletId: obPalletId,
            lotType: 'opening',
            isReturnPallet: false,
            palletNumber: 'OB',
            orderNumber: 'Opening Balance',
            batchRangeDisplay: opt?.openingBatchNo || 'OB',
            prodDate: opt?.openingProdDate || '',
            expDate: opt?.openingExpDate || '',
            warehouse: opt?.openingWarehouse || '',
            qtyLarge: roundQty(obQtyLarge),
            remainingQtyLarge: selectableRem,
            costPerLarge: Math.max(0, Number(opt?.openingCostPerLarge || 0)),
          });
        }
      });
    }

    // 2. Accepted Floor Pallets & Return Pallets (`staged_floor_pallets`)
    const colProductId = String(col?.productId || '').trim();
    const acceptedStatuses = new Set([
      'transferred_to_fg',
      'accepted_in_fg',
      'accepted',
      'return_accepted',
    ]);
    (Array.isArray(stagedPallets) ? stagedPallets : []).forEach((pal) => {
      const st = String(pal?.status || '').toLowerCase();
      const stg = String(pal?.stagingStatus || '').toLowerCase();
      if (!acceptedStatuses.has(st) && stg !== 'transferred_to_fg') return;

      const pCode = String(
        pal?.finishedProductId || pal?.productCode || pal?.itemId || pal?.productId || ''
      ).trim();
      const matchesProduct = pCode === prodCode || (colProductId && pCode === colProductId);
      if (!matchesProduct) return;

      const pSuffix = String(
        pal?.packagingOptionSuffix || pal?.optionSuffix || pal?.variantSuffix || 'A'
      ).trim();
      if (optSuffix !== 'ANY' && pSuffix !== optSuffix) return;

      const palletId = String(pal?.palletId || pal?.id || '').trim();
      if (!palletId) return;

      const qtyLarge = Number(pal?.qtyLarge || 0);
      const dispatched = Math.max(0, Number(pal?.dispatchedQtyLarge || 0));
      const returned = Math.max(0, Number(pal?.returnedQtyLarge || 0));
      const baseRem =
        pal?.remainingQtyLarge !== undefined
          ? Math.max(0, Number(pal.remainingQtyLarge || 0))
          : roundQty(Math.max(0, qtyLarge - dispatched + returned));
      const prevPicked = Number(prevMap[palletId] || 0);
      const selectableRem = roundQty(baseRem + prevPicked);
      if (selectableRem <= 0) return;

      const explicitCostPerLarge = Number(pal?.costPerLarge || 0);
      const costPerLarge =
        explicitCostPerLarge > 0
          ? explicitCostPerLarge
          : qtyLarge > 0 && Number(pal?.palletTotalCost || 0) > 0
          ? Number(pal.palletTotalCost) / qtyLarge
          : 0;

      lots.push({
        palletId,
        lotType: pal?.isReturnPallet ? 'return_pallet' : 'pallet',
        isReturnPallet: Boolean(pal?.isReturnPallet),
        palletNumber: pal?.palletNumber || '',
        orderNumber: pal?.orderNumber || '',
        batchRangeDisplay: pal?.batchRangeDisplay || pal?.batchNo || '',
        prodDate: pal?.prodDate || pal?.productionDate || '',
        expDate: pal?.expDate || pal?.expiryDate || '',
        warehouse: pal?.targetWarehouse || pal?.warehouseName || '',
        qtyLarge: roundQty(qtyLarge),
        remainingQtyLarge: selectableRem,
        costPerLarge: Math.max(0, costPerLarge),
      });
    });

    // Sort: Return pallets & opening balances first for operator convenience, then oldest expiry/palletId
    lots.sort((a, b) => String(a.expDate || '9999').localeCompare(String(b.expDate || '9999')) || String(a.palletId).localeCompare(String(b.palletId)));
    result[ck] = lots;
  });

  return result;
}

export function validateManualPalletAllocations({
  columns = [],
  palletPicksByCol = {},
  availableLotsByCol = {},
} = {}) {
  const invalidCols = [];
  const colResultsByCol = {};

  (Array.isArray(columns) ? columns : []).forEach((col) => {
    const colKey = String(col?.colKey || '').trim();
    if (!colKey) return;

    const requiredQty = roundQty(
      Math.max(
        0,
        col.totalDispatchedQty !== undefined
          ? Number(col.totalDispatchedQty || 0)
          : Number(col.lockedQty || 0) + Number(col.extraQty || 0)
      )
    );

    const rawPicks = Array.isArray(palletPicksByCol[colKey])
      ? palletPicksByCol[colKey]
      : Array.isArray(col?.palletAllocations)
      ? col.palletAllocations
      : [];

    const availList = Array.isArray(availableLotsByCol[colKey])
      ? availableLotsByCol[colKey]
      : null;
    const availMap = {};
    if (availList) {
      availList.forEach((lot) => {
        if (lot?.palletId) availMap[String(lot.palletId)] = lot;
      });
    }

    const cleanAllocations = [];
    let pickedQty = 0;
    let overAllocError = null;

    rawPicks.forEach((p) => {
      const pid = String(p?.palletId || '').trim();
      const qty = roundQty(Math.max(0, Number(p?.pickedQtyLarge || 0)));
      if (!pid || qty <= 0) return;

      const lotInfo = availMap[pid] || null;
      if (lotInfo) {
        const maxAvail = roundQty(Math.max(0, Number(lotInfo.remainingQtyLarge || 0)));
        if (qty - maxAvail > 0.001) {
          overAllocError = `الباليتة ${pid} متاح بها ${maxAvail} فقط (تم إدخال ${qty})`;
        }
      }

      const unitCost =
        Number(p?.costPerLarge || 0) > 0
          ? Number(p.costPerLarge)
          : Number(lotInfo?.costPerLarge || 0);

      pickedQty = roundQty(pickedQty + qty);
      cleanAllocations.push({
        palletId: pid,
        lotType: p?.lotType || lotInfo?.lotType || (pid.startsWith('OB-') ? 'opening' : 'pallet'),
        palletNumber: p?.palletNumber || lotInfo?.palletNumber || '',
        orderNumber: p?.orderNumber || lotInfo?.orderNumber || '',
        batchRangeDisplay: p?.batchRangeDisplay || lotInfo?.batchRangeDisplay || '',
        pickedQtyLarge: qty,
        costPerLarge: unitCost,
        totalCost: roundMoney(qty * unitCost),
      });
    });

    const diff = roundQty(requiredQty - pickedQty);
    const { weightedCostPerLarge, totalCost } = computeTripSkuWeightedCost({
      allocations: cleanAllocations,
    });

    let reason = null;
    if (requiredQty > 0) {
      if (overAllocError) {
        reason = overAllocError;
      } else if (Math.abs(diff) > 0.001) {
        reason = `Picked ${pickedQty} vs required ${requiredQty}.`;
      }
    } else if (pickedQty > 0.001) {
      reason = `Required qty is 0 but ${pickedQty} picked.`;
    }

    const isComplete = reason === null;
    if (!isComplete) {
      invalidCols.push({
        colKey,
        requiredQty,
        pickedQty,
        reason,
      });
    }

    colResultsByCol[colKey] = {
      requiredQty,
      pickedQty,
      remainingToPick: diff,
      allocations: cleanAllocations,
      weightedCostPerLarge,
      totalCost,
      isComplete,
      reason,
    };
  });

  return {
    isValid: invalidCols.length === 0,
    invalidCols,
    colResultsByCol,
  };
}

export function computePalletDeltaMap({ prevColumns = [], nextColumns = [] } = {}) {
  const map = {};

  const ensureEntry = (alloc, col) => {
    const pid = String(alloc?.palletId || '').trim();
    if (!pid) return null;
    if (!map[pid]) {
      map[pid] = {
        palletId: pid,
        lotType: alloc?.lotType || (pid.startsWith('OB-') ? 'opening' : 'pallet'),
        productId: String(col?.productId || ''),
        productCode: String(col?.productCode || ''),
        optionSuffix: String(col?.optionSuffix || 'A'),
        optionCode: String(col?.optionCode || ''),
        prevQtyLarge: 0,
        nextQtyLarge: 0,
        deltaQtyLarge: 0,
      };
    } else {
      if (col?.productId && !map[pid].productId) map[pid].productId = String(col.productId);
      if (col?.productCode && !map[pid].productCode) map[pid].productCode = String(col.productCode);
      if (col?.optionCode && !map[pid].optionCode) map[pid].optionCode = String(col.optionCode);
      if (col?.optionSuffix && !map[pid].optionSuffix) map[pid].optionSuffix = String(col.optionSuffix);
    }
    return map[pid];
  };

  (Array.isArray(prevColumns) ? prevColumns : []).forEach((col) => {
    (Array.isArray(col?.palletAllocations) ? col.palletAllocations : []).forEach((alloc) => {
      const qty = Math.max(0, Number(alloc?.pickedQtyLarge || 0));
      if (qty <= 0) return;
      const entry = ensureEntry(alloc, col);
      if (!entry) return;
      entry.prevQtyLarge = roundQty(entry.prevQtyLarge + qty);
    });
  });

  (Array.isArray(nextColumns) ? nextColumns : []).forEach((col) => {
    (Array.isArray(col?.palletAllocations) ? col.palletAllocations : []).forEach((alloc) => {
      const qty = Math.max(0, Number(alloc?.pickedQtyLarge || 0));
      if (qty <= 0) return;
      const entry = ensureEntry(alloc, col);
      if (!entry) return;
      entry.nextQtyLarge = roundQty(entry.nextQtyLarge + qty);
    });
  });

  Object.values(map).forEach((entry) => {
    entry.deltaQtyLarge = roundQty(entry.nextQtyLarge - entry.prevQtyLarge);
  });

  return map;
}
