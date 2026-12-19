/**
 * Pure helper utilities for Price List editing, diffing, order-impact detection,
 * smart revision date allocation, and unfulfilled order repricing.
 */

const LOCKED_FULFILLMENT_STATUSES = new Set([
  'shipped',
  'out_for_delivery',
  'delivered',
  'paid',
]);

export function shiftIsoDate(isoDate = '', deltaDays = 0) {
  const clean = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(deltaDays || 0)));
  return dt.toISOString().slice(0, 10);
}

/**
 * Normalizes a price list `items` map by stripping empty / null / <= 0 entries.
 */
export function sanitizePriceListItems(rawItems = {}) {
  const out = {};
  if (!rawItems || typeof rawItems !== 'object') return out;
  for (const [k, v] of Object.entries(rawItems)) {
    if (v === '' || v === null || v === undefined) continue;
    const num = Number(v);
    if (Number.isFinite(num) && num > 0) {
      out[k] = num;
    }
  }
  return out;
}

/**
 * Diffs two sanitized price list item maps.
 * Treats empty/null/0 as unset (removed).
 */
export function diffPriceListItems(oldItems = {}, newItems = {}) {
  const prev = sanitizePriceListItems(oldItems);
  const next = sanitizePriceListItems(newItems);
  const allKeys = new Set([...Object.keys(prev), ...Object.keys(next)]);

  const addedProductIds = [];
  const removedProductIds = [];
  const modifiedProductIds = [];

  for (const key of allKeys) {
    const hasOld = Object.prototype.hasOwnProperty.call(prev, key);
    const hasNew = Object.prototype.hasOwnProperty.call(next, key);
    if (!hasOld && hasNew) {
      addedProductIds.push(key);
    } else if (hasOld && !hasNew) {
      removedProductIds.push(key);
    } else if (prev[key] !== next[key]) {
      modifiedProductIds.push(key);
    }
  }

  return {
    addedProductIds,
    removedProductIds,
    modifiedProductIds,
    changedProductIds: [...removedProductIds, ...modifiedProductIds],
    allAffectedIds: [...addedProductIds, ...removedProductIds, ...modifiedProductIds],
  };
}

export function isSalesOrderCanceled(order = {}) {
  return (
    order?.confirmationStatus === 'canceled' ||
    order?.status === 'canceled' ||
    order?.fulfillmentStatus === 'canceled'
  );
}

/**
 * Locked ("fulfilled") once shipped / out_for_delivery / delivered / paid,
 * OR if any Tax Invoice / Delivery Note has already been issued.
 * Only 'not_yet' and 'prepare' (without issued docs) are unfulfilled.
 */
export function isSalesOrderFulfilledOrLocked(order = {}) {
  if (!order || isSalesOrderCanceled(order)) return false;
  const fStatus = String(order.fulfillmentStatus || 'not_yet').toLowerCase();
  if (LOCKED_FULFILLMENT_STATUSES.has(fStatus)) return true;
  if (Array.isArray(order.issuedDocs) && order.issuedDocs.length > 0) return true;
  if (Array.isArray(order.invoicingDocs) && order.invoicingDocs.length > 0) return true;
  if (order.invoicingStatus === 'issued' || order.invoicingStatus === 'partial') return true;
  return false;
}

/**
 * Determines whether a Sales Order falls under a given Price List period's scope & dates.
 */
export function doesOrderUsePricePeriod(order = {}, period = {}, clientsById = {}) {
  if (!order || !period || isSalesOrderCanceled(order)) return false;
  if (['admin', 'collection'].includes(order.orderType)) return false;

  const lines = Array.isArray(order.lines) ? order.lines : [];
  const explicitlyLinked =
    order.appliedPriceListId === period.id ||
    order.priceListId === period.id ||
    lines.some(
      (l) =>
        l?.appliedPeriodId === period.id ||
        l?.priceListId === period.id ||
        l?.officialPeriodId === period.id ||
        l?.promoPeriodId === period.id
    );
  if (explicitlyLinked) return true;

  const orderDate = String(order.invoiceDate || order.orderDate || order.loadingDate || '').slice(0, 10);
  if (!orderDate) return false;
  const pStart = String(period.startDate || '').slice(0, 10);
  const pEnd = String(period.endDate || '9999-12-31').slice(0, 10);
  if (pStart && orderDate < pStart) return false;
  if (pEnd && orderDate > pEnd) return false;

  const isSpecial = Boolean(period.isSpecialPricing || period.strategyId === 'special_pricing');
  if (isSpecial) {
    if (!period.clientId || order.clientId !== period.clientId) return false;
    if (!period.allBranches && period.branchId && order.branchId && order.branchId !== period.branchId) {
      return false;
    }
    return true;
  }

  const client = clientsById[order.clientId] || null;
  const clientStrategy = client?.pricingStrategy || order.pricingStrategy || '';
  return Boolean(period.strategyId && clientStrategy === period.strategyId);
}

/**
 * Analyzes all existing Sales Orders affected by changed/removed product prices
 * in an active Price List period.
 */
export function analyzeAffectedOrdersForPriceEdit(
  orders = [],
  period = {},
  changedProductIds = [],
  clientsById = {}
) {
  const changedSet = new Set(changedProductIds || []);
  const unfulfilledOrders = [];
  const fulfilledOrders = [];
  let latestLockedOrderDate = '';

  if (changedSet.size === 0 || !Array.isArray(orders) || orders.length === 0) {
    return {
      unfulfilledOrders,
      fulfilledOrders,
      latestLockedOrderDate,
      mode: 'none',
    };
  }

  for (const order of orders) {
    if (!doesOrderUsePricePeriod(order, period, clientsById)) continue;
    const lines = Array.isArray(order.lines) ? order.lines : [];
    const hitsChangedProduct = lines.some((l) => {
      const pId = l?.productId || l?.itemId || l?.id || '';
      return pId && changedSet.has(pId);
    });
    if (!hitsChangedProduct) continue;

    if (isSalesOrderFulfilledOrLocked(order)) {
      fulfilledOrders.push(order);
      const dt = String(order.invoiceDate || order.loadingDate || order.orderDate || '').slice(0, 10);
      if (dt && (!latestLockedOrderDate || dt > latestLockedOrderDate)) {
        latestLockedOrderDate = dt;
      }
    } else {
      unfulfilledOrders.push(order);
    }
  }

  const mode =
    fulfilledOrders.length > 0
      ? 'has_fulfilled'
      : unfulfilledOrders.length > 0
        ? 'unfulfilled_only'
        : 'none';

  return {
    unfulfilledOrders,
    fulfilledOrders,
    latestLockedOrderDate,
    mode,
  };
}

/**
 * Computes smart default dates when splitting an active period into a new revision:
 * - suggestedNewStartDate = max(todayStr, latestLockedOrderDate + 1d, oldStartDate + 1d if oldStartDate >= todayStr)
 * - suggestedOldEndDate = suggestedNewStartDate - 1d
 */
export function computeSmartRevisionDates({
  todayStr = '',
  oldStartDate = '',
  latestLockedOrderDate = '',
} = {}) {
  const candidates = [];
  if (todayStr) candidates.push(todayStr.slice(0, 10));
  if (latestLockedOrderDate) {
    candidates.push(shiftIsoDate(latestLockedOrderDate, 1));
  }
  if (oldStartDate && todayStr && oldStartDate.slice(0, 10) >= todayStr.slice(0, 10)) {
    candidates.push(shiftIsoDate(oldStartDate, 1));
  }
  candidates.sort();
  const suggestedNewStartDate = candidates.length > 0 ? candidates[candidates.length - 1] : todayStr || '';
  const suggestedOldEndDate = suggestedNewStartDate ? shiftIsoDate(suggestedNewStartDate, -1) : '';
  return { suggestedNewStartDate, suggestedOldEndDate };
}

/**
 * Reprices matching product lines on an unfulfilled Sales Order using updated
 * period prices, returning the patched lines & totals (or null if unchanged).
 */
export function repriceOrderLinesForPeriod(order = {}, newItems = {}, removedProductIds = []) {
  const cleanNext = sanitizePriceListItems(newItems);
  const removedSet = new Set(removedProductIds || []);
  const lines = Array.isArray(order.lines) ? order.lines : [];
  let changed = false;

  const updatedLines = lines.map((line) => {
    const pId = line?.productId || line?.itemId || line?.id || '';
    if (!pId) return line;
    const hasNew = Object.prototype.hasOwnProperty.call(cleanNext, pId);
    const wasRemoved = removedSet.has(pId);
    if (!hasNew && !wasRemoved) return line;

    const newUnitPrice = hasNew ? cleanNext[pId] : 0;
    const oldUnitPrice = Number(line.unitPrice ?? line.baseUnitPrice ?? 0);
    if (newUnitPrice === oldUnitPrice) return line;

    changed = true;
    const qty = Number(line.qty ?? line.quantity ?? 0);
    const grossLine = Math.round(qty * newUnitPrice * 100) / 100;
    const promoPct = Number(line.promotionalDiscountPct ?? line.promoDiscountPct ?? 0);
    const promoAmt = promoPct > 0 ? Math.round(grossLine * (promoPct / 100) * 100) / 100 : 0;
    const afterPromo = Math.max(0, grossLine - promoAmt);
    const contractPct = Number(line.contractDiscountPct ?? 0);
    const contractAmt = contractPct > 0 ? Math.round(afterPromo * (contractPct / 100) * 100) / 100 : 0;
    const manualAmt = Number(line.manualDiscountAmount ?? line.manualDiscount ?? 0);
    const netAmount = Math.max(0, Math.round((afterPromo - contractAmt - manualAmt) * 100) / 100);
    const vatRate = Number(line.vatRate ?? 0);
    const vatAmount = vatRate > 0 ? Math.round(netAmount * (vatRate / 100) * 100) / 100 : 0;

    return {
      ...line,
      baseUnitPrice: newUnitPrice,
      unitPrice: newUnitPrice,
      grossLineTotal: grossLine,
      lineTotal: netAmount,
      netAmount,
      ...(vatRate > 0 ? { vatAmount, totalWithVat: Math.round((netAmount + vatAmount) * 100) / 100 } : {}),
    };
  });

  if (!changed) return null;

  const subtotal = Math.round(
    updatedLines.reduce((sum, l) => sum + Number(l.grossLineTotal ?? (Number(l.qty || 0) * Number(l.unitPrice || 0))), 0) * 100
  ) / 100;
  const netSubtotal = Math.round(
    updatedLines.reduce((sum, l) => sum + Number(l.netAmount ?? l.lineTotal ?? 0), 0) * 100
  ) / 100;
  const vatTotal = Math.round(
    updatedLines.reduce((sum, l) => sum + Number(l.vatAmount || 0), 0) * 100
  ) / 100;
  const grandTotal = Math.round((netSubtotal + vatTotal) * 100) / 100;

  return {
    lines: updatedLines,
    subtotal,
    netSubtotal,
    vatTotal,
    grandTotal,
  };
}
