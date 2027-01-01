/**
 * Shared Inventory Validators & Stock Ledger Helpers
 * Pure deterministic helpers reused across GRN, Transfers, Stock Counts,
 * Spare Parts, and Production Transformations.
 */

import { FieldValue } from "firebase-admin/firestore";

export function round4(num) {
  return Math.round((Number(num) || 0) * 10000) / 10000;
}

export function round2(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

export function getParentItemId(line = {}) {
  const itemId = String(line.itemId || "").trim();
  if (itemId) return itemId;
  const code = String(line.code || "").trim();
  if (!code) return "";
  const parts = code.split("-");
  if (parts.length >= 3) return `${parts[0]}-${parts[1]}`;
  if (parts.length === 2 && !Number.isNaN(Number(parts[1]))) return `${parts[0]}-${parts[1]}`;
  return parts[0];
}

export function getVariantCode(line = {}) {
  const vCode = String(line.variantCode || "").trim();
  if (vCode) return vCode;
  const code = String(line.code || "").trim();
  return code;
}

/**
 * Computes updated `variations` array and `stock` total for an `items` doc
 * given per-variant deltas and optional newly created direct-receipt variants.
 */
export function computeUpdatedItemStock({
  itemDoc = {},
  variantDeltas = {},
  newVariants = [],
}) {
  const workingVariations = Array.isArray(itemDoc.variations)
    ? itemDoc.variations.map((v) => ({ ...v }))
    : [];

  for (const nv of newVariants) {
    if (!nv?.variantCode) continue;
    const exists = workingVariations.some((v) => v.variantCode === nv.variantCode);
    if (!exists) {
      workingVariations.push({
        ...nv,
        stock: Number(nv.stock) || 0,
        isActive: nv.isActive !== undefined ? nv.isActive : true,
      });
    }
  }

  const updatedVariations = workingVariations.map((v) => {
    const delta = Number(variantDeltas[v.variantCode]) || 0;
    const currentVarStock = Number(v.stock) || 0;
    return {
      ...v,
      stock: Math.max(0, round4(currentVarStock + delta)),
    };
  });

  const totalStock = round4(
    updatedVariations.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
  );

  return {
    variations: updatedVariations,
    variationsCount: updatedVariations.length,
    stock: totalStock,
  };
}

/**
 * Accumulates item/variant net deltas from GRN/Return lines using sign (+1 receipt, -1 return).
 */
export function accumulateLineDeltas(lines = [], sign = 1) {
  const deltas = {};
  for (const l of lines) {
    const qty = (Number(l.receivedSmallUnits) || 0) * sign;
    const parentId = getParentItemId(l);
    const vCode = getVariantCode(l);
    if (!parentId || qty === 0) continue;
    if (!deltas[parentId]) {
      deltas[parentId] = { total: 0, variants: {} };
    }
    deltas[parentId].total += qty;
    if (vCode) {
      deltas[parentId].variants[vCode] = (deltas[parentId].variants[vCode] || 0) + qty;
    }
  }
  return deltas;
}

export function buildServerTimestampFields(includeCreated = false) {
  const base = { updatedAt: FieldValue.serverTimestamp() };
  if (includeCreated) {
    base.createdAt = FieldValue.serverTimestamp();
  }
  return base;
}

/**
 * Recalculates linked Purchase Order status across all approved receipts/returns.
 */
export function computePoFulfillmentStatus({
  poDoc,
  approvedReceiptsForPo = [],
}) {
  if (!poDoc) return { nextStatus: "approved", totalReceived: 0, totalOrdered: 0 };
  let isAllCompleted = true;
  let totalReceivedAcrossAllLines = 0;
  let totalOrderedAcrossAllLines = 0;

  for (const poLine of poDoc.lines || []) {
    const poLineKey = poLine.variantCode || poLine.code || poLine.itemId;
    let cumulativeLine = 0;
    for (const r of approvedReceiptsForPo) {
      for (const l of r.lines || []) {
        const grnKey = l.variantCode || l.code || l.itemId;
        if (grnKey === poLineKey && (l.qcStatus === "accepted" || r.docType === "receipt")) {
          const eff = Number(l.receivedSmallUnits) || 0;
          cumulativeLine += r.docType === "return" ? -eff : eff;
        }
      }
    }
    const orderedLineQty = Number(poLine.qty) || 0;
    totalReceivedAcrossAllLines += cumulativeLine;
    totalOrderedAcrossAllLines += orderedLineQty;
    if (cumulativeLine < orderedLineQty) {
      isAllCompleted = false;
    }
  }

  let nextStatus = "approved";
  if (totalReceivedAcrossAllLines > 0) {
    nextStatus = isAllCompleted ? "delivered" : "partially_delivered";
  }

  return {
    nextStatus,
    totalReceived: round4(totalReceivedAcrossAllLines),
    totalOrdered: round4(totalOrderedAcrossAllLines),
  };
}

/**
 * Converts multi-currency GRN line prices into EGP using header/line `exchangeRate`
 * and allocates optional EGP `landedCostTotal` (freight/customs) proportionally across lines.
 */
export function applyGrnCurrencyAndLandedCost({
  lines = [],
  exchangeRate = 1,
  landedCostTotal = 0,
  isTaxOfficial = false,
} = {}) {
  const headerRate = Math.max(0.0001, Number(exchangeRate) || 1);
  const cleanLanded = Math.max(0, round2(Number(landedCostTotal) || 0));

  const prelim = (Array.isArray(lines) ? lines : []).map((l) => {
    const qtySmall = Math.max(0, Number(l?.receivedSmallUnits) || 0);
    const lineCurrency = String(l?.originalCurrency || l?.currency || "EGP").trim().toUpperCase();
    const effectiveRate =
      lineCurrency === "EGP" ? 1 : Math.max(0.0001, Number(l?.exchangeRate ?? headerRate) || 1);
    const origPrice = Number(l?.originalUnitPrice ?? l?.unitPrice) || 0;
    const baseUnitPriceEgp = round4(origPrice * effectiveRate);
    const baseLineTotalEgp = round4(qtySmall * baseUnitPriceEgp);
    const vatPct = Math.max(0, Number(l?.vatPercent) || 0);
    const nonDeductibleVatEgp =
      isTaxOfficial && Boolean(l?.nonDeductibleVatToCost) && vatPct > 0
        ? round2(baseLineTotalEgp * (vatPct / 100))
        : 0;
    return {
      line: l,
      qtySmall,
      lineCurrency,
      effectiveRate,
      origPrice,
      baseUnitPriceEgp,
      baseLineTotalEgp,
      nonDeductibleVatEgp,
    };
  });

  const totalBaseEgp = prelim.reduce((s, r) => s + r.baseLineTotalEgp, 0);
  const totalQtySmall = prelim.reduce((s, r) => s + r.qtySmall, 0);

  let remainingLanded = cleanLanded;
  const nonZeroIndices = prelim
    .map((r, idx) => (r.qtySmall > 0 ? idx : -1))
    .filter((idx) => idx >= 0);
  const lastAllocIdx = nonZeroIndices.length > 0 ? nonZeroIndices[nonZeroIndices.length - 1] : -1;

  return prelim.map((r, idx) => {
    let allocatedLanded = 0;
    if (cleanLanded > 0 && r.qtySmall > 0) {
      if (idx === lastAllocIdx) {
        allocatedLanded = round2(Math.max(0, remainingLanded));
      } else {
        const share =
          totalBaseEgp > 0
            ? r.baseLineTotalEgp / totalBaseEgp
            : totalQtySmall > 0
            ? r.qtySmall / totalQtySmall
            : 0;
        allocatedLanded = round2(cleanLanded * share);
        remainingLanded = round2(remainingLanded - allocatedLanded);
      }
    }

    const totalLineEgp = round2(r.baseLineTotalEgp + allocatedLanded + r.nonDeductibleVatEgp);
    const unitPriceEgp =
      r.qtySmall > 0 ? round4(totalLineEgp / r.qtySmall) : r.baseUnitPriceEgp;

    return {
      ...r.line,
      originalCurrency: r.lineCurrency,
      originalUnitPrice: r.origPrice,
      exchangeRate: r.effectiveRate,
      landedCostAllocatedEgp: allocatedLanded,
      nonDeductibleVatEgp: r.nonDeductibleVatEgp,
      unitPriceEgp,
      totalLineEgp,
    };
  });
}

/**
 * Computes net `stock_ledger` delta rows for a GRN/Return save:
 * - Newly approved: full `newSign * qty`
 * - Re-edit of already-approved doc: delta-only `(newSigned - oldSigned)` per line key
 * - Unapproved/demoted from approved: reversal rows `-oldSigned`
 */
export function computeGrnStockLedgerDeltaRows({
  oldLines = [],
  newLines = [],
  wasPreviouslyApproved = false,
  isNowApproved = false,
  oldSign = 1,
  newSign = 1,
} = {}) {
  const buildKey = (l) =>
    `${getParentItemId(l)}||${getVariantCode(l)}||${String(l?.lotNumber || "").trim()}||${String(l?.targetWarehouse || "").trim()}`;

  const buckets = new Map();

  if (wasPreviouslyApproved) {
    for (const ol of oldLines || []) {
      const parentId = getParentItemId(ol);
      const qty = (Number(ol?.receivedSmallUnits) || 0) * oldSign;
      if (!parentId || qty === 0) continue;
      const key = buildKey(ol);
      const prev = buckets.get(key) || { sampleLine: ol, oldSigned: 0, newSigned: 0 };
      prev.oldSigned = round4(prev.oldSigned + qty);
      buckets.set(key, prev);
    }
  }

  if (isNowApproved) {
    for (const nl of newLines || []) {
      const parentId = getParentItemId(nl);
      const qty = (Number(nl?.receivedSmallUnits) || 0) * newSign;
      if (!parentId || qty === 0) continue;
      const key = buildKey(nl);
      const prev = buckets.get(key) || { sampleLine: nl, oldSigned: 0, newSigned: 0 };
      prev.sampleLine = nl;
      prev.newSigned = round4(prev.newSigned + qty);
      buckets.set(key, prev);
    }
  }

  const rows = [];
  for (const bucket of buckets.values()) {
    const signedDelta = round4(bucket.newSigned - bucket.oldSigned);
    if (Math.abs(signedDelta) <= 0.0001) continue;
    rows.push({
      line: bucket.sampleLine,
      signedQty: signedDelta,
      isEditDelta: wasPreviouslyApproved && isNowApproved,
      isUnapproveReversal: wasPreviouslyApproved && !isNowApproved,
    });
  }
  return rows;
}
