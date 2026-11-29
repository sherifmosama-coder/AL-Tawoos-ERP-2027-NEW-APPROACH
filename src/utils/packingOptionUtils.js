/**
 * Standardized Packing Option Resolution & Display Rules
 * -----------------------------------------------------------------------------
 * Company-wide standard across all UI views and printouts:
 *  1. Never display or emit "(التصميم القياسي المعتمد)" / "التصميم القياسي المعتمد"
 *     or its English translations ("Standard Design", "Standard Certified Design", etc.).
 *  2. Whenever a product has only 1 active packing option (or 0 explicit options),
 *     completely ignore/hide the packing option across both UI and printouts.
 *  3. Keep internal identifiers (`suffix: 'A'`, `optionCode: 'SKU-A'`) untouched
 *     for Firestore keys, stock pools, BOM scoping, and barcodes.
 */

const BANNED_DEFAULT_PACKING_LABELS = new Set([
  'التصميم القياسي المعتمد',
  'التصميم القياسي',
  'التصميم الأساسي',
  'التصميم الافتراضي',
  'الخيار القياسي',
  'الخيار الأساسي',
  'الخيار الافتراضي',
  'العبوة القياسية الأساسية',
  'standard design',
  'standard certified design',
  'certified standard design',
  'standard packing',
  'standard option',
  'standard primary option',
  'default design',
  'default packing',
  'default option',
]);

/**
 * Strips whitespace & optional outer parentheses and checks whether `label`
 * is a legacy banned "Standard Design / التصميم القياسي المعتمد" placeholder.
 */
export function isBannedDefaultPackingLabel(label) {
  let s = String(label || '').trim();
  if (!s) return true;
  if (s.startsWith('(') && s.endsWith(')')) {
    s = s.slice(1, -1).trim();
  }
  return !s || BANNED_DEFAULT_PACKING_LABELS.has(s.toLowerCase());
}

/**
 * Returns active packaging options defined on `product`, falling back to all
 * entries if `isActive` flags are absent.
 */
export function getActivePackingOptions(product) {
  const opts = Array.isArray(product?.packagingOptions) ? product.packagingOptions : [];
  if (opts.length === 0) return [];
  const active = opts.filter((o) => o && o.isActive !== false);
  return active.length > 0 ? active : opts;
}

/**
 * Returns true ONLY when the product genuinely has more than 1 packing option.
 */
export function hasMultiplePackingOptions(product, fallbackCount = 0) {
  if (product) {
    const active = getActivePackingOptions(product);
    if (active.length > 0) return active.length > 1;
    return Number(product.packagingOptionsCount || 0) > 1;
  }
  return Number(fallbackCount || 0) > 1;
}

/**
 * Resolves a clean display label for a packing option in UI & Printouts.
 * Returns '' whenever:
 *  - `product` has <= 1 packing option, OR
 *  - the only available label is empty or a banned "التصميم القياسي المعتمد" / "Standard Design" string
 *    (unless `product` actually has 2+ options, where Option A gets a neutral `تعبئة A` / `Pack A` tag).
 */
export function resolveDisplayPackingOptionLabel({
  product = null,
  suffix = '',
  code = '',
  rawNameAr = '',
  rawNameEn = '',
  isAr = true,
  isAnyPool = false,
  stripPrefix = false,
  fallbackMultiCount = 0,
} = {}) {
  const normSuffix = String(suffix || '').trim().toUpperCase();
  const isAny = isAnyPool || normSuffix === 'ANY';
  const multi = hasMultiplePackingOptions(product, fallbackMultiCount);

  if (product && !multi) {
    return '';
  }

  if (isAny) {
    return isAr ? 'أي تعبئة (Any)' : 'Any Packing';
  }

  const opts = Array.isArray(product?.packagingOptions) ? product.packagingOptions : [];
  const matchedOpt =
    opts.find(
      (o) =>
        (normSuffix && String(o?.suffix || '').trim().toUpperCase() === normSuffix) ||
        (code && String(o?.optionCode || o?.code || '').trim().toUpperCase() === String(code).trim().toUpperCase())
    ) || null;

  let candidate = isAr
    ? String(matchedOpt?.nameAr || rawNameAr || '').trim()
    : String(matchedOpt?.nameEn || rawNameEn || matchedOpt?.nameAr || rawNameAr || '').trim();

  if (isBannedDefaultPackingLabel(candidate)) {
    if (product && multi && normSuffix) {
      return isAr ? `تعبئة ${normSuffix}` : `Pack ${normSuffix}`;
    }
    if (!product && Number(fallbackMultiCount || 0) > 1 && normSuffix) {
      return isAr ? `تعبئة ${normSuffix}` : `Pack ${normSuffix}`;
    }
    return '';
  }

  if (stripPrefix) {
    candidate = candidate
      .replace(/^خيار\s*[:\-_]?\s*/i, '')
      .replace(/^option\s*[:\-_]?\s*/i, '')
      .trim();
  }

  return candidate;
}

/**
 * Sanitizes a user/imported packing option name prior to persisting in Firestore
 * so banned standard placeholders are never stored again.
 */
export function sanitizePackingOptionNameForSave(rawName) {
  const trimmed = String(rawName || '').trim();
  return isBannedDefaultPackingLabel(trimmed) ? '' : trimmed;
}
