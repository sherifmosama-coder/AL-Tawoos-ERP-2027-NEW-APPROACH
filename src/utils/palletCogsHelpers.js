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
 * Computes weighted average cost per large unit across ALL historical accepted pallets
 * of the same SKU (including depleted pallets whose `remainingQtyLarge === 0`).
 */
export function computeHistoricalPalletAvgCostPerLarge({
  stagedPallets = [],
  productIds = [],
  optSuffix = 'A',
} = {}) {
  const idSet = new Set((Array.isArray(productIds) ? productIds : []).filter(Boolean).map(String));
  if (idSet.size === 0 || !Array.isArray(stagedPallets) || stagedPallets.length === 0) return 0;

  const acceptedStatuses = new Set(['transferred_to_fg', 'accepted_in_fg', 'accepted']);
  const normSuffix = String(optSuffix || 'A').trim().toUpperCase();

  let exactProdQty = 0;
  let exactProdVal = 0;
  let exactRetQty = 0;
  let exactRetVal = 0;
  let anySkuQty = 0;
  let anySkuVal = 0;

  stagedPallets.forEach((pal) => {
    const st = String(pal?.status || '').toLowerCase();
    const stg = String(pal?.stagingStatus || '').toLowerCase();
    if (!acceptedStatuses.has(st) && stg !== 'transferred_to_fg' && !(pal?.isReturnPallet && st === 'return_accepted')) {
      return;
    }
    const pCode = String(
      pal?.finishedProductId || pal?.productCode || pal?.itemId || pal?.productId || ''
    ).trim();
    if (!idSet.has(pCode)) return;

    const qtyLarge = Math.max(0, Number(pal?.qtyLarge || 0));
    if (qtyLarge <= 0) return;

    const explicitTotal = Number(pal?.palletTotalCost || 0);
    const explicitUnit = Number(pal?.costPerLarge || 0);
    const unitCost =
      explicitUnit > 0
        ? explicitUnit
        : explicitTotal > 0
        ? explicitTotal / qtyLarge
        : 0;
    if (unitCost <= 0) return;

    const val = explicitTotal > 0 ? explicitTotal : qtyLarge * unitCost;
    const pSuffix = String(
      pal?.packagingOptionSuffix || pal?.optionSuffix || pal?.variantSuffix || 'A'
    ).trim().toUpperCase();

    if (normSuffix === 'ANY' || pSuffix === normSuffix) {
      if (pal?.isReturnPallet) {
        exactRetQty += qtyLarge;
        exactRetVal += val;
      } else {
        exactProdQty += qtyLarge;
        exactProdVal += val;
      }
    } else if (!pal?.isReturnPallet) {
      anySkuQty += qtyLarge;
      anySkuVal += val;
    }
  });

  if (exactProdQty > 0 && exactProdVal > 0) {
    return Math.round((exactProdVal / exactProdQty) * 10000) / 10000;
  }
  if (exactRetQty > 0 && exactRetVal > 0) {
    return Math.round((exactRetVal / exactRetQty) * 10000) / 10000;
  }
  if (anySkuQty > 0 && anySkuVal > 0) {
    return Math.round((anySkuVal / anySkuQty) * 10000) / 10000;
  }
  return 0;
}

export function buildBomCostLookupIndexes({
  itemsMaster = [],
  goodsReceipts = [],
  intermediateRecipes = [],
} = {}) {
  const itemsByKey = {};
  (Array.isArray(itemsMaster) ? itemsMaster : []).forEach((it) => {
    [it?.code, it?.id, it?.itemCode].forEach((k) => {
      if (k) itemsByKey[String(k).trim()] = it;
    });
  });

  const latestGrnPriceByKey = {};
  const sortedGrns = [...(Array.isArray(goodsReceipts) ? goodsReceipts : [])].sort((a, b) =>
    String(b?.receiptDate || b?.createdAt || '').localeCompare(String(a?.receiptDate || a?.createdAt || ''))
  );
  sortedGrns.forEach((grn) => {
    if (!grn || ['cancelled', 'rejected', 'reversed'].includes(String(grn.status || '').toLowerCase()) || grn.isReversed) {
      return;
    }
    (Array.isArray(grn.lines) ? grn.lines : []).forEach((line) => {
      const price = Number(line?.unitPriceEgp || line?.unitPrice || 0);
      if (price <= 0) return;
      const lineItem = String(line?.itemId || (line?.code ? String(line.code).split('-')[0] : '')).trim();
      const lineVar = String(line?.variantCode || line?.code || lineItem).trim();
      if (lineVar && latestGrnPriceByKey[lineVar] === undefined) latestGrnPriceByKey[lineVar] = price;
      if (lineItem && latestGrnPriceByKey[lineItem] === undefined) latestGrnPriceByKey[lineItem] = price;
    });
  });

  const irList = Array.isArray(intermediateRecipes) ? intermediateRecipes : [];
  return { itemsByKey, latestGrnPriceByKey, irList };
}

function resolveMaterialSmallUnitCost({
  itemId = '',
  variantCode = '',
  indexes,
  visited = new Set(),
} = {}) {
  const cleanItem = String(itemId || '').trim();
  if (!cleanItem) return 0;
  const cleanVar = String(variantCode || `${cleanItem}-A`).trim();
  const { itemsByKey, latestGrnPriceByKey, irList } = indexes;

  const itmDoc = itemsByKey[cleanItem] || null;
  if (itmDoc?.isStocklessUtility) return 0;

  if (!visited.has(cleanItem) && irList.length > 0) {
    const recipe =
      irList.find(
        (r) =>
          (r.targetItemId === cleanItem || r.code === cleanItem || r.targetVariantCode === cleanVar) &&
          r.status === 'active'
      ) ||
      irList.find(
        (r) => r.targetItemId === cleanItem || r.code === cleanItem || r.targetVariantCode === cleanVar
      );
    if (recipe && Array.isArray(recipe.components) && recipe.components.length > 0) {
      const nextVisited = new Set(visited);
      nextVisited.add(cleanItem);
      const batchYield = Number(recipe.batchYieldQty) || 1;
      let recipeTotal = 0;
      recipe.components.forEach((c) => {
        const cCost = resolveMaterialSmallUnitCost({
          itemId: c.itemId,
          variantCode: c.variantCode || `${c.itemId}-A`,
          indexes,
          visited: nextVisited,
        });
        recipeTotal += (Number(c.standardQty) || 0) * cCost;
      });
      if (batchYield > 0 && recipeTotal > 0) {
        return Math.round((recipeTotal / batchYield) * 10000) / 10000;
      }
    }
  }

  if (latestGrnPriceByKey[cleanVar] > 0) return latestGrnPriceByKey[cleanVar];
  if (latestGrnPriceByKey[cleanItem] > 0) return latestGrnPriceByKey[cleanItem];

  if (itmDoc) {
    if (Array.isArray(itmDoc.variations) && itmDoc.variations.length > 0) {
      const targetVar =
        itmDoc.variations.find(
          (v) => v.variantCode === cleanVar || v.suffix === cleanVar.replace(`${cleanItem}-`, '')
        ) || itmDoc.variations[0];
      if (targetVar) {
        if (Number(targetVar.openingUnitCost) > 0) return Number(targetVar.openingUnitCost);
        if (Number(targetVar.costPrice) > 0) return Number(targetVar.costPrice);
        if (Number(targetVar.price) > 0) return Number(targetVar.price);
      }
    }
    if (Number(itmDoc.openingUnitCost) > 0) return Number(itmDoc.openingUnitCost);
    if (Number(itmDoc.costPrice) > 0) return Number(itmDoc.costPrice);
    if (Number(itmDoc.averageCost) > 0) return Number(itmDoc.averageCost);
    if (Number(itmDoc.standardCost) > 0) return Number(itmDoc.standardCost);
  }
  return 0;
}

/**
 * Estimates per-carton material cost from the same SKU's active BOM recipe (`bom_recipes`)
 * using intermediate recipes, recent goods receipts, and item master costs.
 */
export function computeBomEstimatedCostPerLarge({
  productIds = [],
  optSuffix = 'A',
  bomRecipes = [],
  intermediateRecipes = [],
  itemsMaster = [],
  goodsReceipts = [],
  indexes = null,
} = {}) {
  const idSet = new Set((Array.isArray(productIds) ? productIds : []).filter(Boolean).map(String));
  if (idSet.size === 0 || !Array.isArray(bomRecipes) || bomRecipes.length === 0) return 0;

  const normSuffix = String(optSuffix || 'A').trim().toUpperCase();
  const candidates = bomRecipes.filter((b) => {
    if (!b || b.status === 'inactive' || b.status === 'archived') return false;
    const pid = String(b.finishedProductId || b.productId || b.id || '').trim();
    return idSet.has(pid);
  });
  if (candidates.length === 0) return 0;

  const matchedRecipe =
    candidates.find(
      (b) =>
        b.scopeType === 'option_specific' &&
        String(b.packagingOptionSuffix || 'A').trim().toUpperCase() === normSuffix
    ) ||
    candidates.find((b) => b.scopeType !== 'option_specific') ||
    candidates[0];

  const comps = Array.isArray(matchedRecipe?.components) ? matchedRecipe.components : [];
  if (comps.length === 0) return 0;

  const effIndexes = indexes || buildBomCostLookupIndexes({ itemsMaster, goodsReceipts, intermediateRecipes });
  let totalCost = 0;
  comps.forEach((comp) => {
    const qty = Number(comp?.standardQty || 0);
    if (qty <= 0) return;
    const unitCost = resolveMaterialSmallUnitCost({
      itemId: comp.itemId,
      variantCode: comp.variantCode || `${comp.itemId}-A`,
      indexes: effIndexes,
    });
    if (unitCost > 0) {
      totalCost += qty * unitCost;
    }
  });

  return totalCost > 0 ? Math.round(totalCost * 10000) / 10000 : 0;
}

/**
 * Resolves the most realistic unit cost per large unit for a specific FG SKU & option:
 *  1) Explicit cost / stocktake avgCostPerSmall
 *  2) Same-SKU weighted avg across historical accepted pallets (including depleted pallets)
 *  3) Same-SKU catalog openingCostPerLarge / costPerLarge
 *  4) Same-SKU active BOM recipe estimated cost
 */
export function resolveBestSameSkuCostPerLarge({
  explicitCostPerLarge = 0,
  explicitAvgCostPerSmall = 0,
  ratio = 1,
  prod = null,
  productIds = [],
  optSuffix = 'A',
  stagedPallets = [],
  bomRecipes = [],
  intermediateRecipes = [],
  itemsMaster = [],
  goodsReceipts = [],
  bomIndexes = null,
} = {}) {
  if (Number(explicitCostPerLarge || 0) > 0) {
    return Math.round(Number(explicitCostPerLarge) * 10000) / 10000;
  }
  if (Number(explicitAvgCostPerSmall || 0) > 0) {
    return Math.round(Number(explicitAvgCostPerSmall) * Math.max(1, Number(ratio) || 1) * 10000) / 10000;
  }

  const allIds = Array.from(
    new Set([
      ...(Array.isArray(productIds) ? productIds : []),
      prod?.id,
      prod?.code,
      prod?.itemCode,
    ].filter(Boolean).map(String))
  );

  const histAvg = computeHistoricalPalletAvgCostPerLarge({
    stagedPallets,
    productIds: allIds,
    optSuffix,
  });
  if (histAvg > 0) return histAvg;

  const catalogCost = resolveProductCatalogCost(prod, optSuffix);
  if (catalogCost > 0) return Math.round(catalogCost * 10000) / 10000;

  return computeBomEstimatedCostPerLarge({
    productIds: allIds,
    optSuffix,
    bomRecipes,
    intermediateRecipes,
    itemsMaster,
    goodsReceipts,
    indexes: bomIndexes,
  });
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
    const pid = String(lot.palletId || '');
    const lotType =
      lot.lotType ||
      (pid.startsWith('OB-') ? 'opening' : pid.startsWith('ST::') ? 'stocktake' : 'pallet');
    allocations.push({
      palletId: pid,
      lotType,
      ...(lot.stocktakeId || pid.startsWith('ST::')
        ? { stocktakeId: lot.stocktakeId || pid.split('::')[1] || '' }
        : {}),
      ...(lot.optionCode || pid.startsWith('ST::')
        ? { optionCode: lot.optionCode || pid.split('::')[2] || '' }
        : {}),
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
 * Extracts active stocktake surplus lots (`ST::{stocktakeId}::{optionCode}`) from approved
 * `fg_daily_stocktakes` documents in chronological order so positive variances (capped at
 * actual counted shelf stock when recovering from prior negative balances) and subsequent
 * shortages reconcile into exact pickable FG lots.
 */
export function buildStocktakeLotsAndShortages({
  fgStocktakes = [],
  finishedProducts = [],
  stagedPallets = [],
  bomRecipes = [],
  intermediateRecipes = [],
  itemsMaster = [],
  goodsReceipts = [],
  endDate = '',
} = {}) {
  const prodsByAnyKey = {};
  (Array.isArray(finishedProducts) ? finishedProducts : []).forEach((p) => {
    const canon = String(p?.code || p?.itemCode || p?.id || '').trim();
    if (!canon) return;
    [p?.id, p?.code, p?.itemCode].forEach((k) => {
      if (k) prodsByAnyKey[String(k).trim()] = p;
    });
  });

  const bomIndexes =
    Array.isArray(bomRecipes) && bomRecipes.length > 0
      ? buildBomCostLookupIndexes({ itemsMaster, goodsReceipts, intermediateRecipes })
      : null;

  const approvedSorted = (Array.isArray(fgStocktakes) ? fgStocktakes : [])
    .filter((st) => st && st.status === 'approved')
    .sort((a, b) => {
      const da = String(a.stocktakeDate || a.approvedAt || a.updatedAt || a.id || '');
      const db = String(b.stocktakeDate || b.approvedAt || b.updatedAt || b.id || '');
      return da.localeCompare(db) || String(a.id || '').localeCompare(String(b.id || ''));
    });

  const lotsByGroup = {};
  const allLots = [];
  const unabsorbedShortageByGroup = {};

  approvedSorted.forEach((st) => {
    const stDate = String(st.stocktakeDate || st.approvedAt || st.updatedAt || '').trim().slice(0, 10);
    if (endDate && stDate && stDate > endDate) return;
    const stId = String(st.id || '').trim();
    if (!stId) return;

    (Array.isArray(st.lines) ? st.lines : []).forEach((line) => {
      const rawSku = String(line?.skuCode || line?.code || '').trim();
      if (!rawSku) return;
      const prod = prodsByAnyKey[rawSku] || null;
      const canonSku = String(prod?.code || prod?.itemCode || prod?.id || rawSku).trim();
      const lineSuffix = String(line?.optionSuffix || 'A').trim().toUpperCase();
      const ratio = Math.max(1, Number(line?.packagingRatio || prod?.packagingRatio || 1));

      const varSmall = roundQty(Number(line?.varianceSmall) || 0);
      const varLarge =
        line?.varianceLarge !== undefined &&
        line?.varianceLarge !== null &&
        Number.isFinite(Number(line.varianceLarge))
          ? roundQty(Number(line.varianceLarge))
          : roundQty(varSmall / ratio);
      if (Math.abs(varLarge) <= 0.0001) return;

      const optCode = String(line?.optionCode || `${canonSku}-${lineSuffix}`).trim();
      const groupKey = `${canonSku}::${lineSuffix}`;
      if (!lotsByGroup[groupKey]) lotsByGroup[groupKey] = [];

      if (varLarge > 0) {
        const hasActual =
          line?.actualLargeQty !== undefined &&
          line?.actualLargeQty !== null &&
          Number.isFinite(Number(line.actualLargeQty));
        const effectiveQtyLarge = hasActual
          ? Math.max(0, roundQty(Math.min(varLarge, Number(line.actualLargeQty))))
          : varLarge;
        if (effectiveQtyLarge <= 0.0001) return;

        const tracking = st.stocktakeLotTracking?.[optCode] || {};
        const dispatchedQtyLarge = Math.max(0, Number(tracking.dispatchedQtyLarge || 0));
        const returnedQtyLarge = Math.max(0, Number(tracking.returnedQtyLarge || 0));
        const idAliases = Array.from(
          new Set([rawSku, canonSku, prod?.id, prod?.code, prod?.itemCode].filter(Boolean).map(String))
        );
        const lineCostPerLarge = resolveBestSameSkuCostPerLarge({
          explicitCostPerLarge: line?.costPerLarge,
          explicitAvgCostPerSmall: line?.avgCostPerSmall,
          ratio,
          prod,
          productIds: idAliases,
          optSuffix: lineSuffix,
          stagedPallets,
          bomRecipes,
          intermediateRecipes,
          itemsMaster,
          goodsReceipts,
          bomIndexes,
        });

        const lotRec = {
          palletId: `ST::${stId}::${optCode}`,
          lotType: 'stocktake',
          stocktakeId: stId,
          stocktakeDate: stDate,
          isReturnPallet: false,
          canonSku,
          productIds: idAliases,
          optionSuffix: lineSuffix,
          optionCode: optCode,
          packagingRatio: ratio,
          palletNumber: stId,
          orderNumber: stDate || 'FG Stocktake',
          batchRangeDisplay: String(line?.notes || '').trim() || `جرد ${stDate || stId}`,
          prodDate: stDate,
          expDate: '',
          warehouse: '',
          qtyLarge: effectiveQtyLarge,
          effectiveQtyLarge,
          dispatchedQtyLarge,
          returnedQtyLarge,
          costPerLarge: Math.max(0, lineCostPerLarge),
        };
        lotsByGroup[groupKey].push(lotRec);
        allLots.push(lotRec);
      } else {
        let shortage = Math.abs(varLarge);
        const candidates =
          lotsByGroup[groupKey].length > 0
            ? lotsByGroup[groupKey]
            : allLots.filter((l) => l.canonSku === canonSku && l.effectiveQtyLarge > 0);
        for (const priorLot of candidates) {
          if (shortage <= 0.0001) break;
          if (priorLot.effectiveQtyLarge <= 0.0001) continue;
          const cut = roundQty(Math.min(priorLot.effectiveQtyLarge, shortage));
          priorLot.effectiveQtyLarge = roundQty(Math.max(0, priorLot.effectiveQtyLarge - cut));
          shortage = roundQty(Math.max(0, shortage - cut));
        }
        if (shortage > 0.0001) {
          unabsorbedShortageByGroup[groupKey] = roundQty(
            (unabsorbedShortageByGroup[groupKey] || 0) + shortage
          );
        }
      }
    });
  });

  const stocktakeLots = allLots
    .filter((l) => l.effectiveQtyLarge > 0.0001)
    .map((l) => {
      const rem = roundQty(Math.max(0, l.effectiveQtyLarge - l.dispatchedQtyLarge + l.returnedQtyLarge));
      return {
        ...l,
        qtyLarge: roundQty(l.effectiveQtyLarge),
        remainingQtyLarge: rem,
      };
    });

  return { stocktakeLots, unabsorbedShortageByGroup };
}

export function buildApprovedStocktakeLots(params = {}) {
  return buildStocktakeLotsAndShortages(params).stocktakeLots;
}

/**
 * Builds the live available pallets + Opening Balance + Approved Stocktake lot list per column (`productCode::optionSuffix`)
 * from `stagedPallets` + `finishedProducts` (`openingCostPerLarge` / `openingLotTracking`) + `fgStocktakes` (`stocktakeLotTracking`).
 * When editing an existing dispatch doc, previously allocated quantities from THAT same dispatch
 * are added back to each lot's selectable remaining quantity so editing doesn't block itself.
 */
export function buildAvailableLotsByCol({
  columns = [],
  stagedPallets = [],
  finishedProducts = [],
  fgStocktakes = [],
  faultyReturns = [],
  bomRecipes = [],
  intermediateRecipes = [],
  itemsMaster = [],
  goodsReceipts = [],
  existingDispatch = null,
  asOfDate = '',
} = {}) {
  const effectiveAsOfDate = String(
    asOfDate || existingDispatch?.loadingDate || new Date().toISOString().slice(0, 10)
  ).slice(0, 10);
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
    if (p?.id) prodsByCode[String(p.id).trim()] = p;
  });

  const { stocktakeLots, unabsorbedShortageByGroup } = buildStocktakeLotsAndShortages({
    fgStocktakes,
    finishedProducts,
    stagedPallets,
    bomRecipes,
    intermediateRecipes,
    itemsMaster,
    goodsReceipts,
  });

  const remainingShortageByGroup = { ...unabsorbedShortageByGroup };
  const faultyPullByPallet = {};
  (Array.isArray(faultyReturns) ? faultyReturns : []).forEach((ret) => {
    if (!ret || ret.sourceType !== 'fg_warehouse') return;
    if (ret.status === 'cancelled' || ret.status === 'rejected') return;
    const lineItems = Array.isArray(ret.items) && ret.items.length > 0 ? ret.items : [ret];
    lineItems.forEach((item) => {
      const rawSku = String(item?.finishedProductId || item?.productCode || '').trim();
      if (!rawSku) return;
      const prod = prodsByCode[rawSku] || null;
      const canonSku = String(prod?.code || prod?.itemCode || prod?.id || rawSku).trim();
      const lineSuffix = String(item?.packagingOptionSuffix || item?.optionSuffix || 'A').trim().toUpperCase();
      const ratio = Math.max(1, Number(item?.packagingRatio || prod?.packagingRatio || 1));
      const qtyLarge =
        Number(item?.qtyLarge || 0) > 0
          ? roundQty(item.qtyLarge)
          : roundQty(Number(item?.qtySmall || 0) / ratio);
      if (qtyLarge <= 0.0001) return;

      const explicitPid = String(item?.palletId || '').trim();
      if (explicitPid) {
        faultyPullByPallet[explicitPid] = roundQty((faultyPullByPallet[explicitPid] || 0) + qtyLarge);
      } else {
        const gKey = `${canonSku}::${lineSuffix}`;
        remainingShortageByGroup[gKey] = roundQty((remainingShortageByGroup[gKey] || 0) + qtyLarge);
      }
    });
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

      const prevPicked = Number(prevMap[palletId] || 0);
      if (
        pal?.isReturnPallet &&
        pal?.availableFromDate &&
        effectiveAsOfDate &&
        String(pal.availableFromDate).slice(0, 10) > effectiveAsOfDate &&
        prevPicked <= 0
      ) {
        return;
      }

      const qtyLarge = Number(pal?.qtyLarge || 0);
      const dispatched = Math.max(0, Number(pal?.dispatchedQtyLarge || 0));
      const returned = Math.max(0, Number(pal?.returnedQtyLarge || 0));
      const baseRem =
        pal?.remainingQtyLarge !== undefined
          ? Math.max(0, Number(pal.remainingQtyLarge || 0))
          : roundQty(Math.max(0, qtyLarge - dispatched + returned));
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

    // 3. Approved Daily FG Stocktake Lots (`ST::{stocktakeId}::{optionCode}`)
    stocktakeLots.forEach((stLot) => {
      const matchesProduct =
        stLot.canonSku === prodCode ||
        (colProductId && stLot.productIds.includes(colProductId)) ||
        stLot.productIds.includes(prodCode);
      if (!matchesProduct) return;
      if (optSuffix !== 'ANY' && stLot.optionSuffix !== 'ANY' && stLot.optionSuffix !== optSuffix) return;

      const prevPicked = Number(prevMap[stLot.palletId] || 0);
      const selectableRem = roundQty(stLot.remainingQtyLarge + prevPicked);
      if (selectableRem <= 0.0001) return;

      lots.push({
        palletId: stLot.palletId,
        lotType: 'stocktake',
        stocktakeId: stLot.stocktakeId,
        optionCode: stLot.optionCode,
        isReturnPallet: false,
        palletNumber: stLot.palletNumber,
        orderNumber: stLot.orderNumber,
        batchRangeDisplay: stLot.batchRangeDisplay,
        prodDate: stLot.prodDate,
        expDate: '',
        warehouse: '',
        qtyLarge: stLot.qtyLarge,
        remainingQtyLarge: selectableRem,
        costPerLarge: stLot.costPerLarge,
      });
    });

    // Sort: Return pallets & opening balances first for operator convenience, then oldest expiry/palletId
    lots.sort((a, b) => String(a.expDate || '9999').localeCompare(String(b.expDate || '9999')) || String(a.palletId).localeCompare(String(b.palletId)));

    // Deduct explicit faulty pallet pulls & unabsorbed negative stocktake/faulty group shortages
    lots.forEach((lot) => {
      const explicitNeed = Number(faultyPullByPallet[lot.palletId] || 0);
      if (explicitNeed <= 0.0001) return;
      const prevPicked = Number(prevMap[lot.palletId] || 0);
      const deductibleCap = roundQty(Math.max(0, lot.remainingQtyLarge - prevPicked));
      const cut = roundQty(Math.min(deductibleCap, explicitNeed));
      if (cut > 0) {
        lot.remainingQtyLarge = roundQty(Math.max(0, lot.remainingQtyLarge - cut));
        faultyPullByPallet[lot.palletId] = roundQty(Math.max(0, explicitNeed - cut));
      }
    });

    const canonColSku = String(prod?.code || prod?.itemCode || prod?.id || prodCode).trim();
    const shortageKey = `${canonColSku}::${String(optSuffix || 'A').trim().toUpperCase()}`;
    let groupShortage = Number(remainingShortageByGroup[shortageKey] || 0);
    if (groupShortage > 0.0001) {
      for (const lot of lots) {
        if (groupShortage <= 0.0001) break;
        const prevPicked = Number(prevMap[lot.palletId] || 0);
        const deductibleCap = roundQty(Math.max(0, lot.remainingQtyLarge - prevPicked));
        if (deductibleCap <= 0.0001) continue;
        const cut = roundQty(Math.min(deductibleCap, groupShortage));
        lot.remainingQtyLarge = roundQty(Math.max(0, lot.remainingQtyLarge - cut));
        groupShortage = roundQty(Math.max(0, groupShortage - cut));
      }
      remainingShortageByGroup[shortageKey] = groupShortage;
    }

    result[ck] = lots.filter((l) => l.remainingQtyLarge > 0.0001);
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
      const inferredLotType =
        p?.lotType ||
        lotInfo?.lotType ||
        (pid.startsWith('OB-') ? 'opening' : pid.startsWith('ST::') ? 'stocktake' : 'pallet');
      cleanAllocations.push({
        palletId: pid,
        lotType: inferredLotType,
        ...(inferredLotType === 'stocktake'
          ? {
              stocktakeId: p?.stocktakeId || lotInfo?.stocktakeId || pid.split('::')[1] || '',
              optionCode: p?.optionCode || lotInfo?.optionCode || pid.split('::')[2] || '',
            }
          : {}),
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
      const lotType =
        alloc?.lotType ||
        (pid.startsWith('OB-') ? 'opening' : pid.startsWith('ST::') ? 'stocktake' : 'pallet');
      const stParts = pid.startsWith('ST::') ? pid.split('::') : [];
      const concreteOptCode =
        String(stParts[2] || alloc?.optionCode || (pid.startsWith('OB-') ? pid.replace(/^OB-/, '') : '')).trim();
      const colOptCode = String(col?.optionCode || '').trim();
      map[pid] = {
        palletId: pid,
        lotType,
        stocktakeId: String(alloc?.stocktakeId || stParts[1] || ''),
        productId: String(col?.productId || ''),
        productCode: String(col?.productCode || ''),
        optionSuffix: String(col?.optionSuffix || 'A'),
        optionCode:
          concreteOptCode && !/-ANY$/i.test(concreteOptCode)
            ? concreteOptCode
            : colOptCode || concreteOptCode,
        prevQtyLarge: 0,
        nextQtyLarge: 0,
        deltaQtyLarge: 0,
      };
    } else {
      if (col?.productId && !map[pid].productId) map[pid].productId = String(col.productId);
      if (col?.productCode && !map[pid].productCode) map[pid].productCode = String(col.productCode);
      if (col?.optionCode && !map[pid].optionCode) map[pid].optionCode = String(col.optionCode);
      if (col?.optionSuffix && !map[pid].optionSuffix) map[pid].optionSuffix = String(col.optionSuffix);
      if (alloc?.stocktakeId && !map[pid].stocktakeId) map[pid].stocktakeId = String(alloc.stocktakeId);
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

/**
 * Computes weighted average unit cost across multiple intermediate liquid tank allocations
 * for a single production component split (`sum(allocatedLiters * unitCost) / sum(allocatedLiters)`).
 */
export function computeWeightedTankUnitCost(allocatedTanks = []) {
  const list = Array.isArray(allocatedTanks) ? allocatedTanks : [];
  let totalLiters = 0;
  let totalCost = 0;
  list.forEach((t) => {
    const liters = Math.max(0, Number(t?.allocatedLiters || 0));
    const unitCost = Math.max(0, Number(t?.unitCost || t?.costPerUnit || 0));
    if (liters > 0 && unitCost > 0) {
      totalLiters += liters;
      totalCost += liters * unitCost;
    }
  });
  if (totalLiters <= 0 || totalCost <= 0) return 0;
  return Math.round((totalCost / totalLiters) * 10000) / 10000;
}

/**
 * Selects the oldest available (FIFO by `receivedDate`, then `lotNumber`) active lot
 * for a discrete raw/packaging material on the factory floor warehouse.
 */
export function pickFifoDiscreteLot({
  lotMap = {},
  itemId = '',
  variantCode = '',
  warehouseId = '',
  matchWhFn = null,
} = {}) {
  const cleanItem = String(itemId || '').trim();
  const cleanVar = String(variantCode || '').trim();
  if (!cleanItem || !lotMap || typeof lotMap !== 'object') return '';
  const candidates = Object.values(lotMap).filter((l) => {
    if (!l || Number(l.availableQty || 0) <= 0) return false;
    if (String(l.itemId || '').trim() !== cleanItem) return false;
    if (cleanVar && String(l.variantCode || '').trim() !== cleanVar) return false;
    if (warehouseId) {
      const sameWh = String(l.warehouseId || '') === String(warehouseId) || (matchWhFn ? matchWhFn(l.warehouseId) : false);
      if (!sameWh) return false;
    }
    return true;
  });
  candidates.sort(
    (a, b) =>
      String(a.receivedDate || '').localeCompare(String(b.receivedDate || '')) ||
      String(a.lotNumber || '').localeCompare(String(b.lotNumber || ''))
  );
  return candidates[0]?.lotNumber || '';
}
