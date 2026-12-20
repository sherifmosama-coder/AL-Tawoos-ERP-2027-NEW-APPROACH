import { tafqeetArabic } from './tafqeet.js';

export const CHEQUE_PAGE_WIDTH_IN = 6.435;
export const CHEQUE_PAGE_HEIGHT_IN = 3.12;
export const CHEQUE_TEMPLATE_VERSION = 2;

export const CHEQUE_DATE_FORMATS = [
  { id: 'qnb_d_mmm_yyyy', labelEn: 'QNB (2  Feb  2027)', labelAr: 'QNB (2  Feb  2027)' },
  { id: 'cib_digit_boxes', labelEn: 'CIB Digit Boxes (1 0 | 1 1 | 2 0 2 6)', labelAr: 'CIB مربعات الأرقام (1 0 | 1 1 | 2 0 2 6)' },
  { id: 'iso_slash', labelEn: 'YYYY/MM/DD (2026/12/01)', labelAr: 'YYYY/MM/DD (2026/12/01)' },
  { id: 'dd_mm_yyyy_slash', labelEn: 'DD/MM/YYYY (01/12/2026)', labelAr: 'DD/MM/YYYY (01/12/2026)' },
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Coordinates mapped directly from `🏦 BANKS 25-26` (rightToLeft=1 RTL sheets)
 * converted into physical inches (left-origin X over 6.435" × 3.12" landscape)
 * with authentic RTL & right-alignment per Egyptian bank cheque leaves.
 */
export const DEFAULT_CHEQUE_PRINT_TEMPLATES = {
  QNB: {
    templateVersion: CHEQUE_TEMPLATE_VERSION,
    bankGroup: 'QNB',
    labelEn: 'QNB (BANKS 25-26 RTL Preset)',
    labelAr: 'بنك QNB (قالب شيت البنوك RTL)',
    pageWidthIn: CHEQUE_PAGE_WIDTH_IN,
    pageHeightIn: CHEQUE_PAGE_HEIGHT_IN,
    offsetXMm: 0,
    offsetYMm: 0,
    scalePercent: 100,
    dateFormat: 'qnb_d_mmm_yyyy',
    firstBeneficiaryText: 'يصـــــرف للمستفيد الأول',
    crossingText: '//',
    frameChar: '#',
    fields: {
      crossing: { xIn: 2.17, yIn: 0.0, widthIn: 0.87, fontSizePt: 64, fontWeight: '400', align: 'center', dir: 'ltr' },
      date: { xIn: 4.34, yIn: 0.54, widthIn: 1.95, fontSizePt: 14, fontWeight: '700', align: 'center', dir: 'ltr', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.17, yIn: 0.78, widthIn: 3.13, fontSizePt: 13, fontWeight: '700', align: 'center', dir: 'rtl' },
      payee: { xIn: 0.12, yIn: 1.06, widthIn: 5.52, fontSizePt: 12, fontWeight: '700', align: 'right', dir: 'rtl' },
      amountNum: { xIn: 5.2, yIn: 1.54, widthIn: 1.23, fontSizePt: 14, fontWeight: '700', align: 'center', dir: 'ltr' },
      amountWords: { xIn: 1.37, yIn: 1.54, widthIn: 2.97, fontSizePt: 10, fontWeight: '400', align: 'right', dir: 'rtl' },
    },
  },
  CIB: {
    templateVersion: CHEQUE_TEMPLATE_VERSION,
    bankGroup: 'CIB',
    labelEn: 'CIB (BANKS 25-26 RTL Digit-Boxes)',
    labelAr: 'بنك CIB (قالب مربعات التاريخ RTL)',
    pageWidthIn: CHEQUE_PAGE_WIDTH_IN,
    pageHeightIn: CHEQUE_PAGE_HEIGHT_IN,
    offsetXMm: 0,
    offsetYMm: 0,
    scalePercent: 100,
    dateFormat: 'cib_digit_boxes',
    firstBeneficiaryText: 'يصرف للمستفيد الأول',
    crossingText: '//',
    frameChar: '#',
    fields: {
      crossing: { xIn: 3.88, yIn: 0.0, widthIn: 0.74, fontSizePt: 48, fontWeight: '400', align: 'right', dir: 'ltr' },
      date: { xIn: 4.96, yIn: 0.08, widthIn: 1.28, fontSizePt: 15, fontWeight: '700', align: 'left', dir: 'ltr', boxGapPx: 5, groupGapPx: 9 },
      firstBeneficiary: { xIn: 1.98, yIn: 0.44, widthIn: 1.9, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      payee: { xIn: 0.1, yIn: 0.69, widthIn: 4.86, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      amountNum: { xIn: 4.96, yIn: 1.24, widthIn: 1.28, fontSizePt: 14, fontWeight: '700', align: 'right', dir: 'ltr' },
      amountWords: { xIn: 1.15, yIn: 1.24, widthIn: 3.18, fontSizePt: 12, fontWeight: '400', align: 'right', dir: 'rtl' },
    },
  },
  UNB: {
    templateVersion: CHEQUE_TEMPLATE_VERSION,
    bankGroup: 'UNB',
    labelEn: 'UNB (BANKS 25-26 RTL Preset)',
    labelAr: 'بنك UNB (قالب شيت البنوك RTL)',
    pageWidthIn: CHEQUE_PAGE_WIDTH_IN,
    pageHeightIn: CHEQUE_PAGE_HEIGHT_IN,
    offsetXMm: 0,
    offsetYMm: 0,
    scalePercent: 100,
    dateFormat: 'iso_slash',
    firstBeneficiaryText: 'يصرف للمستفيد الأول',
    crossingText: '//',
    frameChar: '#',
    fields: {
      crossing: { xIn: 4.15, yIn: 0.0, widthIn: 0.6, fontSizePt: 48, fontWeight: '400', align: 'right', dir: 'ltr' },
      date: { xIn: 4.75, yIn: 0.35, widthIn: 1.68, fontSizePt: 14, fontWeight: '700', align: 'center', dir: 'ltr', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.17, yIn: 0.81, widthIn: 2.08, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      payee: { xIn: 0.11, yIn: 0.98, widthIn: 5.42, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      amountNum: { xIn: 4.75, yIn: 1.48, widthIn: 1.47, fontSizePt: 12, fontWeight: '700', align: 'center', dir: 'ltr' },
      amountWords: { xIn: 1.26, yIn: 1.48, widthIn: 3.49, fontSizePt: 11, fontWeight: '400', align: 'right', dir: 'rtl' },
    },
  },
  NBE: {
    templateVersion: CHEQUE_TEMPLATE_VERSION,
    bankGroup: 'NBE',
    labelEn: 'NBE (RTL Calibratable)',
    labelAr: 'البنك الأهلي المصري NBE (RTL)',
    pageWidthIn: CHEQUE_PAGE_WIDTH_IN,
    pageHeightIn: CHEQUE_PAGE_HEIGHT_IN,
    offsetXMm: 0,
    offsetYMm: 0,
    scalePercent: 100,
    dateFormat: 'iso_slash',
    firstBeneficiaryText: 'يصرف للمستفيد الأول',
    crossingText: '//',
    frameChar: '#',
    fields: {
      crossing: { xIn: 3.9, yIn: 0.0, widthIn: 0.75, fontSizePt: 48, fontWeight: '400', align: 'center', dir: 'ltr' },
      date: { xIn: 4.75, yIn: 0.35, widthIn: 1.6, fontSizePt: 14, fontWeight: '700', align: 'center', dir: 'ltr', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.0, yIn: 0.65, widthIn: 2.3, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      payee: { xIn: 0.15, yIn: 0.98, widthIn: 5.2, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      amountNum: { xIn: 4.85, yIn: 1.48, widthIn: 1.4, fontSizePt: 13, fontWeight: '700', align: 'center', dir: 'ltr' },
      amountWords: { xIn: 1.2, yIn: 1.48, widthIn: 3.4, fontSizePt: 11, fontWeight: '400', align: 'right', dir: 'rtl' },
    },
  },
  AAIB: {
    templateVersion: CHEQUE_TEMPLATE_VERSION,
    bankGroup: 'AAIB',
    labelEn: 'AAIB (RTL Calibratable)',
    labelAr: 'البنك العربي الأفريقي AAIB (RTL)',
    pageWidthIn: CHEQUE_PAGE_WIDTH_IN,
    pageHeightIn: CHEQUE_PAGE_HEIGHT_IN,
    offsetXMm: 0,
    offsetYMm: 0,
    scalePercent: 100,
    dateFormat: 'dd_mm_yyyy_slash',
    firstBeneficiaryText: 'يصرف للمستفيد الأول',
    crossingText: '//',
    frameChar: '#',
    fields: {
      crossing: { xIn: 3.9, yIn: 0.0, widthIn: 0.75, fontSizePt: 48, fontWeight: '400', align: 'center', dir: 'ltr' },
      date: { xIn: 4.75, yIn: 0.35, widthIn: 1.6, fontSizePt: 14, fontWeight: '700', align: 'center', dir: 'ltr', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.0, yIn: 0.65, widthIn: 2.3, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      payee: { xIn: 0.15, yIn: 0.98, widthIn: 5.2, fontSizePt: 13, fontWeight: '700', align: 'right', dir: 'rtl' },
      amountNum: { xIn: 4.85, yIn: 1.48, widthIn: 1.4, fontSizePt: 13, fontWeight: '700', align: 'center', dir: 'ltr' },
      amountWords: { xIn: 1.2, yIn: 1.48, widthIn: 3.4, fontSizePt: 11, fontWeight: '400', align: 'right', dir: 'rtl' },
    },
  },
};

function structuredCloneCompat(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function resolveChequePrintTemplate(bankGroup = 'QNB', savedTemplates = {}) {
  const key = String(bankGroup || 'QNB').trim().toUpperCase();
  const base = DEFAULT_CHEQUE_PRINT_TEMPLATES[key] || DEFAULT_CHEQUE_PRINT_TEMPLATES.QNB;
  const saved = savedTemplates && typeof savedTemplates === 'object' ? savedTemplates[key] : null;
  if (!saved || Number(saved.templateVersion || 1) < CHEQUE_TEMPLATE_VERSION) {
    return {
      ...base,
      bankGroup: key,
      offsetXMm: saved?.offsetXMm ?? base.offsetXMm,
      offsetYMm: saved?.offsetYMm ?? base.offsetYMm,
      scalePercent: saved?.scalePercent ?? base.scalePercent,
      setupNotes: typeof saved?.setupNotes === 'string' ? saved.setupNotes : '',
      fields: structuredCloneCompat(base.fields),
    };
  }
  const mergedFields = {};
  Object.keys(base.fields).forEach((fieldKey) => {
    mergedFields[fieldKey] = {
      ...base.fields[fieldKey],
      ...(saved.fields?.[fieldKey] || {}),
    };
  });
  return {
    ...base,
    ...saved,
    bankGroup: key,
    setupNotes: typeof saved?.setupNotes === 'string' ? saved.setupNotes : '',
    fields: mergedFields,
  };
}

export function formatChequeDate(dateStr, formatKey = 'qnb_d_mmm_yyyy', isUndated = false) {
  if (isUndated || !dateStr) {
    return { text: '', digits: [] };
  }
  const clean = String(dateStr).trim().slice(0, 10);
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return { text: clean, digits: [] };
  }
  const [, yyyy, mm, dd] = match;
  const dayNum = parseInt(dd, 10);
  const monthIdx = Math.max(0, Math.min(11, parseInt(mm, 10) - 1));
  const mmm = MONTHS_SHORT[monthIdx] || mm;

  if (formatKey === 'qnb_d_mmm_yyyy') {
    return { text: `${dayNum}  ${mmm}  ${yyyy}`, digits: [] };
  }
  if (formatKey === 'cib_digit_boxes') {
    const digits = [dd[0], dd[1], mm[0], mm[1], yyyy[0], yyyy[1], yyyy[2], yyyy[3]];
    return { text: `${dd[0]} ${dd[1]} | ${mm[0]} ${mm[1]} | ${yyyy[0]} ${yyyy[1]} ${yyyy[2]} ${yyyy[3]}`, digits };
  }
  if (formatKey === 'dd_mm_yyyy_slash') {
    return { text: `${dd}/${mm}/${yyyy}`, digits: [] };
  }
  return { text: `${yyyy}/${mm}/${dd}`, digits: [] };
}

export function formatChequeNumericAmount(amount, frameChar = '#') {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  const formatted = num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const wrap = frameChar === '' ? '' : String(frameChar || '#');
  return `${wrap}${formatted}${wrap}`;
}

export function formatChequeArabicWords(amount, currency = 'EGP', override = '') {
  if (override && String(override).trim()) {
    return String(override).trim();
  }
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  return tafqeetArabic(num, currency || 'EGP');
}

export function buildBookSerialGrid(book, outgoingCheques = []) {
  const from = parseInt(book?.fromSerial, 10);
  const to = parseInt(book?.toSerial, 10);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    return {
      leaves: [],
      total: 0,
      availableCount: 0,
      issuedCount: 0,
      voidedCount: 0,
      nextAvailableSerial: null,
    };
  }

  const safeEnd = Math.min(to, from + 249);
  const padLen = Math.max(
    String(book?.fromSerial || '').trim().length,
    String(book?.toSerial || '').trim().length
  );

  const issuedBySerial = new Map();
  outgoingCheques.forEach((tx) => {
    if (!tx || tx.isDeleted) return;
    if (tx.bankAccountId && book.accountId && tx.bankAccountId !== book.accountId) return;
    const rawSerial = String(tx.chequeSerial || tx.refNumber || '').trim();
    const sNum = parseInt(rawSerial, 10);
    if (Number.isFinite(sNum) && sNum >= from && sNum <= safeEnd) {
      issuedBySerial.set(sNum, tx);
    }
  });

  const voidedBySerial = new Map();
  const rawVoided = Array.isArray(book?.voidedSerials) ? book.voidedSerials : [];
  rawVoided.forEach((entry) => {
    if (typeof entry === 'object' && entry !== null) {
      const sNum = parseInt(entry.serial, 10);
      if (Number.isFinite(sNum)) voidedBySerial.set(sNum, entry);
    } else {
      const sNum = parseInt(entry, 10);
      if (Number.isFinite(sNum)) voidedBySerial.set(sNum, { serial: String(entry), reason: '' });
    }
  });

  let nextAvailableSerial = null;
  let availableCount = 0;
  let issuedCount = 0;
  let voidedCount = 0;
  const leaves = [];

  for (let n = from; n <= safeEnd; n += 1) {
    const serial = padLen > 0 ? String(n).padStart(padLen, '0') : String(n);
    const tx = issuedBySerial.get(n) || null;
    const voidInfo = voidedBySerial.get(n) || null;
    let status = 'available';
    if (tx) {
      status = 'issued';
      issuedCount += 1;
    } else if (voidInfo) {
      status = 'voided';
      voidedCount += 1;
    } else {
      if (nextAvailableSerial === null) {
        nextAvailableSerial = serial;
        status = 'next';
      }
      availableCount += 1;
    }
    leaves.push({
      serial,
      serialNum: n,
      status,
      tx,
      voidInfo,
    });
  }

  return {
    leaves,
    total: leaves.length,
    availableCount,
    issuedCount,
    voidedCount,
    nextAvailableSerial,
  };
}
