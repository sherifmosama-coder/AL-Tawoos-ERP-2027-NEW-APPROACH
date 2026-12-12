import { tafqeetArabic } from './tafqeet.js';

export const CHEQUE_PAGE_WIDTH_IN = 6.435;
export const CHEQUE_PAGE_HEIGHT_IN = 3.12;

export const CHEQUE_DATE_FORMATS = [
  { id: 'qnb_d_mmm_yyyy', labelEn: 'QNB (2  Feb  2027)', labelAr: 'QNB (2  Feb  2027)' },
  { id: 'cib_digit_boxes', labelEn: 'CIB Digit Boxes (1 0 | 1 1 | 2 0 2 6)', labelAr: 'CIB مربعات الأرقام (1 0 | 1 1 | 2 0 2 6)' },
  { id: 'iso_slash', labelEn: 'YYYY/MM/DD (2026/12/01)', labelAr: 'YYYY/MM/DD (2026/12/01)' },
  { id: 'dd_mm_yyyy_slash', labelEn: 'DD/MM/YYYY (01/12/2026)', labelAr: 'DD/MM/YYYY (01/12/2026)' },
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const DEFAULT_CHEQUE_PRINT_TEMPLATES = {
  QNB: {
    bankGroup: 'QNB',
    labelEn: 'QNB (BANKS 25-26 Preset)',
    labelAr: 'بنك QNB (قالب شيت البنوك)',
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
      crossing: { xIn: 3.4, yIn: 0.14, fontSizePt: 11, fontWeight: '700' },
      date: { xIn: 0.45, yIn: 0.42, fontSizePt: 10.5, fontWeight: '600', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 1.75, yIn: 0.72, fontSizePt: 10, fontWeight: '700' },
      payee: { xIn: 0.95, yIn: 1.04, widthIn: 3.8, fontSizePt: 11, fontWeight: '700' },
      amountNum: { xIn: 0.18, yIn: 1.62, widthIn: 1.45, fontSizePt: 11, fontWeight: '700' },
      amountWords: { xIn: 2.35, yIn: 1.62, widthIn: 3.85, fontSizePt: 10.5, fontWeight: '600' },
    },
  },
  CIB: {
    bankGroup: 'CIB',
    labelEn: 'CIB (BANKS 25-26 Digit-Boxes Preset)',
    labelAr: 'بنك CIB (قالب مربعات التاريخ)',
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
      crossing: { xIn: 1.35, yIn: 0.14, fontSizePt: 11, fontWeight: '700' },
      date: { xIn: 0.42, yIn: 0.18, fontSizePt: 10.5, fontWeight: '700', boxGapPx: 6, groupGapPx: 10 },
      firstBeneficiary: { xIn: 2.15, yIn: 0.46, fontSizePt: 10, fontWeight: '700' },
      payee: { xIn: 0.95, yIn: 0.78, widthIn: 3.8, fontSizePt: 11, fontWeight: '700' },
      amountNum: { xIn: 0.55, yIn: 1.36, widthIn: 1.45, fontSizePt: 11, fontWeight: '700' },
      amountWords: { xIn: 2.15, yIn: 1.36, widthIn: 4.0, fontSizePt: 10.5, fontWeight: '600' },
    },
  },
  UNB: {
    bankGroup: 'UNB',
    labelEn: 'UNB (BANKS 25-26 Preset)',
    labelAr: 'بنك UNB (قالب شيت البنوك)',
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
      crossing: { xIn: 1.75, yIn: 0.14, fontSizePt: 11, fontWeight: '700' },
      date: { xIn: 0.22, yIn: 0.18, fontSizePt: 10.5, fontWeight: '700', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.25, yIn: 0.44, fontSizePt: 10, fontWeight: '700' },
      payee: { xIn: 0.95, yIn: 0.76, widthIn: 3.8, fontSizePt: 11, fontWeight: '700' },
      amountNum: { xIn: 0.55, yIn: 1.36, widthIn: 1.45, fontSizePt: 11, fontWeight: '700' },
      amountWords: { xIn: 2.15, yIn: 1.36, widthIn: 4.0, fontSizePt: 10.5, fontWeight: '600' },
    },
  },
  NBE: {
    bankGroup: 'NBE',
    labelEn: 'NBE (Default Calibratable)',
    labelAr: 'البنك الأهلي المصري NBE',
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
      crossing: { xIn: 1.6, yIn: 0.14, fontSizePt: 11, fontWeight: '700' },
      date: { xIn: 0.35, yIn: 0.22, fontSizePt: 10.5, fontWeight: '700', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.0, yIn: 0.5, fontSizePt: 10, fontWeight: '700' },
      payee: { xIn: 0.95, yIn: 0.85, widthIn: 3.8, fontSizePt: 11, fontWeight: '700' },
      amountNum: { xIn: 0.35, yIn: 1.42, widthIn: 1.45, fontSizePt: 11, fontWeight: '700' },
      amountWords: { xIn: 2.15, yIn: 1.42, widthIn: 4.0, fontSizePt: 10.5, fontWeight: '600' },
    },
  },
  AAIB: {
    bankGroup: 'AAIB',
    labelEn: 'AAIB (Default Calibratable)',
    labelAr: 'البنك العربي الأفريقي AAIB',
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
      crossing: { xIn: 1.6, yIn: 0.14, fontSizePt: 11, fontWeight: '700' },
      date: { xIn: 0.35, yIn: 0.22, fontSizePt: 10.5, fontWeight: '700', letterSpacingPx: 0.5 },
      firstBeneficiary: { xIn: 2.0, yIn: 0.5, fontSizePt: 10, fontWeight: '700' },
      payee: { xIn: 0.95, yIn: 0.85, widthIn: 3.8, fontSizePt: 11, fontWeight: '700' },
      amountNum: { xIn: 0.35, yIn: 1.42, widthIn: 1.45, fontSizePt: 11, fontWeight: '700' },
      amountWords: { xIn: 2.15, yIn: 1.42, widthIn: 4.0, fontSizePt: 10.5, fontWeight: '600' },
    },
  },
};

export function resolveChequePrintTemplate(bankGroup = 'QNB', savedTemplates = {}) {
  const key = String(bankGroup || 'QNB').trim().toUpperCase();
  const base = DEFAULT_CHEQUE_PRINT_TEMPLATES[key] || DEFAULT_CHEQUE_PRINT_TEMPLATES.QNB;
  const saved = savedTemplates && typeof savedTemplates === 'object' ? savedTemplates[key] : null;
  if (!saved) {
    return {
      ...base,
      bankGroup: key,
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
    fields: mergedFields,
  };
}

function structuredCloneCompat(obj) {
  return JSON.parse(JSON.stringify(obj));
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

  // Cap grid expansion defensively to 250 leaves per book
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
