/**
 * Pallet Allocation & Weighted Cost Helpers (Backend Mirror for Cloud Functions)
 * Keep in sync with src/utils/palletCogsHelpers.js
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

export function validateManualPalletAllocations({
  columns = [],
  palletPicksByCol = {},
  availableLotsByCol = {},
} = {}) {
  const invalidCols = [];
  const colResultsByCol = {};

  (Array.isArray(columns) ? columns : []).forEach((col) => {
    const colKey = String(col?.colKey || "").trim();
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
      const pid = String(p?.palletId || "").trim();
      const qty = roundQty(Math.max(0, Number(p?.pickedQtyLarge || 0)));
      if (!pid || qty <= 0) return;

      const lotInfo = availMap[pid] || null;
      if (lotInfo) {
        const maxAvail = roundQty(Math.max(0, Number(lotInfo.remainingQtyLarge || 0)));
        if (qty - maxAvail > 0.001) {
          overAllocError = `Pallet ${pid} only has ${maxAvail} available (picked ${qty}).`;
        }
      }

      const unitCost =
        Number(p?.costPerLarge || 0) > 0
          ? Number(p.costPerLarge)
          : Number(lotInfo?.costPerLarge || 0);

      pickedQty = roundQty(pickedQty + qty);
      cleanAllocations.push({
        palletId: pid,
        lotType: p?.lotType || lotInfo?.lotType || (pid.startsWith("OB-") ? "opening" : "pallet"),
        palletNumber: p?.palletNumber || lotInfo?.palletNumber || "",
        orderNumber: p?.orderNumber || lotInfo?.orderNumber || "",
        batchRangeDisplay: p?.batchRangeDisplay || lotInfo?.batchRangeDisplay || "",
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
    const pid = String(alloc?.palletId || "").trim();
    if (!pid) return null;
    if (!map[pid]) {
      map[pid] = {
        palletId: pid,
        lotType: alloc?.lotType || (pid.startsWith("OB-") ? "opening" : "pallet"),
        productId: String(col?.productId || ""),
        productCode: String(col?.productCode || ""),
        optionSuffix: String(col?.optionSuffix || "A"),
        optionCode: String(col?.optionCode || ""),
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
