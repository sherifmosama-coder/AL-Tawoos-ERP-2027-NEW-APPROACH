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

export function normalizeReallocationConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const memberEmployeeIds = Array.from(
    new Set(
      (Array.isArray(src.memberEmployeeIds) ? src.memberEmployeeIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );

  let columns = [];
  if (Array.isArray(src.columns) && src.columns.length > 0) {
    const seenIds = new Set();
    columns = src.columns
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

  const savedMonths = Array.from(
    new Set(
      (Array.isArray(src.savedMonths) ? src.savedMonths : [])
        .map((m) => String(m || '').trim())
        .filter((m) => /^\d{4}-\d{2}$/.test(m))
    )
  ).sort();

  return {
    memberEmployeeIds,
    columns,
    savedMonths,
  };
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
