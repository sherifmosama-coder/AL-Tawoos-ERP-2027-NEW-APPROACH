/**
 * Printable A4 AR/EN Invoice & Delivery Note HTML Builder
 *
 * Strictly enforces ERP Print Design Standards:
 *  - Crisp Light-Fill / Dark-Ink print palette (#ffffff canvas, #0f172a ink, #f8fafc/#f1f5f9 tinted fills)
 *  - Zero hardcoded company names or tax numbers — consumes dynamic `companyProfile` (`useCompanyProfile`)
 *  - Bilingual AR (RTL) / EN (LTR) layout with Tajawal font & numeric tabular alignment
 *  - A4 portrait with print-time auto-fit scale safeguard floored at `0.78`
 *  - Distinct presentation for Tax Invoice (Tawoos / PL: 14% vs 0% VAT grouping, 3-layer discounts, diluted unit price)
 *    vs Delivery Note (operational dispatch/signatures, disclaimer, optional Hide Bonus)
 */

import { DOC_TYPES, formatSerialWithPrefix } from './salesInvoicingEngine.js';
import { getCompanyLogoSrc } from './brandLogos.js';

const escapeHtml = (val) => {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const fmtNum = (n, decimals = 2) => {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return decimals === 0 ? '0' : '0.00';
  return decimals === 0 ? String(Math.round(num)) : num.toFixed(decimals);
};

const fmtMoney = (n) => {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return '0.00';
  return num < 0 ? `(${Math.abs(num).toFixed(2)})` : num.toFixed(2);
};

const fmtPct = (n) => {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  return num.toFixed(2).replace(/\.?0+$/, '');
};

const resolveEffectiveDiscountPct = (explicitPct, amount, baseTotal) => {
  const exp = Number(explicitPct || 0);
  if (Number.isFinite(exp) && exp > 0) return exp;
  const amt = Math.abs(Number(amount || 0));
  const base = Number(baseTotal || 0);
  if (amt > 0 && base > 0) return (amt / base) * 100;
  return 0;
};

// GS1 / ISO-15420 EAN-13 encoding tables
const EAN13_L_CODES = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];
const EAN13_G_CODES = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
];
const EAN13_R_CODES = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
];
const EAN13_PARITY_PATTERNS = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];

/**
 * Checks whether a barcode string is a valid 13-digit EAN-13 code (including GS1 check digit).
 */
export function isValidEan13(raw) {
  const clean = String(raw ?? '').trim();
  if (!/^\d{13}$/.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = clean.charCodeAt(i) - 48;
    sum += d * (i % 2 === 0 ? 1 : 3);
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  return clean.charCodeAt(12) - 48 === expectedCheck;
}

/**
 * Generates a scannable, crisp vector SVG for a valid 13-digit EAN-13 barcode.
 * Returns null if `raw` is not EAN-13 compliant.
 */
export function renderEan13BarcodeSvg(raw) {
  const clean = String(raw ?? '').trim();
  if (!isValidEan13(clean)) return null;

  const firstDigit = Number(clean[0]);
  const parity = EAN13_PARITY_PATTERNS[firstDigit];
  let bits = '101'; // Left guard (modules 0..2)

  for (let i = 1; i <= 6; i += 1) {
    const d = Number(clean[i]);
    bits += parity[i - 1] === 'L' ? EAN13_L_CODES[d] : EAN13_G_CODES[d];
  }

  bits += '01010'; // Center guard (modules 45..49)

  for (let i = 7; i <= 12; i += 1) {
    const d = Number(clean[i]);
    bits += EAN13_R_CODES[d];
  }

  bits += '101'; // Right guard (modules 92..94)

  const quietLeft = 11;
  const quietRight = 8;
  const totalWidth = quietLeft + bits.length + quietRight; // 114
  const dataBarHeight = 27;
  const guardBarHeight = 32;

  const isGuardBit = (idx) => idx < 3 || (idx >= 45 && idx < 50) || idx >= 92;

  const rects = [];
  let runStart = -1;
  let runGuard = false;
  for (let i = 0; i <= bits.length; i += 1) {
    const isOne = i < bits.length && bits[i] === '1';
    const currGuard = i < bits.length && isGuardBit(i);
    if (isOne && runStart === -1) {
      runStart = i;
      runGuard = currGuard;
    } else if (isOne && currGuard !== runGuard) {
      const h = runGuard ? guardBarHeight : dataBarHeight;
      rects.push(`<rect x="${quietLeft + runStart}" y="2" width="${i - runStart}" height="${h}" fill="#000000" />`);
      runStart = i;
      runGuard = currGuard;
    } else if (!isOne && runStart !== -1) {
      const h = runGuard ? guardBarHeight : dataBarHeight;
      rects.push(`<rect x="${quietLeft + runStart}" y="2" width="${i - runStart}" height="${h}" fill="#000000" />`);
      runStart = -1;
    }
  }

  const leftDigits = clean.slice(1, 7);
  const rightDigits = clean.slice(7, 13);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 41" width="114" height="41" class="ean13-svg" role="img" aria-label="EAN-13 ${escapeHtml(clean)}" shape-rendering="crispEdges">
    <rect x="0" y="0" width="${totalWidth}" height="41" fill="#ffffff" />
    ${rects.join('')}
    <text x="5.5" y="38.5" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="8" font-weight="700" fill="#0f172a">${escapeHtml(clean[0])}</text>
    <text x="35" y="38.5" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="8" font-weight="700" letter-spacing="0.4" fill="#0f172a">${escapeHtml(leftDigits)}</text>
    <text x="82" y="38.5" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="8" font-weight="700" letter-spacing="0.4" fill="#0f172a">${escapeHtml(rightDigits)}</text>
  </svg>`;
}

function renderInvoiceBarcodeCellContent(raw) {
  const clean = String(raw ?? '').trim();
  if (!clean) return '<span class="barcode-text">—</span>';
  const svg = renderEan13BarcodeSvg(clean);
  if (svg) return `<div class="ean13-wrap">${svg}</div>`;
  return `<span class="barcode-text">${escapeHtml(clean)}</span>`;
}

/**
 * Generates self-contained printable A4 HTML for an invoice or delivery note snapshot.
 */
export function renderInvoiceDocumentHtml(model, companyProfile = {}, options = {}) {
  const m = model || {};
  const lang = (options.lang || m.lang) === 'en' ? 'en' : 'ar';
  const isAr = lang === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const docType = m.docType || DOC_TYPES.TAWOOS;
  const isDN = docType === DOC_TYPES.DELIVERY_NOTE;
  const isVoided =
    Boolean(options.isVoided) || String(m.status || '').toLowerCase() === 'voided';
  const hideBonus =
    options.hideBonus !== undefined ? Boolean(options.hideBonus) : Boolean(m.hideBonus);

  // Dynamic Company Profile (fallback to frozen seller snapshot when historical)
  const profile = companyProfile && Object.keys(companyProfile).length > 0 ? companyProfile : {};
  const sellerName = isAr
    ? profile.tradeNameAr || m.seller?.nameAr || profile.legalName || m.seller?.legalName || ''
    : profile.tradeNameEn || m.seller?.nameEn || profile.legalName || m.seller?.legalName || '';
  const sellerTaxCard = profile.taxCardNumber || m.seller?.taxCardNumber || '';
  const sellerCr = profile.commercialRegister || m.seller?.commercialRegister || '';
  const sellerAddress = profile.registeredAddress || m.seller?.address || '';
  const sellerPhone = profile.contactPhone || m.seller?.phone || '';
  const originUrl =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '';
  const defaultLogoUrl = getCompanyLogoSrc(isAr, originUrl);
  const rawProfileLogo = profile.logoUrl || profile.logoDataUrl || m.seller?.logoUrl || '';
  const sellerLogo =
    !isAr && (!rawProfileLogo || rawProfileLogo.endsWith('/logo.svg'))
      ? defaultLogoUrl
      : rawProfileLogo || defaultLogoUrl;

  const buyer = m.buyer || {};
  const buyerName = isAr ? buyer.nameAr || buyer.nameEn || '—' : buyer.nameEn || buyer.nameAr || '—';

  const formattedSerial = formatSerialWithPrefix(m.serialNo || '', docType, profile);
  const serialDisplayText = formattedSerial
    ? /^[A-Za-z]/.test(formattedSerial)
      ? formattedSerial
      : `#${formattedSerial}`
    : '—';

  const labels = {
    docTitle: isDN
      ? isAr
        ? 'إذن تسليم بضاعة'
        : 'DELIVERY NOTE'
      : isAr
        ? 'فاتورة مبيعات'
        : 'Sales Invoice',
    serialDisplay: serialDisplayText,
    date: isAr ? 'التاريخ' : 'Invoice Date',
    orderRef: isAr ? 'أمر بيع #' : 'Sales Order #',
    tripRef: isAr ? 'تحميل #' : 'Trip #',
    poRef: isAr ? 'PO العميل #' : 'Customer PO #',
    sellerBox: isAr ? 'بيانات البائع' : 'Seller',
    buyerBox: isAr ? 'بيانات المشتري' : 'Buyer',
    taxReg: isAr ? 'التسجيل الضريبي' : 'VAT Reg #',
    crNum: isAr ? 'السجل التجاري' : 'Commercial Reg #',
    branch: isAr ? 'الفرع' : 'Branch',
    address: isAr ? 'العنوان' : 'Address',
    contact: isAr ? 'المسؤول' : 'Contact',
    phone: isAr ? 'الهاتف' : 'Phone',
    item: isAr ? 'الصنف / الوصف' : 'Product / Description',
    barcode: isAr ? 'الباركود' : 'Barcode',
    unit: isAr ? 'الوحدة' : 'Unit',
    qty: isAr ? 'الكمية' : 'Qty',
    bonus: isAr ? 'البونص' : 'Bonus',
    unitPrice: isAr ? 'سعر الوحدة' : 'Unit Price',
    total: isAr ? 'الإجمالي' : 'Total',
    promoDiscount: isAr ? 'خصم ترويجي' : 'Promo Discount',
    contractDiscount: isAr ? 'خصم فاتورة' : 'Invoice Discount',
    manualDiscount: isAr ? 'خصم إضافي' : 'Additional Discount',
    netPriceAfterDiscount: isAr ? 'السعر الصافي بعد الخصم' : 'Net Price after Discount',
    sub14: isAr ? 'خاضع 14%' : 'Taxable (14% VAT)',
    sub0: isAr ? 'معفى 0%' : 'Exempt (0% VAT)',
    grossTotal: isAr ? 'الإجمالي قبل الخصم' : 'Gross Total',
    netPreTax: isAr ? 'الصافي قبل الضريبة' : 'Net Before Tax',
    vat14: isAr ? 'ضريبة ق.م (14%)' : 'VAT (14%)',
    wht1: isAr ? 'خصم أ.ت.ص (1%)' : 'WHT (1%)',
    grandTotal: isAr ? 'الإجمالي المستحق (ج.م)' : 'Grand Total (EGP)',
    notes: isAr ? 'ملاحظات' : 'Notes',
    truck: isAr ? 'السيارة' : 'Truck',
    driver: isAr ? 'السائق' : 'Driver',
    salesRep: isAr ? 'المندوب' : 'Sales Rep',
    receiver: isAr ? 'المستلم' : 'Receiver',
    storekeeper: isDN
      ? isAr
        ? 'المخزن / الحسابات'
        : 'Warehouse / Accounting'
      : isAr
        ? 'الحسابات / الاعتماد'
        : 'Authorized Signatory',
    dnDisclaimer: isAr
      ? 'إذن تسليم بضاعة — ليس فاتورة ضريبية'
      : 'Delivery Note — Not a Tax Invoice',
    voidWatermark: isAr ? 'ملغي — VOID' : 'VOIDED DOCUMENT',
    deepLinkHint: isAr ? 'مرجع' : 'Ref',
    versionLabel: `v${Number(m.version || 1)}`,
    cashSalesTag: isAr ? 'بيع نقدي' : 'Cash Sales',
    splitLoadTag: isAr ? 'تحميل مجزأ' : 'Split-Load',
  };

  const lines = Array.isArray(m.lines) ? m.lines : [];
  const totals = m.totals || {};
  const hasAnyBonusInLines = lines.some((l) => Number(l.bonus || 0) > 0);
  const showDnBonusCol = isDN && hasAnyBonusInLines && !hideBonus;

  let tableBodyHtml = '';

  if (isDN) {
    if (lines.length === 0) {
      tableBodyHtml = `<tr><td colspan="${showDnBonusCol ? 7 : 6}" class="empty-cell">${isAr ? 'لا توجد بنود' : 'No line items'}</td></tr>`;
    } else {
      tableBodyHtml = lines
        .map((line, i) => {
          const itemName = isAr ? line.nameAr || line.nameEn : line.nameEn || line.nameAr;
          const unitLabel = isAr ? line.unitAr || 'كرتونة' : line.unitEn || 'Carton';
          const grossLine = Number(line.grossLineTotal ?? 0);
          const paidQty = Number(line.qty || 0);
          const promoAmt = Number(line.promotionalDiscountAmount || 0);
          const contractAmt = Number(line.contractDiscountAmount || 0);
          const manualAmt = Number(line.manualDiscountAmount || 0);
          const showPromo = Boolean(line.hasPromotionalDiscount && promoAmt > 0);
          const showContract = Boolean(line.hasContractDiscount && contractAmt > 0);
          const showManual = Boolean(line.hasManualDiscount && manualAmt > 0);
          const hasAnyLineDisc = showPromo || showContract || showManual;
          const totalLineDisc = promoAmt + contractAmt + manualAmt;
          const netLineTotal = Number(
            line.netAmount !== undefined && line.netAmount !== null
              ? line.netAmount
              : Math.max(0, grossLine - totalLineDisc)
          );
          const netUnitPrice = paidQty > 0 ? netLineTotal / paidQty : 0;
          const dnLabelColspan = showDnBonusCol ? 4 : 3;

          let out = `
            <tr>
              <td class="num-cell muted">${i + 1}</td>
              <td class="item-cell">
                <div class="item-name">${escapeHtml(itemName)}</div>
                ${line.productCode ? `<div class="item-code">${escapeHtml(line.productCode)}</div>` : ''}
              </td>
              <td>${escapeHtml(unitLabel)}</td>
              <td class="num-cell strong">${fmtNum(paidQty, 0)}</td>
              ${showDnBonusCol ? `<td class="num-cell bonus-cell">${Number(line.bonus || 0) > 0 ? `+${fmtNum(line.bonus, 0)}` : '—'}</td>` : ''}
              <td class="num-cell">${fmtNum(line.baseUnitPrice, 2)}</td>
              <td class="num-cell strong">${fmtNum(grossLine, 2)}</td>
            </tr>
          `;

          if (showPromo) {
            const promoPct = resolveEffectiveDiscountPct(line.promotionalDiscountPct, promoAmt, grossLine);
            const perUnit = paidQty > 0 ? -promoAmt / paidQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="${dnLabelColspan}" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.promoDiscount} (${fmtPct(promoPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-promoAmt)}</td>
              </tr>
            `;
          }
          if (showContract) {
            const contractBase = Math.max(0, grossLine - promoAmt);
            const contractPct = resolveEffectiveDiscountPct(
              line.contractDiscountPct,
              contractAmt,
              contractBase > 0 ? contractBase : grossLine
            );
            const perUnit = paidQty > 0 ? -contractAmt / paidQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="${dnLabelColspan}" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.contractDiscount} (${fmtPct(contractPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-contractAmt)}</td>
              </tr>
            `;
          }
          if (showManual) {
            const manualBase = Math.max(0, grossLine - promoAmt - contractAmt);
            const manualPct = resolveEffectiveDiscountPct(
              line.manualDiscountPct,
              manualAmt,
              manualBase > 0 ? manualBase : grossLine
            );
            const perUnit = paidQty > 0 ? -manualAmt / paidQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="${dnLabelColspan}" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.manualDiscount} (${fmtPct(manualPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-manualAmt)}</td>
              </tr>
            `;
          }
          if (hasAnyLineDisc) {
            out += `
              <tr class="net-after-discount-row">
                <td></td>
                <td colspan="${dnLabelColspan}" class="net-after-discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.netPriceAfterDiscount}</td>
                <td class="num-cell net-after-discount-val">${fmtNum(netUnitPrice, 2)}</td>
                <td class="num-cell net-after-discount-val">${fmtNum(netLineTotal, 2)}</td>
              </tr>
            `;
          }

          return out;
        })
        .join('');
    }
  } else {
    // TAX INVOICE: grouped by 14% VAT vs 0% Exempt/Zero-rated
    const lines14 = lines.filter((l) => Number(l.vatRate || 0) > 0);
    const lines0 = lines.filter((l) => Number(l.vatRate || 0) === 0);

    const renderGroupRows = (groupLines, groupLabel, groupSubtotal) => {
      let runningIdx = 0;
      const rows = groupLines
        .map((line) => {
          runningIdx += 1;
          const itemName = isAr ? line.nameAr || line.nameEn : line.nameEn || line.nameAr;
          const unitLabel = isAr ? line.unitAr || 'كرتونة' : line.unitEn || 'Carton';
          const adjUnitPrice =
            line.adjustedUnitPrice !== undefined
              ? Number(line.adjustedUnitPrice)
              : Number(line.baseUnitPrice || 0);
          const displayQty = Number(line.totalQty ?? line.qty ?? 0);
          const grossLine = Number(line.grossLineTotal ?? 0);

          let out = `
            <tr>
              <td class="num-cell muted">${runningIdx}</td>
              <td class="item-cell">
                <div class="item-name">${escapeHtml(itemName)}</div>
                <div class="item-sub">
                  ${line.productCode ? `<span class="item-code">${escapeHtml(line.productCode)}</span>` : ''}
                  ${line.bonus > 0 ? `<span class="bonus-hint">${isAr ? `(شامل بونص ${line.bonus})` : `(incl. ${line.bonus} bonus)`}</span>` : ''}
                </div>
              </td>
              <td class="barcode-cell">${renderInvoiceBarcodeCellContent(line.barcode)}</td>
              <td>${escapeHtml(unitLabel)}</td>
              <td class="num-cell strong">${fmtNum(displayQty, 0)}</td>
              <td class="num-cell">${fmtNum(adjUnitPrice, 2)}</td>
              <td class="num-cell strong">${fmtNum(grossLine, 2)}</td>
            </tr>
          `;

          const promoAmt = Number(line.promotionalDiscountAmount || 0);
          const contractAmt = Number(line.contractDiscountAmount || 0);
          const manualAmt = Number(line.manualDiscountAmount || 0);
          const showPromo = Boolean(line.hasPromotionalDiscount && promoAmt > 0);
          const showContract = Boolean(line.hasContractDiscount && contractAmt > 0);
          const showManual = Boolean(line.hasManualDiscount && manualAmt > 0);
          const hasAnyLineDisc = showPromo || showContract || showManual;

          if (showPromo) {
            const promoPct = resolveEffectiveDiscountPct(line.promotionalDiscountPct, promoAmt, grossLine);
            const perUnit = displayQty > 0 ? -promoAmt / displayQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="4" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.promoDiscount} (${fmtPct(promoPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-promoAmt)}</td>
              </tr>
            `;
          }
          if (showContract) {
            const contractBase = Math.max(0, grossLine - promoAmt);
            const contractPct = resolveEffectiveDiscountPct(
              line.contractDiscountPct,
              contractAmt,
              contractBase > 0 ? contractBase : grossLine
            );
            const perUnit = displayQty > 0 ? -contractAmt / displayQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="4" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.contractDiscount} (${fmtPct(contractPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-contractAmt)}</td>
              </tr>
            `;
          }
          if (showManual) {
            const manualBase = Math.max(0, grossLine - promoAmt - contractAmt);
            const manualPct = resolveEffectiveDiscountPct(
              line.manualDiscountPct,
              manualAmt,
              manualBase > 0 ? manualBase : grossLine
            );
            const perUnit = displayQty > 0 ? -manualAmt / displayQty : 0;
            out += `
              <tr class="discount-row">
                <td></td>
                <td colspan="4" class="discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.manualDiscount} (${fmtPct(manualPct)}%)</td>
                <td class="num-cell discount-val">${fmtMoney(perUnit)}</td>
                <td class="num-cell discount-val">${fmtMoney(-manualAmt)}</td>
              </tr>
            `;
          }
          if (hasAnyLineDisc) {
            const totalLineDisc = promoAmt + contractAmt + manualAmt;
            const netLineTotal = Number(
              line.netAmount !== undefined && line.netAmount !== null
                ? line.netAmount
                : Math.max(0, grossLine - totalLineDisc)
            );
            const netUnitPrice = displayQty > 0 ? netLineTotal / displayQty : 0;
            out += `
              <tr class="net-after-discount-row">
                <td></td>
                <td colspan="4" class="net-after-discount-label"><span class="discount-arrow" aria-hidden="true">↳</span>${labels.netPriceAfterDiscount}</td>
                <td class="num-cell net-after-discount-val">${fmtNum(netUnitPrice, 2)}</td>
                <td class="num-cell net-after-discount-val">${fmtNum(netLineTotal, 2)}</td>
              </tr>
            `;
          }
          return out;
        })
        .join('');

      return `${rows}
        <tr class="subtotal-row">
          <td colspan="6" class="subtotal-label">${escapeHtml(groupLabel)}</td>
          <td class="num-cell subtotal-val">${fmtNum(groupSubtotal, 2)}</td>
        </tr>
      `;
    };

    if (lines.length === 0) {
      tableBodyHtml = `<tr><td colspan="7" class="empty-cell">${isAr ? 'لا توجد بنود ضريبية' : 'No tax invoice items'}</td></tr>`;
    } else {
      if (lines14.length > 0) {
        const sub14 = lines14.reduce((s, l) => s + Number(l.netAmount || 0), 0);
        tableBodyHtml += renderGroupRows(lines14, labels.sub14, sub14);
      }
      if (lines0.length > 0) {
        const sub0 = lines0.reduce((s, l) => s + Number(l.netAmount || 0), 0);
        tableBodyHtml += renderGroupRows(lines0, labels.sub0, sub0);
      }
    }
  }

  // Crisp Black/White laser-printer friendly palette (zero tinted/purple fills)
  const accentBg = '#ffffff';
  const accentBorder = '#334155';
  const accentInk = '#0f172a';

  return `<!doctype html>
<html dir="${dir}" lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(labels.docTitle)} #${escapeHtml(m.serialNo || '')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      margin: 0;
      padding: 0;
      background: #f1f5f9;
      color: #0f172a;
      font-family: 'Tajawal', system-ui, -apple-system, sans-serif;
      font-size: 12px;
      line-height: 1.45;
    }
    .sheet {
      width: 190mm;
      min-height: 277mm;
      margin: 12px auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 12mm 11mm;
      position: relative;
      box-shadow: 0 4px 18px rgba(15, 23, 42, 0.08);
    }
    ${
      isVoided
        ? `.void-stamp {
            position: fixed;
            top: 44%;
            left: 50%;
            transform: translate(-50%, -50%) rotate(-24deg);
            font-size: 46px;
            font-weight: 900;
            color: rgba(190, 18, 60, 0.16);
            border: 5px solid rgba(190, 18, 60, 0.22);
            padding: 10px 28px;
            border-radius: 14px;
            pointer-events: none;
            z-index: 50;
            letter-spacing: 2px;
          }`
        : ''
    }
    /* Monochrome Laser-Friendly Letterhead */
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: stretch;
      gap: 14px;
      padding: 12px 14px;
      background: ${accentBg};
      border: 1.5px solid ${accentBorder};
      border-radius: 10px;
      margin-bottom: 14px;
    }
    .brand-col {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
      flex: 1.3;
    }
    .brand-logo {
      height: 46px;
      width: auto;
      max-width: 140px;
      object-fit: contain;
      background: #ffffff;
      display: block;
    }
    .seller-title {
      font-size: 16px;
      font-weight: 900;
      color: #0f172a;
      margin: 0 0 2px 0;
    }
    .seller-meta {
      font-size: 10.5px;
      color: #475569;
    }
    .doc-badge-col {
      text-align: end;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: flex-end;
      gap: 4px;
    }
    .doc-type-title {
      font-size: 18px;
      font-weight: 900;
      color: ${accentInk};
      margin: 0;
    }
    .serial-pill {
      display: inline-block;
      background: #ffffff;
      border: 1.5px solid ${accentBorder};
      color: #0f172a;
      padding: 5px 12px;
      border-radius: 8px;
      font-size: 15px;
      font-weight: 900;
      line-height: 1.35;
      font-variant-numeric: tabular-nums;
    }
    .version-chip {
      display: inline-block;
      font-size: 10px;
      font-weight: 800;
      background: #f1f5f9;
      color: #334155;
      border: 1px solid #cbd5e1;
      padding: 1px 6px;
      margin-inline-start: 6px;
      border-radius: 999px;
      vertical-align: middle;
    }
    .tag-row {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      justify-content: flex-end;
    }
    .mini-chip {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      padding: 3px 8px;
      line-height: 1.35;
      border-radius: 5px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      color: #1e293b;
    }
    .parties-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-bottom: 14px;
    }
    .info-card {
      background: #ffffff;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      overflow: hidden;
    }
    .info-card-hdr {
      background: #ffffff;
      border-bottom: 1px solid #94a3b8;
      padding: 5px 10px;
      font-size: 10.5px;
      font-weight: 800;
      color: #0f172a;
      text-transform: uppercase;
    }
    .info-card-body {
      padding: 8px 10px;
      font-size: 11.5px;
      color: #1e293b;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 10px;
    }
    .lbl { color: #64748b; font-weight: 600; font-size: 10.5px; }
    .val { color: #0f172a; font-weight: 800; }
    .ltr-num { direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums; display: inline-block; }

    .table-wrap {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 14px;
    }
    table.items-table {
      width: 100%;
      border-collapse: collapse;
    }
    table.items-table thead th {
      background: #ffffff;
      color: #0f172a;
      border-bottom: 1.5px solid #0f172a;
      padding: 7px 6px;
      font-size: 11px;
      font-weight: 800;
      text-align: center;
    }
    table.items-table tbody td {
      border-bottom: 1px solid #e2e8f0;
      padding: 6px;
      font-size: 11.5px;
      text-align: center;
      vertical-align: middle;
    }
    .item-cell { text-align: start !important; min-width: 145px; }
    .item-name { font-weight: 800; color: #0f172a; }
    .item-sub { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 1px; }
    .item-code { font-size: 9.5px; font-family: ui-monospace, monospace; color: #64748b; }
    .bonus-hint { font-size: 9.5px; color: #047857; font-weight: 700; }
    .bonus-cell { color: #047857; font-weight: 800; }
    .barcode-cell { text-align: center !important; vertical-align: middle !important; direction: ltr; padding: 3px 4px !important; }
    .ean13-wrap { display: inline-flex; align-items: center; justify-content: center; background: #ffffff; }
    .ean13-svg { display: block; width: 114px; height: 41px; }
    .barcode-text { font-family: ui-monospace, monospace; font-size: 10px; color: #475569; direction: ltr; unicode-bidi: isolate; display: inline-block; }
    .num-cell { font-variant-numeric: tabular-nums; direction: ltr; }
    .strong { font-weight: 800; color: #0f172a; }
    .muted { color: #64748b; }
    .empty-cell { padding: 24px !important; color: #64748b; font-weight: 700; }

    .discount-row td {
      background: #ffffff;
      border-bottom: 1px solid #cbd5e1 !important;
      padding: 4px 6px !important;
      font-size: 10.5px !important;
    }
    .discount-label { text-align: start !important; color: #334155; font-weight: 700; padding-inline-start: 18px !important; }
    .discount-arrow { display: inline-block; margin-inline-end: 5px; font-style: normal; }
    [dir="rtl"] .discount-arrow { transform: scaleX(-1); }
    .discount-val { color: #0f172a; font-weight: 800; }

    .net-after-discount-row td {
      background: #f8fafc;
      border-top: 1px dashed #94a3b8 !important;
      border-bottom: 1.5px solid #cbd5e1 !important;
      padding: 4px 6px !important;
      font-size: 10.5px !important;
    }
    .net-after-discount-label { text-align: start !important; color: #0f172a; font-weight: 800; padding-inline-start: 18px !important; }
    .net-after-discount-val { color: #0f172a; font-weight: 900; }

    .subtotal-row td {
      background: #ffffff;
      border-top: 1.5px solid #475569 !important;
      border-bottom: 1.5px solid #0f172a !important;
      padding: 6px 8px !important;
    }
    .subtotal-label { text-align: end !important; font-weight: 800; color: #0f172a; font-size: 11px !important; }
    .subtotal-val { font-weight: 900; color: #0f172a; }

    .bottom-grid {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 14px;
    }
    .notes-box {
      flex: 1;
      background: #ffffff;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 11px;
    }
    .tafqeet-box {
      margin-top: 8px;
      padding: 6px 10px;
      background: #ffffff;
      border: 1px solid #475569;
      border-radius: 6px;
      color: #0f172a;
      font-weight: 800;
      font-size: 11px;
    }
    .totals-card {
      width: 280px;
      background: #ffffff;
      border: 1px solid #475569;
      border-radius: 8px;
      overflow: hidden;
    }
    table.totals-table {
      width: 100%;
      border-collapse: collapse;
    }
    table.totals-table td {
      padding: 6px 10px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11.5px;
    }
    table.totals-table td:last-child {
      text-align: end;
      font-variant-numeric: tabular-nums;
      font-weight: 800;
    }
    table.totals-table tr.grand-row td {
      background: #ffffff;
      color: #0f172a;
      border-top: 2px solid #0f172a;
      border-bottom: none;
      font-size: 13.5px;
      font-weight: 900;
      padding: 8px 10px;
    }

    .dn-disclaimer {
      background: #ffffff;
      border: 1.5px solid #334155;
      color: #0f172a;
      border-radius: 8px;
      padding: 8px 12px;
      text-align: center;
      font-weight: 800;
      font-size: 11px;
      margin-bottom: 18px;
    }
    .signatures-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-top: 20px;
    }
    .sig-line {
      border-top: 1px dashed #94a3b8;
      padding-top: 6px;
      text-align: center;
      font-size: 11.5px;
      font-weight: 700;
      color: #334155;
    }
    .doc-footer {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9.5px;
      color: #64748b;
    }

    @media print {
      html, body { background: #ffffff !important; }
      .sheet {
        margin: 0;
        width: 100%;
        min-height: auto;
        border: none;
        box-shadow: none;
        padding: 0;
      }
    }
  </style>
</head>
<body>
  ${isVoided ? `<div class="void-stamp">${labels.voidWatermark}</div>` : ''}
  <div id="print-sheet" class="sheet">
    <!-- Document Header (Anonymous for Delivery Note; Dynamic Company Letterhead for Tax Invoices) -->
    <div class="doc-header">
      ${
        isDN
          ? `<div class="brand-col">
              <div>
                <h1 class="doc-type-title" style="margin:0;">${escapeHtml(labels.docTitle)}</h1>
              </div>
            </div>`
          : `<div class="brand-col">
              ${sellerLogo ? `<img src="${escapeHtml(sellerLogo)}" alt="logo" class="brand-logo" />` : ''}
              <div>
                <h2 class="seller-title">${escapeHtml(sellerName || (isAr ? 'بيانات الشركة' : 'Company Profile'))}</h2>
                <div class="seller-meta">
                  ${sellerTaxCard ? `<span>${labels.taxReg}: <strong class="ltr-num">${escapeHtml(sellerTaxCard)}</strong></span>` : ''}
                  ${sellerCr ? `<span> • ${labels.crNum}: <strong class="ltr-num">${escapeHtml(sellerCr)}</strong></span>` : ''}
                </div>
                ${sellerAddress ? `<div class="seller-meta">${escapeHtml(sellerAddress)}</div>` : ''}
                ${sellerPhone ? `<div class="seller-meta ltr-num">${escapeHtml(sellerPhone)}</div>` : ''}
              </div>
            </div>`
      }

      <div class="doc-badge-col">
        ${!isDN ? `<h1 class="doc-type-title">${escapeHtml(labels.docTitle)}</h1>` : ''}
        <div class="serial-pill">
          <span class="ltr-num">${escapeHtml(labels.serialDisplay)}</span>
          ${Number(m.version || 1) > 1 ? `<span class="version-chip">${escapeHtml(labels.versionLabel)}</span>` : ''}
        </div>
        <div class="tag-row">
          <span class="mini-chip">${labels.date}: <span class="ltr-num">${escapeHtml(m.invoiceDate || '')}</span></span>
          ${m.cashSales ? `<span class="mini-chip">${escapeHtml(labels.cashSalesTag)}</span>` : ''}
          ${m.isSplitLoad ? `<span class="mini-chip">${escapeHtml(labels.splitLoadTag)}</span>` : ''}
        </div>
      </div>
    </div>

    <!-- Parties & Reference Metadata -->
    <div class="parties-grid">
      <div class="info-card">
        <div class="info-card-hdr">${escapeHtml(labels.buyerBox)}</div>
        <div class="info-card-body">
          <div class="val" style="font-size:13px; margin-bottom:4px;">${escapeHtml(buyerName)}</div>
          ${buyer.branchName ? `<div><span class="lbl">${labels.branch}:</span> ${escapeHtml(buyer.branchName)}</div>` : ''}
          ${
            isDN
              ? (() => {
                  const locText = [buyer.region, buyer.address].filter(Boolean).join(' — ');
                  const contactParts = [];
                  if (buyer.contactPerson) {
                    contactParts.push(`<span class="lbl">${labels.contact}:</span> ${escapeHtml(buyer.contactPerson)}`);
                  }
                  if (buyer.phone) {
                    contactParts.push(`<span class="lbl">${labels.phone}:</span> <span class="val ltr-num">${escapeHtml(buyer.phone)}</span>`);
                  }
                  return `
                    ${locText ? `<div><span class="lbl">${labels.address}:</span> ${escapeHtml(locText)}</div>` : ''}
                    ${contactParts.length > 0 ? `<div>${contactParts.join(' &bull; ')}</div>` : ''}
                  `;
                })()
              : buyer.address
                ? `<div><span class="lbl">${labels.address}:</span> ${escapeHtml(buyer.address)}</div>`
                : ''
          }
          ${!isDN && buyer.taxCard ? `<div><span class="lbl">${labels.taxReg}:</span> <span class="val ltr-num">${escapeHtml(buyer.taxCard)}</span></div>` : ''}
          ${!isDN && buyer.commercialRegister ? `<div><span class="lbl">${labels.crNum}:</span> <span class="val ltr-num">${escapeHtml(buyer.commercialRegister)}</span></div>` : ''}
        </div>
      </div>

      <div class="info-card">
        <div class="info-card-hdr">${escapeHtml(
          isDN
            ? isAr
              ? 'البيانات المرجعية والتشغيلية'
              : 'Order & Logistics Reference'
            : isAr
              ? 'البيانات المرجعية للطلب'
              : 'Order Reference'
        )}</div>
        <div class="info-card-body meta-grid">
          <div><span class="lbl">${labels.orderRef}:</span> <span class="val ltr-num">#${escapeHtml(m.orderNo || m.orderId || '—')}</span></div>
          <div><span class="lbl">${labels.poRef}:</span> <span class="val ltr-num">${escapeHtml(m.poNumber || '—')}</span></div>
          ${isDN && m.tripNumber ? `<div><span class="lbl">${labels.tripRef}:</span> <span class="val ltr-num">${escapeHtml(m.tripNumber)}</span></div>` : ''}
          ${isDN && m.truckName ? `<div><span class="lbl">${labels.truck}:</span> <span class="val">${escapeHtml(m.truckName)}</span></div>` : ''}
          ${isDN && m.driverName ? `<div><span class="lbl">${labels.driver}:</span> <span class="val">${escapeHtml(m.driverName)}</span></div>` : ''}
          ${isDN && m.salesRep ? `<div><span class="lbl">${labels.salesRep}:</span> <span class="val">${escapeHtml(m.salesRep)}</span></div>` : ''}
        </div>
      </div>
    </div>

    <!-- Line Items Table -->
    <div class="table-wrap">
      <table class="items-table">
        <thead>
          ${
            isDN
              ? `<tr>
                  <th style="width:34px;">#</th>
                  <th>${labels.item}</th>
                  <th>${labels.unit}</th>
                  <th>${labels.qty}</th>
                  ${showDnBonusCol ? `<th>${labels.bonus}</th>` : ''}
                  <th>${labels.unitPrice}</th>
                  <th>${labels.total}</th>
                </tr>`
              : `<tr>
                  <th style="width:34px;">#</th>
                  <th>${labels.item}</th>
                  <th>${labels.barcode}</th>
                  <th>${labels.unit}</th>
                  <th>${labels.qty}</th>
                  <th>${labels.unitPrice}</th>
                  <th>${labels.total}</th>
                </tr>`
          }
        </thead>
        <tbody>
          ${tableBodyHtml}
        </tbody>
      </table>
    </div>

    <!-- Totals & Notes -->
    <div class="bottom-grid">
      <div style="flex:1;">
        ${
          m.notes
            ? `<div class="notes-box">
                <div class="lbl" style="margin-bottom:3px;">${labels.notes}:</div>
                <div style="white-space:pre-wrap;">${escapeHtml(m.notes)}</div>
              </div>`
            : ''
        }
        ${
          isAr && totals.tafqeetAr
            ? `<div class="tafqeet-box">${escapeHtml(totals.tafqeetAr)}</div>`
            : ''
        }
      </div>

      <div class="totals-card">
        <table class="totals-table">
          ${
            totals.totalPromotionalDiscount > 0 ||
            totals.totalContractDiscount > 0 ||
            totals.totalManualDiscount > 0
              ? `<tr><td>${labels.grossTotal}</td><td class="ltr-num">${fmtNum(totals.grossSubtotal, 2)}</td></tr>`
              : ''
          }
          ${totals.totalPromotionalDiscount > 0 ? `<tr><td>${labels.promoDiscount}</td><td class="discount-val ltr-num">${fmtMoney(-totals.totalPromotionalDiscount)}</td></tr>` : ''}
          ${totals.totalContractDiscount > 0 ? `<tr><td>${labels.contractDiscount}</td><td class="discount-val ltr-num">${fmtMoney(-totals.totalContractDiscount)}</td></tr>` : ''}
          ${totals.totalManualDiscount > 0 ? `<tr><td>${labels.manualDiscount}</td><td class="discount-val ltr-num">${fmtMoney(-totals.totalManualDiscount)}</td></tr>` : ''}
          ${!isDN ? `<tr><td>${labels.netPreTax}</td><td class="ltr-num">${fmtNum(totals.netPreTaxTotal, 2)}</td></tr>` : ''}
          ${!isDN ? `<tr><td>${labels.vat14}</td><td class="ltr-num">${fmtNum(totals.vatTotal, 2)}</td></tr>` : ''}
          ${!isDN && Number(totals.whtTotal || 0) > 0 ? `<tr><td>${labels.wht1}</td><td class="discount-val ltr-num">${fmtMoney(-totals.whtTotal)}</td></tr>` : ''}
          <tr class="grand-row">
            <td>${labels.grandTotal}</td>
            <td class="ltr-num">${fmtNum(totals.grandTotal, 2)}</td>
          </tr>
        </table>
      </div>
    </div>

    ${isDN ? `<div class="dn-disclaimer">${escapeHtml(labels.dnDisclaimer)}</div>` : ''}

    <div class="signatures-row">
      <div class="sig-line">${escapeHtml(labels.storekeeper)}</div>
      <div class="sig-line">${escapeHtml(labels.receiver)}</div>
    </div>

    <div class="doc-footer">
      <span>${escapeHtml(labels.deepLinkHint)}: <strong class="ltr-num">${escapeHtml(m.qrDeepLink || `#sales_invoicing?highlight=${m.orderId || ''}`)}</strong></span>
      <span>${Number(m.version || 1) > 1 ? `${escapeHtml(labels.versionLabel)} • ` : ''}${escapeHtml(m.sourceOrderFingerprint || '')}</span>
    </div>
  </div>

  <!-- Auto-Fit A4 Scale Safeguard (floored at 0.78 per ERP standard) -->
  <script>
    (function fitA4() {
      try {
        var el = document.getElementById('print-sheet');
        if (!el) return;
        var maxH = 1040; // ~275mm at 96dpi inside 10mm A4 margins
        var h = el.scrollHeight;
        if (h > maxH) {
          var scale = Math.max(0.78, Math.min(1, maxH / h));
          el.style.zoom = scale.toFixed(3);
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;
}

/**
 * Opens a clean browser print window (with hidden-iframe fallback if popups are blocked)
 * for committed invoice/DN HTML.
 * Note: intentionally omits `noopener,noreferrer` so `win.document.write` never opens a blank tab.
 */
export function openInvoicePrintWindow(html, { documentTitle = '' } = {}) {
  if (typeof window === 'undefined' || !html) return null;

  const finalHtml = documentTitle
    ? html.replace(
        /<title>[\s\S]*?<\/title>/i,
        `<title>${escapeHtml(documentTitle)}</title>`
      )
    : html;

  const triggerPrintWhenReady = (targetWin, cleanupFn = null) => {
    if (!targetWin) return;
    const waitFonts =
      targetWin.document?.fonts?.ready && typeof targetWin.document.fonts.ready.then === 'function'
        ? Promise.race([
            targetWin.document.fonts.ready,
            new Promise((resolve) => setTimeout(resolve, 650)),
          ])
        : new Promise((resolve) => setTimeout(resolve, 300));

    waitFonts.finally(() => {
      const imgs = Array.from(targetWin.document?.images || []);
      const waitImages =
        imgs.length > 0
          ? Promise.race([
              Promise.all(
                imgs.map((img) =>
                  img.complete
                    ? Promise.resolve()
                    : new Promise((resolve) => {
                        img.addEventListener('load', resolve, { once: true });
                        img.addEventListener('error', resolve, { once: true });
                      })
                )
              ),
              new Promise((resolve) => setTimeout(resolve, 650)),
            ])
          : Promise.resolve();

      waitImages.finally(() => {
        setTimeout(() => {
          try {
            targetWin.focus();
            targetWin.print();
          } catch {
            // Ignore focus/print cancellation
          }
          if (typeof cleanupFn === 'function') {
            setTimeout(cleanupFn, 60000);
          }
        }, 180);
      });
    });
  };

  let win = null;
  try {
    win = window.open('', '_blank', 'width=980,height=840');
  } catch {
    win = null;
  }

  if (win && win.document) {
    try {
      win.document.open();
      win.document.write(finalHtml);
      win.document.close();
      triggerPrintWhenReady(win);
      return win;
    } catch {
      // Fallback to hidden iframe below if window write failed
    }
  }

  // Hidden-iframe fallback when popup is blocked
  if (typeof document !== 'undefined' && document.body) {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (frameDoc) {
      frameDoc.open();
      frameDoc.write(finalHtml);
      frameDoc.close();
      triggerPrintWhenReady(iframe.contentWindow, () => {
        try {
          iframe.remove();
        } catch {
          // ignore
        }
      });
      return iframe.contentWindow || null;
    }
    iframe.remove();
  }

  return null;
}
