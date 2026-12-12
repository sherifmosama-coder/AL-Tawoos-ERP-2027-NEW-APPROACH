/**
 * Shared numeric rounding helpers to avoid floating-point drift across
 * invoicing, dues, and bank/treasury calculations.
 */
export const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
