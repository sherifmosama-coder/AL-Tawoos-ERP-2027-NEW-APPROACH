/**
 * Pure Helpers for HR Phase 4 — Bank Sheet Prep & Private Family Reallocation
 * ---------------------------------------------------------------------------
 * Used by both the React UI (`HrBankSheetPrepTab.jsx`) and Node unit tests.
 * Zero Firebase / browser dependencies.
 */

export const DEFAULT_REALLOCATION_COLUMNS = [
  { id: 'supplementary', labelAr: 'يضاف تكميلي', labelEn: 'Supplementary', amounts: {} },
  { id: 'installment', labelAr: 'يضاف مساهمة في القسط', labelEn: 'Installment Contribution', amounts: {} },
  { id: 'rent', labelAr: 'يضاف مساهمة بالايجار', labelEn: 'Rent Contribution', amounts: {} },
  { id: 'one_card', labelAr: 'كارت واحد', labelEn: 'One Card', amounts: {} },
];

export function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normalizeAmountMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, val] of Object.entries(raw)) {
    const id = String(key || '').trim();
    if (!id) continue;
    const num = Number(val);
    if (Number.isFinite(num)) {
      out[id] = round2(num);
    }
  }
  return out;
}

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function getMonthDateBounds(monthKey) {
  const clean = String(monthKey || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${dd}`,
  };
}

export function isTemplateActiveOnDate(template, isoDate) {
  const target = String(isoDate || '').trim();
  if (!ISO_DATE_PATTERN.test(target)) return false;
  if (!template || !ISO_DATE_PATTERN.test(String(template.startDate || '').trim())) return false;
  const startDate = String(template.startDate).trim();
  const endDate = String(template.endDate || '').trim();
  if (endDate && !ISO_DATE_PATTERN.test(endDate)) return false;
  return startDate <= target && (!endDate || endDate >= target);
}

export function isTemplateActiveForMonth(template, monthKey) {
  if (!template || !ISO_DATE_PATTERN.test(String(template.startDate || ''))) return false;
  const bounds = getMonthDateBounds(monthKey);
  if (!bounds) return false;
  const startDate = String(template.startDate);
  const endDate = String(template.endDate || '');
  if (endDate && !ISO_DATE_PATTERN.test(endDate)) return false;
  return startDate <= bounds.end && (!endDate || endDate >= bounds.start);
}

export function createDefaultTemplate({
  id = 'tpl_default',
  name = '',
  startDate = '',
  endDate = '',
  memberEmployeeIds = [],
  columns = null,
} = {}) {
  const defaultStart = `${new Date().getFullYear()}-01-01`;
  const cleanStart = ISO_DATE_PATTERN.test(String(startDate || '').trim())
    ? String(startDate).trim()
    : defaultStart;
  const cleanEnd = ISO_DATE_PATTERN.test(String(endDate || '').trim())
    ? String(endDate).trim()
    : '';
  return {
    id: String(id || '').trim() || `tpl_${Date.now().toString(36)}`,
    name: String(name || '').trim(),
    startDate: cleanStart,
    endDate: cleanEnd,
    memberEmployeeIds: Array.from(
      new Set(
        (Array.isArray(memberEmployeeIds) ? memberEmployeeIds : [])
          .map((eid) => String(eid || '').trim())
          .filter(Boolean)
      )
    ),
    columns: normalizeColumns(columns),
  };
}

function normalizeColumns(rawColumns) {
  let columns = [];
  if (Array.isArray(rawColumns) && rawColumns.length > 0) {
    const seenIds = new Set();
    columns = rawColumns
      .map((col, idx) => {
        if (!col || typeof col !== 'object') return null;
        let id = String(col.id || '').trim() || `col_${idx + 1}`;
        if (seenIds.has(id)) {
          id = `${id}_${idx + 1}`;
        }
        seenIds.add(id);
        const labelAr = String(col.labelAr || col.labelEn || id).trim();
        const labelEn = String(col.labelEn || col.labelAr || id).trim();
        return {
          id,
          labelAr,
          labelEn,
          amounts: normalizeAmountMap(col.amounts),
        };
      })
      .filter(Boolean);
  }

  if (columns.length === 0) {
    columns = DEFAULT_REALLOCATION_COLUMNS.map((c) => ({
      id: c.id,
      labelAr: c.labelAr,
      labelEn: c.labelEn,
      amounts: {},
    }));
  }

  return columns;
}

export function normalizeReallocationConfig(raw = {}, fallbackStartDate = '2026-01-01') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fallbackStart = ISO_DATE_PATTERN.test(String(fallbackStartDate || '').trim())
    ? String(fallbackStartDate).trim()
    : '2026-01-01';

  let templates = [];
  if (Array.isArray(src.templates) && src.templates.length > 0) {
    const seenTplIds = new Set();
    templates = src.templates
      .map((tpl, idx) => {
        if (!tpl || typeof tpl !== 'object') return null;
        let id = String(tpl.id || '').trim() || `tpl_${idx + 1}`;
        if (seenTplIds.has(id)) id = `${id}_${idx + 1}`;
        seenTplIds.add(id);
        return createDefaultTemplate({
          id,
          name: tpl.name || '',
          startDate: tpl.startDate || fallbackStart,
          endDate: tpl.endDate || '',
          memberEmployeeIds: tpl.memberEmployeeIds,
          columns: tpl.columns,
        });
      })
      .filter(Boolean);
  } else if (
    (Array.isArray(src.memberEmployeeIds) && src.memberEmployeeIds.length > 0) ||
    (Array.isArray(src.columns) && src.columns.length > 0)
  ) {
    templates = [
      createDefaultTemplate({
        id: 'tpl_default',
        name: '',
        startDate: fallbackStart,
        endDate: '',
        memberEmployeeIds: src.memberEmployeeIds,
        columns: src.columns,
      }),
    ];
  } else {
    templates = [
      createDefaultTemplate({
        id: 'tpl_default',
        name: '',
        startDate: fallbackStart,
        endDate: '',
        memberEmployeeIds: [],
        columns: null,
      }),
    ];
  }

  templates.sort((a, b) => a.startDate.localeCompare(b.startDate));

  const savedMonths = Array.from(
    new Set(
      (Array.isArray(src.savedMonths) ? src.savedMonths : [])
        .map((m) => String(m || '').trim())
        .filter((m) => /^\d{4}-\d{2}$/.test(m))
    )
  ).sort();

  return {
    templates,
    savedMonths,
  };
}

export function resolveTemplateForMonth(templates = [], monthKey) {
  if (!Array.isArray(templates) || templates.length === 0) return null;
  const matching = templates.filter((tpl) => isTemplateActiveForMonth(tpl, monthKey));
  if (matching.length === 0) return null;
  let winner = matching[0];
  for (let i = 1; i < matching.length; i += 1) {
    const candidate = matching[i];
    if (String(candidate.startDate || '') >= String(winner.startDate || '')) {
      winner = candidate;
    }
  }
  return winner;
}

export function findTemplatePeriodOverlaps(templates = []) {
  if (!Array.isArray(templates) || templates.length < 2) return [];
  const valid = templates
    .filter((t) => t && ISO_DATE_PATTERN.test(String(t.startDate || '')))
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  const overlaps = [];
  for (let i = 0; i < valid.length; i += 1) {
    const a = valid[i];
    const aEnd = a.endDate && ISO_DATE_PATTERN.test(a.endDate) ? a.endDate : '9999-12-31';
    for (let j = i + 1; j < valid.length; j += 1) {
      const b = valid[j];
      const bEnd = b.endDate && ISO_DATE_PATTERN.test(b.endDate) ? b.endDate : '9999-12-31';
      if (a.startDate <= bEnd && b.startDate <= aEnd) {
        overlaps.push({ aId: a.id, bId: b.id });
      }
    }
  }
  return overlaps;
}

export function computeReallocationMatrix({
  memberIds = [],
  declaredByEmpId = {},
  columns = [],
  exceptionalByEmpId = {},
} = {}) {
  const cleanMemberIds = Array.from(
    new Set(
      (Array.isArray(memberIds) ? memberIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  const cleanColumns = Array.isArray(columns) ? columns : [];
  const declaredMap = declaredByEmpId && typeof declaredByEmpId === 'object' ? declaredByEmpId : {};
  const exceptionalMap = exceptionalByEmpId && typeof exceptionalByEmpId === 'object' ? exceptionalByEmpId : {};

  const columnBalances = cleanColumns.map((col) => {
    const amounts = col?.amounts && typeof col.amounts === 'object' ? col.amounts : {};
    const balance = round2(
      cleanMemberIds.reduce((sum, empId) => sum + (Number(amounts[empId]) || 0), 0)
    );
    return {
      id: col.id,
      balance,
      isBalanced: Math.abs(balance) < 0.005,
    };
  });

  const rows = cleanMemberIds.map((empId) => {
    const declared = round2(declaredMap[empId] || 0);
    const columnValues = {};
    let recurringSum = 0;

    for (const col of cleanColumns) {
      const val = round2(col?.amounts?.[empId] || 0);
      columnValues[col.id] = val;
      recurringSum += val;
    }

    const recurringNet = round2(recurringSum);
    const exceptional = round2(exceptionalMap[empId] || 0);
    const positiveTotal = round2(
      (recurringNet > 0 ? recurringNet : 0) + (exceptional > 0 ? exceptional : 0)
    );
    const negativeTotal = round2(
      (recurringNet < 0 ? recurringNet : 0) + (exceptional < 0 ? exceptional : 0)
    );
    const finalAmount = round2(declared + recurringNet + exceptional);
    const isNegative = finalAmount < -0.005;

    return {
      employeeId: empId,
      declared,
      columnValues,
      recurringNet,
      exceptional,
      positiveTotal,
      negativeTotal,
      finalAmount,
      isNegative,
    };
  });

  const recurringNetBalance = round2(rows.reduce((sum, r) => sum + r.recurringNet, 0));
  const exceptionalBalance = round2(rows.reduce((sum, r) => sum + r.exceptional, 0));
  const totalDeclared = round2(rows.reduce((sum, r) => sum + r.declared, 0));
  const totalPositive = round2(rows.reduce((sum, r) => sum + r.positiveTotal, 0));
  const totalNegative = round2(rows.reduce((sum, r) => sum + r.negativeTotal, 0));
  const totalFinal = round2(rows.reduce((sum, r) => sum + r.finalAmount, 0));

  const allColumnsBalanced =
    columnBalances.every((c) => c.isBalanced) &&
    Math.abs(recurringNetBalance) < 0.005 &&
    Math.abs(exceptionalBalance) < 0.005;

  const hasNegativeFinal = rows.some((r) => r.isNegative);
  const isValid = allColumnsBalanced && !hasNegativeFinal;

  const columnBalancesById = {};
  for (const cb of columnBalances) {
    columnBalancesById[cb.id] = cb;
  }

  return {
    rows,
    columnBalances,
    columnBalancesById,
    recurringNetBalance,
    exceptionalBalance,
    totalDeclared,
    totalPositive,
    totalNegative,
    totalFinal,
    allColumnsBalanced,
    hasNegativeFinal,
    isValid,
  };
}

export function validateBankRowFields({ accountNumber, beneficiaryName, employeeId } = {}) {
  const cleanAccountNo = String(accountNumber ?? '').trim();
  const cleanEmployeeId = String(employeeId ?? '').trim();
  const cleanName = String(beneficiaryName ?? '').trim();

  const isValidAccountNo = /^\d{11}$|^\d{13}$/.test(cleanAccountNo);
  const isValidEmployeeId = /^\d{10}$/.test(cleanEmployeeId);
  const isValidName = cleanName.length > 0;

  const errors = [];
  if (!isValidAccountNo) {
    errors.push('Account No. must be 11 or 13 digits');
  }
  if (!isValidName) {
    errors.push('Beneficiary Name is required');
  }
  if (!isValidEmployeeId) {
    errors.push('Employee ID must be 10 digits');
  }

  return {
    isValid: isValidAccountNo && isValidEmployeeId && isValidName,
    isValidAccountNo,
    isValidEmployeeId,
    isValidName,
    errors,
  };
}

export function getPayrollLineBankAmount(line) {
  if (!line || typeof line !== 'object') return 0;
  if (line.bankPayAmount !== undefined && line.bankPayAmount !== null) {
    return round2(line.bankPayAmount);
  }
  if (line.paymentMethod === 'bank_transfer') {
    return round2(line.netPay || 0);
  }
  return 0;
}

export function buildConsolidatedBankSheet({
  employees = [],
  payrollLines = [],
  reallocatedByEmpId = {},
} = {}) {
  const safeEmployees = Array.isArray(employees) ? employees : [];
  const safeLines = Array.isArray(payrollLines) ? payrollLines : [];
  const reallocatedMap = reallocatedByEmpId && typeof reallocatedByEmpId === 'object' ? reallocatedByEmpId : {};

  const lineByEmpId = new Map();
  for (const line of safeLines) {
    const eid = String(line?.employeeId || '').trim();
    if (eid) lineByEmpId.set(eid, line);
  }

  // Group entries by non-empty account number; missing account numbers never merge together.
  const groups = new Map();

  for (const emp of safeEmployees) {
    if (!emp || !emp.id) continue;
    const empId = String(emp.id);
    const isReallocated = Object.prototype.hasOwnProperty.call(reallocatedMap, empId);

    const amount = isReallocated
      ? round2(reallocatedMap[empId])
      : getPayrollLineBankAmount(lineByEmpId.get(empId));

    // Include positive entries, and also include reallocated members so primary metadata
    // can be picked if an outsourced positive entry shares their bank account.
    if (amount <= 0 && !isReallocated) continue;

    const bank = emp?.hrProfile?.bankAccount && typeof emp.hrProfile.bankAccount === 'object'
      ? emp.hrProfile.bankAccount
      : {};
    const cleanAccountNo = String(bank.accountNumber ?? '').trim();
    const groupKey = cleanAccountNo ? `acct:${cleanAccountNo}` : `__missing_${empId}`;

    if (!groups.has(groupKey)) {
      groups.set(groupKey, []);
    }
    groups.get(groupKey).push({
      emp,
      bank,
      empId,
      accountNumber: cleanAccountNo,
      amount,
      isReallocated,
    });
  }

  const rows = [];
  let grandTotal = 0;

  for (const [groupKey, entries] of groups.entries()) {
    const totalAmount = round2(entries.reduce((sum, e) => sum + e.amount, 0));
    if (totalAmount <= 0) continue;

    const primaryEntry =
      entries.find((e) => e.isReallocated) ||
      entries.find(
        (e) =>
          String(e.bank.accountHolderName || '').trim().length > 0 &&
          String(e.bank.customerId || '').trim().length > 0
      ) ||
      entries.find((e) => e.amount > 0) ||
      entries[0];

    const primaryEmp = primaryEntry.emp;
    const primaryBank = primaryEntry.bank;

    const accountNumber = String(primaryBank.accountNumber ?? '').trim();
    const beneficiaryName = String(
      primaryBank.accountHolderName || primaryEmp.nameEn || primaryEmp.nameAr || ''
    ).trim();
    const employeeId = String(primaryBank.customerId ?? '').trim();

    const validation = validateBankRowFields({
      accountNumber,
      beneficiaryName,
      employeeId,
    });

    const hasReallocated = entries.some((e) => e.isReallocated);
    const mergedMembers = entries
      .filter((e) => e.amount > 0)
      .map((e) => ({
        employeeId: e.empId,
        employeeCode: String(e.emp.employeeCode || e.empId),
        nameAr: String(e.emp.nameAr || e.emp.nameEn || ''),
        nameEn: String(e.emp.nameEn || e.emp.nameAr || ''),
        amount: e.amount,
        isReallocated: e.isReallocated,
      }));

    grandTotal = round2(grandTotal + totalAmount);

    rows.push({
      groupKey,
      primaryEmployeeId: primaryEntry.empId,
      primaryEmployeeCode: String(primaryEmp.employeeCode || primaryEntry.empId),
      primaryNameAr: String(primaryEmp.nameAr || primaryEmp.nameEn || ''),
      primaryNameEn: String(primaryEmp.nameEn || primaryEmp.nameAr || ''),
      accountNumber,
      beneficiaryName,
      currency: 'EGP',
      amount: totalAmount,
      employeeId,
      hasReallocated,
      mergedMembers,
      mergedCount: mergedMembers.length,
      validation,
    });
  }

  const invalidRowCount = rows.filter((r) => !r.validation.isValid).length;

  return {
    rows,
    totalAmount: grandTotal,
    invalidRowCount,
    hasValidationErrors: invalidRowCount > 0,
  };
}

function sanitizeTsvCell(value) {
  return String(value ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .trim();
}

export function formatBankSheetTsv(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  return rows
    .filter((row) => Number(row?.amount || 0) > 0)
    .map((row) => {
      const accountNumber = sanitizeTsvCell(row.accountNumber);
      const beneficiaryName = sanitizeTsvCell(row.beneficiaryName);
      const currency = sanitizeTsvCell(row.currency || 'EGP').toUpperCase();
      const amount = Number(row.amount || 0).toFixed(2);
      const employeeId = sanitizeTsvCell(row.employeeId);
      return [accountNumber, beneficiaryName, currency, amount, employeeId].join('\t');
    })
    .join('\n');
}

// ============================================================================
// BULK EMPLOYEE BANK INFO PASTE, AUTO-MATCH & VALIDATION
// ============================================================================

export function normalizeNameForMatch(raw = '') {
  return String(raw || '')
    .toLowerCase()
    // Remove Arabic diacritics (tashkeel) and tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Normalize alef variants
    .replace(/[أإآٱ]/g, 'ا')
    // Normalize taa marbuta / alef maqsura
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    // Collapse punctuation & whitespace
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isBankPasteHeaderRow(cols = []) {
  const joined = cols.map((c) => String(c || '').toLowerCase().trim()).join(' | ');
  return (
    joined.includes('customer name') ||
    joined.includes('account #') ||
    joined.includes('account no') ||
    joined.includes('customer id') ||
    joined.includes('br code') ||
    joined.includes('branch code') ||
    joined.includes('اسم العميل') ||
    joined.includes('رقم الحساب')
  );
}

/**
 * Parses pasted spreadsheet rows expecting:
 *   Customer Name | Account # | Customer ID | Br Code
 */
export function parsePastedBankRows(rawText = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const cols = line.includes('\t')
      ? line.split('\t')
      : line.includes(';')
      ? line.split(';')
      : line.split(',');

    const cleaned = cols.map((c) => String(c || '').trim().replace(/^"(.*)"$/, '$1').trim());
    if (cleaned.every((c) => !c)) continue;
    if (i === 0 && isBankPasteHeaderRow(cleaned)) continue;

    const accountHolderName = cleaned[0] || '';
    const accountNumber = String(cleaned[1] || '').replace(/\s+/g, '');
    const customerId = String(cleaned[2] || '').replace(/\s+/g, '');
    const branch = cleaned[3] || '';

    rows.push({
      id: `row_${i}_${Date.now().toString(36)}`,
      accountHolderName,
      accountNumber,
      customerId,
      branch,
    });
  }
  return rows;
}

/**
 * Scores a candidate employee against a pasted customer name.
 * Returns { employeeId, score, matchType } or null.
 */
export function matchEmployeeByName(customerName = '', employees = []) {
  const needle = normalizeNameForMatch(customerName);
  if (!needle) return null;
  const needleTokens = needle.split(' ').filter(Boolean);

  let best = null;
  let bestScore = 0;

  for (const emp of employees) {
    if (!emp || !emp.id) continue;
    const candidates = [
      emp.nameAr,
      emp.nameEn,
      emp?.hrProfile?.bankAccount?.accountHolderName,
    ]
      .map((s) => normalizeNameForMatch(s))
      .filter(Boolean);

    for (const cand of candidates) {
      let score = 0;
      if (cand === needle) {
        score = 100;
      } else if (cand.includes(needle) || needle.includes(cand)) {
        score = 80;
      } else {
        const candTokens = new Set(cand.split(' ').filter(Boolean));
        if (candTokens.size > 0 && needleTokens.length > 0) {
          let overlap = 0;
          for (const t of needleTokens) {
            if (candTokens.has(t)) overlap += 1;
          }
          const ratio = overlap / Math.max(needleTokens.length, candTokens.size);
          if (overlap >= 2 || (needleTokens.length === 1 && overlap === 1)) {
            score = Math.round(ratio * 75);
          }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = {
          employeeId: String(emp.id),
          score,
          matchType: score === 100 ? 'exact' : score >= 70 ? 'strong' : 'partial',
        };
      }
    }
  }

  return bestScore >= 45 ? best : null;
}

export function validateEmployeeBankEntry({ accountHolderName, accountNumber, customerId } = {}) {
  return validateBankRowFields({
    beneficiaryName: accountHolderName,
    accountNumber,
    employeeId: customerId,
  });
}
