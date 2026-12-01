/**
 * Client Contracts, On-Invoice Discounts & Off-Invoice Deductions Engine
 * Pure JavaScript helpers (zero React / Firebase dependencies).
 */

export const CONTRACT_BRAND_LINES = [
  { id: 'tawoos', labelAr: 'منتجات الطاووس', labelEn: 'Tawoos Brand', shortCode: 'T' },
  { id: 'private_label', labelAr: 'برايفت لابل', labelEn: 'Private Label', shortCode: 'PL' },
  { id: 'both', labelAr: 'كلاهما (الطاووس + برايفت)', labelEn: 'Both (Tawoos + PL)', shortCode: 'ALL' },
];

export const DUE_DATE_ANCHORS = [
  { id: 'invoice_date', labelAr: 'من تاريخ الفاتورة', labelEn: 'From Invoice Date' },
  { id: 'end_of_supply_month', labelAr: 'من نهاية شهر التوريد', labelEn: 'From End of Supply Month' },
  { id: 'as_sold', labelAr: 'حسب البيع (تصريف)', labelEn: 'As Sold (Consignment)' },
];

export const DEDUCTION_TAX_MODES = [
  { id: 'pre_vat', labelAr: 'صافي بدون ضرائب (Pre-VAT)', labelEn: 'Pre-VAT (No Tax)', vatRate: 0, whtRate: 0 },
  { id: 'vat_14', labelAr: 'خاضع لضريبة 14% فقط (+14%)', labelEn: '+14% VAT Only', vatRate: 14, whtRate: 0 },
  { id: 'vat_14_wht_1', labelAr: 'ضريبة 14% وخصم 1% (+14% / -1%)', labelEn: '+14% VAT & -1% WHT', vatRate: 14, whtRate: 1 },
  { id: 'custom', labelAr: 'نسب ضريبية مخصصة', labelEn: 'Custom Tax Rates', vatRate: 0, whtRate: 0 },
];

export const ETA_INVOICE_STATUSES = [
  { id: 'not_applicable', labelAr: 'غير مطلوب (غير خاضع)', labelEn: 'Not Applicable', color: 'slate' },
  { id: 'pending', labelAr: 'في انتظار فاتورة العميل (ETA)', labelEn: 'Pending Client ETA Invoice', color: 'amber' },
  { id: 'received', labelAr: 'تم استلام الفاتورة', labelEn: 'Received', color: 'sky' },
  { id: 'verified', labelAr: 'مطابقة ومعتمدة على المنظومة', labelEn: 'Verified on ETA Portal', color: 'emerald' },
  { id: 'discrepancy', labelAr: 'يوجد فرق / اختلاف', labelEn: 'Amount / Data Discrepancy', color: 'rose' },
];

export const CONTRACT_RULE_DEFINITIONS = [
  {
    key: 'M$',
    code: 'M$',
    periodType: 'monthly',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم شهري ثابت (M$)',
    labelEn: 'Monthly Fixed (M$)',
    shortAr: 'شهري ثابت',
    shortEn: 'Monthly Fixed',
  },
  {
    key: 'M%',
    code: 'M%',
    periodType: 'monthly',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم شهري % من المبيعات (M%)',
    labelEn: 'Monthly % of Sales (M%)',
    shortAr: 'شهري %',
    shortEn: 'Monthly %',
  },
  {
    key: 'M%-CS',
    code: 'M%-CS',
    periodType: 'monthly',
    isPercent: true,
    isCentralSupply: true,
    labelAr: 'خصم شهري % توريد مركزي (M%-CS)',
    labelEn: 'Monthly % Central Supply (M%-CS)',
    shortAr: 'توريد مركزي %',
    shortEn: 'Central Supply %',
  },
  {
    key: 'Q1$',
    code: 'Q1$',
    periodType: 'quarterly',
    quarter: 1,
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الأول (Q1$)',
    labelEn: 'Q1 Fixed (Q1$)',
    shortAr: 'Q1 ثابت',
    shortEn: 'Q1 Fixed',
  },
  {
    key: 'Q2$',
    code: 'Q2$',
    periodType: 'quarterly',
    quarter: 2,
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الثاني (Q2$)',
    labelEn: 'Q2 Fixed (Q2$)',
    shortAr: 'Q2 ثابت',
    shortEn: 'Q2 Fixed',
  },
  {
    key: 'Q3$',
    code: 'Q3$',
    periodType: 'quarterly',
    quarter: 3,
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الثالث (Q3$)',
    labelEn: 'Q3 Fixed (Q3$)',
    shortAr: 'Q3 ثابت',
    shortEn: 'Q3 Fixed',
  },
  {
    key: 'Q4$',
    code: 'Q4$',
    periodType: 'quarterly',
    quarter: 4,
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم ثابت الربع الرابع (Q4$)',
    labelEn: 'Q4 Fixed (Q4$)',
    shortAr: 'Q4 ثابت',
    shortEn: 'Q4 Fixed',
  },
  {
    key: 'Q%',
    code: 'Q%',
    periodType: 'quarterly',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم ربع سنوي % (Q%)',
    labelEn: 'Quarterly % of Sales (Q%)',
    shortAr: 'ربع سنوي %',
    shortEn: 'Quarterly %',
  },
  {
    key: 'A$',
    code: 'A$',
    periodType: 'annual',
    isPercent: false,
    isCentralSupply: false,
    labelAr: 'خصم سنوي ثابت (A$)',
    labelEn: 'Annual Fixed (A$)',
    shortAr: 'سنوي ثابت',
    shortEn: 'Annual Fixed',
  },
  {
    key: 'A%',
    code: 'A%',
    periodType: 'annual',
    isPercent: true,
    isCentralSupply: false,
    labelAr: 'خصم سنوي % من المبيعات (A%)',
    labelEn: 'Annual % of Sales (A%)',
    shortAr: 'سنوي %',
    shortEn: 'Annual %',
  },
];

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function normalizeDateStr(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
}

/**
 * Strips `undefined` values recursively so Firestore `setDoc` never rejects payloads.
 */
export function sanitizeFirestorePayload(obj) {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeFirestorePayload(item));
  }
  const cleaned = {};
  Object.entries(obj).forEach(([k, v]) => {
    if (v !== undefined) {
      cleaned[k] = sanitizeFirestorePayload(v);
    }
  });
  return cleaned;
}

export function sanitizeVoucherDocId(voucherCode) {
  const clean = String(voucherCode || 'VOUCHER')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `DED-${clean || Date.now()}`;
}

/**
 * Computes taxed deduction amounts from a base pre-VAT amount.
 * Preserves negative signs for settlement reversals / credit adjustments.
 */
export function computeTaxedDeductionAmount(
  baseAmount,
  taxMode = 'pre_vat',
  customVatRate = 0,
  customWhtRate = 0
) {
  const base = round2(Number(baseAmount) || 0);
  let vatRate = 0;
  let whtRate = 0;

  if (taxMode === 'vat_14') {
    vatRate = 14;
    whtRate = 0;
  } else if (taxMode === 'vat_14_wht_1') {
    vatRate = 14;
    whtRate = 1;
  } else if (taxMode === 'custom') {
    vatRate = Math.max(0, Number(customVatRate) || 0);
    whtRate = Math.max(0, Number(customWhtRate) || 0);
  }

  const vatAmount = round2(base * (vatRate / 100));
  const whtAmount = round2(base * (whtRate / 100));
  const expectedAmount = round2(base + vatAmount - whtAmount);

  return {
    baseAmount: base,
    taxMode: taxMode || 'pre_vat',
    vatRate,
    vatAmount,
    whtRate,
    whtAmount,
    expectedAmount,
  };
}

/**
 * Computes an invoice's contractual due date given the contract's credit terms.
 */
export function computeInvoiceDueDate(invoiceDateStr, contract) {
  const normInvDate = normalizeDateStr(invoiceDateStr);
  const anchor = contract?.dueDateAnchor || 'invoice_date';
  const creditDays = Math.max(0, Math.floor(Number(contract?.creditDays) || 0));
  const payoutDayRule = String(contract?.payoutDayRule || '').trim();

  if (!normInvDate || anchor === 'as_sold') {
    return {
      dueDate: null,
      anchor,
      creditDays,
      payoutDayRule,
    };
  }

  const [y, m, d] = normInvDate.split('-').map(Number);
  let baseDate;
  if (anchor === 'end_of_supply_month') {
    // Day 0 of next month is last day of invoice month
    baseDate = new Date(Date.UTC(y, m, 0));
  } else {
    baseDate = new Date(Date.UTC(y, m - 1, d));
  }

  baseDate.setUTCDate(baseDate.getUTCDate() + creditDays);
  const dueY = baseDate.getUTCFullYear();
  const dueM = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
  const dueD = String(baseDate.getUTCDate()).padStart(2, '0');

  return {
    dueDate: `${dueY}-${dueM}-${dueD}`,
    anchor,
    creditDays,
    payoutDayRule,
  };
}

/**
 * Resolves the active on-invoice fixed product discount (%) for a client/branch/date/product.
 * Priority: branch-specific schedules beat all-branches schedules, then latest startDate.
 */
export function resolveContractInvoiceDiscount({
  clientId,
  branchId = '',
  invoiceDate,
  productId,
  invoiceDiscountSchedules = [],
}) {
  if (!clientId || !productId || !Array.isArray(invoiceDiscountSchedules) || invoiceDiscountSchedules.length === 0) {
    return { discountPct: 0, scheduleId: null, scheduleCode: null };
  }

  const targetDate = normalizeDateStr(invoiceDate) || normalizeDateStr(new Date());
  const normClientId = String(clientId).trim();
  const normBranchId = String(branchId || '').trim();
  const normProductId = String(productId).trim();

  const candidates = invoiceDiscountSchedules.filter((sched) => {
    if (!sched || sched.recordType !== 'invoice_discount') return false;
    if (sched.status === 'draft' || sched.status === 'cancelled' || sched.status === 'terminated') return false;
    if (String(sched.clientId || '').trim() !== normClientId) return false;

    const start = normalizeDateStr(sched.startDate);
    const end = normalizeDateStr(sched.endDate);
    if (start && targetDate < start) return false;
    if (end && targetDate > end) return false;

    const applyAll = sched.applyToAllBranches !== false;
    if (!applyAll) {
      const allowed = Array.isArray(sched.branchIds) ? sched.branchIds.map((b) => String(b).trim()) : [];
      if (!normBranchId || !allowed.includes(normBranchId)) return false;
    }

    const pct = Number(sched.productDiscounts?.[normProductId] ?? 0);
    return pct > 0;
  });

  if (candidates.length === 0) {
    return { discountPct: 0, scheduleId: null, scheduleCode: null };
  }

  candidates.sort((a, b) => {
    const aSpec = a.applyToAllBranches === false ? 1 : 0;
    const bSpec = b.applyToAllBranches === false ? 1 : 0;
    if (aSpec !== bSpec) return bSpec - aSpec;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });

  const winner = candidates[0];
  const discountPct = round2(Number(winner.productDiscounts?.[normProductId] || 0));

  return {
    discountPct,
    scheduleId: winner.id || null,
    scheduleCode: winner.code || winner.scheduleCode || null,
  };
}

/**
 * Finds the active commercial contract for a client + brand line on a given date.
 */
export function resolveActiveContractForClient({
  clientId,
  brandLine = 'tawoos',
  date,
  contracts = [],
}) {
  if (!clientId || !Array.isArray(contracts)) return null;
  const targetDate = normalizeDateStr(date) || normalizeDateStr(new Date());
  const normClientId = String(clientId).trim();

  const matches = contracts.filter((c) => {
    if (!c || (c.recordType && c.recordType !== 'contract')) return false;
    if (c.status === 'draft' || c.status === 'cancelled' || c.status === 'terminated') return false;
    if (String(c.clientId || '').trim() !== normClientId) return false;

    const cBrand = c.brandLine || 'tawoos';
    if (cBrand !== 'both' && cBrand !== brandLine) return false;

    const start = normalizeDateStr(c.startDate);
    const end = normalizeDateStr(c.endDate);
    if (start && targetDate < start) return false;
    if (end && targetDate > end) return false;
    return true;
  });

  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const aExact = (a.brandLine || 'tawoos') === brandLine ? 1 : 0;
    const bExact = (b.brandLine || 'tawoos') === brandLine ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  return matches[0];
}

/**
 * Summarizes applied, remaining, and lifecycle status for a deduction voucher.
 */
export function summarizeDeductionStatus(voucher, todayStr = normalizeDateStr(new Date())) {
  const expectedAmount = round2(Number(voucher?.expectedAmount ?? voucher?.baseAmount ?? 0));
  const settlements = Array.isArray(voucher?.settlements) ? voucher.settlements : [];
  const appliedAmount = round2(
    settlements.reduce((sum, s) => sum + (Number(s?.appliedAmount ?? s?.actualDeducted ?? 0) || 0), 0)
  );
  const remainingAmount = round2(expectedAmount - appliedAmount);
  const usableAfter = normalizeDateStr(voucher?.usableAfterDate);

  let status = 'open';
  if (Math.abs(expectedAmount) > 0 && Math.abs(remainingAmount) < 0.01) {
    status = 'settled';
  } else if (expectedAmount === 0 && settlements.length === 0) {
    status = usableAfter && usableAfter > todayStr ? 'upcoming' : 'open';
  } else if (Math.abs(appliedAmount) > 0.009) {
    status = 'partial';
  } else if (usableAfter && usableAfter > todayStr) {
    status = 'upcoming';
  }

  return {
    expectedAmount,
    appliedAmount,
    remainingAmount,
    status,
  };
}

function getLastDayOfMonthStr(year, month) {
  const d = new Date(Date.UTC(year, month, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

function getBrandShortCode(brandLine) {
  const found = CONTRACT_BRAND_LINES.find((b) => b.id === brandLine);
  return found ? found.shortCode : 'T';
}

/**
 * Generates automatic contractual deduction vouchers from contracts + sales_invoices
 * for a given calendar year, merged with any persisted settlement/ETA state.
 */
export function computeAutoDeductionVouchers({
  contracts = [],
  salesInvoices = [],
  persistedDeductions = [],
  year = new Date().getFullYear(),
  todayStr = normalizeDateStr(new Date()),
}) {
  const targetYear = Number(year) || new Date().getFullYear();
  const yearStart = `${targetYear}-01-01`;
  const yearEnd = `${targetYear}-12-31`;

  // Map persisted deductions by voucherCode for merging settlements & ETA tracking
  const persistedByCode = {};
  (persistedDeductions || []).forEach((d) => {
    if (d && d.recordType === 'deduction' && d.voucherCode) {
      persistedByCode[String(d.voucherCode).trim()] = d;
    }
  });

  // Aggregate Pre-VAT invoiced sales by clientId -> brandLine -> month (1..12) and branchId
  const salesMap = {};
  const ensureBucket = (clientId, brandLine, month) => {
    if (!salesMap[clientId]) salesMap[clientId] = {};
    if (!salesMap[clientId][brandLine]) salesMap[clientId][brandLine] = {};
    if (!salesMap[clientId][brandLine][month]) {
      salesMap[clientId][brandLine][month] = { totalPreVat: 0, byBranch: {} };
    }
    return salesMap[clientId][brandLine][month];
  };

  (salesInvoices || []).forEach((inv) => {
    if (!inv) return;
    const st = String(inv.status || 'issued').toLowerCase();
    if (st === 'voided' || st === 'superseded' || st === 'cancelled') return;
    if (inv.isLatestVersion === false) return;

    const docTypeRaw = String(inv.docType || '').toLowerCase();
    if (docTypeRaw === 'deliverynote' || docTypeRaw === 'delivery_note' || docTypeRaw === 'dn') return;

    const invDate = normalizeDateStr(inv.invoiceDate || inv.date);
    if (!invDate || !invDate.startsWith(`${targetYear}-`)) return;

    const month = Number(invDate.slice(5, 7));
    if (!(month >= 1 && month <= 12)) return;

    const clientId = String(inv.clientId || inv.buyer?.clientId || inv.modelSnapshot?.buyer?.clientId || '').trim();
    if (!clientId) return;

    const branchId = String(inv.branchId || inv.buyer?.branchId || inv.modelSnapshot?.buyer?.branchId || '').trim();
    const brandLine = docTypeRaw === 'pl' || inv.isPrivateLabel ? 'private_label' : 'tawoos';
    const preVat = round2(
      Number(
        inv.totals?.netTotal ??
          inv.totals?.netPreTaxTotal ??
          inv.modelSnapshot?.totals?.netPreTaxTotal ??
          inv.netPreTaxTotal ??
          inv.subtotal ??
          0
      ) || 0
    );

    if (preVat <= 0) return;

    // Accumulate into specific brand AND 'both'
    [brandLine, 'both'].forEach((bKey) => {
      const bucket = ensureBucket(clientId, bKey, month);
      bucket.totalPreVat = round2(bucket.totalPreVat + preVat);
      if (branchId) {
        bucket.byBranch[branchId] = round2((bucket.byBranch[branchId] || 0) + preVat);
      }
    });
  });

  const getSalesSum = (clientId, brandLine, months, centralSupplyBranchIds = null) => {
    let sum = 0;
    const clientBuckets = salesMap[clientId]?.[brandLine];
    if (!clientBuckets) return 0;
    months.forEach((m) => {
      const b = clientBuckets[m];
      if (!b) return;
      if (Array.isArray(centralSupplyBranchIds)) {
        centralSupplyBranchIds.forEach((brId) => {
          sum += Number(b.byBranch[String(brId).trim()] || 0);
        });
      } else {
        sum += Number(b.totalPreVat || 0);
      }
    });
    return round2(sum);
  };

  const vouchers = [];
  const matchedCodes = new Set();

  (contracts || []).forEach((contract) => {
    if (!contract || (contract.recordType && contract.recordType !== 'contract')) return;
    if (contract.status === 'draft' || contract.status === 'cancelled' || contract.status === 'terminated') return;

    const cStart = normalizeDateStr(contract.startDate);
    const cEnd = normalizeDateStr(contract.endDate);
    if (cStart && cStart > yearEnd) return;
    if (cEnd && cEnd < yearStart) return;

    const clientId = String(contract.clientId || '').trim();
    if (!clientId) return;

    const brandLine = contract.brandLine || 'tawoos';
    const brandShort = getBrandShortCode(brandLine);
    const contractNum = String(contract.contractNumber || contract.id || 'CNT').trim();
    const rules = contract.rules || {};
    const csBranchIds = Array.isArray(contract.centralSupplyBranchIds)
      ? contract.centralSupplyBranchIds.map((x) => String(x).trim()).filter(Boolean)
      : [];

    CONTRACT_RULE_DEFINITIONS.forEach((def) => {
      const ruleObj = rules[def.key];
      if (!ruleObj) return;
      const ruleVal = Number(ruleObj.value ?? 0);
      if (!(ruleVal > 0)) return;

      const taxMode = ruleObj.taxMode || 'pre_vat';
      const customVatRate = Number(ruleObj.customVatRate || 0);
      const customWhtRate = Number(ruleObj.customWhtRate || 0);
      const requiresEtaByDefault =
        ruleObj.requiresEtaInvoice !== undefined
          ? Boolean(ruleObj.requiresEtaInvoice)
          : taxMode !== 'pre_vat';

      const periods = [];
      if (def.periodType === 'monthly') {
        for (let m = 1; m <= 12; m++) {
          const mm = String(m).padStart(2, '0');
          const pStart = `${targetYear}-${mm}-01`;
          const pEnd = getLastDayOfMonthStr(targetYear, m);
          const usableAfterDate =
            m === 12 ? `${targetYear + 1}-01-01` : `${targetYear}-${String(m + 1).padStart(2, '0')}-01`;
          periods.push({
            label: `${targetYear}-${mm}`,
            months: [m],
            pStart,
            pEnd,
            usableAfterDate,
          });
        }
      } else if (def.periodType === 'quarterly') {
        const qList = def.quarter ? [def.quarter] : [1, 2, 3, 4];
        qList.forEach((q) => {
          const startM = (q - 1) * 3 + 1;
          const endM = q * 3;
          const pStart = `${targetYear}-${String(startM).padStart(2, '0')}-01`;
          const pEnd = getLastDayOfMonthStr(targetYear, endM);
          const usableAfterDate =
            q === 4 ? `${targetYear + 1}-01-01` : `${targetYear}-${String(endM + 1).padStart(2, '0')}-01`;
          periods.push({
            label: `${targetYear}-Q${q}`,
            months: [startM, startM + 1, endM],
            pStart,
            pEnd,
            usableAfterDate,
          });
        });
      } else if (def.periodType === 'annual') {
        periods.push({
          label: `${targetYear}`,
          months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          pStart: yearStart,
          pEnd: yearEnd,
          usableAfterDate: `${targetYear + 1}-01-01`,
        });
      }

      periods.forEach((p) => {
        if (cStart && cStart > p.pEnd) return;
        if (cEnd && cEnd < p.pStart) return;

        const voucherCode = `${def.code}-${contractNum}-${brandShort}-[${p.label}]`;
        const persisted = persistedByCode[voucherCode] || null;

        let salesBasePreVat = 0;
        let baseAmount = 0;
        if (def.isPercent) {
          salesBasePreVat = getSalesSum(
            clientId,
            brandLine,
            p.months,
            def.isCentralSupply ? csBranchIds : null
          );
          baseAmount = round2(salesBasePreVat * (ruleVal / 100));
        } else {
          baseAmount = round2(ruleVal);
        }

        // Skip zero-amount % periods unless there's already persisted tracking/settlements
        if (def.isPercent && baseAmount <= 0 && !persisted) {
          return;
        }

        matchedCodes.add(voucherCode);
        const taxCalc = computeTaxedDeductionAmount(baseAmount, taxMode, customVatRate, customWhtRate);

        const defaultEtaStatus = requiresEtaByDefault ? 'pending' : 'not_applicable';
        const etaInvoice = persisted?.etaInvoice
          ? {
              required: persisted.etaInvoice.required ?? requiresEtaByDefault,
              status: persisted.etaInvoice.status || defaultEtaStatus,
              etaUuid: persisted.etaInvoice.etaUuid || '',
              etaInternalId: persisted.etaInvoice.etaInternalId || '',
              etaInvoiceDate: persisted.etaInvoice.etaInvoiceDate || '',
              etaIssuerTaxId: persisted.etaInvoice.etaIssuerTaxId || '',
              etaTotalAmount:
                persisted.etaInvoice.etaTotalAmount !== undefined && persisted.etaInvoice.etaTotalAmount !== null
                  ? Number(persisted.etaInvoice.etaTotalAmount)
                  : null,
              notes: persisted.etaInvoice.notes || '',
            }
          : {
              required: requiresEtaByDefault,
              status: defaultEtaStatus,
              etaUuid: '',
              etaInternalId: '',
              etaInvoiceDate: '',
              etaIssuerTaxId: '',
              etaTotalAmount: null,
              notes: '',
            };

        const settlements = Array.isArray(persisted?.settlements) ? persisted.settlements : [];
        const statusSummary = summarizeDeductionStatus(
          {
            expectedAmount: taxCalc.expectedAmount,
            settlements,
            usableAfterDate: p.usableAfterDate,
          },
          todayStr
        );

        vouchers.push({
          id: persisted?.id || sanitizeVoucherDocId(voucherCode),
          recordType: 'deduction',
          sourceType: 'auto',
          voucherCode,
          contractId: contract.id,
          contractNumber: contractNum,
          clientId,
          clientName: contract.clientName || '',
          brandLine,
          ruleCode: def.code,
          periodType: def.periodType,
          periodLabel: p.label,
          usableAfterDate: p.usableAfterDate,
          isPercent: def.isPercent,
          isCentralSupply: def.isCentralSupply,
          rateOrFixed: ruleVal,
          salesBasePreVat,
          ...taxCalc,
          settlements,
          ...statusSummary,
          etaInvoice,
          description: persisted?.description || `${def.labelAr} — ${p.label}`,
          descriptionEn: `${def.labelEn} — ${p.label}`,
          notes: persisted?.notes || '',
          isPersisted: Boolean(persisted),
        });
      });
    });
  });

  // Append manual X- deductions (and any persisted orphan deductions not regenerated above)
  (persistedDeductions || []).forEach((d) => {
    if (!d || d.recordType !== 'deduction') return;
    if (d.voucherCode && matchedCodes.has(String(d.voucherCode).trim())) return;

    // Filter manual deductions to targetYear if usableAfterDate / createdAt matches, or include all open/targetYear
    const dDate = normalizeDateStr(d.usableAfterDate || d.createdAt);
    const belongsToYear = !dDate || dDate.startsWith(`${targetYear}-`);
    const summaryPre = summarizeDeductionStatus(d, todayStr);
    if (!belongsToYear && summaryPre.status === 'settled') return;

    const taxCalc = computeTaxedDeductionAmount(
      d.baseAmount ?? d.expectedAmount ?? 0,
      d.taxMode || 'pre_vat',
      d.customVatRate || 0,
      d.customWhtRate || 0
    );
    const statusSummary = summarizeDeductionStatus(
      {
        expectedAmount: taxCalc.expectedAmount,
        settlements: d.settlements || [],
        usableAfterDate: d.usableAfterDate,
      },
      todayStr
    );

    vouchers.push({
      ...d,
      sourceType: d.sourceType || 'manual',
      ...taxCalc,
      ...statusSummary,
      etaInvoice: d.etaInvoice || {
        required: (d.taxMode || 'pre_vat') !== 'pre_vat',
        status: (d.taxMode || 'pre_vat') !== 'pre_vat' ? 'pending' : 'not_applicable',
        etaUuid: '',
        etaInternalId: '',
        etaInvoiceDate: '',
        etaIssuerTaxId: '',
        etaTotalAmount: null,
        notes: '',
      },
      isPersisted: true,
    });
  });

  vouchers.sort((a, b) => String(b.usableAfterDate || '').localeCompare(String(a.usableAfterDate || '')));
  return vouchers;
}

export function generateNextContractCode(existingDocs = [], prefix = 'CNT', year = new Date().getFullYear()) {
  const regex = new RegExp(`^${prefix}-${year}-(\\d+)$`, 'i');
  let maxSeq = 0;
  (existingDocs || []).forEach((item) => {
    const val = String(item?.contractNumber || item?.code || item?.voucherCode || item?.id || '').trim();
    const m = val.match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  });
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(3, '0')}`;
}
