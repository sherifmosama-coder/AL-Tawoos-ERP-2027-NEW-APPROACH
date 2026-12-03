/**
 * Pure Egypt ETA e-Invoicing Mapping, Pre-Flight Readiness & Alignment Engine
 *
 * Aligns Al-Tawoos ERP frozen Tax Invoices (`Tawoos` / `PL`) with the official
 * Egypt Tax Authority e-Invoicing SDK (`sdk.invoicing.eta.gov.eg` v0.9 & v1.0):
 *  - Dynamic Issuer credentials (`taxCardNumber`, `etaActivityCode`, `etaBranchCode`)
 *  - Receiver mapping (Business 9-digit RIN vs Cash Sales `P` Person <= 25,000 EGP cap)
 *  - Line-level GS1 / EGS item codes, unit types (`CTN`), commercial discounts, and `T1` + `T4` tax totals
 *  - Deterministic ETA SDK canonical serialization for CAdES-BES Windows USB e-Token signing
 *  - Bidirectional ERP <-> ETA Portal alignment classifier (ready, blocked, submitted, valid, invalid, portal_only)
 */

import {
  DOC_TYPES,
  extractInvoiceSubtotalBreakdown,
  resolveEtaCashSalesCap,
  resolveProductInvoiceCode,
  sortIssuedInvoicesNewestFirst,
} from './salesInvoicingEngine.js';
import {
  buildEtaDateTimeIssued,
  getCairoTodayDateKey,
} from './cairoTime.js';

const round5 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100000) / 100000;
const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export const ETA_ENVIRONMENTS = {
  PREPROD: 'preprod',
  PRODUCTION: 'production',
};

const ETA_UNIT_TYPE_MAP = {
  'كرتونة': 'CT',
  'كرتونه': 'CT',
  'كرتون': 'CT',
  carton: 'CT',
  ctn: 'CT',
  ct: 'CT',
  case: 'CS',
  cs: 'CS',
  'صندوق': 'BOX',
  'بوكس': 'BOX',
  box: 'BOX',
  bx: 'BOX',
  'شيكارة': 'BG',
  'كيس': 'BG',
  'أكياس': 'BG',
  bag: 'BG',
  sack: 'BG',
  pouch: 'BG',
  bg: 'BG',
  'جركن': 'CA',
  'جالون': 'CA',
  'علبة': 'CA',
  can: 'CA',
  canister: 'CA',
  jerrycan: 'CA',
  gallon: 'CA',
  ca: 'CA',
  'زجاجة': 'BO',
  'زجاجات': 'BO',
  bottle: 'BO',
  bottles: 'BO',
  bo: 'BO',
  'برطمان': 'EA',
  'برطمانات': 'EA',
  'قطعة': 'EA',
  'قطع': 'EA',
  piece: 'EA',
  pieces: 'EA',
  pc: 'EA',
  pcs: 'EA',
  ea: 'EA',
  'شرنك': 'SH',
  'شرينك': 'SH',
  'شيرنك': 'SH',
  shrink: 'SH',
  'shrink pack': 'SH',
  shrinkpack: 'SH',
  sh: 'SH',
  'باكت': 'PK',
  'باكتة': 'PK',
  'عبوة': 'PK',
  'عبوات': 'PK',
  pack: 'PK',
  packs: 'PK',
  pk: 'PK',
  'حزمة': 'BE',
  'ربطة': 'BE',
  bundle: 'BE',
  be: 'BE',
  'بالتة': 'PF',
  'باليتة': 'PF',
  pallet: 'PF',
  pf: 'PF',
  'صفيحة': 'TN',
  'دستة': 'DZN',
  dozen: 'DZN',
  dzn: 'DZN',
  'برميل': 'BBL',
  'كجم': 'KGM',
  'كيلو': 'KGM',
  kg: 'KGM',
  kgm: 'KGM',
  'لتر': 'LTR',
  l: 'LTR',
  liter: 'LTR',
  litre: 'LTR',
  ltr: 'LTR',
};

export function normalizeEtaUnitKey(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function getDefaultEtaUnitCode(rawUnitName) {
  const key = normalizeEtaUnitKey(rawUnitName);
  return (key && ETA_UNIT_TYPE_MAP[key]) || 'CT';
}

/**
 * Maps ERP unit names strictly to official Egypt ETA `[GS1 Measure Codes]` (`UnitTypes`),
 * honoring General Admin overrides saved in `companyProfile.etaUnitMappings`.
 * (`CTN` is invalid on ETA — Cartons map to `CT`.)
 */
export function resolveEtaUnitType(line = {}, prod = {}, companyProfile = null) {
  const customMap = companyProfile?.etaUnitMappings && typeof companyProfile.etaUnitMappings === 'object'
    ? companyProfile.etaUnitMappings
    : null;
  const normalizedCustomMap = customMap
    ? Object.fromEntries(
        Object.entries(customMap)
          .filter(([k, v]) => String(k || '').trim() && String(v || '').trim())
          .map(([k, v]) => [normalizeEtaUnitKey(k), String(v).trim().toUpperCase()])
      )
    : {};

  const explicit = String(line?.etaUnitType || prod?.etaUnitType || '').trim().toUpperCase();
  if (explicit) return explicit;

  const candidates = [
    line?.largeUnitName,
    prod?.largeUnitName,
    line?.largeUnitNameEn,
    prod?.largeUnitNameEn,
  ];
  for (const raw of candidates) {
    const key = normalizeEtaUnitKey(raw);
    if (!key) continue;
    if (normalizedCustomMap[key]) return normalizedCustomMap[key];
    if (ETA_UNIT_TYPE_MAP[key]) return ETA_UNIT_TYPE_MAP[key];
  }
  return 'CT';
}

export function stripTaxRegDigits(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

/**
 * Resolves ETA Item Type (`GS1` vs `EGS`) and Item Code strictly from product-level
 * ETA Code or Barcodes (no fabricated unregistered EGS fallbacks):
 *  1) Product-level ETA Code (`etaBarcode` / `etaEgsCode` / `etaCode`) -> always wins.
 *  2) Both Large & Small Unit barcodes -> uses `preferredChoice` ('large'|'small') or flags `'needs_selection'`.
 *  3) Single defined barcode (Large OR Small) -> used automatically.
 *  4) No ETA Code and no barcodes -> `'missing'` (blocked).
 */
export function resolveProductEtaItemCode(line = {}, prod = {}, preferredChoice = '') {
  const codeMeta = resolveProductInvoiceCode(line, prod, preferredChoice);
  if (codeMeta.mode === 'missing') {
    return {
      itemType: 'GS1',
      itemCode: '',
      source: 'missing',
      blocked: true,
      needsSelection: false,
      largeBarcode: '',
      smallBarcode: '',
      selectedLevel: '',
    };
  }
  if (codeMeta.needsSelection) {
    return {
      itemType: 'GS1',
      itemCode: '',
      source: 'needs_selection',
      blocked: false,
      needsSelection: true,
      largeBarcode: codeMeta.largeBarcode,
      smallBarcode: codeMeta.smallBarcode,
      selectedLevel: '',
    };
  }

  const code = String(codeMeta.code || '').trim();
  const isGs1 = /^\d{8,14}$/.test(code);
  return {
    itemType: isGs1 ? 'GS1' : 'EGS',
    itemCode: code,
    source: codeMeta.mode,
    blocked: false,
    needsSelection: false,
    largeBarcode: codeMeta.largeBarcode,
    smallBarcode: codeMeta.smallBarcode,
    selectedLevel: codeMeta.selectedLevel,
  };
}

/**
 * Evaluates whether a committed ERP Tax Invoice is ready to be pushed to ETA.
 */
export function evaluateEtaReadiness(
  docItem = {},
  {
    companyProfile = {},
    client = null,
    productsMap = {},
    barcodeSelections = {},
    nowMs = Date.now(),
    serverOffsetMs = 0,
  } = {}
) {
  const isTaxDoc =
    docItem?.docType === DOC_TYPES.TAWOOS || docItem?.docType === DOC_TYPES.PL;
  if (!isTaxDoc) {
    return {
      applicable: false,
      ready: false,
      blockers: [],
      warnings: [],
      itemChecks: [],
    };
  }

  const blockers = [];
  const warnings = [];
  const snapshot = docItem.modelSnapshot || {};
  const issuerDigits = stripTaxRegDigits(
    companyProfile?.taxCardNumber || snapshot?.seller?.taxCardNumber || ''
  );
  const activityCode = String(companyProfile?.etaActivityCode || '').trim();
  const branchCode = String(companyProfile?.etaBranchCode ?? '0').trim();
  const capEgp = resolveEtaCashSalesCap(companyProfile);

  if (issuerDigits.length !== 9) {
    blockers.push({
      code: 'ISSUER_TAX_REG_INVALID',
      messageAr: 'البطاقة الضريبية للشركة (البائع) يجب أن تكون 9 أرقام في الإعدادات العامة.',
      messageEn: 'Seller tax registration number must be 9 digits in General Settings.',
    });
  }
  if (!activityCode) {
    blockers.push({
      code: 'ISSUER_ACTIVITY_CODE_MISSING',
      messageAr: 'كود النشاط الضريبي (Activity Code) غير مضبوط في الإعدادات العامة.',
      messageEn: 'ETA Taxpayer Activity Code is missing in General Settings.',
    });
  }
  if (branchCode === '') {
    blockers.push({
      code: 'ISSUER_BRANCH_MISSING',
      messageAr: 'كود الفرع في بوابة الضرائب (Branch Code) غير محدد.',
      messageEn: 'ETA Branch Code is missing in General Settings.',
    });
  }

  const cashSales = Boolean(docItem.cashSales || snapshot.cashSales);
  const buyerTaxDigits = stripTaxRegDigits(
    client?.taxCardNumber ||
      client?.taxCard ||
      client?.taxNumber ||
      snapshot?.buyer?.taxCard ||
      ''
  );
  const grandTotal = Number(
    docItem?.totals?.grandTotal ?? snapshot?.totals?.grandTotal ?? docItem?.totalAmount ?? 0
  );

  if (!cashSales && buyerTaxDigits.length !== 9) {
    blockers.push({
      code: 'BUYER_TAX_ID_REQUIRED',
      messageAr: 'البطاقة الضريبية للمشتري مطلوبة (9 أرقام) ما لم تكن الفاتورة بيع نقدي.',
      messageEn: 'Buyer 9-digit tax registration ID is required unless marked Cash Sales.',
    });
  }

  if (cashSales && grandTotal > capEgp + 0.01) {
    blockers.push({
      code: 'CASH_SALES_CAP_EXCEEDED',
      messageAr: `إجمالي فاتورة البيع النقدي (${grandTotal.toFixed(2)} ج.م) يتجاوز الحد الأقصى المسموح (${capEgp} ج.م).`,
      messageEn: `Cash Sales total (${grandTotal.toFixed(2)} EGP) exceeds ${capEgp} EGP ETA cap.`,
    });
  }

  const lines = Array.isArray(snapshot.lines) ? snapshot.lines : [];
  if (lines.length === 0) {
    blockers.push({
      code: 'NO_LINES',
      messageAr: 'المستند لا يحتوي على أي بنود.',
      messageEn: 'Document has no line items.',
    });
  }

  const itemChecks = lines.map((line, idx) => {
    const prod = (line.productId && productsMap?.[line.productId]) || {};
    const lineKey = String(line.lineKey || line.productId || idx);
    const preferredChoice =
      barcodeSelections?.[lineKey] || barcodeSelections?.[String(idx)] || line.selectedBarcodeLevel || '';
    const codeInfo = resolveProductEtaItemCode(line, prod, preferredChoice);
    if (codeInfo.source === 'missing') {
      blockers.push({
        code: 'LINE_ITEM_CODE_MISSING',
        messageAr: `الصنف "${line.nameAr || line.productCode || idx + 1}" لا يملك كود ETA أو باركود (وحدة كبرى أو صغرى) في بطاقة الصنف — محظور إصداره ضريبياً.`,
        messageEn: `Item "${line.nameEn || line.productCode || idx + 1}" has no ETA Code or Large/Small barcode — blocked for Tax Invoices.`,
      });
    } else if (codeInfo.source === 'needs_selection') {
      blockers.push({
        code: 'LINE_BARCODE_SELECTION_REQUIRED',
        lineKey,
        productId: line.productId || '',
        nameAr: line.nameAr || line.productCode || `Line ${idx + 1}`,
        nameEn: line.nameEn || line.productCode || `Line ${idx + 1}`,
        largeBarcode: codeInfo.largeBarcode,
        smallBarcode: codeInfo.smallBarcode,
        messageAr: `الصنف "${line.nameAr || line.productCode || idx + 1}" له باركود وحدة كبرى وصغرى — اختر أيهما سيُستخدم في ETA.`,
        messageEn: `Item "${line.nameEn || line.productCode || idx + 1}" has both Large & Small unit barcodes — select one for ETA.`,
      });
    }
    return {
      lineIndex: idx + 1,
      lineKey,
      name: line.nameAr || line.nameEn || '',
      ...codeInfo,
    };
  });

  if (!docItem.serialNo) {
    blockers.push({
      code: 'INTERNAL_ID_MISSING',
      messageAr: 'رقم المسلسل الداخلي مفقود.',
      messageEn: 'Internal invoice serial number is missing.',
    });
  }

  const todayCairo = getCairoTodayDateKey(nowMs, serverOffsetMs);
  const rawInvoiceDate = String(docItem.invoiceDate || '').slice(0, 10);
  if (rawInvoiceDate && rawInvoiceDate > todayCairo) {
    blockers.push({
      code: 'FUTURE_INVOICE_DATE',
      messageAr: `تاريخ الفاتورة (${rawInvoiceDate}) لم يحن بعد بتوقيت القاهرة (اليوم: ${todayCairo}) — بوابة ETA ترفض الفواتير المستقبلية. انتظر حلول التاريخ أو عدّل التاريخ لليوم.`,
      messageEn: `Invoice date (${rawInvoiceDate}) is ahead of Cairo time (Today: ${todayCairo}) — ETA rejects future-dated documents.`,
    });
  }

  return {
    applicable: true,
    ready: blockers.length === 0,
    blockers,
    warnings,
    itemChecks,
  };
}

/**
 * Builds the official Egypt ETA e-Invoicing Document JSON object (`v0.9` or `v1.0`).
 */
export function buildEtaDocumentPayload(
  docItem = {},
  {
    companyProfile = {},
    client = null,
    productsMap = {},
    environment = ETA_ENVIRONMENTS.PREPROD,
    forceVersion = null,
    barcodeSelections = {},
    nowMs = Date.now(),
    serverOffsetMs = 0,
  } = {}
) {
  const snapshot = docItem.modelSnapshot || {};
  const issuerDigits = stripTaxRegDigits(
    companyProfile?.taxCardNumber || snapshot?.seller?.taxCardNumber || ''
  );
  const activityCode = String(companyProfile?.etaActivityCode || '1079').trim();
  const branchCode = String(companyProfile?.etaBranchCode ?? '0').trim();
  const issuerName = String(
    companyProfile?.legalName ||
      companyProfile?.tradeNameAr ||
      snapshot?.seller?.legalName ||
      'شركة الطاووس للصناعات الغذائية والتعبئة'
  ).trim();
  const issuerAddrText = String(
    companyProfile?.registeredAddress || snapshot?.seller?.address || 'الجيزة - 6 أكتوبر'
  ).trim();

  const cashSales = Boolean(docItem.cashSales || snapshot.cashSales);
  const buyerDigits = stripTaxRegDigits(
    client?.taxCardNumber ||
      client?.taxCard ||
      client?.taxNumber ||
      snapshot?.buyer?.taxCard ||
      ''
  );
  const buyerName = cashSales
    ? 'عميل نقدي'
    : String(
        client?.tradeNameAr ||
          client?.name ||
          snapshot?.buyer?.nameAr ||
          docItem.clientName ||
          'عميل'
      ).trim();
  const buyerAddrText = String(
    snapshot?.buyer?.address || client?.address || 'مصر'
  ).trim();

  const receiver = cashSales
    ? {
        type: 'P',
        id: '',
        name: buyerName,
        address: {
          country: 'EG',
          governate: 'Cairo',
          regionCity: 'Cairo',
          street: 'Cash Sales',
          buildingNumber: '0',
        },
      }
    : {
        type: 'B',
        id: buyerDigits,
        name: buyerName,
        address: {
          country: 'EG',
          governate: String(client?.governorate || 'Cairo'),
          regionCity: String(client?.city || snapshot?.buyer?.branchName || 'Cairo'),
          street: buyerAddrText || 'N/A',
          buildingNumber: '1',
        },
      };

  const lines = Array.isArray(snapshot.lines) ? snapshot.lines : [];
  let sumSalesTotal = 0;
  let sumLineDiscount = 0;
  let sumNetTotal = 0;
  let sumT1 = 0;
  let sumT4 = 0;
  let sumItemsTotal = 0;

  const invoiceLines = lines.map((line, idx) => {
    const prod = (line.productId && productsMap?.[line.productId]) || {};
    const lineKey = String(line.lineKey || line.productId || idx);
    const preferredChoice =
      barcodeSelections?.[lineKey] || barcodeSelections?.[String(idx)] || line.selectedBarcodeLevel || '';
    const codeInfo = resolveProductEtaItemCode(line, prod, preferredChoice);
    const totalQty = Math.max(
      1,
      Number(line.totalQty ?? Number(line.qty || 0) + Number(line.bonus || 0))
    );
    const rawGrossSales = round5(Number(line.grossLineTotal || 0));
    const rawDiscountAmount = round5(
      Number(line.promotionalDiscountAmount || 0) +
        Number(line.contractDiscountAmount || 0) +
        Number(line.manualDiscountAmount || 0)
    );
    const netTotal = round5(Number(line.netAmount ?? Math.max(0, rawGrossSales - rawDiscountAmount)));
    let grossSales = rawGrossSales;
    let discountAmount = rawDiscountAmount;
    if (discountAmount > 0 && Math.abs((grossSales - discountAmount) - netTotal) > 0.0001) {
      discountAmount = round5(Math.max(0, grossSales - netTotal));
    } else if (discountAmount === 0 && Math.abs(grossSales - netTotal) > 0.0001) {
      grossSales = netTotal;
    }
    const unitAmountSold = round5(totalQty > 0 ? grossSales / totalQty : 0);
    const vatRate = Number(line.vatRate || 0);
    const vatAmount = round5(Number(line.vatAmount || 0));
    const whtAmount = round5(Number(line.whtAmount || 0));
    const totalLine = round5(netTotal + vatAmount - whtAmount);

    sumSalesTotal = round5(sumSalesTotal + grossSales);
    sumLineDiscount = round5(sumLineDiscount + discountAmount);
    sumNetTotal = round5(sumNetTotal + netTotal);
    sumT1 = round5(sumT1 + vatAmount);
    sumT4 = round5(sumT4 + whtAmount);
    sumItemsTotal = round5(sumItemsTotal + totalLine);

    const taxableItems = [
      {
        taxType: 'T1',
        amount: vatAmount,
        subType: vatRate > 0 ? 'V009' : 'V001',
        rate: vatRate > 0 ? vatRate : 0,
      },
    ];
    if (whtAmount > 0) {
      taxableItems.push({
        taxType: 'T4',
        amount: whtAmount,
        subType: 'W002',
        rate: 1,
      });
    }

    return {
      description: String(line.nameAr || line.nameEn || 'منتج').trim(),
      itemType: codeInfo.itemType || 'GS1',
      itemCode: codeInfo.itemCode || '',
      unitType: resolveEtaUnitType(line, prod, companyProfile),
      quantity: totalQty,
      internalCode: String(line.productCode || prod.code || line.productId || ''),
      salesTotal: grossSales,
      total: totalLine,
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal,
      itemsDiscount: 0,
      unitValue: {
        currencySold: 'EGP',
        amountEGP: unitAmountSold,
      },
      discount: {
        rate: grossSales > 0 ? round5((discountAmount / grossSales) * 100) : 0,
        amount: discountAmount,
      },
      taxableItems,
    };
  });

  const taxTotals = [{ taxType: 'T1', amount: round5(sumT1) }];
  if (sumT4 > 0) {
    taxTotals.push({ taxType: 'T4', amount: round5(sumT4) });
  }

  // Format dateTimeIssued strictly aligned with Africa/Cairo business day & synchronized ETA UTC clock
  const dateTimeIssued = buildEtaDateTimeIssued(docItem.invoiceDate, {
    nowMs,
    serverOffsetMs,
    safetyMarginSeconds: 120,
  });

  const documentTypeVersion =
    forceVersion ||
    (environment === ETA_ENVIRONMENTS.PRODUCTION ? '1.0' : '0.9');

  return {
    issuer: {
      address: {
        branchID: branchCode || '0',
        country: 'EG',
        governate: String(companyProfile?.governorate || 'Giza'),
        regionCity: String(companyProfile?.city || '6th of October'),
        street: issuerAddrText || 'Industrial Zone',
        buildingNumber: '14B',
      },
      type: 'B',
      id: issuerDigits,
      name: issuerName,
    },
    receiver,
    documentType: 'I',
    documentTypeVersion,
    dateTimeIssued,
    taxpayerActivityCode: activityCode || '1079',
    internalID: String(docItem.serialNo || ''),
    purchaseOrderReference: String(docItem.poNumber || snapshot.poNumber || ''),
    salesOrderReference: String(docItem.orderNo || docItem.orderId || ''),
    invoiceLines,
    totalDiscountAmount: round5(sumLineDiscount),
    totalSalesAmount: round5(sumSalesTotal),
    netAmount: round5(sumNetTotal),
    taxTotals,
    totalAmount: round5(sumItemsTotal),
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
  };
}

/**
 * ETA SDK Official Document Canonicalizer (uppercase keys recursively + quoted primitives)
 * required to compute the SHA-256 digest before CAdES-BES signing with the USB e-Token.
 */
export function canonicalizeEtaDocument(node) {
  if (node === null || node === undefined) return '';
  if (typeof node !== 'object') {
    return `"${String(node)}"`;
  }
  if (Array.isArray(node)) {
    return node.map((item) => canonicalizeEtaDocument(item)).join('');
  }
  return Object.keys(node)
    .map((key) => {
      const val = node[key];
      const upperKey = `"${key.toUpperCase()}"`;
      if (Array.isArray(val)) {
        return (
          upperKey +
          val.map((arrEl) => `${upperKey}${canonicalizeEtaDocument(arrEl)}`).join('')
        );
      }
      return upperKey + canonicalizeEtaDocument(val);
    })
    .join('');
}

/**
 * Reconciles local ERP Tax Invoices (`Tawoos` / `PL`) with synced ETA Portal documents (`eta_portal_documents`).
 */
export function reconcileEtaAlignment(
  erpInvoices = [],
  portalDocs = [],
  {
    companyProfile = {},
    clientsMap = {},
    productsMap = {},
    barcodeSelectionsByDocId = {},
    nowMs = Date.now(),
    serverOffsetMs = 0,
  } = {}
) {
  const activeTaxDocs = sortIssuedInvoicesNewestFirst(
    (erpInvoices || []).filter((d) => {
      if (!d) return false;
      if (d.docType !== DOC_TYPES.TAWOOS && d.docType !== DOC_TYPES.PL) return false;
      const st = String(d.status || 'issued').toLowerCase();
      return st !== 'voided' && st !== 'superseded' && d.isLatestVersion !== false;
    })
  );

  const portalByUuid = new Map();
  const portalListByInternalId = new Map();
  (portalDocs || []).forEach((p) => {
    if (!p) return;
    if (p.uuid) portalByUuid.set(String(p.uuid), p);
    if (p.internalId) {
      const k = String(p.internalId).trim();
      if (!portalListByInternalId.has(k)) portalListByInternalId.set(k, []);
      portalListByInternalId.get(k).push(p);
    }
  });

  const STATUS_PRIORITY = {
    valid: 5,
    submitted: 4,
    rejected: 3,
    cancelled: 2,
    invalid: 1,
  };
  const pickBestPortalByInternalId = (serial) => {
    const list = portalListByInternalId.get(String(serial || '').trim()) || [];
    if (list.length === 0) return null;
    return [...list].sort(
      (a, b) =>
        (STATUS_PRIORITY[String(b.status || '').toLowerCase()] || 0) -
        (STATUS_PRIORITY[String(a.status || '').toLowerCase()] || 0)
    )[0];
  };

  const matchedPortalUuids = new Set();
  const counts = {
    totalErpTax: activeTaxDocs.length,
    totalErpValue: 0,
    valid: 0,
    validValue: 0,
    submitted: 0,
    submittedValue: 0,
    invalid: 0,
    invalidValue: 0,
    mismatch: 0,
    mismatchValue: 0,
    ready: 0,
    readyValue: 0,
    blocked: 0,
    blockedValue: 0,
    portalOnly: 0,
    portalOnlyValue: 0,
  };

  const erpEntries = activeTaxDocs.map((docItem) => {
    const client = docItem.clientId ? clientsMap?.[docItem.clientId] || null : null;
    const breakdown = extractInvoiceSubtotalBreakdown(docItem);
    const docValue = Number(breakdown.grandTotal || 0);
    counts.totalErpValue = round2(counts.totalErpValue + docValue);

    const docKey = docItem.id || docItem.docId || '';
    const readiness = evaluateEtaReadiness(docItem, {
      companyProfile,
      client,
      productsMap,
      barcodeSelections: barcodeSelectionsByDocId?.[docKey] || {},
      nowMs,
      serverOffsetMs,
    });
    const docEtaStatusRaw = String(docItem.etaStatus || 'not_submitted').toLowerCase();
    const uuidPortalMatch =
      (docItem.etaUuid && portalByUuid.get(String(docItem.etaUuid))) || null;
    // Only fall back to internalId lookup when docItem does not already have a verified/linked UUID
    const internalPortalMatch =
      !uuidPortalMatch &&
      docEtaStatusRaw !== 'valid' &&
      docEtaStatusRaw !== 'external_valid' &&
      docEtaStatusRaw !== 'external_mismatch' &&
      docItem.serialNo
        ? pickBestPortalByInternalId(docItem.serialNo)
        : null;
    const portalMatch = uuidPortalMatch || internalPortalMatch || null;
    if (portalMatch?.uuid) matchedPortalUuids.add(String(portalMatch.uuid));

    let effectiveEtaStatus = docEtaStatusRaw;
    if (uuidPortalMatch?.status) {
      const liveSt = String(uuidPortalMatch.status).toLowerCase();
      // Preserve external_valid / external_mismatch when ETA status itself is still valid
      if (
        (docEtaStatusRaw === 'external_valid' || docEtaStatusRaw === 'external_mismatch') &&
        liveSt === 'valid'
      ) {
        effectiveEtaStatus = docEtaStatusRaw;
      } else {
        effectiveEtaStatus = liveSt;
      }
    } else if (internalPortalMatch?.status) {
      effectiveEtaStatus = String(internalPortalMatch.status).toLowerCase();
    }

    let category = 'ready';
    if (effectiveEtaStatus === 'valid' || effectiveEtaStatus === 'external_valid') {
      category = 'valid';
      counts.valid += 1;
      counts.validValue = round2(counts.validValue + docValue);
    } else if (effectiveEtaStatus === 'external_mismatch') {
      category = 'external_mismatch';
      counts.mismatch += 1;
      counts.mismatchValue = round2(counts.mismatchValue + docValue);
    } else if (effectiveEtaStatus === 'submitted') {
      category = 'submitted';
      counts.submitted += 1;
      counts.submittedValue = round2(counts.submittedValue + docValue);
    } else if (
      effectiveEtaStatus === 'invalid' ||
      effectiveEtaStatus === 'rejected' ||
      effectiveEtaStatus === 'cancelled'
    ) {
      category = 'invalid';
      counts.invalid += 1;
      counts.invalidValue = round2(counts.invalidValue + docValue);
    } else if (readiness.ready) {
      category = 'ready';
      counts.ready += 1;
      counts.readyValue = round2(counts.readyValue + docValue);
    } else {
      category = 'blocked';
      counts.blocked += 1;
      counts.blockedValue = round2(counts.blockedValue + docValue);
    }

    return {
      docItem,
      client,
      breakdown,
      readiness,
      portalMatch,
      effectiveEtaStatus,
      category,
    };
  });

  const validSerialSet = new Set();
  erpEntries.forEach((e) => {
    if (e.category === 'valid' && e.docItem?.serialNo) {
      validSerialSet.add(String(e.docItem.serialNo).trim().toLowerCase());
    }
  });
  (portalDocs || []).forEach((p) => {
    if (String(p?.status || '').toLowerCase() === 'valid' && p?.internalId) {
      validSerialSet.add(String(p.internalId).trim().toLowerCase());
    }
  });

  const portalOnlyDocs = (portalDocs || [])
    .filter((p) => p?.uuid && !matchedPortalUuids.has(String(p.uuid)))
    .map((p) => {
      const pStatus = String(p?.status || '').toLowerCase();
      const pSerial = String(p?.internalId || '').trim().toLowerCase();
      const isSupersededByValid =
        pStatus !== 'valid' && Boolean(pSerial) && validSerialSet.has(pSerial);
      return {
        ...p,
        isSupersededByValid,
      };
    })
    .sort((a, b) => Number(Boolean(a.isSupersededByValid)) - Number(Boolean(b.isSupersededByValid)));

  counts.portalOnly = portalOnlyDocs.length;
  counts.portalOnlyValue = round2(
    portalOnlyDocs.reduce(
      (sum, p) => (p.isSupersededByValid ? sum : sum + Number(p?.total || 0)),
      0
    )
  );

  counts.needsAction = Math.max(0, counts.totalErpTax - counts.valid);
  counts.needsActionValue = round2(Math.max(0, counts.totalErpValue - counts.validValue));

  return {
    erpEntries,
    portalOnlyDocs,
    counts,
  };
}

/**
 * Concise, language-matched ETA status chip label used across ETA alignment tables.
 */
export function getConciseEtaStatusLabel(effectiveEtaStatus, category = 'ready', isAr = true) {
  const st = String(effectiveEtaStatus || '').toLowerCase();
  const labels = {
    valid: isAr ? 'صالح' : 'Valid',
    external_valid: isAr ? 'صالح (خارجي)' : 'External Valid',
    external_mismatch: isAr ? 'تعارض مع ETA' : 'External Mismatch',
    submitted: isAr ? 'مُرسل' : 'Submitted',
    rejected: isAr ? 'مرفوض من العميل' : 'Client Rejected',
    cancelled: isAr ? 'ملغي' : 'Cancelled',
    invalid: isAr ? 'مرفوض' : 'Invalid',
    blocked: isAr ? 'غير مكتمل' : 'Blocked',
    ready: isAr ? 'جاهز' : 'Ready',
  };
  if (labels[st]) return labels[st];
  if (category === 'blocked') return labels.blocked;
  return labels.ready;
}
