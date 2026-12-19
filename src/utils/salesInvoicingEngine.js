/**
 * Pure Sales Invoicing Engine for Al-Tawoos ERP (Phase 1)
 *
 * Translates legacy TAWOOS_ERP accounting & invoicing business logic into clean,
 * deterministic pure functions (shared by React UI and Node verification):
 *  - Document requirement determination (Tawoos Tax, Private Label Tax, Delivery Note, Transformation Case)
 *  - Deterministic order invoice fingerprint & post-dispatch `Needs Revision` drift detection
 *  - Independent Tax (`Tawoos` + `PL`) vs Delivery Note (`DeliveryNote`) sequence health & gap audit (ignoring >= 100 jumps)
 *  - Strict Split-Load serial sharing validation (same Client + same Date + same DocType)
 *  - Monotonic per-serial revision detection (`v1`, `v2`, ...)
 *  - Full invoice & delivery note snapshot model builder (3-layer discount waterfall, bonus dilution,
 *    14% vs 0% VAT grouping, Cash Sales `بيع نقدي` guard, Hide Bonus toggle)
 */

import { isProductPrivateLabel } from './pricingEngine.js';
import { tafqeetArabic } from './tafqeet.js';
import { parseOrderSerialParts } from './salesOrderUtils.js';
import { getCairoTodayDateKey } from './cairoTime.js';
import { round2 } from './numberUtils.js';

export const DOC_TYPES = {
  TAWOOS: 'Tawoos',
  PL: 'PL',
  DELIVERY_NOTE: 'DeliveryNote',
};

export const SEQUENCE_TYPES = {
  TAX: 'tax',
  DN: 'dn',
};

export const DEFAULT_ETA_CASH_SALES_CAP = 25000;

export function resolveEtaCashSalesCap(companyProfile = {}) {
  const raw = Number(companyProfile?.etaCashSalesCapEgp);
  return Number.isFinite(raw) && raw >= 1000 ? raw : DEFAULT_ETA_CASH_SALES_CAP;
}

export function isOrderInternallyTransformed(order) {
  return Boolean(order?.internalTaxTransformation?.enabled);
}

const INELIGIBLE_ORDER_TYPES = new Set(['admin', 'collection']);

/**
 * Returns 'tax' for Tawoos & PL invoices, 'dn' for Delivery Notes.
 */
export function getSequenceTypeForDocType(docType) {
  return docType === DOC_TYPES.DELIVERY_NOTE ? SEQUENCE_TYPES.DN : SEQUENCE_TYPES.TAX;
}

/**
 * Returns sequence configuration (`seqType`, `prefix`, `startingSerial`, `hasExplicitStartingSerial`)
 * for a document type based on `system_config/company_profile`.
 */
export function getSequenceConfigForDocType(docType, companyProfile = {}) {
  const seqType = getSequenceTypeForDocType(docType);
  const isDn = seqType === SEQUENCE_TYPES.DN;
  const prefix = String(
    (isDn ? companyProfile?.dnSerialPrefix : companyProfile?.taxSerialPrefix) || ''
  ).trim();
  const rawStart = Number(
    isDn ? companyProfile?.dnStartingSerial : companyProfile?.taxStartingSerial
  );
  const hasExplicitStartingSerial = Number.isFinite(rawStart) && rawStart >= 1;
  return {
    seqType,
    prefix,
    startingSerial: hasExplicitStartingSerial ? Math.floor(rawStart) : 1,
    hasExplicitStartingSerial,
  };
}

/**
 * Formats a serial number with an optional configured prefix without double-prefixing.
 */
export function formatSerialWithPrefix(serialOrNum, docType, companyProfile = {}) {
  const cfg = getSequenceConfigForDocType(docType, companyProfile);
  const clean = String(serialOrNum ?? '').trim().replace(/^#/, '').trim();
  if (!clean) return '';
  if (!cfg.prefix) return clean;
  if (clean.toLowerCase().startsWith(cfg.prefix.toLowerCase())) return clean;
  if (/^\d+$/.test(clean)) return `${cfg.prefix}${clean}`;
  return clean;
}

/**
 * Normalizes a serial number string into clean token and trailing positive integer.
 * Supports plain digits (`101`) as well as prefixed serials (`INV-101`, `DN-005`).
 */
export function normalizeSerialNumber(raw, configuredPrefix = '') {
  const clean = String(raw ?? '')
    .trim()
    .replace(/^#/, '')
    .trim();
  if (!clean) {
    return { raw, clean: '', numeric: null, valid: false };
  }
  const digitsOnly = /^\d+$/.test(clean);
  if (digitsOnly) {
    const numeric = parseInt(clean, 10);
    return {
      raw,
      clean,
      numeric: Number.isFinite(numeric) && numeric > 0 ? numeric : null,
      valid: Number.isFinite(numeric) && numeric > 0,
    };
  }
  let stripped = clean;
  const pfx = String(configuredPrefix || '').trim();
  if (pfx && stripped.toLowerCase().startsWith(pfx.toLowerCase())) {
    stripped = stripped.slice(pfx.length).trim();
    if (/^\d+$/.test(stripped)) {
      const numeric = parseInt(stripped, 10);
      return {
        raw,
        clean,
        numeric: Number.isFinite(numeric) && numeric > 0 ? numeric : null,
        valid: Number.isFinite(numeric) && numeric > 0,
      };
    }
  }
  const prefixedMatch = /^[A-Za-z][A-Za-z0-9_-]{0,15}[-/]?(\d+)$/.exec(clean);
  if (prefixedMatch) {
    const numeric = parseInt(prefixedMatch[1], 10);
    return {
      raw,
      clean,
      numeric: Number.isFinite(numeric) && numeric > 0 ? numeric : null,
      valid: Number.isFinite(numeric) && numeric > 0,
    };
  }
  return { raw, clean, numeric: null, valid: false };
}

/**
 * Determines whether a sales order is eligible for invoicing.
 * Split-Order Routing Rules:
 *  - Merged-on-Parent (`invoiceSplitMode === 'merged_on_parent'` or `billingScope === 'covered_by_parent_invoice'` / legacy `splitStatus === 'merged_on_parent'`):
 *      ONLY the parent order is eligible (1 merged invoice card); split children are excluded.
 *  - Split-per-Portion (`isSplitParent` / `splitChildren` / `parentIdsWithChildren` when NOT `merged_on_parent`):
 *      ONLY the child partition orders are eligible; the parent container order is excluded.
 * Also excludes canceled orders and non-product admin/collection actions.
 */
export function isOrderInvoiceEligible(order, splitContext = {}) {
  if (!order || typeof order !== 'object') return false;
  if (order.splitStatus === 'merged_on_parent') return false;

  const parentOrder =
    order.splitParentId && splitContext?.ordersById
      ? splitContext.ordersById[order.splitParentId]
      : null;
  const effectiveMode = String(
    parentOrder?.invoiceSplitMode || order.invoiceSplitMode || ''
  ).toLowerCase();
  const billingScope = String(order.billingScope || '').toLowerCase();

  // Split child partition: excluded when billed merged on parent
  if (order.splitParentId) {
    const isChildMergedOnParent =
      effectiveMode === 'merged_on_parent' || billingScope === 'covered_by_parent_invoice';
    if (isChildMergedOnParent) return false;
  }

  // Split parent container: excluded unless billing mode is explicitly merged on parent
  const hasSplitChildren = Boolean(
    order.isSplitParent ||
      (Array.isArray(order.splitChildren) && order.splitChildren.length > 0) ||
      splitContext?.parentIdsWithChildren?.has?.(order.id)
  );
  if (hasSplitChildren) {
    const isParentMerged =
      effectiveMode === 'merged_on_parent' || billingScope === 'merged_on_parent';
    if (!isParentMerged) return false;
  }

  const conf = String(order.confirmationStatus || '').toLowerCase();
  const stat = String(order.status || '').toLowerCase();
  if (conf === 'canceled' || conf === 'cancelled') return false;
  if (stat === 'canceled' || stat === 'cancelled') return false;
  if (INELIGIBLE_ORDER_TYPES.has(String(order.orderType || '').toLowerCase())) {
    const lines = Array.isArray(order.lines) ? order.lines : [];
    if (lines.length === 0) return false;
  }
  return true;
}

const FULFILLMENT_PROGRESSION_RANK = {
  not_yet: 0,
  preparing: 1,
  loaded: 2,
  out_for_delivery: 3,
  shipped: 3,
  delivered: 4,
  paid: 5,
};

/**
 * Resolves the effective fulfillment status of an order.
 * For merged-on-parent split orders whose own `fulfillmentStatus` remains `'not_yet'`,
 * aggregates progress from split children so the merged parent moves into `Ready to Invoice`
 * as soon as any portion begins preparing/loading/delivery.
 */
export function resolveOrderEffectiveFulfillmentStatus(order, orders = []) {
  if (!order || typeof order !== 'object') return 'not_yet';
  const ownStatus = order.fulfillmentStatus || 'not_yet';
  const isMergedParent =
    (order.isSplitParent || (Array.isArray(order.splitChildren) && order.splitChildren.length > 0)) &&
    (order.invoiceSplitMode === 'merged_on_parent' || order.billingScope === 'merged_on_parent');

  if (!isMergedParent || !Array.isArray(orders) || orders.length === 0) {
    return ownStatus;
  }
  const children = orders.filter((o) => o?.splitParentId === order.id);
  if (children.length === 0) return ownStatus;

  let bestStatus = ownStatus;
  let bestRank = FULFILLMENT_PROGRESSION_RANK[ownStatus] ?? 0;
  for (const ch of children) {
    const raw = ch?.fulfillmentStatus === 'out_for_delivery' ? 'shipped' : (ch?.fulfillmentStatus || 'not_yet');
    const rank = FULFILLMENT_PROGRESSION_RANK[raw] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      bestStatus = raw;
    }
  }
  return bestStatus;
}

function resolveLineIsPrivateLabel(line, productsMap = {}) {
  if (line && typeof line.isPrivateLabel === 'boolean') {
    return line.isPrivateLabel;
  }
  const prod = line?.productId ? productsMap?.[line.productId] : null;
  if (prod) return isProductPrivateLabel(prod);
  return false;
}

function resolveLineVatRateNum(line, isTaxable) {
  if (!isTaxable) return 0;
  const raw = line?.vatRate;
  if (raw === 0 || raw === '0' || raw === '0%') return 0;
  const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '14').replace('%', ''));
  if (Number.isFinite(parsed)) return parsed;
  return 14;
}

/**
 * Checks active (non-voided, non-superseded) invoice docs for an order.
 */
export function filterActiveOrderDocs(docs = [], orderId = '') {
  return (docs || []).filter((d) => {
    if (!d) return false;
    if (orderId && d.orderId !== orderId) return false;
    const st = String(d.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded') return false;
    if (d.isLatestVersion === false) return false;
    return true;
  });
}

/**
 * Determines which invoice/delivery-note documents are required for an order.
 * Supports:
 *  - Delivery Note only when `vatMode === 'none'`
 *  - Tax split across Tawoos and/or Private Label items when taxable
 *  - Transformation Case: keeps existing DeliveryNote visible alongside new Tax Invoice(s)
 */
export function determineInvoiceNeeds(order, productsMap = {}, existingDocs = [], splitContext = {}) {
  if (!isOrderInvoiceEligible(order, splitContext)) {
    return {
      eligible: false,
      isTaxable: false,
      needsTawoos: false,
      needsPL: false,
      needsDN: false,
      hasExistingDN: false,
      isTransformationCase: false,
      tawoosItems: [],
      plItems: [],
      dnItems: [],
      requiredDocTypes: [],
    };
  }

  const lines = Array.isArray(order.lines)
    ? order.lines
    : Array.isArray(order.items)
      ? order.items
      : [];

  const vatMode = String(order.vatMode || 'none').trim();
  const isTaxable =
    (vatMode !== '' && vatMode !== 'none') ||
    order.orderType === 'invoice_only_with_tax';

  const orderActiveDocs = filterActiveOrderDocs(existingDocs, order.id);
  const hasActiveDnDoc = orderActiveDocs.some((d) => d.docType === DOC_TYPES.DELIVERY_NOTE);
  const hasStampedDn = Boolean(
    String(
      order.deliveryNoteNo ||
        order.invoicing?.deliveryNote?.serialNo ||
        ''
    ).trim()
  );
  const hasExistingDN = hasActiveDnDoc || hasStampedDn;

  if (!isTaxable) {
    return {
      eligible: true,
      isTaxable: false,
      needsTawoos: false,
      needsPL: false,
      needsDN: true,
      hasExistingDN,
      isTransformationCase: false,
      tawoosItems: [],
      plItems: [],
      dnItems: lines,
      requiredDocTypes: [DOC_TYPES.DELIVERY_NOTE],
    };
  }

  const tawoosItems = [];
  const plItems = [];
  lines.forEach((line) => {
    if (resolveLineIsPrivateLabel(line, productsMap)) {
      plItems.push(line);
    } else {
      tawoosItems.push(line);
    }
  });

  // Fallback for legacy summary-only orders without lines array
  const needsTawoos =
    tawoosItems.length > 0 || (lines.length === 0 && Boolean(order.hasTawoos));
  const needsPL =
    plItems.length > 0 || (lines.length === 0 && Boolean(order.hasPL));

  const isTransformationCase = (needsTawoos || needsPL) && hasExistingDN;
  const requiredDocTypes = [];
  if (needsTawoos) requiredDocTypes.push(DOC_TYPES.TAWOOS);
  if (needsPL) requiredDocTypes.push(DOC_TYPES.PL);

  return {
    eligible: true,
    isTaxable: true,
    needsTawoos,
    needsPL,
    needsDN: hasExistingDN,
    hasExistingDN,
    isTransformationCase,
    tawoosItems,
    plItems,
    dnItems: hasExistingDN ? lines : [],
    requiredDocTypes,
  };
}

/**
 * Deterministic canonical fingerprint of an order's billable content.
 * Changes whenever quantities, prices, discounts, VAT mode, client/branch,
 * POs, or line composition are edited post-dispatch or post-invoicing.
 */
export function computeOrderInvoiceFingerprint(order, vatModeOverride = null) {
  if (!order || typeof order !== 'object') return 'FP-00000000';
  const lines = Array.isArray(order.lines)
    ? order.lines
    : Array.isArray(order.items)
      ? order.items
      : [];

  const canonical = {
    clientId: String(order.clientId || ''),
    branchId: String(order.branchId || ''),
    orderType: String(order.orderType || 'supply'),
    vatMode: String(vatModeOverride ?? order.vatMode ?? 'none'),
    poTawoos: String(order.poTawoos || '').trim(),
    poPrivateLabel: String(order.poPrivateLabel || '').trim(),
    grandTotal: round2(order.grandTotal || 0),
    lines: lines.map((l) => ({
      productId: String(l.productId || ''),
      packaging: String(l.packagingOptionSuffix || l.packagingId || l.largeUnitName || ''),
      qty: Number(l.qty || 0),
      bonus: Number(l.bonus || 0),
      detectedUnitPrice: round2(l.detectedUnitPrice ?? l.unitPrice ?? 0),
      manualDiscountPerUnit: round2(l.manualDiscountPerUnit || 0),
      promoDiscountPct: round2(l.promoDiscountPct || 0),
      contractDiscountPct: round2(l.contractDiscountPct || 0),
      vatRate: String(l.vatRate ?? '14%'),
      isPrivateLabel: l.isPrivateLabel !== undefined ? Boolean(l.isPrivateLabel) : null,
    })),
  };

  const json = JSON.stringify(canonical);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `FP-${hex1}${hex2}-${lines.length}`;
}

/**
 * Reconstructs active invoice descriptors directly from `order.invoicing` summary
 * stamped on `sales_orders/{orderId}` by `salesCommitInvoiceDocument`, supporting both
 * single invoices and multi-slice (`invoicing.slices`) documents.
 */
export function extractDocsFromOrderInvoicing(order) {
  if (!order || typeof order !== 'object') return [];
  const inv = order.invoicing || {};
  const docs = [];
  const seenKeys = new Set();

  const pushDoc = (entry) => {
    if (!entry || !entry.serialNo) return;
    const key = entry.docId || `${entry.docType}::${entry.serialNo}::${entry.sliceIndex || ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    docs.push({
      docId: entry.docId || '',
      orderId: order.id || '',
      docType: entry.docType,
      serialNo: String(entry.serialNo).trim(),
      version: Number(entry.version || 1),
      sliceIndex: entry.sliceIndex ?? null,
      sliceTotal: entry.sliceTotal ?? null,
      isInternalTaxTransformation: Boolean(entry.isInternalTaxTransformation),
      transformationMode: entry.transformationMode || null,
      invoiceDate: entry.invoiceDate || order.invoiceDate || '',
      status: 'issued',
      isLatestVersion: true,
      cashSales: Boolean(entry.cashSales),
      grandTotal: Number(entry.grandTotal || 0),
      sourceOrderFingerprint: entry.sourceOrderFingerprint || '',
      etaStatus: entry.etaStatus || 'not_submitted',
      etaUuid: entry.etaUuid || null,
      etaPdfArchived: Boolean(entry.etaPdfArchived),
      etaPdfFileName: entry.etaPdfFileName || null,
      etaPdfArchivedAt: entry.etaPdfArchivedAt || null,
    });
  };

  if (Array.isArray(inv.slices)) {
    inv.slices.forEach((s) => pushDoc(s));
  }

  const pushEntry = (docType, entry, legacySerial) => {
    const serialNo = String(entry?.serialNo || legacySerial || '').trim();
    if (!serialNo) return;
    pushDoc({
      ...(entry || {}),
      docType,
      serialNo,
    });
  };
  pushEntry(DOC_TYPES.TAWOOS, inv.tawoos, order.invoiceNoTawoos);
  pushEntry(DOC_TYPES.PL, inv.pl, order.invoiceNoPL);
  pushEntry(DOC_TYPES.DELIVERY_NOTE, inv.deliveryNote, order.deliveryNoteNo);
  return docs;
}

/**
 * Evaluates full invoicing status of an order (`not_applicable`, `pending`,
 * `partial`, `needs_revision`, `invoiced`) including multi-slice support & fingerprint drift checks.
 */
export function evaluateOrderInvoicingStatus(order, productsMap = {}, orderInvoices = [], splitContext = {}) {
  const activeDocs = filterActiveOrderDocs(orderInvoices, order?.id);
  const needs = determineInvoiceNeeds(order, productsMap, activeDocs, splitContext);
  const currentFingerprint = computeOrderInvoiceFingerprint(order);
  const preTransformFingerprint = isOrderInternallyTransformed(order)
    ? computeOrderInvoiceFingerprint(order, order.originalVatModeBeforeTransform || 'none')
    : currentFingerprint;

  const activeDocsByType = {};
  const activeDocsListByType = {};
  activeDocs.forEach((doc) => {
    if (!activeDocsListByType[doc.docType]) activeDocsListByType[doc.docType] = [];
    // Deduplicate by sliceIndex keeping latest version per slice
    const sKey = doc.sliceIndex ?? '_single';
    const existingIdx = activeDocsListByType[doc.docType].findIndex(
      (x) => (x.sliceIndex ?? '_single') === sKey
    );
    if (existingIdx >= 0) {
      if (Number(doc.version || 1) >= Number(activeDocsListByType[doc.docType][existingIdx].version || 1)) {
        activeDocsListByType[doc.docType][existingIdx] = doc;
      }
    } else {
      activeDocsListByType[doc.docType].push(doc);
    }

    const prev = activeDocsByType[doc.docType];
    if (!prev || Number(doc.version || 1) >= Number(prev.version || 1)) {
      activeDocsByType[doc.docType] = doc;
    }
  });

  if (!needs.eligible) {
    return {
      status: 'not_applicable',
      needs,
      currentFingerprint,
      needsRevision: false,
      revisionDocTypes: [],
      missingDocs: [],
      activeDocsByType,
      activeDocsListByType,
      summaryBadges: [],
    };
  }

  const requiredTypes = needs.requiredDocTypes || [];
  const missingDocs = requiredTypes.filter((dt) => !activeDocsByType[dt]);

  const isDocFingerprintStale = (doc) => {
    if (!doc?.sourceOrderFingerprint) return false;
    if (doc.sourceOrderFingerprint === currentFingerprint) return false;
    // Prior Delivery Note issued before Internal Tax Transformation stays valid unless line contents changed
    if (
      doc.docType === DOC_TYPES.DELIVERY_NOTE &&
      isOrderInternallyTransformed(order) &&
      doc.sourceOrderFingerprint === preTransformFingerprint
    ) {
      return false;
    }
    return true;
  };

  const revisionDocTypes = [];
  activeDocs.forEach((doc) => {
    if (isDocFingerprintStale(doc) && !revisionDocTypes.includes(doc.docType)) {
      revisionDocTypes.push(doc.docType);
    }
  });
  const needsRevision = revisionDocTypes.length > 0;

  let status = 'pending';
  if (needsRevision) {
    status = 'needs_revision';
  } else if (requiredTypes.length > 0 && missingDocs.length === 0) {
    status = 'invoiced';
  } else if (requiredTypes.some((dt) => Boolean(activeDocsByType[dt]))) {
    status = 'partial';
  } else if (Object.keys(activeDocsByType).length > 0) {
    status = missingDocs.length > 0 ? 'partial' : 'invoiced';
  }

  const summaryBadges = [];
  const prefixMap = {
    [DOC_TYPES.TAWOOS]: 'INV',
    [DOC_TYPES.PL]: 'PL',
    [DOC_TYPES.DELIVERY_NOTE]: 'DN',
  };
  [DOC_TYPES.TAWOOS, DOC_TYPES.PL, DOC_TYPES.DELIVERY_NOTE].forEach((dt) => {
    const list = activeDocsListByType[dt] || [];
    list
      .slice()
      .sort((a, b) => Number(a.sliceIndex || 0) - Number(b.sliceIndex || 0))
      .forEach((doc) => {
        summaryBadges.push({
          docType: dt,
          docId: doc.docId || doc.id || '',
          serialNo: doc.serialNo,
          version: Number(doc.version || 1),
          sliceIndex: doc.sliceIndex ?? null,
          sliceTotal: doc.sliceTotal ?? null,
          label: `${prefixMap[dt]}-${doc.serialNo}${doc.sliceIndex && list.length > 1 ? ` (${doc.sliceIndex}/${doc.sliceTotal || list.length})` : ''}`,
          needsRevision: isDocFingerprintStale(doc),
          etaStatus: doc.etaStatus || 'not_submitted',
          etaUuid: doc.etaUuid || null,
          etaPdfArchived: Boolean(doc.etaPdfArchived),
          etaPdfFileName: doc.etaPdfFileName || null,
          etaPdfArchivedAt: doc.etaPdfArchivedAt || null,
        });
      });
  });

  return {
    status,
    needs,
    currentFingerprint,
    needsRevision,
    revisionDocTypes,
    missingDocs,
    activeDocsByType,
    activeDocsListByType,
    summaryBadges,
  };
}

/**
 * Validates whether a proposed serial number can be committed for `candidate`.
 * Rules:
 *  - Independent sequences: Tax (`Tawoos` + `PL`) vs DeliveryNote (`DeliveryNote`)
 *  - Same `orderId` + same `docType`: allowed as version revision (`v(max + 1)`)
 *  - Same `orderId` + different `docType` (e.g., Tawoos and PL using same tax serial): BLOCKED
 *  - Different `orderId` + same sequence: BLOCKED UNLESS `isSplitLoad === true` AND
 *    every conflicting doc has the exact SAME `clientId`, SAME `invoiceDate`, and SAME `docType`.
 */
export function isValidSplitLoadShare(candidate, existingActiveDocs = []) {
  const {
    docType,
    serialNo,
    orderId = '',
    clientId = '',
    invoiceDate = '',
    isSplitLoad = false,
    sliceIndex = null,
    excludeDocId = '',
  } = candidate || {};

  const norm = normalizeSerialNumber(serialNo);
  if (!norm.clean) {
    return {
      allowed: false,
      reason: 'Serial number is required.',
      reasonAr: 'رقم المسلسل مطلوب.',
      isRevision: false,
      nextVersion: 1,
      isSplitLoadShare: false,
      conflictingDoc: null,
    };
  }

  const targetSeqType = getSequenceTypeForDocType(docType);
  const matchingDocs = (existingActiveDocs || []).filter((doc) => {
    if (!doc) return false;
    if (excludeDocId && (doc.id === excludeDocId || doc.docId === excludeDocId)) return false;
    const st = String(doc.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded') return false;
    const docSeqType = doc.sequenceType || getSequenceTypeForDocType(doc.docType);
    if (docSeqType !== targetSeqType) return false;
    const docNorm = normalizeSerialNumber(doc.serialNo);
    if (norm.valid && docNorm.valid) {
      return docNorm.numeric === norm.numeric;
    }
    return docNorm.clean.toLowerCase() === norm.clean.toLowerCase();
  });

  if (matchingDocs.length === 0) {
    return {
      allowed: true,
      reason: 'Available serial.',
      reasonAr: 'مسلسل متاح.',
      isRevision: false,
      nextVersion: 1,
      isSplitLoadShare: false,
      conflictingDoc: null,
    };
  }

  // Same order checks
  const sameOrderSameType = matchingDocs.filter(
    (d) => d.orderId === orderId && d.docType === docType
  );
  const sameOrderDiffType = matchingDocs.find(
    (d) => d.orderId === orderId && d.docType !== docType
  );
  if (sameOrderDiffType) {
    return {
      allowed: false,
      reason: `Serial #${norm.clean} is already used by ${sameOrderDiffType.docType} on this same order.`,
      reasonAr: `المسلسل #${norm.clean} مستخدم بالفعل في مستند ${sameOrderDiffType.docType} على نفس الطلب.`,
      isRevision: false,
      nextVersion: 1,
      isSplitLoadShare: false,
      conflictingDoc: sameOrderDiffType,
    };
  }

  const otherOrderDocs = matchingDocs.filter((d) => d.orderId !== orderId);
  if (sameOrderSameType.length > 0 && otherOrderDocs.length === 0) {
    // Check if another slice on the same order + docType already owns this exact serial
    if (sliceIndex !== null && sliceIndex !== undefined) {
      const otherSlice = sameOrderSameType.find(
        (d) => d.sliceIndex !== null && d.sliceIndex !== undefined && Number(d.sliceIndex) !== Number(sliceIndex)
      );
      if (otherSlice) {
        return {
          allowed: false,
          reason: `Serial #${norm.clean} is already assigned to Slice #${otherSlice.sliceIndex} on this same order.`,
          reasonAr: `المسلسل #${norm.clean} مستخدم بالفعل في الشريحة #${otherSlice.sliceIndex} لنفس الطلب.`,
          isRevision: false,
          nextVersion: 1,
          isSplitLoadShare: false,
          canShareAsSplitLoad: false,
          conflictingDoc: otherSlice,
        };
      }
    }
    const maxVer = Math.max(
      1,
      ...sameOrderSameType.map((d) => Number(d.version || 1))
    );
    return {
      allowed: true,
      reason: `Revision v${maxVer + 1} for existing serial #${norm.clean}.`,
      reasonAr: `إصدار مراجعة v${maxVer + 1} لنفس المسلسل #${norm.clean}.`,
      isRevision: true,
      nextVersion: maxVer + 1,
      isSplitLoadShare: false,
      conflictingDoc: null,
    };
  }

  // Different order checks -> strict split-load exception
  if (!isSplitLoad) {
    const first = otherOrderDocs[0];
    const exactSplitEligible = otherOrderDocs.every(
      (d) =>
        String(d.clientId || '') === String(clientId || '') &&
        String(d.invoiceDate || '') === String(invoiceDate || '') &&
        String(d.docType || '') === String(docType || '')
    );
    return {
      allowed: false,
      reason: exactSplitEligible
        ? `Serial #${norm.clean} is already used by order #${first.orderNo || first.orderId} (same Client, Date & Doc Type).`
        : `Duplicate serial #${norm.clean} already issued for order #${first.orderNo || first.orderId} (${first.clientName || first.clientId}).`,
      reasonAr: exactSplitEligible
        ? `المسلسل #${norm.clean} مستخدم لأمر #${first.orderNo || first.orderId} (نفس العميل والتاريخ ونوع المستند).`
        : `المسلسل #${norm.clean} مستخدم مسبقاً لأمر #${first.orderNo || first.orderId} (${first.clientName || first.clientId}).`,
      isRevision: false,
      nextVersion: 1,
      isSplitLoadShare: false,
      canShareAsSplitLoad: exactSplitEligible,
      conflictingDoc: first,
    };
  }

  const mismatch = otherOrderDocs.find(
    (d) =>
      String(d.clientId || '') !== String(clientId || '') ||
      String(d.invoiceDate || '') !== String(invoiceDate || '') ||
      String(d.docType || '') !== String(docType || '')
  );

  if (mismatch) {
    return {
      allowed: false,
      reason: `Split-Load Share denied for #${norm.clean}: must match exact same Client, Invoice Date, and Document Type as order #${mismatch.orderNo || mismatch.orderId}.`,
      reasonAr: `مرفوض مشاركة المسلسل #${norm.clean}: يجب تطابق العميل وتاريخ الفاتورة ونوع المستند تماماً مع أمر #${mismatch.orderNo || mismatch.orderId}.`,
      isRevision: false,
      nextVersion: 1,
      isSplitLoadShare: false,
      conflictingDoc: mismatch,
    };
  }

  const sameOrderMaxVer =
    sameOrderSameType.length > 0
      ? Math.max(1, ...sameOrderSameType.map((d) => Number(d.version || 1)))
      : 0;

  return {
    allowed: true,
    reason: `Split-Load serial sharing verified for #${norm.clean}.`,
    reasonAr: `تم التحقق من مشاركة المسلسل للتحميل المجزأ #${norm.clean}.`,
    isRevision: sameOrderSameType.length > 0,
    nextVersion: sameOrderMaxVer > 0 ? sameOrderMaxVer + 1 : 1,
    isSplitLoadShare: true,
    conflictingDoc: null,
  };
}

function auditSingleSequence(docs = [], seqConfig = {}) {
  const prefix = String(seqConfig.prefix || '').trim();
  const startingSerial = Math.max(1, Math.floor(Number(seqConfig.startingSerial || 1)));
  const hasExplicitStartingSerial = Boolean(seqConfig.hasExplicitStartingSerial);

  const active = (docs || []).filter((d) => {
    if (!d) return false;
    const st = String(d.status || 'issued').toLowerCase();
    return st !== 'voided' && st !== 'superseded' && d.isLatestVersion !== false;
  });

  const numericEntries = [];
  const byNum = new Map();

  active.forEach((doc) => {
    const norm = normalizeSerialNumber(doc.serialNo, prefix);
    if (!norm.valid) return;
    numericEntries.push({ num: norm.numeric, doc });
    if (!byNum.has(norm.numeric)) byNum.set(norm.numeric, []);
    byNum.get(norm.numeric).push(doc);
  });

  const distinctNums = Array.from(byNum.keys()).sort((a, b) => a - b);
  const maxSerial = distinctNums.length > 0 ? distinctNums[distinctNums.length - 1] : 0;
  const minSerial = distinctNums.length > 0 ? distinctNums[0] : 0;
  const suggestedNextSerial =
    maxSerial > 0 ? Math.max(startingSerial, maxSerial + 1) : startingSerial;
  const suggestedNextSerialFormatted = prefix
    ? `${prefix}${suggestedNextSerial}`
    : String(suggestedNextSerial);

  const gaps = [];
  if (hasExplicitStartingSerial) {
    // Check gaps starting from configured startingSerial up to maxSerial
    const relevantNums = distinctNums.filter((n) => n >= startingSerial);
    if (relevantNums.length > 0) {
      if (relevantNums[0] > startingSerial) {
        const diff = relevantNums[0] - startingSerial;
        if (diff < 5000) {
          gaps.push({
            from: startingSerial,
            to: relevantNums[0] - 1,
            count: diff,
          });
        }
      }
      for (let i = 1; i < relevantNums.length; i++) {
        const prev = relevantNums[i - 1];
        const curr = relevantNums[i];
        const diff = curr - prev;
        if (diff > 1 && diff < 5000) {
          gaps.push({
            from: prev + 1,
            to: curr - 1,
            count: diff - 1,
          });
        }
      }
    }
  } else {
    // Default starting at #1: flag leading skipped serials (< 100 jump) AND consecutive gaps (< 100 jump)
    if (distinctNums.length > 0 && distinctNums[0] > startingSerial) {
      const leadDiff = distinctNums[0] - startingSerial;
      if (leadDiff < 100) {
        gaps.push({
          from: startingSerial,
          to: distinctNums[0] - 1,
          count: leadDiff,
        });
      }
    }
    for (let i = 1; i < distinctNums.length; i++) {
      const prev = distinctNums[i - 1];
      const curr = distinctNums[i];
      const diff = curr - prev;
      if (diff > 1 && diff < 100) {
        gaps.push({
          from: prev + 1,
          to: curr - 1,
          count: diff - 1,
        });
      }
    }
  }

  const skippedCount = gaps.reduce((s, g) => s + Number(g.count || 0), 0);
  const missingNumbers = [];
  for (const g of gaps) {
    for (let n = g.from; n <= g.to; n++) {
      missingNumbers.push(n);
      if (missingNumbers.length >= 200) break;
    }
    if (missingNumbers.length >= 200) break;
  }

  // Flag duplicates across different orders unless valid split-load (same client + date + docType)
  const duplicates = [];
  byNum.forEach((group, num) => {
    if (group.length <= 1) return;
    const uniqueOrderIds = new Set(group.map((g) => g.orderId));
    if (uniqueOrderIds.size <= 1) return;
    const ref = group[0];
    const validSplit = group.every(
      (g) =>
        g.isSplitLoad === true &&
        g.clientId === ref.clientId &&
        g.invoiceDate === ref.invoiceDate &&
        g.docType === ref.docType
    );
    if (!validSplit) {
      duplicates.push({
        serialNo: num,
        orders: group.map((g) => ({
          orderId: g.orderId,
          orderNo: g.orderNo || g.orderId,
          clientName: g.clientName || '',
        })),
      });
    }
  });

  const recentHistory = [...active]
    .sort((a, b) => {
      const na = normalizeSerialNumber(a.serialNo, prefix).numeric || 0;
      const nb = normalizeSerialNumber(b.serialNo, prefix).numeric || 0;
      if (nb !== na) return nb - na;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    })
    .slice(0, 30);

  return {
    count: active.length,
    prefix,
    startingSerial,
    hasExplicitStartingSerial,
    minSerial,
    maxSerial,
    suggestedNextSerial,
    suggestedNextSerialFormatted,
    gaps,
    missingNumbers,
    skippedCount,
    duplicates,
    recentHistory,
  };
}

/**
 * Formats skipped serials into clean display entries:
 * - When total skipped <= `groupThreshold` (default 5), returns individual items.
 * - When total skipped > `groupThreshold`, collapses consecutive runs into range groups.
 */
export function formatSkippedSerialGroups({
  missingNumbers = [],
  gaps = [],
  prefix = '',
  groupThreshold = 5,
} = {}) {
  const fmt = (n) => (prefix ? `${prefix}${n}` : String(n));

  let rawRanges = [];
  if (Array.isArray(gaps) && gaps.length > 0) {
    rawRanges = gaps
      .map((g) => ({
        from: Number(g?.from),
        to: Number(g?.to ?? g?.from),
      }))
      .filter((r) => Number.isFinite(r.from) && Number.isFinite(r.to) && r.to >= r.from)
      .sort((a, b) => a.from - b.from);
  } else if (Array.isArray(missingNumbers) && missingNumbers.length > 0) {
    const sorted = Array.from(
      new Set(missingNumbers.map((n) => Number(n)).filter((n) => Number.isFinite(n)))
    ).sort((a, b) => a - b);
    rawRanges = sorted.map((n) => ({ from: n, to: n }));
  }

  if (rawRanges.length === 0) return [];

  // Merge overlapping or adjacent contiguous ranges
  const merged = [];
  for (const r of rawRanges) {
    const prev = merged[merged.length - 1];
    if (prev && r.from <= prev.to + 1) {
      prev.to = Math.max(prev.to, r.to);
    } else {
      merged.push({ from: r.from, to: r.to });
    }
  }

  const totalSkipped = merged.reduce((sum, r) => sum + (r.to - r.from + 1), 0);

  if (totalSkipped <= groupThreshold) {
    const singles = [];
    for (const r of merged) {
      for (let n = r.from; n <= r.to; n++) {
        const code = fmt(n);
        singles.push({
          key: `s-${n}`,
          start: n,
          end: n,
          count: 1,
          label: `#${code}`,
          copyValue: code,
          isRange: false,
        });
      }
    }
    return singles;
  }

  return merged.map((r) => {
    if (r.from === r.to) {
      const code = fmt(r.from);
      return {
        key: `s-${r.from}`,
        start: r.from,
        end: r.from,
        count: 1,
        label: `#${code}`,
        copyValue: code,
        isRange: false,
      };
    }
    const startCode = fmt(r.from);
    const endCode = fmt(r.to);
    return {
      key: `r-${r.from}-${r.to}`,
      start: r.from,
      end: r.to,
      count: r.to - r.from + 1,
      label: `#${startCode} – #${endCode}`,
      copyValue: `${startCode}-${endCode}`,
      isRange: true,
    };
  });
}

/**
 * Audits both independent sequences (`tax` and `dn`).
 */
export function auditInvoiceSequences(allActiveDocs = [], companyProfile = {}) {
  const taxDocs = [];
  const dnDocs = [];
  (allActiveDocs || []).forEach((d) => {
    if (!d) return;
    const seqType = d.sequenceType || getSequenceTypeForDocType(d.docType);
    if (seqType === SEQUENCE_TYPES.DN) dnDocs.push(d);
    else taxDocs.push(d);
  });

  const taxCfg = getSequenceConfigForDocType(DOC_TYPES.TAWOOS, companyProfile);
  const dnCfg = getSequenceConfigForDocType(DOC_TYPES.DELIVERY_NOTE, companyProfile);

  return {
    tax: auditSingleSequence(taxDocs, taxCfg),
    dn: auditSingleSequence(dnDocs, dnCfg),
  };
}

/**
 * Resolves a human-friendly vehicle name (never raw plate number).
 */
function resolveSafeTruckName(order = {}) {
  const name = String(order.assignedVehicleName || '').trim();
  const plate = String(order.assignedVehiclePlate || '').trim();
  if (name && name !== plate) return name;
  return order.assignedVehicleId || '';
}

const ARABIC_TO_EN_UNIT_MAP = {
  'كرتونة': 'Carton',
  'شرنك': 'Shrink',
  'شرينك': 'Shrink',
  'شيرنك': 'Shrink',
  'باكت': 'Pack',
  'باكتة': 'Pack',
  'شيكارة': 'Bag',
  'جركن': 'Jerrycan',
  'جالون': 'Gallon',
  'بالتة': 'Pallet',
  'صندوق': 'Box',
  'بوكس': 'Box',
  'زجاجة': 'Bottle',
  'زجاجات': 'Bottles',
  'برطمان': 'Jar',
  'برطمانات': 'Jars',
  'عبوة': 'Pack',
  'عبوات': 'Packs',
  'كيس': 'Pouch',
  'أكياس': 'Pouches',
  'علبة': 'Can',
  'قطعة': 'Pc',
  'قطع': 'Pcs',
  'لتر': 'L',
  'كجم': 'Kg',
  'كيلو': 'Kg',
};

function resolveEnglishUnitTerm(raw, fallback = 'Carton') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  if (ARABIC_TO_EN_UNIT_MAP[s]) return ARABIC_TO_EN_UNIT_MAP[s];
  if (/[A-Za-z]/.test(s)) return s;
  return s;
}

function findMatchingPackagingOption(line = {}, prod = {}) {
  const opts = Array.isArray(prod?.packagingOptions) ? prod.packagingOptions : [];
  if (opts.length === 0) return null;
  const suffix = String(line?.packagingOptionSuffix || '').trim();
  if (suffix && suffix.toLowerCase() !== 'any') {
    const matched = opts.find((o) => String(o?.suffix || '').trim() === suffix);
    if (matched) return matched;
  }
  return opts[0] || null;
}

/**
 * Formats unit display strictly without internal packing option names:
 * e.g. `كرتونة (12 زجاجة)` / `Carton (12 Bottle)`.
 */
export function resolveProductUnitLabels(line = {}, prod = {}) {
  const matchedOpt = findMatchingPackagingOption(line, prod);
  const largeAr = String(line?.largeUnitName || prod?.largeUnitName || 'كرتونة').trim();
  const largeEn = String(
    line?.largeUnitNameEn || prod?.largeUnitNameEn || resolveEnglishUnitTerm(largeAr, 'Carton')
  ).trim();
  const smallAr = String(line?.smallUnit || prod?.smallUnit || '').trim();
  const smallEn = String(
    line?.smallUnitEn || prod?.smallUnitEn || (smallAr ? resolveEnglishUnitTerm(smallAr, 'units') : 'units')
  ).trim();
  const ratio = Number(
    matchedOpt?.packagingRatio || line?.packagingRatio || prod?.packagingRatio || line?.smallUnitsPerLargeUnit || 0
  );

  if (ratio > 0) {
    const unitAr = smallAr ? `${largeAr} (${ratio} ${smallAr})` : `${largeAr} (${ratio})`;
    const unitEn = `${largeEn} (${ratio} ${smallEn || 'units'})`;
    return {
      unitAr,
      unitEn,
      largeUnitName: largeAr,
      smallUnitName: smallAr,
      smallUnitsPerLargeUnit: ratio,
    };
  }
  return {
    unitAr: largeAr || 'كرتونة',
    unitEn: largeEn || 'Carton',
    largeUnitName: largeAr,
    smallUnitName: smallAr,
    smallUnitsPerLargeUnit: 0,
  };
}

/**
 * Unified Product ETA Code & Barcode Resolution (shared across System Tax Invoices & ETA API):
 *  1) If product-level ETA Code (`etaBarcode` / `etaEgsCode` / `etaCode`) is defined -> use it.
 *  2) If BOTH Large Unit Barcode (`barcodeCase`) & Small Unit Barcode (`barcodeUnit`) exist -> let user choose (`'large' | 'small'`).
 *  3) If ONLY 1 barcode (`barcodeCase` OR `barcodeUnit`) exists -> use it automatically.
 *  4) Otherwise -> blocked (`mode: 'missing'`) for Tax Invoices & ETA submissions.
 */
export function resolveProductInvoiceCode(line = {}, prod = {}, preferredChoice = '') {
  const matchedOpt = findMatchingPackagingOption(line, prod);
  const primaryOpt = Array.isArray(prod?.packagingOptions) ? prod.packagingOptions[0] : null;

  const etaCode = String(
    line?.etaCode ||
      line?.etaBarcode ||
      line?.etaEgsCode ||
      matchedOpt?.etaBarcode ||
      primaryOpt?.etaBarcode ||
      prod?.etaBarcode ||
      prod?.etaEgsCode ||
      prod?.etaCode ||
      ''
  ).trim();

  const rawLarge = String(
    matchedOpt?.barcodeCase || primaryOpt?.barcodeCase || prod?.barcodeCase || line?.largeBarcode || ''
  )
    .trim()
    .replace(/\s+/g, '');
  const rawSmall = String(
    matchedOpt?.barcodeUnit ||
      primaryOpt?.barcodeUnit ||
      prod?.barcodeUnit ||
      (!rawLarge ? prod?.barcode : '') ||
      line?.smallBarcode ||
      ''
  )
    .trim()
    .replace(/\s+/g, '');

  const cleanInvalid = (v) => (v === '—' || v === '-' ? '' : v);
  const largeBarcode = cleanInvalid(rawLarge);
  const smallBarcode = cleanInvalid(rawSmall);

  if (etaCode) {
    return {
      mode: 'eta_code',
      code: etaCode,
      etaCode,
      largeBarcode,
      smallBarcode,
      hasDualBarcodes: false,
      selectedLevel: 'eta_code',
      needsSelection: false,
      blocked: false,
    };
  }

  if (largeBarcode && smallBarcode && largeBarcode !== smallBarcode) {
    let choice = String(preferredChoice || line?.selectedBarcodeLevel || '')
      .trim()
      .toLowerCase();
    if (choice !== 'large' && choice !== 'small' && line?.barcode) {
      const cleanLineBc = String(line.barcode).trim().replace(/\s+/g, '');
      if (cleanLineBc === largeBarcode) choice = 'large';
      else if (cleanLineBc === smallBarcode) choice = 'small';
    }
    if (choice === 'large') {
      return {
        mode: 'dual_large',
        code: largeBarcode,
        etaCode: '',
        largeBarcode,
        smallBarcode,
        hasDualBarcodes: true,
        selectedLevel: 'large',
        needsSelection: false,
        blocked: false,
      };
    }
    if (choice === 'small') {
      return {
        mode: 'dual_small',
        code: smallBarcode,
        etaCode: '',
        largeBarcode,
        smallBarcode,
        hasDualBarcodes: true,
        selectedLevel: 'small',
        needsSelection: false,
        blocked: false,
      };
    }
    return {
      mode: 'dual_unselected',
      code: '',
      etaCode: '',
      largeBarcode,
      smallBarcode,
      hasDualBarcodes: true,
      selectedLevel: '',
      needsSelection: true,
      blocked: false,
    };
  }

  if (largeBarcode) {
    return {
      mode: 'single_large',
      code: largeBarcode,
      etaCode: '',
      largeBarcode,
      smallBarcode: smallBarcode === largeBarcode ? largeBarcode : '',
      hasDualBarcodes: false,
      selectedLevel: 'large',
      needsSelection: false,
      blocked: false,
    };
  }

  if (smallBarcode) {
    return {
      mode: 'single_small',
      code: smallBarcode,
      etaCode: '',
      largeBarcode: '',
      smallBarcode,
      hasDualBarcodes: false,
      selectedLevel: 'small',
      needsSelection: false,
      blocked: false,
    };
  }

  const legacySnapshotBarcode = cleanInvalid(
    String(line?.barcode || '').trim().replace(/\s+/g, '')
  );
  if (legacySnapshotBarcode) {
    return {
      mode: 'snapshot_barcode',
      code: legacySnapshotBarcode,
      etaCode: '',
      largeBarcode: '',
      smallBarcode: '',
      hasDualBarcodes: false,
      selectedLevel: 'snapshot',
      needsSelection: false,
      blocked: false,
    };
  }

  return {
    mode: 'missing',
    code: '',
    etaCode: '',
    largeBarcode: '',
    smallBarcode: '',
    hasDualBarcodes: false,
    selectedLevel: '',
    needsSelection: false,
    blocked: true,
  };
}

/**
 * Builds the complete frozen invoice / delivery-note snapshot model.
 * Implements:
 *  - Cash Sales (`بيع نقدي`) guard when client tax card is blank on Tax Invoices
 *  - 3-layer discount waterfall (Promotional -> Contract -> Manual)
 *  - Bonus unit-price dilution keeping exact `grossLineTotal = qty * baseUnitPrice`
 *  - 14% vs 0% VAT grouping on Tax Invoices
 *  - Hide Bonus toggle on Delivery Notes
 */
export function buildInvoiceDocumentModel({
  order = {},
  docType = DOC_TYPES.TAWOOS,
  serialNo = '',
  invoiceDate = '',
  client = null,
  branch = null,
  productsMap = {},
  companyProfile = {},
  options = {},
} = {}) {
  const {
    lang = 'ar',
    hideBonus = false,
    cashSales = false,
    isSplitLoad = false,
    version = 1,
    revisionReason = '',
    notes = '',
    vatModeOverride = null,
    endorsedLineOverrides = null,
    sliceIndex = null,
    sliceTotal = null,
    isInternalTaxTransformation = false,
    transformationMode = null,
    etaCashSalesCap = null,
    barcodeSelections = {},
  } = options || {};

  const isDN = docType === DOC_TYPES.DELIVERY_NOTE;
  const isTaxInvoice = docType === DOC_TYPES.TAWOOS || docType === DOC_TYPES.PL;
  const rawOrderVatMode = String(order.vatMode || 'none').trim();
  const vatMode = String(vatModeOverride || rawOrderVatMode || 'none').trim();
  const isTaxable = isTaxInvoice || (vatMode !== '' && vatMode !== 'none');
  const isInclusive = vatMode === 'inclusive' || vatMode === 'inclusive_wht';
  const wasUnextractedFromNone = rawOrderVatMode === 'none' && isInclusive;
  const isWhtApplicable =
    isTaxInvoice && (vatMode === 'exclusive_wht' || vatMode === 'inclusive_wht');
  const resolvedCap = etaCashSalesCap !== null && etaCashSalesCap !== undefined
    ? Number(etaCashSalesCap)
    : resolveEtaCashSalesCap(companyProfile);

  const rawClientTaxCard = String(
    client?.taxCardNumber ||
      client?.taxCard ||
      client?.taxNumber ||
      client?.vatNumber ||
      order.clientTaxCard ||
      ''
  ).trim();

  const requiresCashSalesGuard = isTaxInvoice && !rawClientTaxCard;
  const effectiveCashSales = isTaxInvoice && Boolean(cashSales);

  const clientBranches = Array.isArray(client?.branches) ? client.branches : [];
  const matchedBranch =
    branch ||
    clientBranches.find((b) => (b.id || 'br_main') === order.branchId) ||
    clientBranches[0] ||
    null;

  const rawBuyerNameAr =
    client?.tradeNameAr || client?.nameAr || client?.name || order.clientName || '—';
  const rawBuyerNameEn =
    client?.tradeNameEn || client?.nameEn || client?.name || order.clientName || '—';
  const rawBranchName =
    matchedBranch?.nameAr || matchedBranch?.name || order.branchName || '';
  const rawRegion = String(
    matchedBranch?.region || order.region || client?.region || ''
  ).trim();
  const rawAddress = String(
    matchedBranch?.address || order.shippingAddress || order.deliveryAddress || client?.address || ''
  ).trim();
  const rawContactPerson = String(
    matchedBranch?.contactPerson || order.contactPerson || client?.contactPerson || ''
  ).trim();
  const rawPhone = String(
    matchedBranch?.phone ||
      (Array.isArray(matchedBranch?.phones) ? matchedBranch.phones[0] : '') ||
      order.contactPhone ||
      client?.phone ||
      (Array.isArray(client?.phones) ? client.phones[0] : '') ||
      ''
  ).trim();

  const buyer = effectiveCashSales
    ? {
        nameAr: 'بيع نقدي',
        nameEn: 'Cash Sales',
        branchName: '',
        region: '',
        address: '',
        contactPerson: '',
        phone: '',
        taxCard: '',
        commercialRegister: '',
        isCashSalesMasked: true,
      }
    : {
        nameAr: rawBuyerNameAr,
        nameEn: rawBuyerNameEn,
        branchName: rawBranchName,
        region: rawRegion,
        address: rawAddress,
        contactPerson: rawContactPerson,
        phone: rawPhone,
        taxCard: rawClientTaxCard,
        commercialRegister: String(
          client?.commercialRegister || client?.crNumber || ''
        ).trim(),
        isCashSalesMasked: false,
      };

  const allLines = Array.isArray(order.lines)
    ? order.lines
    : Array.isArray(order.items)
      ? order.items
      : [];

  const filteredBaseLines = allLines.filter((line) => {
    if (docType === DOC_TYPES.TAWOOS) {
      return !resolveLineIsPrivateLabel(line, productsMap);
    }
    if (docType === DOC_TYPES.PL) {
      return resolveLineIsPrivateLabel(line, productsMap);
    }
    return true;
  });

  const overrideMap = Array.isArray(endorsedLineOverrides)
    ? Object.fromEntries(endorsedLineOverrides.map((ov) => [String(ov.productId), ov]))
    : null;

  const filteredLines = overrideMap
    ? filteredBaseLines
        .map((line) => {
          const ov = overrideMap[String(line.productId)];
          if (!ov) return null;
          const q = Math.max(0, Number(ov.qty) || 0);
          const b = Math.max(0, Number(ov.bonus) || 0);
          if (q <= 0 && b <= 0) return null;
          return { ...line, qty: q, bonus: b };
        })
        .filter(Boolean)
    : filteredBaseLines;

  const computedLines = filteredLines.map((line, idx) => {
    const prod = (line.productId && productsMap?.[line.productId]) || {};
    const qty = Math.max(0, Number(line.qty) || 0);
    const bonus = Math.max(0, Number(line.bonus) || 0);
    const totalQty = qty + bonus;

    const vatRatePct = resolveLineVatRateNum(line, isTaxable);
    const hasVat = vatRatePct > 0;
    const vatFactor = hasVat ? 1 + vatRatePct / 100 : 1;

    // Resolve pre-VAT unit price from order line (keeping exact inclusive back-out when transformed from 'none')
    const rawUnitPrice = Number(line.detectedUnitPrice ?? line.unitPrice ?? 0);
    const preVatDetected =
      !wasUnextractedFromNone &&
      line.effectiveBaseUnitPrice !== undefined &&
      Number(line.effectiveBaseUnitPrice) > 0
        ? Number(line.effectiveBaseUnitPrice)
        : isInclusive && hasVat
          ? rawUnitPrice / vatFactor
          : rawUnitPrice;

    // 3-layer discount waterfall: Promotional -> Contract -> Manual
    const promoPct = Math.max(0, Number(line.promoDiscountPct || 0));
    const contractPct = Math.max(0, Number(line.contractDiscountPct || 0));
    const rawManualPerUnit = Math.max(0, Number(line.manualDiscountPerUnit || 0));
    const manualPerUnit =
      wasUnextractedFromNone && hasVat ? rawManualPerUnit / vatFactor : rawManualPerUnit;

    // If order already baked promotional discount into `detectedUnitPrice`,
    // back out official baseline so Tax Invoice displays exact Promotional discount row cleanly
    let baseUnitPrice = preVatDetected;
    if (
      Boolean(line.isPromotional) &&
      promoPct > 0 &&
      promoPct < 100
    ) {
      baseUnitPrice =
        line.officialUnitPrice !== undefined && Number(line.officialUnitPrice) > 0
          ? isInclusive && hasVat
            ? Number(line.officialUnitPrice) / vatFactor
            : Number(line.officialUnitPrice)
          : preVatDetected / (1 - promoPct / 100);
    }

    // Exact gross total strictly from paid `qty` * `baseUnitPrice` (no rounding drift)
    const grossLineTotal = round2(qty * baseUnitPrice);

    // Bonus unit-price dilution across total units (qty + bonus)
    const adjustedUnitPrice =
      totalQty > 0 ? grossLineTotal / totalQty : baseUnitPrice;

    // Waterfall Step 1: Promotional Discount
    const promotionalDiscountAmount =
      promoPct > 0 ? round2(grossLineTotal * (promoPct / 100)) : 0;
    const afterPromo = grossLineTotal - promotionalDiscountAmount;

    // Waterfall Step 2: Contract Discount
    const contractDiscountAmount =
      contractPct > 0 ? round2(afterPromo * (contractPct / 100)) : 0;
    const afterContract = afterPromo - contractDiscountAmount;

    // Waterfall Step 3: Manual Additional Discount (per paid unit)
    const manualDiscountAmount = round2(qty * manualPerUnit);
    const preTaxNet = Math.max(0, round2(afterContract - manualDiscountAmount));

    let netAmount = preTaxNet;
    let vatAmount = isTaxable && hasVat ? round2(netAmount * (vatRatePct / 100)) : 0;
    if (isInclusive && hasVat && isTaxable) {
      // Derive exact VAT-inclusive total from unrounded pre-VAT figures so 1/1.14 never loses 0.01 EGP on totals like 25,000.00
      const unroundedGross = qty * baseUnitPrice;
      const unroundedAfterPromo = promoPct > 0 ? unroundedGross * (1 - promoPct / 100) : unroundedGross;
      const unroundedAfterContract =
        contractPct > 0 ? unroundedAfterPromo * (1 - contractPct / 100) : unroundedAfterPromo;
      const inclFromPreTax = round2(
        Math.max(
          0,
          unroundedAfterContract * vatFactor -
            (wasUnextractedFromNone ? qty * rawManualPerUnit : qty * manualPerUnit * vatFactor)
        )
      );
      netAmount = Math.max(0, round2(inclFromPreTax / vatFactor));
      vatAmount = Math.max(0, round2(inclFromPreTax - netAmount));
    }
    const whtAmount = isWhtApplicable ? round2(netAmount * 0.01) : 0;
    const lineTotal = round2(netAmount + vatAmount - whtAmount);

    const lineKey = String(line.productId || idx);
    const preferredLevel =
      barcodeSelections?.[lineKey] ||
      barcodeSelections?.[String(idx)] ||
      line.selectedBarcodeLevel ||
      '';
    const unitInfo = resolveProductUnitLabels(line, prod);
    const codeMeta = resolveProductInvoiceCode(line, prod, preferredLevel);

    return {
      lineIndex: idx + 1,
      lineKey,
      productId: line.productId || '',
      productCode: line.productCode || prod.code || '',
      barcode: codeMeta.code,
      etaCode: codeMeta.etaCode,
      largeBarcode: codeMeta.largeBarcode,
      smallBarcode: codeMeta.smallBarcode,
      hasDualBarcodes: codeMeta.hasDualBarcodes,
      selectedBarcodeLevel: codeMeta.selectedLevel,
      barcodeNeedsSelection: codeMeta.needsSelection,
      barcodeBlocked: codeMeta.blocked,
      barcodeMode: codeMeta.mode,
      nameAr: line.productNameAr || prod.nameAr || line.productNameEn || '—',
      nameEn: line.productNameEn || prod.nameEn || line.productNameAr || '—',
      unitAr: unitInfo.unitAr,
      unitEn: unitInfo.unitEn,
      largeUnitName: unitInfo.largeUnitName,
      smallUnitName: unitInfo.smallUnitName,
      smallUnitsPerLargeUnit: unitInfo.smallUnitsPerLargeUnit,
      isPrivateLabel: resolveLineIsPrivateLabel(line, productsMap),
      qty,
      bonus,
      totalQty,
      vatRate: vatRatePct,
      baseUnitPrice: round2(baseUnitPrice),
      adjustedUnitPrice,
      grossLineTotal,
      hasPromotionalDiscount: promotionalDiscountAmount > 0,
      promotionalDiscountPct: promoPct,
      promotionalDiscountAmount,
      hasContractDiscount: contractDiscountAmount > 0,
      contractDiscountPct: contractPct,
      contractDiscountAmount,
      hasManualDiscount: manualDiscountAmount > 0,
      manualDiscountPerUnit: manualPerUnit,
      manualDiscountAmount,
      netAmount,
      vatAmount,
      whtAmount,
      lineTotal,
    };
  });

  const lines14 = computedLines.filter((l) => l.vatRate > 0);
  const lines0 = computedLines.filter((l) => l.vatRate === 0);

  const sumField = (arr, k) => round2(arr.reduce((s, item) => s + Number(item[k] || 0), 0));

  const subtotal14 = sumField(lines14, 'netAmount');
  const subtotal0 = sumField(lines0, 'netAmount');
  const grossSubtotal = sumField(computedLines, 'grossLineTotal');
  const totalPromotionalDiscount = sumField(computedLines, 'promotionalDiscountAmount');
  const totalContractDiscount = sumField(computedLines, 'contractDiscountAmount');
  const totalManualDiscount = sumField(computedLines, 'manualDiscountAmount');
  const netPreTaxTotal = round2(subtotal14 + subtotal0);
  const vatTotal = isTaxInvoice ? sumField(computedLines, 'vatAmount') : 0;
  const whtTotal = isWhtApplicable ? round2(netPreTaxTotal * 0.01) : 0;
  const grandTotal = round2(netPreTaxTotal + vatTotal - whtTotal);

  const poNumber =
    docType === DOC_TYPES.TAWOOS
      ? String(order.poTawoos || '').trim()
      : docType === DOC_TYPES.PL
        ? String(order.poPrivateLabel || '').trim()
        : String(order.poTawoos || order.poPrivateLabel || '').trim();

  const orderNo = parseOrderSerialParts(order).baseNum
    ? String(order.serial || parseOrderSerialParts(order).baseNum).trim()
    : String(order.id || '');

  const normSerial = normalizeSerialNumber(serialNo);
  const effectiveInvoiceDate =
    String(invoiceDate || order.invoiceDate || order.loadingDate || '').slice(0, 10) ||
    getCairoTodayDateKey();

  const missingBarcodeLines = computedLines
    .filter((l) => l.barcodeBlocked)
    .map((l) => ({
      lineIndex: l.lineIndex,
      lineKey: l.lineKey,
      productId: l.productId,
      productCode: l.productCode,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
    }));
  const dualBarcodeLines = computedLines
    .filter((l) => l.hasDualBarcodes)
    .map((l) => ({
      lineIndex: l.lineIndex,
      lineKey: l.lineKey,
      productId: l.productId,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      largeBarcode: l.largeBarcode,
      smallBarcode: l.smallBarcode,
      selectedLevel: l.selectedBarcodeLevel,
      needsSelection: l.barcodeNeedsSelection,
    }));

  return {
    docType,
    sequenceType: getSequenceTypeForDocType(docType),
    serialNo: normSerial.clean,
    serialNumberNumeric: normSerial.numeric || 0,
    version: Math.max(1, Number(version || 1)),
    lang: lang === 'en' ? 'en' : 'ar',
    hideBonus: isDN ? Boolean(hideBonus) : false,
    cashSales: effectiveCashSales,
    requiresCashSalesGuard,
    isSplitLoad: Boolean(isSplitLoad),
    sliceIndex: sliceIndex !== null && sliceIndex !== undefined ? Number(sliceIndex) : null,
    sliceTotal: sliceTotal !== null && sliceTotal !== undefined ? Number(sliceTotal) : null,
    isInternalTaxTransformation: Boolean(isInternalTaxTransformation),
    transformationMode: transformationMode || null,
    etaCashSalesCap: resolvedCap,
    exceedsEtaCashSalesCap: Boolean(isTaxInvoice && effectiveCashSales && grandTotal > resolvedCap + 0.01),
    missingBarcodeLines,
    dualBarcodeLines,
    hasMissingTaxBarcodes: Boolean(isTaxInvoice && missingBarcodeLines.length > 0),
    hasUnselectedDualBarcodes: Boolean(isTaxInvoice && dualBarcodeLines.some((d) => !d.selectedLevel)),
    revisionReason: String(revisionReason || '').trim(),
    notes: String(notes || order.externalComments || '').trim(),
    invoiceDate: effectiveInvoiceDate,
    orderId: String(order.id || ''),
    orderNo,
    vatMode,
    poNumber,
    tripNumber: isDN ? Number(order.loadingOrderNumber || 0) || null : null,
    truckName: isDN ? resolveSafeTruckName(order) : '',
    driverName: isDN ? String(order.assignedDriverName || '').trim() : '',
    salesRep: isDN ? String(order.salesRep || '').trim() : '',
    sourceOrderFingerprint: computeOrderInvoiceFingerprint(
      order,
      isInternalTaxTransformation ? vatMode : null
    ),
    seller: {
      nameAr: companyProfile?.tradeNameAr || companyProfile?.legalName || '',
      nameEn: companyProfile?.tradeNameEn || companyProfile?.legalName || '',
      legalName: companyProfile?.legalName || '',
      taxCardNumber: companyProfile?.taxCardNumber || '',
      commercialRegister: companyProfile?.commercialRegister || '',
      taxDistrict: companyProfile?.taxDistrict || '',
      address: companyProfile?.registeredAddress || '',
      phone: companyProfile?.contactPhone || '',
      email: companyProfile?.contactEmail || '',
      logoUrl: companyProfile?.logoUrl || companyProfile?.logoDataUrl || '',
    },
    buyer,
    lines: computedLines,
    groups: {
      vat14: { lines: lines14, subtotal: subtotal14 },
      vat0: { lines: lines0, subtotal: subtotal0 },
    },
    totals: {
      totalQty: computedLines.reduce((s, l) => s + l.qty, 0),
      totalBonus: computedLines.reduce((s, l) => s + l.bonus, 0),
      totalUnits: computedLines.reduce((s, l) => s + l.totalQty, 0),
      grossSubtotal,
      totalPromotionalDiscount,
      totalContractDiscount,
      totalManualDiscount,
      subtotal14,
      subtotal0,
      netPreTaxTotal,
      vatTotal,
      whtTotal,
      grandTotal,
      tafqeetAr: tafqeetArabic(grandTotal, 'EGP'),
    },
    qrDeepLink: `#sales_invoicing?highlight=${encodeURIComponent(order.id || '')}`,
  };
}

function allocateBonusAcrossQtySlices(totalBonus, qtyPerSlice = []) {
  const safeTotal = Math.max(0, Math.round(Number(totalBonus || 0)));
  if (qtyPerSlice.length === 0) return [];
  if (safeTotal === 0) return qtyPerSlice.map(() => 0);
  const sumQty = qtyPerSlice.reduce((s, q) => s + Math.max(0, Number(q || 0)), 0);
  if (sumQty <= 0) {
    const out = qtyPerSlice.map(() => 0);
    out[0] = safeTotal;
    return out;
  }
  const exact = qtyPerSlice.map((q) => (safeTotal * Math.max(0, Number(q || 0))) / sumQty);
  const floors = exact.map((e) => Math.floor(e));
  let rem = safeTotal - floors.reduce((s, f) => s + f, 0);
  const ranked = exact
    .map((e, idx) => ({ idx, frac: e - floors[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < rem; i++) {
    floors[ranked[i % ranked.length].idx] += 1;
  }
  return floors;
}

/**
 * Automatically packs a Sales Order's items into minimal VAT-inclusive slices
 * each <= `capEgp` (default 25,000 EGP ETA Cash Sales limit), preserving exact
 * client pricing and allocating bonuses proportionally across slices.
 */
export function autoPackOrderIntoCashSalesSlices(
  order = {},
  docType = DOC_TYPES.TAWOOS,
  productsMap = {},
  capEgp = DEFAULT_ETA_CASH_SALES_CAP
) {
  const fullModel = buildInvoiceDocumentModel({
    order,
    docType,
    serialNo: '1',
    productsMap,
    options: {
      vatModeOverride: 'inclusive',
      cashSales: true,
      etaCashSalesCap: capEgp,
    },
  });

  const baseLines = (fullModel.lines || []).map((l) => {
    const unitGrossAfterDiscounts = l.qty > 0 ? l.lineTotal / l.qty : 0;
    return {
      productId: l.productId,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      maxQty: l.qty,
      maxBonus: l.bonus,
      unitGrossAfterDiscounts,
      lineTotal: l.lineTotal,
    };
  });

  const orderGrandTotal = Number(fullModel.totals?.grandTotal || 0);
  const exceedsCap = orderGrandTotal > capEgp + 0.01;

  // Greedy integer-carton packer for Split Mode
  const rawSlices = [];
  let currMap = {};
  let currTotal = 0;

  const commitCurr = () => {
    const hasAny = Object.values(currMap).some((q) => q > 0);
    if (hasAny) {
      rawSlices.push(currMap);
      currMap = {};
      currTotal = 0;
    }
  };

  baseLines.forEach((bl) => {
    let remQty = bl.maxQty;
    const unitPrice = bl.unitGrossAfterDiscounts;
    if (remQty <= 0) return;

    while (remQty > 0) {
      if (unitPrice <= 0) {
        currMap[bl.productId] = (currMap[bl.productId] || 0) + remQty;
        remQty = 0;
        break;
      }
      const room = Math.max(0, capEgp - currTotal);
      const fit = Math.floor((room + 0.0001) / unitPrice);
      if (fit <= 0) {
        // If current slice already has items, flush and start fresh slice
        if (Object.values(currMap).some((q) => q > 0)) {
          commitCurr();
        } else {
          // Single unit itself > capEgp -> must take 1 to terminate (caller flags oversize)
          currMap[bl.productId] = 1;
          remQty -= 1;
          commitCurr();
        }
      } else {
        const take = Math.min(remQty, fit);
        currMap[bl.productId] = (currMap[bl.productId] || 0) + take;
        currTotal += take * unitPrice;
        remQty -= take;
        if (remQty > 0) {
          commitCurr();
        }
      }
    }
  });
  commitCurr();

  if (rawSlices.length === 0) {
    rawSlices.push({});
  }

  // Allocate bonuses proportionally per SKU across the generated qty slices
  const bonusAllocationByProd = {};
  baseLines.forEach((bl) => {
    const qtys = rawSlices.map((m) => Number(m[bl.productId] || 0));
    bonusAllocationByProd[bl.productId] = allocateBonusAcrossQtySlices(bl.maxBonus, qtys);
  });

  const splitSlices = rawSlices.map((m, idx) => ({
    sliceIndex: idx + 1,
    lines: baseLines.map((bl) => ({
      productId: bl.productId,
      qty: Number(m[bl.productId] || 0),
      bonus: Number(bonusAllocationByProd[bl.productId]?.[idx] || 0),
    })),
  }));

  // Partial slice: fit max cartons inside 1 single <= capEgp slice, with proportional rounded bonuses
  const firstRaw = rawSlices[0] || {};
  const partialSlice = {
    sliceIndex: 1,
    lines: baseLines.map((bl) => {
      const pQty = Number(firstRaw[bl.productId] || 0);
      const pBonus =
        bl.maxQty > 0 && bl.maxBonus > 0
          ? Math.min(bl.maxBonus, Math.round((bl.maxBonus * pQty) / bl.maxQty))
          : 0;
      return { productId: bl.productId, qty: pQty, bonus: pBonus };
    }),
  };

  return {
    orderGrandTotal,
    exceedsCap,
    baseLines,
    splitSlices,
    partialSlice,
  };
}

/**
 * Validates all slices for Internal Tax Transformation (Split / Partial / Full),
 * verifying exact totals, ETA 25k cap compliance, and zero quantity/bonus over-allocation.
 */
export function validateTransformationSlices({
  order = {},
  docType = DOC_TYPES.TAWOOS,
  slices = [],
  mode = 'full',
  cashSales = true,
  productsMap = {},
  companyProfile = {},
  capEgp = DEFAULT_ETA_CASH_SALES_CAP,
} = {}) {
  const fullModel = buildInvoiceDocumentModel({
    order,
    docType,
    serialNo: '1',
    productsMap,
    companyProfile,
    options: { vatModeOverride: 'inclusive', cashSales, etaCashSalesCap: capEgp },
  });

  const maxMap = {};
  (fullModel.lines || []).forEach((l) => {
    maxMap[l.productId] = { maxQty: l.qty, maxBonus: l.bonus, nameAr: l.nameAr, nameEn: l.nameEn };
  });

  const sliceModels = [];
  const errors = [];
  const allocatedQty = {};
  const allocatedBonus = {};
  let totalEndorsedAmount = 0;
  let hasLineOverflow = false;

  (slices || []).forEach((sl, idx) => {
    const model = buildInvoiceDocumentModel({
      order,
      docType,
      serialNo: sl.serialNo || String(idx + 1),
      invoiceDate: sl.invoiceDate,
      productsMap,
      companyProfile,
      options: {
        vatModeOverride: 'inclusive',
        cashSales,
        endorsedLineOverrides: sl.lines || [],
        sliceIndex: sl.sliceIndex || idx + 1,
        sliceTotal: slices.length,
        isInternalTaxTransformation: true,
        transformationMode: mode,
        etaCashSalesCap: capEgp,
      },
    });
    sliceModels.push(model);
    const gt = Number(model.totals?.grandTotal || 0);
    totalEndorsedAmount = round2(totalEndorsedAmount + gt);

    if (gt <= 0) {
      errors.push({
        code: 'EMPTY_SLICE',
        messageAr: `الشريحة #${sl.sliceIndex || idx + 1} فارغة (الإجمالي 0).`,
        messageEn: `Slice #${sl.sliceIndex || idx + 1} has zero amount.`,
      });
    }
    if (cashSales && gt > capEgp + 0.01) {
      errors.push({
        code: 'EXCEEDS_CAP',
        messageAr: `الشريحة #${sl.sliceIndex || idx + 1} (${gt.toFixed(2)} ج.م) تتجاوز حد الفاتورة النقدية (${capEgp.toLocaleString()} ج.م).`,
        messageEn: `Slice #${sl.sliceIndex || idx + 1} (${gt.toFixed(2)} EGP) exceeds ETA Cash Sales cap (${capEgp.toLocaleString()} EGP).`,
      });
    }

    (sl.lines || []).forEach((l) => {
      allocatedQty[l.productId] = (allocatedQty[l.productId] || 0) + Math.max(0, Number(l.qty || 0));
      allocatedBonus[l.productId] = (allocatedBonus[l.productId] || 0) + Math.max(0, Number(l.bonus || 0));
    });
  });

  Object.entries(maxMap).forEach(([pid, m]) => {
    const aq = allocatedQty[pid] || 0;
    const ab = allocatedBonus[pid] || 0;
    if (aq > m.maxQty || ab > m.maxBonus) {
      hasLineOverflow = true;
      errors.push({
        code: 'OVER_ALLOCATED',
        messageAr: `الكمية أو البونص الموزع للصنف (${m.nameAr}) يتجاوز المتاح في أمر البيع.`,
        messageEn: `Allocated quantity/bonus for ${m.nameEn} exceeds original order quantities.`,
      });
    }
  });

  return {
    valid: errors.length === 0 && sliceModels.length > 0,
    errors,
    sliceModels,
    totalEndorsedAmount,
    unendorsedAmount: round2(Math.max(0, Number(fullModel.totals?.grandTotal || 0) - totalEndorsedAmount)),
    hasLineOverflow,
  };
}

/**
 * Returns { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', monthKey: 'YYYY-MM' }
 * for `offsetMonths = 0` (current month) or `-1` (previous month).
 */
export function getMonthDateRange(offsetMonths = 0, referenceDate = new Date()) {
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const year = ref.getFullYear();
  const month = ref.getMonth() + Number(offsetMonths || 0);
  const start = new Date(year, month, 1);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
  const pad2 = (n) => String(n).padStart(2, '0');
  const from = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-01`;
  const to = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;
  return {
    from,
    to,
    monthKey: from.slice(0, 7),
  };
}

/**
 * Extracts exact 14% / 0% pre-tax subtotals, VAT, WHT, and Grand Total
 * cleanly from both newly committed and legacy `sales_invoices` records.
 */
export function extractInvoiceSubtotalBreakdown(doc = {}) {
  const totals = doc?.totals || {};
  const snapTotals = doc?.modelSnapshot?.totals || {};
  const snapGroups = doc?.modelSnapshot?.groups || {};
  const vatTotal = round2(totals.vatTotal ?? snapTotals.vatTotal ?? 0);
  const whtTotal = round2(totals.whtTotal ?? snapTotals.whtTotal ?? 0);
  const grandTotal = round2(totals.grandTotal ?? snapTotals.grandTotal ?? doc?.totalAmount ?? 0);
  const netTotal = round2(totals.netTotal ?? snapTotals.netPreTaxTotal ?? 0);

  let subtotal14 =
    totals.subtotal14 ?? snapTotals.subtotal14 ?? snapGroups.vat14?.subtotal;
  let subtotal0 =
    totals.subtotal0 ?? snapTotals.subtotal0 ?? snapGroups.vat0?.subtotal;

  if (subtotal14 === undefined || subtotal0 === undefined) {
    const snapLines = Array.isArray(doc?.modelSnapshot?.lines)
      ? doc.modelSnapshot.lines
      : [];
    if (snapLines.length > 0) {
      subtotal14 = snapLines
        .filter((l) => Number(l.vatRate || 0) > 0)
        .reduce((s, l) => s + Number(l.netAmount || 0), 0);
      subtotal0 = snapLines
        .filter((l) => Number(l.vatRate || 0) === 0)
        .reduce((s, l) => s + Number(l.netAmount || 0), 0);
    } else if (vatTotal > 0) {
      subtotal14 = netTotal;
      subtotal0 = 0;
    } else {
      subtotal14 = 0;
      subtotal0 = netTotal;
    }
  }

  return {
    subtotal14: round2(subtotal14),
    subtotal0: round2(subtotal0),
    netTotal: round2(
      totals.netTotal ?? snapTotals.netPreTaxTotal ?? Number(subtotal14 || 0) + Number(subtotal0 || 0)
    ),
    vatTotal,
    whtTotal,
    grandTotal,
  };
}

/**
 * Orders issued documents strictly by sequence DESC (newest serial on top),
 * breaking ties by invoiceDate DESC, version DESC, then createdAt DESC.
 */
export function sortIssuedInvoicesNewestFirst(docs = []) {
  return [...(docs || [])].sort((a, b) => {
    const na =
      Number(a?.serialNumberNumeric) ||
      normalizeSerialNumber(a?.serialNo).numeric ||
      0;
    const nb =
      Number(b?.serialNumberNumeric) ||
      normalizeSerialNumber(b?.serialNo).numeric ||
      0;
    if (nb !== na) return nb - na;
    const da = String(a?.invoiceDate || '');
    const db = String(b?.invoiceDate || '');
    if (db !== da) return db.localeCompare(da);
    const va = Number(a?.version || 1);
    const vb = Number(b?.version || 1);
    if (vb !== va) return vb - va;
    return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
  });
}

/**
 * Aggregates financial scorecards strictly across active (non-voided,
 * non-superseded) Taxable Invoices (`Tawoos` + `PL`).
 */
export function aggregateTaxableScorecards(docs = []) {
  let subtotal14 = 0;
  let subtotal0 = 0;
  let vatTotal = 0;
  let whtTotal = 0;
  let grandTotal = 0;
  let taxableCount = 0;

  (docs || []).forEach((doc) => {
    if (!doc) return;
    if (doc.docType !== DOC_TYPES.TAWOOS && doc.docType !== DOC_TYPES.PL) return;
    const st = String(doc.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded' || doc.isLatestVersion === false) return;

    const bd = extractInvoiceSubtotalBreakdown(doc);
    subtotal14 += bd.subtotal14;
    subtotal0 += bd.subtotal0;
    vatTotal += bd.vatTotal;
    whtTotal += bd.whtTotal;
    grandTotal += bd.grandTotal;
    taxableCount += 1;
  });

  return {
    subtotal14: round2(subtotal14),
    subtotal0: round2(subtotal0),
    netTotal: round2(subtotal14 + subtotal0),
    vatTotal: round2(vatTotal),
    whtTotal: round2(whtTotal),
    grandTotal: round2(grandTotal),
    taxableCount,
  };
}

/**
 * Detects whether entering `serialNo` for `docType` skips one or more expected serials
 * ahead of the current sequence baseline (`suggestedNextSerial`), or fills an existing gap.
 */
export function detectSerialSkipWarning({
  docType = DOC_TYPES.TAWOOS,
  serialNo = '',
  activeDocs = [],
  companyProfile = {},
  extraAssignedNums = [],
} = {}) {
  const seqType = getSequenceTypeForDocType(docType);
  const audit = auditInvoiceSequences(activeDocs, companyProfile)[seqType] || {};
  const prefix = String(audit.prefix || '');
  const expectedNextSerial = Math.max(1, Number(audit.suggestedNextSerial || 1));
  const expectedNextFormatted = formatSerialWithPrefix(
    expectedNextSerial,
    docType,
    companyProfile
  );

  const norm = normalizeSerialNumber(serialNo, prefix);
  if (!norm.valid) {
    return {
      isSkipping: false,
      fillsExistingGap: false,
      expectedNextSerial,
      expectedNextFormatted,
      enteredNumeric: null,
      skippedCount: 0,
      skippedNumbers: [],
      skippedFormatted: [],
      skippedRangeLabel: '',
    };
  }

  const enteredNumeric = norm.numeric;
  const missingSet = new Set(Array.isArray(audit.missingNumbers) ? audit.missingNumbers : []);
  if (missingSet.has(enteredNumeric)) {
    return {
      isSkipping: false,
      fillsExistingGap: true,
      expectedNextSerial,
      expectedNextFormatted,
      enteredNumeric,
      skippedCount: 0,
      skippedNumbers: [],
      skippedFormatted: [],
      skippedRangeLabel: '',
    };
  }

  if (enteredNumeric <= expectedNextSerial) {
    return {
      isSkipping: false,
      fillsExistingGap: false,
      expectedNextSerial,
      expectedNextFormatted,
      enteredNumeric,
      skippedCount: 0,
      skippedNumbers: [],
      skippedFormatted: [],
      skippedRangeLabel: '',
    };
  }

  // Collect skipped numbers between expectedNextSerial and enteredNumeric - 1
  const occupied = new Set(extraAssignedNums.map((n) => Number(n)).filter((n) => n > 0));
  (activeDocs || []).forEach((d) => {
    if (!d) return;
    const st = String(d.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded' || d.isLatestVersion === false) return;
    if ((d.sequenceType || getSequenceTypeForDocType(d.docType)) !== seqType) return;
    const dn = normalizeSerialNumber(d.serialNo, prefix);
    if (dn.valid) occupied.add(dn.numeric);
  });

  const totalRange = enteredNumeric - expectedNextSerial;
  const skippedNumbers = [];
  if (totalRange <= 200) {
    for (let n = expectedNextSerial; n < enteredNumeric; n += 1) {
      if (!occupied.has(n)) skippedNumbers.push(n);
    }
  } else {
    for (let n = expectedNextSerial; n < expectedNextSerial + 5; n += 1) {
      if (!occupied.has(n)) skippedNumbers.push(n);
    }
  }

  const skippedCount =
    totalRange <= 200 ? skippedNumbers.length : Math.max(1, totalRange);
  if (skippedCount === 0) {
    return {
      isSkipping: false,
      fillsExistingGap: false,
      expectedNextSerial,
      expectedNextFormatted,
      enteredNumeric,
      skippedCount: 0,
      skippedNumbers: [],
      skippedFormatted: [],
      skippedRangeLabel: '',
    };
  }

  const skippedFormatted = skippedNumbers
    .slice(0, 8)
    .map((n) => formatSerialWithPrefix(n, docType, companyProfile));
  const firstSkippedFmt = formatSerialWithPrefix(
    skippedNumbers[0] ?? expectedNextSerial,
    docType,
    companyProfile
  );
  const lastSkippedNum =
    totalRange <= 200 ? skippedNumbers[skippedNumbers.length - 1] : enteredNumeric - 1;
  const lastSkippedFmt = formatSerialWithPrefix(lastSkippedNum, docType, companyProfile);
  const skippedRangeLabel =
    skippedCount === 1
      ? `#${firstSkippedFmt}`
      : skippedCount <= 4 && totalRange <= 200
        ? skippedFormatted.map((s) => `#${s}`).join(', ')
        : `#${firstSkippedFmt}–#${lastSkippedFmt} (${skippedCount})`;

  return {
    isSkipping: true,
    fillsExistingGap: false,
    expectedNextSerial,
    expectedNextFormatted,
    enteredNumeric,
    skippedCount,
    skippedNumbers,
    skippedFormatted,
    skippedRangeLabel,
  };
}

/**
 * Generates sequential draft serial assignments strictly for ONE sequence (`'tax'` OR `'dn'`).
 * Optionally fills existing skipped gap numbers first before advancing from `startingNum`.
 */
export function buildBatchSerialAssignments({
  slots = [],
  seqType = 'tax',
  startingNum = null,
  fillMissingFirst = false,
  activeDocs = [],
  companyProfile = {},
} = {}) {
  const targetSeq = seqType === 'dn' ? 'dn' : 'tax';
  const refDocType = targetSeq === 'dn' ? DOC_TYPES.DELIVERY_NOTE : DOC_TYPES.TAWOOS;
  const audit = auditInvoiceSequences(activeDocs, companyProfile)[targetSeq] || {};
  const prefix = String(audit.prefix || '');

  const occupied = new Set();
  (activeDocs || []).forEach((d) => {
    if (!d) return;
    const st = String(d.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded' || d.isLatestVersion === false) return;
    if ((d.sequenceType || getSequenceTypeForDocType(d.docType)) !== targetSeq) return;
    const dn = normalizeSerialNumber(d.serialNo, prefix);
    if (dn.valid) occupied.add(dn.numeric);
  });

  const matchingSlots = (slots || []).filter(
    (s) => s && getSequenceTypeForDocType(s.docType) === targetSeq
  );

  const missingQueue =
    fillMissingFirst && Array.isArray(audit.missingNumbers)
      ? audit.missingNumbers.filter((n) => n > 0 && !occupied.has(n))
      : [];

  let cursor = Math.max(
    1,
    Math.floor(Number(startingNum || audit.suggestedNextSerial || 1))
  );
  const extraAssigned = [];

  return matchingSlots.map((slot) => {
    let assignedNum = null;
    while (missingQueue.length > 0 && assignedNum === null) {
      const candidate = missingQueue.shift();
      if (!occupied.has(candidate)) {
        assignedNum = candidate;
      }
    }
    while (assignedNum === null) {
      if (!occupied.has(cursor)) {
        assignedNum = cursor;
      }
      cursor += 1;
    }

    occupied.add(assignedNum);
    const skipWarning = detectSerialSkipWarning({
      docType: slot.docType || refDocType,
      serialNo: String(assignedNum),
      activeDocs,
      companyProfile,
      extraAssignedNums: extraAssigned,
    });
    extraAssigned.push(assignedNum);

    const formattedSerial = formatSerialWithPrefix(
      assignedNum,
      slot.docType || refDocType,
      companyProfile
    );
    return {
      ...slot,
      assignedNumeric: assignedNum,
      assignedSerial: formattedSerial,
      formattedSerial,
      skipWarning,
    };
  });
}
