/**
 * Pure Helpers, Balance Sheet Catalog, Cutover Serial Definitions,
 * 10-Tab Reconciliation Proof & Printable Sign-Off Report Builder
 * for Go-Live Opening Balances — Phase 5 (`ob_balance_sheet`).
 *
 * Zero Firebase SDK imports so it runs identically in Browser and Node tests.
 */

import { OPENING_BALANCE_TABS } from './openingBalancesSchema.js';

export const OPENING_SUSPENSE_CODE = '20105';

/** Account codes owned by Tabs 1–9 (excluded from Balance Sheet manual tab to prevent double-counting). */
export const TAB_OWNED_GL_CODES = new Set([
  '1020101', // Safes
  '1020103', // Banks
  '1020104', // Investment Funds
  '2020401', // Overdrafts
  '2020402', // Short-Term Loans
  '20301',   // Long-Term Loans
  '1020302', // Notes Receivable (PDCs)
  '2020103', // Notes Payable (PDCs)
  '1020201', // Raw Materials Inventory
  '1020202', // WIP Inventory
  '1020203', // Finished Goods Inventory
  '1020301', // Clients AR
  '2020205', // Customer Advances
  '2020101', // Raw Material Suppliers AP
  '2020102', // Service Suppliers AP
  '1020407', // Supplier Advances
  '1020401', // Employee Custodies
  '1020402', // Staff Loans
  '2020306', // Accrued Leave Carryover (staff_leaves)
  '20105',   // Opening Balance Suspense (auto-balanced only)
]);

export const BALANCE_SHEET_GROUPS = [
  {
    id: 'ppe',
    labelAr: 'الأصول الثابتة (التكلفة التاريخية)',
    labelEn: 'Property, Plant & Equipment (Gross)',
    naturalSide: 'debit',
    accounts: [
      { code: '1010101', nameAr: 'الأراضي', nameEn: 'Land' },
      { code: '1010102', nameAr: 'المباني وإنشاءات', nameEn: 'Buildings and Construction' },
      { code: '1010103', nameAr: 'الآلات والمعدات', nameEn: 'Machinery and Equipment' },
      { code: '1010104', nameAr: 'عدد وأدوات', nameEn: 'Tools and Equipment' },
      { code: '1010105', nameAr: 'سيارات', nameEn: 'Vehicles' },
      { code: '1010106', nameAr: 'أثاث ومفروشات', nameEn: 'Furniture and Fixtures' },
      { code: '1010107', nameAr: 'تجهيزات وديكورات', nameEn: 'Leasehold Fittings and Decorations' },
      { code: '1010108', nameAr: 'تحسينات مباني مستأجرة', nameEn: 'Leasehold Improvements' },
      { code: '1010109', nameAr: 'حاسبات وأجهزة كمبيوتر وطابعات', nameEn: 'Computers, Hardware and Printers' },
      { code: '1010110', nameAr: 'أجهزة كهربائية', nameEn: 'Electrical Appliances' },
      { code: '1010111', nameAr: 'أجهزة مراقبة وبرامج', nameEn: 'Surveillance Systems and Software' },
    ],
  },
  {
    id: 'accum_depr',
    labelAr: 'مجمع إهلاك الأصول الثابتة (حساب عكسي)',
    labelEn: 'Accumulated Depreciation (Contra-Asset)',
    naturalSide: 'credit',
    accounts: [
      { code: '1010202', nameAr: 'مجمع إهلاك المباني وإنشاءات', nameEn: 'Accum. Depr. - Buildings' },
      { code: '1010203', nameAr: 'مجمع إهلاك الآلات والمعدات', nameEn: 'Accum. Depr. - Machinery & Equipment' },
      { code: '1010204', nameAr: 'مجمع إهلاك عدد وأدوات', nameEn: 'Accum. Depr. - Tools & Equipment' },
      { code: '1010205', nameAr: 'مجمع إهلاك سيارات', nameEn: 'Accum. Depr. - Vehicles' },
      { code: '1010206', nameAr: 'مجمع إهلاك أثاث ومفروشات', nameEn: 'Accum. Depr. - Furniture & Fixtures' },
      { code: '1010207', nameAr: 'مجمع إهلاك تجهيزات وديكورات', nameEn: 'Accum. Depr. - Leasehold Fittings' },
      { code: '1010208', nameAr: 'مجمع إهلاك تحسينات مباني مستأجرة', nameEn: 'Accum. Depr. - Leasehold Improvements' },
      { code: '1010209', nameAr: 'مجمع إهلاك حاسبات وأجهزة كمبيوتر', nameEn: 'Accum. Depr. - Computers & Hardware' },
      { code: '1010210', nameAr: 'مجمع إهلاك أجهزة كهربائية', nameEn: 'Accum. Depr. - Electrical Appliances' },
      { code: '1010211', nameAr: 'مجمع إهلاك أجهزة مراقبة وبرامج', nameEn: 'Accum. Depr. - Surveillance & Software' },
    ],
  },
  {
    id: 'other_assets',
    labelAr: 'أرصدة مدينة أخرى وتأمينات وضرائب مدخلات',
    labelEn: 'Other Current Assets & Tax Receivables',
    naturalSide: 'debit',
    accounts: [
      { code: '1020403', nameAr: 'تأمين لدى الغير', nameEn: 'Security Deposits with Others' },
      { code: '1020404', nameAr: 'ضريبة قيمة مضافة مدخلات', nameEn: 'Input Value Added Tax (VAT)' },
      { code: '1020405', nameAr: 'ضريبة أرباح تجارية وصناعية', nameEn: 'Withholding Tax (WHT) Receivable' },
      { code: '1020406', nameAr: 'مصروفات مقدمة', nameEn: 'Prepaid Expenses' },
    ],
  },
  {
    id: 'tax_liabilities',
    labelAr: 'التزامات ضريبية وتأمينات وتكاليف شحن مستحقة',
    labelEn: 'Tax, Insurance & Landed Cost Liabilities',
    naturalSide: 'credit',
    accounts: [
      { code: '2020199', nameAr: 'مصاريف استيراد وشحن وجمارك مستحقة', nameEn: 'Accrued Landed Costs (Freight & Customs)' },
      { code: '2020201', nameAr: 'ضريبة قيمة مضافة مخرجات', nameEn: 'Output Value Added Tax (VAT)' },
      { code: '2020202', nameAr: 'تسوية حساب ضريبة القيمة المضافة', nameEn: 'VAT Settlement Account' },
      { code: '2020203', nameAr: 'ضريبة الخصم والإضافة', nameEn: 'Withholding Tax (WHT) Payable' },
      { code: '2020204', nameAr: 'هيئة التأمينات الاجتماعية', nameEn: 'Social Insurance Authority' },
    ],
  },
  {
    id: 'accruals',
    labelAr: 'المصروفات والأجور المستحقة',
    labelEn: 'Accrued Expenses & Wages',
    naturalSide: 'credit',
    accounts: [
      { code: '2020301', nameAr: 'أجور مستحقة', nameEn: 'Accrued Wages and Salaries' },
      { code: '2020302', nameAr: 'استشارات مستحقة', nameEn: 'Accrued Consultancy Fees' },
      { code: '2020303', nameAr: 'إيجارات مستحقة', nameEn: 'Accrued Rent' },
      { code: '2020304', nameAr: 'مصروفات عقود بيع مستحقة', nameEn: 'Accrued Sales Contract Expenses' },
      { code: '2020309', nameAr: 'مصروفات أخرى مستحقة', nameEn: 'Other Accrued Expenses' },
    ],
  },
  {
    id: 'equity',
    labelAr: 'حقوق الملكية وجاري الشركاء',
    labelEn: "Equity & Partners' Current Accounts",
    naturalSide: 'credit',
    accounts: [
      { code: '20101', nameAr: 'رأس المال', nameEn: 'Share Capital' },
      { code: '20102', nameAr: 'أرباح ( خسائر ) مرحلة', nameEn: 'Retained Earnings / Accumulated Losses' },
      { code: '20103', nameAr: 'صافي أرباح / خسائر العام الحالي', nameEn: 'Net Income / Loss for the Current Year' },
      { code: '2010401', nameAr: 'جاري الشريك 1', nameEn: 'Partner 1 Current Account' },
      { code: '2010402', nameAr: 'جاري الشريك 2', nameEn: 'Partner 2 Current Account' },
    ],
  },
];

export const FLAT_DEFAULT_BS_ACCOUNTS = BALANCE_SHEET_GROUPS.flatMap((g) =>
  g.accounts.map((a) => ({
    ...a,
    groupId: g.id,
    naturalSide: g.naturalSide,
  }))
);

export const CUTOVER_SERIAL_COUNTERS = [
  {
    key: 'tax_invoice',
    labelAr: 'بداية ترقيم الفاتورة الضريبية',
    labelEn: 'Tax Invoice Starting Serial',
    hasPrefix: true,
    prefixKey: 'taxSerialPrefix',
    defaultPrefix: 'INV-',
    companyProfileField: 'taxStartingSerial',
  },
  {
    key: 'delivery_note',
    labelAr: 'بداية ترقيم إذن التسليم (DN)',
    labelEn: 'Delivery Note Starting Serial',
    hasPrefix: true,
    prefixKey: 'dnSerialPrefix',
    defaultPrefix: 'DN-',
    companyProfileField: 'dnStartingSerial',
  },
  {
    key: 'sales_order',
    labelAr: 'بداية ترقيم أوامر البيع (SO)',
    labelEn: 'Sales Order Starting Serial',
    counterDocId: 'cutover_sales_order',
  },
  {
    key: 'purchase_order',
    labelAr: 'بداية ترقيم أوامر الشراء (PO)',
    labelEn: 'Purchase Order Starting Serial',
    counterDocId: 'cutover_purchase_order',
  },
  {
    key: 'goods_receipt',
    labelAr: 'بداية ترقيم أذون الاستلام (GRN)',
    labelEn: 'Goods Receipt (GRN) Starting Serial',
    counterDocId: 'cutover_goods_receipt',
  },
  {
    key: 'cash_voucher',
    labelAr: 'بداية ترقيم سندات الخزينة',
    labelEn: 'Cash Voucher Starting Serial',
    counterDocId: 'cutover_cash_voucher',
  },
  {
    key: 'bank_tx',
    labelAr: 'بداية ترقيم الحركات البنكية',
    labelEn: 'Bank Transaction Starting Serial',
    counterDocId: 'cutover_bank_tx',
  },
];

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function isBsAccountRecord(rec) {
  return (
    Boolean(rec) &&
    rec.recordKind !== 'tab_attachment' &&
    rec.recordKind !== 'session_entry' &&
    rec.recordKind !== 'serial_counters' &&
    !rec.isDeleted
  );
}

export function summarizeBalanceSheetOpening(rows = []) {
  let totalDebitEgp = 0;
  let totalCreditEgp = 0;
  let nonZeroCount = 0;
  const groupTotals = {};

  const active = (rows || []).filter(isBsAccountRecord);
  for (const r of active) {
    const code = String(r.accountCode || '').trim();
    if (!code || code === OPENING_SUSPENSE_CODE) continue;
    const debit = round2(Math.max(0, Number(r.debit) || 0));
    const credit = round2(Math.max(0, Number(r.credit) || 0));
    const grp = r.groupId || 'custom';
    if (!groupTotals[grp]) groupTotals[grp] = { debit: 0, credit: 0, count: 0 };
    if (debit > 0 || credit > 0) {
      nonZeroCount += 1;
      totalDebitEgp += debit;
      totalCreditEgp += credit;
      groupTotals[grp].debit = round2(groupTotals[grp].debit + debit);
      groupTotals[grp].credit = round2(groupTotals[grp].credit + credit);
      groupTotals[grp].count += 1;
    }
  }

  totalDebitEgp = round2(totalDebitEgp);
  totalCreditEgp = round2(totalCreditEgp);

  return {
    totalItems: active.length,
    completedItems: nonZeroCount,
    nonZeroCount,
    totalDebitEgp,
    totalCreditEgp,
    netSuspenseDeltaEgp: round2(totalDebitEgp - totalCreditEgp),
    groupTotals,
  };
}

export function buildBalanceSheetOpeningJeLines(rows = [], cutoverDate = '') {
  const lines = [];
  const active = (rows || [])
    .filter(isBsAccountRecord)
    .sort((a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || '')));

  for (const r of active) {
    const code = String(r.accountCode || '').trim();
    if (!code || code === OPENING_SUSPENSE_CODE) {
      continue;
    }
    const debit = round2(Math.max(0, Number(r.debit) || 0));
    const credit = round2(Math.max(0, Number(r.credit) || 0));
    if (debit <= 0 && credit <= 0) continue;
    if (debit > 0 && credit > 0) {
      throw new Error(`Account ${code} cannot have both Debit and Credit positive on the same row.`);
    }

    lines.push({
      accountCode: code,
      accountNameAr: String(r.nameAr || code),
      accountNameEn: String(r.nameEn || r.nameAr || code),
      debit,
      credit,
      memoAr: String(r.notes || `رصيد افتتاحي — ${r.nameAr || code} (${cutoverDate})`),
      memoEn: String(r.notes || `Opening balance — ${r.nameEn || code} (${cutoverDate})`),
    });
  }

  const rawDebitEgp = round2(lines.reduce((s, l) => s + l.debit, 0));
  const rawCreditEgp = round2(lines.reduce((s, l) => s + l.credit, 0));
  const diff = round2(rawDebitEgp - rawCreditEgp);

  if (Math.abs(diff) > 0.009) {
    lines.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: 'تسوية الأرصدة الافتتاحية',
      accountNameEn: 'Opening Balance Equity / Suspense',
      debit: diff < 0 ? Math.abs(diff) : 0,
      credit: diff > 0 ? diff : 0,
      memoAr: `تسوية الأرصدة الافتتاحية (الميزانية والإقفال)`,
      memoEn: `Opening balance suspense offset (balance_sheet)`,
    });
  }

  return {
    lines,
    totalDebit: round2(lines.reduce((s, l) => s + l.debit, 0)),
    totalCredit: round2(lines.reduce((s, l) => s + l.credit, 0)),
    rawDebitEgp,
    rawCreditEgp,
    suspenseOffsetEgp: diff,
  };
}

/**
 * Full 10-tab Trial Balance reconciliation proof.
 * When `suspense20105Balance === 0.00`, all 10 tabs reconcile cleanly.
 */
export function computeTenTabReconciliation(sessionsMap = {}) {
  let totalDebit = 0;
  let totalCredit = 0;
  let postedTabsCount = 0;
  const tabRows = [];

  const glTabs = OPENING_BALANCE_TABS.filter(
    (t) => Array.isArray(t.glAccounts) && t.glAccounts.length > 0
  );

  for (const tab of glTabs) {
    const s = sessionsMap?.[tab.id] || {};
    const debit = round2(Number(s.totalDebitEgp) || 0);
    const credit = round2(Number(s.totalCreditEgp) || 0);
    const status = s.status || 'not_started';
    const isPosted = status === 'posted_locked';
    if (isPosted) postedTabsCount += 1;
    totalDebit += debit;
    totalCredit += credit;

    tabRows.push({
      id: tab.id,
      routeTabId: tab.routeTabId,
      phase: tab.phase,
      labelAr: tab.shortLabelAr,
      labelEn: tab.shortLabelEn,
      status,
      isPosted,
      postedJeId: s.postedJeId || '',
      approvedByName: s.approvedByName || '',
      approvedAt: s.approvedAt || '',
      totalDebit: debit,
      totalCredit: credit,
      delta: round2(debit - credit),
    });
  }

  totalDebit = round2(totalDebit);
  totalCredit = round2(totalCredit);
  const suspense20105Balance = round2(totalDebit - totalCredit);
  const isZeroBalanced = Math.abs(suspense20105Balance) < 0.01;
  const allTenTabsPosted = postedTabsCount === glTabs.length;

  return {
    totalDebit,
    totalCredit,
    suspense20105Balance,
    isZeroBalanced,
    postedTabsCount,
    totalTabsCount: glTabs.length,
    allTenTabsPosted,
    readyForFinalLock: allTenTabsPosted && isZeroBalanced,
    tabRows,
  };
}

/**
 * Validates starting serial counters before saving/posting.
 */
export function validateSerialCounters(counters = {}, maxExisting = {}) {
  const errors = [];
  const cleaned = {};

  for (const def of CUTOVER_SERIAL_COUNTERS) {
    const rawVal = counters?.[def.key];
    if (rawVal === '' || rawVal === null || rawVal === undefined) {
      cleaned[def.key] = '';
    } else {
      const n = Math.floor(Number(rawVal));
      if (!Number.isFinite(n) || n < 1) {
        errors.push(`Invalid starting serial for ${def.key}: must be >= 1`);
      } else {
        const liveMax = Number(maxExisting?.[def.key] || 0);
        if (liveMax > 0 && n <= liveMax) {
          errors.push(
            `Starting serial for ${def.key} (${n}) must be greater than highest live serial (${liveMax}).`
          );
        }
        cleaned[def.key] = n;
      }
    }

    if (def.hasPrefix && def.prefixKey) {
      cleaned[def.prefixKey] = String(counters?.[def.prefixKey] ?? def.defaultPrefix).trim() || def.defaultPrefix;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    cleaned,
  };
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(n) {
  return (Number(n) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Generates an A4 print-ready HTML document for the Official Go-Live Opening Balances Sign-Off Report.
 */
export function buildOpeningSignOffPrintHtml({
  config = {},
  reconciliation = null,
  bsRows = [],
  serialCounters = {},
  companyProfile = {},
  isAr = true,
  logoUrl = '',
}) {
  const dir = isAr ? 'rtl' : 'ltr';
  const lang = isAr ? 'ar' : 'en';
  const recon = reconciliation || computeTenTabReconciliation({});
  const effectiveLogo = logoUrl || (isAr ? '/logo.png' : '/logo-en.png');
  const title = isAr
    ? 'محضر اعتماد وإقفال الأرصدة الافتتاحية'
    : 'Go-Live Opening Balances Sign-Off Report';
  const companyName = isAr
    ? companyProfile?.companyNameAr || 'الطاووس للصناعات الغذائية'
    : companyProfile?.companyNameEn || 'Al Tawoos Food Industries';

  const tabTableRows = recon.tabRows
    .map(
      (r, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td><strong>${escHtml(isAr ? r.labelAr : r.labelEn)}</strong></td>
        <td style="font-family:monospace;font-size:11px;">${escHtml(r.postedJeId || '—')}</td>
        <td style="text-align:center;">${escHtml(r.isPosted ? (isAr ? 'مُرحّل ومعتمد' : 'Posted') : r.status)}</td>
        <td class="num">${fmtMoney(r.totalDebit)}</td>
        <td class="num">${fmtMoney(r.totalCredit)}</td>
        <td class="num">${fmtMoney(r.delta)}</td>
        <td>${escHtml(r.approvedByName || '—')}</td>
      </tr>`
    )
    .join('');

  const activeBsRows = (bsRows || []).filter(
    (r) => isBsAccountRecord(r) && ((Number(r.debit) || 0) > 0 || (Number(r.credit) || 0) > 0)
  );
  const bsTableRows = activeBsRows
    .map(
      (r) => `
      <tr>
        <td style="font-family:monospace;">${escHtml(r.accountCode)}</td>
        <td>${escHtml(isAr ? r.nameAr || r.nameEn : r.nameEn || r.nameAr)}</td>
        <td class="num">${fmtMoney(r.debit)}</td>
        <td class="num">${fmtMoney(r.credit)}</td>
        <td>${escHtml(r.notes || '')}</td>
      </tr>`
    )
    .join('');

  const serialRows = CUTOVER_SERIAL_COUNTERS.map(
    (d) => `
      <tr>
        <td>${escHtml(isAr ? d.labelAr : d.labelEn)}</td>
        <td style="font-family:monospace;text-align:center;">${d.hasPrefix ? escHtml(serialCounters?.[d.prefixKey] || d.defaultPrefix) : '—'}</td>
        <td style="font-family:monospace;text-align:center;font-weight:700;">${escHtml(serialCounters?.[d.key] || '—')}</td>
      </tr>`
  ).join('');

  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <title>${escHtml(title)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: "Cairo", "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 0; font-size: 12px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #014EA8; padding-bottom: 10px; margin-bottom: 16px; }
    .header img { height: 48px; object-fit: contain; }
    .meta { text-align: ${isAr ? 'left' : 'right'}; font-size: 11px; color: #334155; }
    h1 { font-size: 17px; margin: 0 0 4px; color: #014EA8; }
    h2 { font-size: 13px; margin: 18px 0 6px; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 7px; vertical-align: middle; }
    th { background: #f1f5f9; font-weight: 700; color: #1e293b; }
    .num { font-family: "JetBrains Mono", monospace; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .tfoot td { background: #e2e8f0; font-weight: 800; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 11px; border: 1px solid; }
    .badge-ok { background: #ecfdf5; color: #065f46; border-color: #6ee7b7; }
    .badge-warn { background: #fffbeb; color: #92400e; border-color: #fcd34d; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 34px; page-break-inside: avoid; }
    .sig-box { border-top: 1px solid #475569; padding-top: 8px; text-align: center; font-size: 11px; font-weight: 700; color: #334155; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <img src="${escHtml(effectiveLogo)}" alt="${escHtml(companyName)}" />
    </div>
    <div class="meta">
      <h1>${escHtml(title)}</h1>
      <div>${isAr ? 'تاريخ القطع:' : 'Cutover Date:'} <strong>${escHtml(config?.cutoverDate || '—')}</strong></div>
      <div>${isAr ? 'الحالة:' : 'Status:'} <strong>${escHtml(config?.isGloballyLocked ? (isAr ? 'مقفل نهائياً' : 'Locked') : (isAr ? 'مسودة / قيد المراجعة' : 'Open'))}</strong></div>
      <div>${isAr ? 'تاريخ الطباعة:' : 'Printed:'} ${escHtml(new Date().toISOString().slice(0, 10))}</div>
    </div>
  </div>

  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
    <span class="badge ${recon.isZeroBalanced ? 'badge-ok' : 'badge-warn'}">
      ${escHtml(OPENING_SUSPENSE_CODE)} ${isAr ? 'رصيد حساب التسوية:' : 'Suspense Balance:'} ${fmtMoney(recon.suspense20105Balance)} EGP
      (${recon.isZeroBalanced ? (isAr ? 'متوازن 0.00' : 'Balanced 0.00') : (isAr ? 'غير متوازن' : 'Out of Balance')})
    </span>
    <span style="font-size:11px;font-weight:700;color:#475569;">
      ${isAr ? 'التبويبات المرحلة:' : 'Posted Tabs:'} ${recon.postedTabsCount} / ${recon.totalTabsCount}
    </span>
  </div>

  <h2>${isAr ? '1. ملخص ميزان المراجعة الافتتاحي (10 تبويبات)' : '1. Opening Trial Balance Summary (10 Tabs)'}</h2>
  <table>
    <thead>
      <tr>
        <th style="width:28px;">#</th>
        <th>${isAr ? 'التبويب' : 'Tab'}</th>
        <th>${isAr ? 'رقم القيد' : 'JE Ref'}</th>
        <th>${isAr ? 'الحالة' : 'Status'}</th>
        <th>${isAr ? 'مدين (EGP)' : 'Debit (EGP)'}</th>
        <th>${isAr ? 'دائن (EGP)' : 'Credit (EGP)'}</th>
        <th>${isAr ? 'الفرق 20105' : '20105 Δ'}</th>
        <th>${isAr ? 'المعتمد' : 'Approved By'}</th>
      </tr>
    </thead>
    <tbody>${tabTableRows}</tbody>
    <tfoot>
      <tr class="tfoot">
        <td colspan="4">${isAr ? 'الإجمالي الكلي' : 'Grand Total'}</td>
        <td class="num">${fmtMoney(recon.totalDebit)}</td>
        <td class="num">${fmtMoney(recon.totalCredit)}</td>
        <td class="num">${fmtMoney(recon.suspense20105Balance)}</td>
        <td></td>
      </tr>
    </tfoot>
  </table>

  ${
    activeBsRows.length > 0
      ? `<h2>${isAr ? '2. تفاصيل الأصول الثابتة وحقوق الملكية والالتزامات' : '2. Balance Sheet & Equity Details'}</h2>
         <table>
           <thead>
             <tr>
               <th style="width:90px;">${isAr ? 'كود الحساب' : 'GL Code'}</th>
               <th>${isAr ? 'اسم الحساب' : 'Account Name'}</th>
               <th style="width:110px;">${isAr ? 'مدين' : 'Debit'}</th>
               <th style="width:110px;">${isAr ? 'دائن' : 'Credit'}</th>
               <th>${isAr ? 'ملاحظات' : 'Notes'}</th>
             </tr>
           </thead>
           <tbody>${bsTableRows}</tbody>
         </table>`
      : ''
  }

  <h2>${isAr ? '3. بداية ترقيم المستندات عند القطع' : '3. Cutover Starting Document Serials'}</h2>
  <table>
    <thead>
      <tr>
        <th>${isAr ? 'المستند' : 'Document Type'}</th>
        <th style="width:100px;">${isAr ? 'البادئة' : 'Prefix'}</th>
        <th style="width:120px;">${isAr ? 'بداية الترقيم' : 'Starting Serial'}</th>
      </tr>
    </thead>
    <tbody>${serialRows}</tbody>
  </table>

  <div class="sigs">
    <div class="sig-box">${isAr ? 'اعتماد رئيس الحسابات / المدير المالي' : 'Chief Accountant / Finance Manager'}</div>
    <div class="sig-box">${isAr ? 'اعتماد المدير العام' : 'General Admin / Managing Director'}</div>
  </div>

  <div class="no-print" style="margin-top:20px;text-align:center;">
    <button onclick="window.print()" style="padding:8px 20px;background:#014EA8;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">
      ${isAr ? 'طباعة المحضر' : 'Print Report'}
    </button>
  </div>
</body>
</html>`;
}
