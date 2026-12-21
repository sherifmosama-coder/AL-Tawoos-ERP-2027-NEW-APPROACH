/**
 * Al-Tawoos ERP — Multi-Level Low-Stock Thresholds & Alert Transition Engine
 *
 * Pure utility module (no React/Firebase imports) serving as the Single Source
 * of Truth for:
 *  - Fixed 3 configurable severity levels (`watch`, `reorder`, `critical`)
 *    plus automatic `out_of_stock` (<= 0).
 *  - Company-wide usable balance calculation (excluding quarantine/scrap/returns
 *    and explicitly excluded warehouses).
 *  - Item-level evaluation modes (`combined` vs `per_variation`).
 *  - Optional per-warehouse threshold overrides (separate replenishment flow).
 *  - Anti-spam downward-transition alert & auto-resolve diffing.
 */

import { isUsableWarehouse, matchWarehouse } from './warehouseClassifier.js';

export const LOW_STOCK_LEVELS = {
  healthy: {
    id: 'healthy',
    rank: 0,
    labelAr: 'متوفر',
    labelEn: 'Healthy',
    shortAr: 'سليم',
    shortEn: 'OK',
    eventKey: null,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  watch: {
    id: 'watch',
    rank: 1,
    labelAr: 'مراقبة',
    labelEn: 'Watch',
    shortAr: 'مراقبة',
    shortEn: 'Watch',
    eventKey: 'stock_level_watch',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  reorder: {
    id: 'reorder',
    rank: 2,
    labelAr: 'إعادة طلب',
    labelEn: 'Reorder',
    shortAr: 'طلب',
    shortEn: 'Reorder',
    eventKey: 'stock_level_reorder',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
    dotClass: 'bg-amber-500',
  },
  critical: {
    id: 'critical',
    rank: 3,
    labelAr: 'حرج',
    labelEn: 'Critical',
    shortAr: 'حرج',
    shortEn: 'Critical',
    eventKey: 'stock_level_critical',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
    dotClass: 'bg-rose-500',
  },
  out_of_stock: {
    id: 'out_of_stock',
    rank: 4,
    labelAr: 'نفذ من المخزون',
    labelEn: 'Out of Stock',
    shortAr: 'نفذ',
    shortEn: 'Out',
    eventKey: 'stock_level_out_of_stock',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-400',
    dotClass: 'bg-rose-700',
  },
};

export const CONFIGURABLE_LEVEL_KEYS = ['watch', 'reorder', 'critical'];

/**
 * Parses a numeric threshold input cleanly. Empty/null/undefined/<=0 => null.
 */
export function parseThresholdValue(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

/**
 * Normalizes a threshold object (`{ watch, reorder, critical }`) into numbers or null.
 * Optionally falls back to legacy `fallbackReorder` if `lowStockThresholds` is absent.
 */
export function normalizeThresholds(raw, fallbackReorder = null) {
  if (raw && typeof raw === 'object') {
    return {
      watch: parseThresholdValue(raw.watch),
      reorder: parseThresholdValue(raw.reorder ?? fallbackReorder),
      critical: parseThresholdValue(raw.critical),
    };
  }
  return {
    watch: null,
    reorder: parseThresholdValue(fallbackReorder),
    critical: null,
  };
}

export function getItemThresholds(item) {
  if (!item) return { watch: null, reorder: null, critical: null };
  const legacyReorder = item.reorderLevel || item.minStockLevel || item.safetyStock || null;
  return normalizeThresholds(item.lowStockThresholds, legacyReorder);
}

export function getVariationThresholds(variation) {
  if (!variation) return { watch: null, reorder: null, critical: null };
  const legacyReorder = variation.reorderLevel || variation.minStockLevel || null;
  return normalizeThresholds(variation.lowStockThresholds, legacyReorder);
}

export function hasAnyThreshold(thresholds) {
  if (!thresholds) return false;
  return (
    parseThresholdValue(thresholds.watch) !== null ||
    parseThresholdValue(thresholds.reorder) !== null ||
    parseThresholdValue(thresholds.critical) !== null
  );
}

/**
 * Validates monotonic ordering: watch >= reorder >= critical > 0 (for defined levels).
 */
export function validateThresholdOrder(thresholds) {
  const t = normalizeThresholds(thresholds);
  if (t.watch !== null && t.reorder !== null && t.watch < t.reorder) {
    return {
      valid: false,
      errorAr: 'حد المراقبة يجب أن يكون أكبر من أو يساوي حد إعادة الطلب',
      errorEn: 'Watch threshold must be >= Reorder threshold',
    };
  }
  if (t.reorder !== null && t.critical !== null && t.reorder < t.critical) {
    return {
      valid: false,
      errorAr: 'حد إعادة الطلب يجب أن يكون أكبر من أو يساوي الحد الحرج',
      errorEn: 'Reorder threshold must be >= Critical threshold',
    };
  }
  if (t.watch !== null && t.critical !== null && t.watch < t.critical) {
    return {
      valid: false,
      errorAr: 'حد المراقبة يجب أن يكون أكبر من أو يساوي الحد الحرج',
      errorEn: 'Watch threshold must be >= Critical threshold',
    };
  }
  return { valid: true, errorAr: '', errorEn: '' };
}

/**
 * Returns the severity key for a given numeric balance & thresholds.
 * Items with zero configured thresholds always return `'healthy'` so unconfigured
 * items do not flood low-stock queues.
 */
export function evaluateStockSeverity(qty, thresholds) {
  const t = normalizeThresholds(thresholds);
  if (!hasAnyThreshold(t)) return 'healthy';
  const bal = Number(qty) || 0;
  if (bal <= 0) return 'out_of_stock';
  if (t.critical !== null && bal <= t.critical) return 'critical';
  if (t.reorder !== null && bal <= t.reorder) return 'reorder';
  if (t.watch !== null && bal <= t.watch) return 'watch';
  return 'healthy';
}

export function getSeverityRank(severity) {
  return LOW_STOCK_LEVELS[severity]?.rank ?? 0;
}

export function getHighestSeverity(severities = []) {
  let worst = 'healthy';
  let maxRank = 0;
  for (const s of severities) {
    const r = getSeverityRank(s);
    if (r > maxRank) {
      maxRank = r;
      worst = s;
    }
  }
  return worst;
}

/**
 * Unit conversion helpers for Small <-> Large display/entry inside the batch grid.
 */
export function toDisplayThreshold(smallVal, ratio = 1, useLargeUnit = false, allowFractions = false) {
  const parsed = parseThresholdValue(smallVal);
  if (parsed === null) return '';
  const r = Number(ratio) > 0 ? Number(ratio) : 1;
  if (!useLargeUnit || r === 1) return String(parsed);
  const converted = parsed / r;
  return String(Math.round(converted * (allowFractions ? 1000 : 100)) / (allowFractions ? 1000 : 100));
}

export function toStoredSmallThreshold(displayVal, ratio = 1, useLargeUnit = false, allowFractions = false) {
  const parsed = parseThresholdValue(displayVal);
  if (parsed === null) return null;
  const r = Number(ratio) > 0 ? Number(ratio) : 1;
  const small = useLargeUnit && r > 1 ? parsed * r : parsed;
  if (allowFractions) {
    return Math.round(small * 1000) / 1000;
  }
  return Math.round(small);
}

/**
 * Splits a `byWarehouse` balance map into usable company-wide vs excluded
 * (quarantine / scrap / returns / excludeFromCompanyBalance) totals.
 */
export function splitUsableAndExcludedBalances(byWarehouse = {}, warehouses = []) {
  let usableQty = 0;
  let excludedQty = 0;
  const whList = Array.isArray(warehouses) ? warehouses : [];

  for (const [whKey, rawQty] of Object.entries(byWarehouse || {})) {
    const qty = Number(rawQty) || 0;
    if (qty === 0) continue;
    const whObj = whList.find((w) => matchWarehouse(whKey, w));
    if (whObj && !isUsableWarehouse(whObj)) {
      excludedQty += qty;
    } else {
      usableQty += qty;
    }
  }

  return { usableQty, excludedQty };
}

/**
 * Resolves variations list from an item record consistently with StockBalances.
 */
export function getNormalizedVariations(item) {
  if (!item) return [];
  const rawList = Array.isArray(item.variations) && item.variations.length > 0
    ? item.variations
    : [{ suffix: '', name: item.nameAr || item.code, packagingRatio: item.packagingRatio || 1 }];
  return rawList.map((v, idx) => {
    const suffix = v.suffix || v.code || '';
    const resolvedCode = suffix
      ? (String(suffix).startsWith(item.code) ? suffix : `${item.code}-${suffix}`)
      : item.code;
    return {
      ...v,
      _idx: idx,
      suffix,
      resolvedCode,
    };
  });
}

/**
 * Evaluates a single item (company-wide combined/per_variation + warehouse overrides).
 */
export function evaluateItemLowStock(item, { varMap = {}, warehouses = [] } = {}) {
  const itemCode = item?.code || item?.id || '';
  const evalMode = item?.lowStockEvalMode === 'per_variation' ? 'per_variation' : 'combined';
  const itemThresholds = getItemThresholds(item);
  const variations = getNormalizedVariations(item);
  const whList = Array.isArray(warehouses) ? warehouses : [];

  let usableTotalQty = 0;
  let excludedTotalQty = 0;
  const itemByWarehouse = {};

  const variationResults = variations.map((v) => {
    const varKey = `${itemCode}_${v.resolvedCode}`;
    const vEntry = varMap[varKey] || {};
    const byWh = vEntry.byWarehouse || {};
    const { usableQty, excludedQty } = splitUsableAndExcludedBalances(byWh, whList);
    usableTotalQty += usableQty;
    excludedTotalQty += excludedQty;

    for (const [whId, q] of Object.entries(byWh)) {
      itemByWarehouse[whId] = (itemByWarehouse[whId] || 0) + (Number(q) || 0);
    }

    const vThresholds = getVariationThresholds(v);
    const effectiveVarThresholds = hasAnyThreshold(vThresholds) ? vThresholds : null;
    const varSeverity =
      evalMode === 'per_variation' && effectiveVarThresholds
        ? evaluateStockSeverity(usableQty, effectiveVarThresholds)
        : 'healthy';

    return {
      variantCode: v.resolvedCode,
      suffix: v.suffix,
      usableQty,
      excludedQty,
      byWarehouse: byWh,
      thresholds: effectiveVarThresholds || { watch: null, reorder: null, critical: null },
      severity: varSeverity,
      hasCustomThresholds: Boolean(effectiveVarThresholds),
    };
  });

  let itemSeverity = 'healthy';
  if (evalMode === 'combined') {
    itemSeverity = evaluateStockSeverity(usableTotalQty, itemThresholds);
  } else {
    itemSeverity = getHighestSeverity(variationResults.map((vr) => vr.severity));
    // Also check item-level pool fallback if no variations have custom thresholds
    if (
      itemSeverity === 'healthy' &&
      !variationResults.some((vr) => vr.hasCustomThresholds) &&
      hasAnyThreshold(itemThresholds)
    ) {
      itemSeverity = evaluateStockSeverity(usableTotalQty, itemThresholds);
    }
  }

  // Evaluate optional per-warehouse threshold overrides (separate replenishment workflow)
  const rawWhOverrides = item?.warehouseThresholds && typeof item.warehouseThresholds === 'object'
    ? item.warehouseThresholds
    : {};
  const warehouseAlerts = [];

  for (const [whId, whRaw] of Object.entries(rawWhOverrides)) {
    const whThresholds = normalizeThresholds(whRaw);
    if (!hasAnyThreshold(whThresholds)) continue;
    const whObj = whList.find((w) => matchWarehouse(whId, w));
    if (whObj && !isUsableWarehouse(whObj)) continue;

    // Match balance stored under id or code
    let currentQty = 0;
    for (const [balWhKey, q] of Object.entries(itemByWarehouse)) {
      if (balWhKey === whId || (whObj && matchWarehouse(balWhKey, whObj))) {
        currentQty += Number(q) || 0;
      }
    }

    const whSeverity = evaluateStockSeverity(currentQty, whThresholds);
    if (whSeverity !== 'healthy') {
      const targetQty = whThresholds.watch ?? whThresholds.reorder ?? whThresholds.critical ?? 0;
      warehouseAlerts.push({
        alertKey: `wh:${itemCode}:${whId}`,
        itemCode,
        itemNameAr: item?.nameAr || itemCode,
        itemNameEn: item?.nameEn || item?.nameAr || itemCode,
        smallUnit: item?.smallUnit || '',
        warehouseId: whObj?.id || whId,
        warehouseCode: whObj?.code || whId,
        warehouseNameAr: whObj?.nameAr || whId,
        warehouseNameEn: whObj?.nameEn || whObj?.nameAr || whId,
        currentQty,
        thresholds: whThresholds,
        severity: whSeverity,
        suggestedTransferQty: Math.max(0, Math.round((targetQty - currentQty) * 1000) / 1000),
      });
    }
  }

  return {
    itemCode,
    itemNameAr: item?.nameAr || itemCode,
    itemNameEn: item?.nameEn || item?.nameAr || itemCode,
    smallUnit: item?.smallUnit || '',
    evalMode,
    thresholds: itemThresholds,
    usableTotalQty,
    excludedTotalQty,
    itemByWarehouse,
    severity: itemSeverity,
    variationResults,
    warehouseAlerts,
  };
}

/**
 * Evaluates all items in `itemsMaster` and builds summary counts + alert lists.
 */
export function evaluateAllItemsLowStock(itemsMaster = [], { varMap = {}, warehouses = [] } = {}) {
  const byItemCode = {};
  const summaryCounts = {
    healthy: 0,
    watch: 0,
    reorder: 0,
    critical: 0,
    out_of_stock: 0,
    configuredCount: 0,
    warehouseAlertsCount: 0,
  };
  const companyAlerts = [];
  const warehouseAlerts = [];

  for (const item of itemsMaster || []) {
    if (!item || item.isActive === false) continue;
    if (item.isStocklessUtility === true) continue;

    const result = evaluateItemLowStock(item, { varMap, warehouses });
    byItemCode[result.itemCode] = result;

    const itemConfigured =
      hasAnyThreshold(result.thresholds) ||
      result.variationResults.some((vr) => vr.hasCustomThresholds);

    if (itemConfigured) {
      summaryCounts.configuredCount += 1;
      summaryCounts[result.severity] = (summaryCounts[result.severity] || 0) + 1;
    }

    if (result.evalMode === 'combined') {
      if (result.severity !== 'healthy') {
        companyAlerts.push({
          alertKey: `item:${result.itemCode}`,
          scope: 'item',
          itemCode: result.itemCode,
          variantCode: null,
          itemNameAr: result.itemNameAr,
          itemNameEn: result.itemNameEn,
          smallUnit: result.smallUnit,
          currentQty: result.usableTotalQty,
          excludedQty: result.excludedTotalQty,
          thresholds: result.thresholds,
          severity: result.severity,
        });
      }
    } else {
      let pushedVar = false;
      for (const vr of result.variationResults) {
        if (vr.severity !== 'healthy') {
          pushedVar = true;
          companyAlerts.push({
            alertKey: `var:${result.itemCode}:${vr.variantCode}`,
            scope: 'variation',
            itemCode: result.itemCode,
            variantCode: vr.variantCode,
            itemNameAr: `${result.itemNameAr} (${vr.suffix || vr.variantCode})`,
            itemNameEn: `${result.itemNameEn} (${vr.suffix || vr.variantCode})`,
            smallUnit: result.smallUnit,
            currentQty: vr.usableQty,
            excludedQty: vr.excludedQty,
            thresholds: vr.thresholds,
            severity: vr.severity,
          });
        }
      }
      if (!pushedVar && result.severity !== 'healthy') {
        companyAlerts.push({
          alertKey: `item:${result.itemCode}`,
          scope: 'item',
          itemCode: result.itemCode,
          variantCode: null,
          itemNameAr: result.itemNameAr,
          itemNameEn: result.itemNameEn,
          smallUnit: result.smallUnit,
          currentQty: result.usableTotalQty,
          excludedQty: result.excludedTotalQty,
          thresholds: result.thresholds,
          severity: result.severity,
        });
      }
    }

    for (const wa of result.warehouseAlerts) {
      warehouseAlerts.push(wa);
    }
  }

  summaryCounts.warehouseAlertsCount = warehouseAlerts.length;
  return { byItemCode, summaryCounts, companyAlerts, warehouseAlerts };
}

/**
 * Computes anti-spam downward severity transitions and recovery resolutions.
 * - `toTrigger`: alerts whose severity worsened (`newRank > prevRank`).
 * - `toResolve`: alert keys that recovered to `healthy` (or improved) and should auto-resolve.
 * - `nextStateMap`: updated state map to persist in `system_config/stock_alert_states`.
 */
export function computeLowStockTransitions(evaluation, prevStateMap = {}) {
  const prev = prevStateMap && typeof prevStateMap === 'object' ? prevStateMap : {};
  const nextStateMap = {};
  const toTrigger = [];
  const toResolve = [];

  const activeByKey = new Map();
  for (const a of evaluation?.companyAlerts || []) {
    activeByKey.set(a.alertKey, { ...a, isWarehouseAlert: false });
  }
  for (const wa of evaluation?.warehouseAlerts || []) {
    activeByKey.set(wa.alertKey, { ...wa, isWarehouseAlert: true });
  }

  for (const [key, alert] of activeByKey.entries()) {
    const prevSeverity = prev[key]?.severity || 'healthy';
    const prevRank = getSeverityRank(prevSeverity);
    const newRank = getSeverityRank(alert.severity);

    nextStateMap[key] = {
      severity: alert.severity,
      actionId: prev[key]?.actionId || null,
      isWarehouseAlert: alert.isWarehouseAlert,
    };

    if (newRank > prevRank && newRank > 0) {
      toTrigger.push({ ...alert, prevSeverity });
    }
  }

  for (const [key, prevEntry] of Object.entries(prev)) {
    if (!activeByKey.has(key) && prevEntry?.severity && prevEntry.severity !== 'healthy') {
      toResolve.push({ alertKey: key, prevEntry });
    }
  }

  return { toTrigger, toResolve, nextStateMap };
}
