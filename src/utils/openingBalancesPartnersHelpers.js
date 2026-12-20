/**
 * Pure Helpers & JE Builders for Go-Live Opening Balances — Phase 4 (Partners & Staff).
 * Zero Firebase SDK imports so it runs identically in Browser (React/Vite) and Node tests.
 *
 * Covers:
 *  - `clients`: Unpaid pre-ERP invoices/DNs (`1020301` DR) + Customer Advances (`2020205` CR) -> `JE-OB-CLIENTS`
 *  - `suppliers`: Unpaid pre-ERP bills/GRNs (`2020101` raw / `2020102` service CR) + Supplier Advances (`1020407` DR) -> `JE-OB-SUPPLIERS`
 *  - `staff_custodies`: Open employee custodies (`1020401` DR) + Staff loans (`1020402` DR) -> `JE-OB-STAFF`
 */

export const CLIENTS_AR_CODE = '1020301';
export const CLIENT_ADVANCES_CODE = '2020205';
export const SUPPLIERS_RAW_AP_CODE = '2020101';
export const SUPPLIERS_SERVICE_AP_CODE = '2020102';
export const SUPPLIER_ADVANCES_CODE = '1020407';
export const STAFF_CUSTODIES_CODE = '1020401';
export const STAFF_LOANS_CODE = '1020402';
export const OPENING_SUSPENSE_CODE = '20105';

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function isOpeningDataRecord(rec) {
  return (
    Boolean(rec) &&
    rec.recordKind !== 'tab_attachment' &&
    rec.recordKind !== 'session_entry' &&
    rec.recordKind !== 'serial_counters' &&
    !rec.isDeleted
  );
}

function cleanDate(val) {
  const str = String(val || '').trim();
  if (!str) return '';
  return str.slice(0, 10);
}

// =========================================================================
// 1. CLIENTS (1020301 AR + 2020205 Customer Advances)
// =========================================================================

export function computeClientRemaining(originalTotal, preCutoverPaid, explicitRemaining = '') {
  const hasOrig = originalTotal !== '' && originalTotal !== null && originalTotal !== undefined;
  const origNum = hasOrig ? Math.max(0, Number(originalTotal) || 0) : 0;
  const paidNum = Math.max(0, Number(preCutoverPaid) || 0);
  if (origNum > 0) {
    return round2(Math.max(0, origNum - paidNum));
  }
  const expNum = Math.max(0, Number(explicitRemaining) || 0);
  return round2(expNum);
}

export function normalizeClientOpeningRow(raw = {}) {
  const kind = raw.recordKind === 'client_advance' ? 'client_advance' : 'client_invoice';
  const clientId = String(raw.clientId || '').trim();
  const clientName = String(raw.clientName || '').trim();
  const notes = String(raw.notes || '').trim();

  if (kind === 'client_advance') {
    const amount = round2(Math.max(0, Number(raw.amount) || 0));
    return {
      id: raw.id || '',
      entityId: raw.entityId || '',
      tabId: 'clients',
      recordKind: 'client_advance',
      clientId,
      clientName,
      amount,
      receivedDate: cleanDate(raw.receivedDate),
      referenceNo: String(raw.referenceNo || '').trim(),
      notes,
    };
  }

  const allowedTypes = ['Tawoos', 'DeliveryNote', 'PL'];
  const rawDocType = String(raw.docType || 'Tawoos').trim();
  const docType = allowedTypes.includes(rawDocType) ? rawDocType : 'Tawoos';
  const originalTotal = round2(Math.max(0, Number(raw.originalTotal) || 0));
  const preCutoverPaid = round2(Math.max(0, Number(raw.preCutoverPaid) || 0));
  const remainingAmount = computeClientRemaining(
    raw.originalTotal,
    raw.preCutoverPaid,
    raw.remainingAmount
  );

  return {
    id: raw.id || '',
    entityId: raw.entityId || '',
    tabId: 'clients',
    recordKind: 'client_invoice',
    clientId,
    clientName,
    branchName: String(raw.branchName || '').trim(),
    docType,
    serialNo: String(raw.serialNo || '').trim(),
    invoiceDate: cleanDate(raw.invoiceDate),
    dueDate: cleanDate(raw.dueDate) || cleanDate(raw.invoiceDate),
    originalTotal: originalTotal > 0 ? originalTotal : remainingAmount,
    preCutoverPaid,
    remainingAmount,
    notes,
  };
}

export function summarizeClientsOpening(rows = []) {
  let invoiceCount = 0;
  let advanceCount = 0;
  let totalReceivableAr = 0;
  let totalCustomerAdvances = 0;
  let completedItems = 0;
  const byClient = {};

  const active = (rows || []).filter(isOpeningDataRecord);
  for (const raw of active) {
    const row = normalizeClientOpeningRow(raw);
    if (!row.clientId) continue;

    if (!byClient[row.clientId]) {
      byClient[row.clientId] = {
        clientId: row.clientId,
        clientName: row.clientName || row.clientId,
        arTotal: 0,
        advanceTotal: 0,
        netOpeningBalance: 0,
      };
    }

    if (row.recordKind === 'client_advance') {
      advanceCount += 1;
      if (row.amount > 0) {
        completedItems += 1;
        totalCustomerAdvances += row.amount;
        byClient[row.clientId].advanceTotal = round2(byClient[row.clientId].advanceTotal + row.amount);
      }
    } else {
      invoiceCount += 1;
      if (row.remainingAmount > 0) {
        completedItems += 1;
        totalReceivableAr += row.remainingAmount;
        byClient[row.clientId].arTotal = round2(byClient[row.clientId].arTotal + row.remainingAmount);
      }
    }
  }

  Object.values(byClient).forEach((entry) => {
    entry.netOpeningBalance = round2(entry.arTotal - entry.advanceTotal);
  });

  totalReceivableAr = round2(totalReceivableAr);
  totalCustomerAdvances = round2(totalCustomerAdvances);

  return {
    totalItems: active.length,
    completedItems,
    invoiceCount,
    advanceCount,
    totalReceivableAr,
    totalCustomerAdvances,
    totalDebitEgp: totalReceivableAr,
    totalCreditEgp: totalCustomerAdvances,
    netSuspenseDeltaEgp: round2(totalReceivableAr - totalCustomerAdvances),
    byClient,
  };
}

export function buildClientsOpeningJeLines(rows = [], cutoverDate = '') {
  const summary = summarizeClientsOpening(rows);
  const lines = [];

  const clientEntries = Object.values(summary.byClient).sort((a, b) =>
    String(a.clientId).localeCompare(String(b.clientId))
  );

  for (const entry of clientEntries) {
    if (entry.arTotal > 0.009) {
      lines.push({
        accountCode: CLIENTS_AR_CODE,
        accountNameAr: 'العملاء',
        accountNameEn: 'Trade Debtors / Customers',
        subledgerId: entry.clientId,
        subledgerName: entry.clientName,
        subledgerType: 'client',
        debit: entry.arTotal,
        credit: 0,
        memoAr: `رصيد افتتاحي فواتير مفتوحة — ${entry.clientName} (${cutoverDate})`,
        memoEn: `Opening unpaid invoices — ${entry.clientName} (${cutoverDate})`,
      });
    }
    if (entry.advanceTotal > 0.009) {
      lines.push({
        accountCode: CLIENT_ADVANCES_CODE,
        accountNameAr: 'دفعات مقدمة من العملاء',
        accountNameEn: 'Customer Advances (Unearned Revenue)',
        subledgerId: entry.clientId,
        subledgerName: entry.clientName,
        subledgerType: 'client',
        debit: 0,
        credit: entry.advanceTotal,
        memoAr: `رصيد افتتاحي دفعات مقدمة — ${entry.clientName} (${cutoverDate})`,
        memoEn: `Opening customer advance — ${entry.clientName} (${cutoverDate})`,
      });
    }
  }

  return appendSuspenseBalancingLine(lines, 'clients');
}

// =========================================================================
// 2. SUPPLIERS (2020101 Raw AP / 2020102 Service AP + 1020407 Advances)
// =========================================================================

export function resolveSupplierPayableGl(supplier = null) {
  if (!supplier || typeof supplier !== 'object') return SUPPLIERS_RAW_AP_CODE;
  const explicit = String(supplier.glAccountCode || supplier.payableAccountCode || '').trim();
  if (explicit === SUPPLIERS_SERVICE_AP_CODE) return SUPPLIERS_SERVICE_AP_CODE;
  if (explicit === SUPPLIERS_RAW_AP_CODE) return SUPPLIERS_RAW_AP_CODE;
  const typeStr = String(
    supplier.supplierType || supplier.category || supplier.type || ''
  ).toLowerCase();
  if (typeStr.includes('service') || typeStr.includes('expense') || typeStr.includes('خدم')) {
    return SUPPLIERS_SERVICE_AP_CODE;
  }
  return SUPPLIERS_RAW_AP_CODE;
}

export function normalizeSupplierOpeningRow(raw = {}, supplierMap = {}) {
  const kind = raw.recordKind === 'supplier_advance' ? 'supplier_advance' : 'supplier_bill';
  const supplierId = String(raw.supplierId || '').trim();
  const supObj = supplierMap[supplierId] || null;
  const supplierName = String(
    raw.supplierName || supObj?.nameAr || supObj?.name || supObj?.nameEn || ''
  ).trim();
  const notes = String(raw.notes || '').trim();

  if (kind === 'supplier_advance') {
    const amount = round2(Math.max(0, Number(raw.amount) || 0));
    return {
      id: raw.id || '',
      entityId: raw.entityId || '',
      tabId: 'suppliers',
      recordKind: 'supplier_advance',
      supplierId,
      supplierName,
      amount,
      paidDate: cleanDate(raw.paidDate),
      referenceNo: String(raw.referenceNo || '').trim(),
      notes,
    };
  }

  const rawGl = String(raw.payableGlCode || '').trim();
  const payableGlCode =
    rawGl === SUPPLIERS_SERVICE_AP_CODE || rawGl === SUPPLIERS_RAW_AP_CODE
      ? rawGl
      : resolveSupplierPayableGl(supObj);

  const originalTotal = round2(Math.max(0, Number(raw.originalTotal) || 0));
  const preCutoverPaid = round2(Math.max(0, Number(raw.preCutoverPaid) || 0));
  const remainingAmount = computeClientRemaining(
    raw.originalTotal,
    raw.preCutoverPaid,
    raw.remainingAmount
  );

  return {
    id: raw.id || '',
    entityId: raw.entityId || '',
    tabId: 'suppliers',
    recordKind: 'supplier_bill',
    supplierId,
    supplierName,
    payableGlCode,
    billNumber: String(raw.billNumber || '').trim(),
    billDate: cleanDate(raw.billDate),
    dueDate: cleanDate(raw.dueDate) || cleanDate(raw.billDate),
    isTaxOfficial: Boolean(raw.isTaxOfficial),
    originalTotal: originalTotal > 0 ? originalTotal : remainingAmount,
    preCutoverPaid,
    remainingAmount,
    notes,
  };
}

export function summarizeSuppliersOpening(rows = [], supplierMap = {}) {
  let billCount = 0;
  let advanceCount = 0;
  let totalRawAp = 0;
  let totalServiceAp = 0;
  let totalSupplierAdvances = 0;
  let completedItems = 0;
  const bySupplier = {};

  const active = (rows || []).filter(isOpeningDataRecord);
  for (const raw of active) {
    const row = normalizeSupplierOpeningRow(raw, supplierMap);
    if (!row.supplierId) continue;

    if (!bySupplier[row.supplierId]) {
      bySupplier[row.supplierId] = {
        supplierId: row.supplierId,
        supplierName: row.supplierName || row.supplierId,
        rawApTotal: 0,
        serviceApTotal: 0,
        advanceTotal: 0,
        netOpeningBalance: 0,
      };
    }

    if (row.recordKind === 'supplier_advance') {
      advanceCount += 1;
      if (row.amount > 0) {
        completedItems += 1;
        totalSupplierAdvances += row.amount;
        bySupplier[row.supplierId].advanceTotal = round2(
          bySupplier[row.supplierId].advanceTotal + row.amount
        );
      }
    } else {
      billCount += 1;
      if (row.remainingAmount > 0) {
        completedItems += 1;
        if (row.payableGlCode === SUPPLIERS_SERVICE_AP_CODE) {
          totalServiceAp += row.remainingAmount;
          bySupplier[row.supplierId].serviceApTotal = round2(
            bySupplier[row.supplierId].serviceApTotal + row.remainingAmount
          );
        } else {
          totalRawAp += row.remainingAmount;
          bySupplier[row.supplierId].rawApTotal = round2(
            bySupplier[row.supplierId].rawApTotal + row.remainingAmount
          );
        }
      }
    }
  }

  Object.values(bySupplier).forEach((entry) => {
    entry.netOpeningBalance = round2(entry.rawApTotal + entry.serviceApTotal - entry.advanceTotal);
  });

  totalRawAp = round2(totalRawAp);
  totalServiceAp = round2(totalServiceAp);
  totalSupplierAdvances = round2(totalSupplierAdvances);
  const totalCreditEgp = round2(totalRawAp + totalServiceAp);

  return {
    totalItems: active.length,
    completedItems,
    billCount,
    advanceCount,
    totalRawAp,
    totalServiceAp,
    totalSupplierAdvances,
    totalDebitEgp: totalSupplierAdvances,
    totalCreditEgp,
    netSuspenseDeltaEgp: round2(totalSupplierAdvances - totalCreditEgp),
    bySupplier,
  };
}

export function buildSuppliersOpeningJeLines(rows = [], supplierMap = {}, cutoverDate = '') {
  const summary = summarizeSuppliersOpening(rows, supplierMap);
  const lines = [];

  const supEntries = Object.values(summary.bySupplier).sort((a, b) =>
    String(a.supplierId).localeCompare(String(b.supplierId))
  );

  for (const entry of supEntries) {
    if (entry.rawApTotal > 0.009) {
      lines.push({
        accountCode: SUPPLIERS_RAW_AP_CODE,
        accountNameAr: 'موردين خامات',
        accountNameEn: 'Raw Material Suppliers',
        subledgerId: entry.supplierId,
        subledgerName: entry.supplierName,
        subledgerType: 'supplier',
        debit: 0,
        credit: entry.rawApTotal,
        memoAr: `رصيد افتتاحي مورد خامات — ${entry.supplierName} (${cutoverDate})`,
        memoEn: `Opening raw supplier bills — ${entry.supplierName} (${cutoverDate})`,
      });
    }
    if (entry.serviceApTotal > 0.009) {
      lines.push({
        accountCode: SUPPLIERS_SERVICE_AP_CODE,
        accountNameAr: 'موردين خدمات',
        accountNameEn: 'Service Suppliers',
        subledgerId: entry.supplierId,
        subledgerName: entry.supplierName,
        subledgerType: 'supplier',
        debit: 0,
        credit: entry.serviceApTotal,
        memoAr: `رصيد افتتاحي مورد خدمات — ${entry.supplierName} (${cutoverDate})`,
        memoEn: `Opening service supplier bills — ${entry.supplierName} (${cutoverDate})`,
      });
    }
    if (entry.advanceTotal > 0.009) {
      lines.push({
        accountCode: SUPPLIER_ADVANCES_CODE,
        accountNameAr: 'دفعات مقدمة للموردين',
        accountNameEn: 'Supplier Advances (Prepayments)',
        subledgerId: entry.supplierId,
        subledgerName: entry.supplierName,
        subledgerType: 'supplier',
        debit: entry.advanceTotal,
        credit: 0,
        memoAr: `رصيد افتتاحي دفعات مقدمة — ${entry.supplierName} (${cutoverDate})`,
        memoEn: `Opening supplier advance — ${entry.supplierName} (${cutoverDate})`,
      });
    }
  }

  return appendSuspenseBalancingLine(lines, 'suppliers');
}

// =========================================================================
// 3. STAFF CUSTODIES & LOANS (1020401 Custodies + 1020402 Staff Loans)
// =========================================================================

export function normalizeStaffOpeningRow(raw = {}) {
  const kind = raw.recordKind === 'staff_loan' ? 'staff_loan' : 'staff_custody';
  const amount = round2(Math.max(0, Number(raw.amount) || 0));
  return {
    id: raw.id || '',
    entityId: raw.entityId || '',
    tabId: 'staff_custodies',
    recordKind: kind,
    workerId: String(raw.workerId || '').trim(),
    workerName: String(raw.workerName || '').trim(),
    issuedDate: cleanDate(raw.issuedDate),
    referenceNo: String(raw.referenceNo || '').trim(),
    amount,
    notes: String(raw.notes || '').trim(),
  };
}

export function summarizeStaffOpening(rows = []) {
  let custodyCount = 0;
  let loanCount = 0;
  let totalCustodies = 0;
  let totalLoans = 0;
  let completedItems = 0;
  const byWorker = {};

  const active = (rows || []).filter(isOpeningDataRecord);
  for (const raw of active) {
    const row = normalizeStaffOpeningRow(raw);
    if (!row.workerId) continue;

    if (!byWorker[row.workerId]) {
      byWorker[row.workerId] = {
        workerId: row.workerId,
        workerName: row.workerName || row.workerId,
        custodyTotal: 0,
        loanTotal: 0,
      };
    }

    if (row.recordKind === 'staff_loan') {
      loanCount += 1;
      if (row.amount > 0) {
        completedItems += 1;
        totalLoans += row.amount;
        byWorker[row.workerId].loanTotal = round2(byWorker[row.workerId].loanTotal + row.amount);
      }
    } else {
      custodyCount += 1;
      if (row.amount > 0) {
        completedItems += 1;
        totalCustodies += row.amount;
        byWorker[row.workerId].custodyTotal = round2(
          byWorker[row.workerId].custodyTotal + row.amount
        );
      }
    }
  }

  totalCustodies = round2(totalCustodies);
  totalLoans = round2(totalLoans);
  const totalDebitEgp = round2(totalCustodies + totalLoans);

  return {
    totalItems: active.length,
    completedItems,
    custodyCount,
    loanCount,
    totalCustodies,
    totalLoans,
    totalDebitEgp,
    totalCreditEgp: 0,
    netSuspenseDeltaEgp: totalDebitEgp,
    byWorker,
  };
}

export function buildStaffOpeningJeLines(rows = [], cutoverDate = '') {
  const summary = summarizeStaffOpening(rows);
  const lines = [];

  const entries = Object.values(summary.byWorker).sort((a, b) =>
    String(a.workerId).localeCompare(String(b.workerId))
  );

  for (const entry of entries) {
    if (entry.custodyTotal > 0.009) {
      lines.push({
        accountCode: STAFF_CUSTODIES_CODE,
        accountNameAr: 'العهد',
        accountNameEn: 'Employee Custodies and Advances',
        subledgerId: entry.workerId,
        subledgerName: entry.workerName,
        subledgerType: 'worker',
        debit: entry.custodyTotal,
        credit: 0,
        memoAr: `رصيد افتتاحي عهدة موظف — ${entry.workerName} (${cutoverDate})`,
        memoEn: `Opening employee custody — ${entry.workerName} (${cutoverDate})`,
      });
    }
    if (entry.loanTotal > 0.009) {
      lines.push({
        accountCode: STAFF_LOANS_CODE,
        accountNameAr: 'السلف',
        accountNameEn: 'Staff Loans',
        subledgerId: entry.workerId,
        subledgerName: entry.workerName,
        subledgerType: 'worker',
        debit: entry.loanTotal,
        credit: 0,
        memoAr: `رصيد افتتاحي سلفة موظف — ${entry.workerName} (${cutoverDate})`,
        memoEn: `Opening staff loan — ${entry.workerName} (${cutoverDate})`,
      });
    }
  }

  return appendSuspenseBalancingLine(lines, 'staff_custodies');
}

// =========================================================================
// SHARED SUSPENSE BALANCING LINE
// =========================================================================

export function appendSuspenseBalancingLine(lines = [], tabId = '') {
  const totalDebit = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const totalCredit = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const diff = round2(totalDebit - totalCredit);

  const out = [...lines];
  if (Math.abs(diff) > 0.009) {
    out.push({
      accountCode: OPENING_SUSPENSE_CODE,
      accountNameAr: 'تسوية الأرصدة الافتتاحية',
      accountNameEn: 'Opening Balance Equity / Suspense',
      debit: diff < 0 ? Math.abs(diff) : 0,
      credit: diff > 0 ? diff : 0,
      memoAr: `تسوية الأرصدة الافتتاحية (${tabId})`,
      memoEn: `Opening balance suspense offset (${tabId})`,
    });
  }

  return {
    lines: out,
    totalDebit: round2(out.reduce((s, l) => s + (Number(l.debit) || 0), 0)),
    totalCredit: round2(out.reduce((s, l) => s + (Number(l.credit) || 0), 0)),
    rawDebitEgp: totalDebit,
    rawCreditEgp: totalCredit,
    suspenseOffsetEgp: diff,
  };
}
