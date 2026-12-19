/**
 * Pure helpers for the reusable MultiplierCountInput widget.
 *
 * Supports multi-pair physical counting such as:
 *   10 pallets × 70 cartons ("Bay A") + 3 pallets × 25 cartons ("Bay B") + 5 loose = 780 cartons
 *
 * Persisted shape:
 *   {
 *     pairs: [{ count: number | '', unitsPerGroup: number | '', note: string }],
 *     looseQty: number | '',
 *     total: number
 *   }
 */

export function roundCountQty(value, decimals = 3) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

function parseNonNegativeInput(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return '';
  return roundCountQty(num);
}

export function createEmptyPair(defaultUnitsPerGroup = '') {
  const parsedDefault =
    defaultUnitsPerGroup === '' || defaultUnitsPerGroup === null || defaultUnitsPerGroup === undefined
      ? ''
      : Number(defaultUnitsPerGroup) > 0
      ? roundCountQty(defaultUnitsPerGroup)
      : '';
  return {
    count: '',
    unitsPerGroup: parsedDefault,
    note: '',
  };
}

/**
 * Computes exact sum of all `count × unitsPerGroup` pairs plus `looseQty`.
 */
export function computeMultiplierTotal(pairs = [], looseQty = 0) {
  const safePairs = Array.isArray(pairs) ? pairs : [];
  let pairsTotal = 0;
  for (const p of safePairs) {
    const c = Number(p?.count);
    const u = Number(p?.unitsPerGroup);
    if (Number.isFinite(c) && c > 0 && Number.isFinite(u) && u > 0) {
      pairsTotal += c * u;
    }
  }
  const safeLoose = Number(looseQty);
  const looseVal = Number.isFinite(safeLoose) && safeLoose > 0 ? safeLoose : 0;
  return roundCountQty(pairsTotal + looseVal);
}

/**
 * Normalizes a raw breakdown object or legacy numeric scalar into a canonical shape.
 */
export function normalizeCountBreakdown(raw, defaultUnitsPerGroup = '') {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rawPairs = Array.isArray(raw.pairs) ? raw.pairs : [];
    const pairs = rawPairs.map((p) => ({
      count: parseNonNegativeInput(p?.count),
      unitsPerGroup: parseNonNegativeInput(p?.unitsPerGroup),
      note: String(p?.note || '').slice(0, 120),
    }));
    const looseQty = parseNonNegativeInput(raw.looseQty);
    let pairsTotal = 0;
    let activePairsCount = 0;
    for (const p of pairs) {
      if (p.count !== '' && p.unitsPerGroup !== '' && Number(p.count) > 0 && Number(p.unitsPerGroup) > 0) {
        pairsTotal += Number(p.count) * Number(p.unitsPerGroup);
        activePairsCount += 1;
      }
    }
    pairsTotal = roundCountQty(pairsTotal);
    const looseNum = looseQty === '' ? 0 : Number(looseQty);
    const total = roundCountQty(pairsTotal + looseNum);
    const hasBreakdown = activePairsCount > 0 || looseNum > 0;

    return {
      pairs: pairs.length > 0 ? pairs : [createEmptyPair(defaultUnitsPerGroup)],
      looseQty,
      pairsTotal,
      activePairsCount,
      total,
      hasBreakdown,
    };
  }

  // Legacy scalar value
  const scalar = parseNonNegativeInput(raw);
  const total = scalar === '' ? 0 : Number(scalar);
  return {
    pairs: [createEmptyPair(defaultUnitsPerGroup)],
    looseQty: total > 0 ? total : '',
    pairsTotal: 0,
    activePairsCount: 0,
    total,
    hasBreakdown: false,
  };
}

/**
 * Returns a clean serializable payload for Firestore (dropping completely blank rows).
 */
export function sanitizeBreakdownForSave(raw) {
  const norm = normalizeCountBreakdown(raw);
  const cleanPairs = norm.pairs
    .map((p) => ({
      count: p.count === '' ? 0 : Number(p.count),
      unitsPerGroup: p.unitsPerGroup === '' ? 0 : Number(p.unitsPerGroup),
      note: String(p.note || '').trim().slice(0, 120),
    }))
    .filter((p) => p.count > 0 || p.unitsPerGroup > 0 || p.note);

  const looseNum = norm.looseQty === '' ? 0 : Number(norm.looseQty);
  const total = computeMultiplierTotal(cleanPairs, looseNum);

  if (cleanPairs.length === 0 && looseNum === 0) {
    return null;
  }

  return {
    pairs: cleanPairs,
    looseQty: roundCountQty(looseNum),
    total,
  };
}

/**
 * Builds a concise bilingual formula string, e.g. `10×70 + 3×25 + 5 = 780`
 */
export function formatBreakdownSummary(breakdown, { isAr = false, showTotal = true } = {}) {
  if (!breakdown || typeof breakdown !== 'object') return '';
  const norm = normalizeCountBreakdown(breakdown);
  const parts = [];

  for (const p of norm.pairs) {
    const c = Number(p.count);
    const u = Number(p.unitsPerGroup);
    if (c > 0 && u > 0) {
      parts.push(`${c}×${u}`);
    }
  }
  const looseNum = norm.looseQty === '' ? 0 : Number(norm.looseQty);
  if (looseNum > 0) {
    parts.push(`${looseNum}${isAr ? ' فرط' : ''}`);
  }
  if (parts.length === 0) return '';
  const expr = parts.join(' + ');
  return showTotal ? `${expr} = ${norm.total.toLocaleString()}` : expr;
}
