/**
 * Excel (.xlsx) Template Export & Validated Import helpers for Opening Balances Hub.
 * Built on lazy-loaded `src/utils/excelWorkbook.js` (`write-excel-file` / `read-excel-file`).
 */

import { exportSheetsToXlsx, readXlsxBufferToRows } from './excelWorkbook';
import {
  EGP_SAFE_DENOMS,
  sanitizeDenominationsMap,
  computeSafeDenominationTotal,
  classifyBankNature,
  computeBankOpeningBreakdown,
} from './openingBalancesTreasuryHelpers';

export async function exportSafesOpeningTemplate(safes = [], recordsByEntityId = {}, isAr = true) {
  const rows = (safes || [])
    .filter((s) => s && !s.isDeleted)
    .map((s) => {
      const rec = recordsByEntityId[s.id] || {};
      const denoms = sanitizeDenominationsMap(
        rec.denominations || s.openingDenominations || s.balances?.EGP?.openingDenominations || {}
      );
      const row = {
        safe_id: s.id,
        safe_name: isAr ? s.nameAr || s.nameEn || s.id : s.nameEn || s.nameAr || s.id,
      };
      for (const d of EGP_SAFE_DENOMS) {
        row[`denom_${d}`] = denoms[String(d)] || 0;
      }
      row.total_egp = computeSafeDenominationTotal(denoms);
      row.notes = rec.notes || '';
      return row;
    });

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Safes.xlsx',
    sheets: [{ name: 'Safes_Opening', rows, rtl: isAr }],
  });
}

export async function parseSafesOpeningImport(file, safes = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const safeById = {};
  (safes || []).forEach((s) => {
    if (s?.id) safeById[s.id] = s;
  });

  const updates = {};
  let matched = 0;
  let skipped = 0;

  for (const r of rows) {
    const id = String(r.safe_id || '').trim();
    if (!id || !safeById[id]) {
      skipped += 1;
      continue;
    }
    const rawDenoms = {};
    for (const d of EGP_SAFE_DENOMS) {
      rawDenoms[String(d)] = Math.max(0, Math.floor(Number(r[`denom_${d}`]) || 0));
    }
    const denoms = sanitizeDenominationsMap(rawDenoms);
    updates[id] = {
      denominations: denoms,
      openingBalance: computeSafeDenominationTotal(denoms),
      notes: String(r.notes || '').trim(),
    };
    matched += 1;
  }

  return { updates, matched, skipped };
}

export async function exportBanksOpeningTemplate(banks = [], recordsByEntityId = {}, isAr = true) {
  const rows = (banks || [])
    .filter((b) => b && !b.isDeleted)
    .map((b) => {
      const rec = recordsByEntityId[b.id] || {};
      const br = computeBankOpeningBreakdown(b, rec);
      return {
        bank_id: b.id,
        bank_name: b.bankNameAr || b.accountLabel || b.bankNameEn || b.id,
        nature: classifyBankNature(b),
        currency: br.currency,
        fx_rate: br.fxRate,
        opening_balance_native: br.nature === 'loan' || br.nature === 'investment_fund' ? '' : br.rawAmount,
        opening_units: br.nature === 'investment_fund' ? br.openingUnits : '',
        opening_nav: br.nature === 'investment_fund' ? br.openingNav : '',
        loan_short_term_egp: br.nature === 'loan' ? br.shortTermLoanEgp : '',
        loan_long_term_egp: br.nature === 'loan' ? br.longTermLoanEgp : '',
        notes: rec.notes || '',
      };
    });

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Banks.xlsx',
    sheets: [{ name: 'Banks_Opening', rows, rtl: isAr }],
  });
}

export async function parseBanksOpeningImport(file, banks = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const bankById = {};
  (banks || []).forEach((b) => {
    if (b?.id) bankById[b.id] = b;
  });

  const updates = {};
  let matched = 0;
  let skipped = 0;

  for (const r of rows) {
    const id = String(r.bank_id || '').trim();
    const bank = bankById[id];
    if (!id || !bank) {
      skipped += 1;
      continue;
    }
    const nature = classifyBankNature(bank);
    const fxRate = Math.max(0.0001, Number(r.fx_rate) || 1);
    updates[id] = {
      nature,
      currency: String(bank.currency || r.currency || 'EGP').toUpperCase(),
      fxRate: String(bank.currency || 'EGP').toUpperCase() === 'EGP' ? 1 : fxRate,
      openingBalance: r.opening_balance_native !== undefined ? String(r.opening_balance_native) : '',
      openingUnits: r.opening_units !== undefined ? String(r.opening_units) : '',
      openingNav: r.opening_nav !== undefined ? String(r.opening_nav) : '',
      shortTermLoanEgp: r.loan_short_term_egp !== undefined ? String(r.loan_short_term_egp) : '',
      longTermLoanEgp: r.loan_long_term_egp !== undefined ? String(r.loan_long_term_egp) : '',
      notes: String(r.notes || '').trim(),
    };
    matched += 1;
  }

  return { updates, matched, skipped };
}

export async function exportChequesOpeningTemplate(chequeRecords = [], isAr = true) {
  const active = (chequeRecords || []).filter((r) => r && !r.isDeleted);
  const rows =
    active.length > 0
      ? active.map((r) => ({
          direction: r.direction === 'out' ? 'out' : 'in',
          cheque_serial: r.chequeSerial || '',
          bank_account_id: r.bankAccountId || '',
          party_code_or_id: r.partnerId || '',
          party_name: r.partnerName || '',
          issue_date: r.documentDate || '',
          maturity_date: r.chequeDueDate || '',
          amount_egp: Number(r.amount) || 0,
          notes: r.notes || '',
        }))
      : [
          {
            direction: 'in',
            cheque_serial: 'CHQ-0001',
            bank_account_id: '',
            party_code_or_id: '',
            party_name: '',
            issue_date: '2025-12-15',
            maturity_date: '2026-01-30',
            amount_egp: 0,
            notes: '',
          },
        ];

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Cheques_PDC.xlsx',
    sheets: [{ name: 'PDC_Opening', rows, rtl: isAr }],
  });
}

export async function parseChequesOpeningImport(file, { banks = [], clients = [], suppliers = [] } = {}) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const bankById = {};
  banks.forEach((b) => {
    bankById[b.id] = b;
  });
  const clientById = {};
  clients.forEach((c) => {
    clientById[c.id] = c;
    if (c.code) clientById[c.code] = c;
  });
  const supplierById = {};
  suppliers.forEach((s) => {
    supplierById[s.id] = s;
    if (s.code) supplierById[s.code] = s;
  });

  const imported = [];
  for (const r of rows) {
    const dir = String(r.direction || 'in').toLowerCase().trim() === 'out' ? 'out' : 'in';
    const serial = String(r.cheque_serial || '').trim();
    const amt = Math.max(0, Number(r.amount_egp) || 0);
    if (!serial && amt === 0) continue;

    const bankId = String(r.bank_account_id || '').trim();
    const partyKey = String(r.party_code_or_id || '').trim();
    const partyObj = dir === 'out' ? supplierById[partyKey] : clientById[partyKey];
    const cleanDate = (v) => String(v || '').slice(0, 10);

    imported.push({
      direction: dir,
      chequeSerial: serial,
      bankAccountId: bankById[bankId] ? bankId : '',
      bankAccountNameAr: bankById[bankId]?.bankNameAr || bankById[bankId]?.accountLabel || '',
      partnerType: dir === 'out' ? 'supplier' : 'client',
      partnerId: partyObj?.id || partyKey,
      partnerName:
        partyObj?.tradeNameAr ||
        partyObj?.nameAr ||
        partyObj?.name ||
        partyObj?.tradeNameEn ||
        partyObj?.nameEn ||
        String(r.party_name || '').trim(),
      documentDate: cleanDate(r.issue_date),
      chequeDueDate: cleanDate(r.maturity_date),
      amount: amt > 0 ? amt : '',
      notes: String(r.notes || '').trim(),
    });
  }

  return imported;
}

// =========================================================================
// PHASE 3: INVENTORY TEMPLATES (Raw Lots, WIP Liquids, Finished Goods)
// =========================================================================

export async function exportRawOpeningTemplate(rows = [], isAr = true) {
  const sheetRows = rows.map((r) => ({
    variant_key: r.variantKey || '',
    item_code: r.itemCode || '',
    variant_code: r.variantCode || '',
    item_name: isAr ? r.nameAr || r.nameEn || '' : r.nameEn || r.nameAr || '',
    specs: r.specsLabel || '',
    packing: r.packingLabel || '',
    supplier: isAr ? r.supplierNameAr || '' : r.supplierNameEn || '',
    warehouse: r.warehouse || 'WH-01',
    batch_no: r.batchNo || '',
    expiry_date: r.expiryDate || '',
    qty_small: r.qtySmall === '' ? 0 : Number(r.qtySmall) || 0,
    unit_cost_egp: r.unitCost === '' ? 0 : Number(r.unitCost) || 0,
    notes: r.notes || '',
  }));

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Raw_Materials.xlsx',
    sheets: [{ name: 'Raw_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseRawOpeningImport(file, flattenedVars = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const byKey = {};
  const byCode = {};
  flattenedVars.forEach((v) => {
    byKey[v.variantKey] = v;
    byCode[v.variantCode] = v;
  });

  const imported = [];
  let skipped = 0;
  for (const r of rows) {
    const key = String(r.variant_key || '').trim();
    const vCode = String(r.variant_code || '').trim();
    const meta = byKey[key] || byCode[vCode];
    if (!meta) {
      skipped += 1;
      continue;
    }
    const qtySmall = Math.max(0, Number(r.qty_small) || 0);
    const unitCost = Math.max(0, Number(r.unit_cost_egp) || 0);
    if (qtySmall === 0 && unitCost === 0 && !String(r.notes || '').trim()) continue;
    imported.push({
      ...meta,
      warehouse: String(r.warehouse || meta.defaultWarehouse || 'WH-01').trim(),
      batchNo: String(r.batch_no || '').trim(),
      expiryDate: String(r.expiry_date || '').slice(0, 10),
      qtySmall: qtySmall > 0 ? qtySmall : '',
      unitCost: unitCost > 0 ? unitCost : '',
      notes: String(r.notes || '').trim(),
    });
  }
  return { imported, skipped };
}

export async function exportWipOpeningTemplate(rows = [], isAr = true) {
  const sheetRows =
    rows.length > 0
      ? rows.map((r) => ({
          entry_type: r.entryType || 'vessel',
          tank_number: r.tankNumber || '',
          material_code: r.materialCode || '',
          material_name: r.materialNameAr || '',
          batch_ref: r.batchNo || '',
          volume_liters: r.volumeLiters === '' ? 0 : Number(r.volumeLiters) || 0,
          unit_cost_egp: r.unitCost === '' ? 0 : Number(r.unitCost) || 0,
          notes: r.notes || '',
        }))
      : [
          {
            entry_type: 'vessel',
            tank_number: '1',
            material_code: '',
            material_name: '',
            batch_ref: 'OB-WIP-01',
            volume_liters: 0,
            unit_cost_egp: 0,
            notes: '',
          },
        ];

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_WIP_Liquids.xlsx',
    sheets: [{ name: 'WIP_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseWipOpeningImport(file) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const imported = [];
  for (const r of rows) {
    const rawType = String(r.entry_type || 'vessel').toLowerCase().trim();
    const entryType = ['vessel', 'tank', 'staged'].includes(rawType) ? rawType : 'vessel';
    const matCode = String(r.material_code || '').trim();
    const vol = Math.max(0, Number(r.volume_liters) || 0);
    if (!matCode && vol === 0) continue;
    imported.push({
      entryType,
      tankNumber: String(r.tank_number || '').trim(),
      materialCode: matCode,
      materialNameAr: String(r.material_name || matCode).trim(),
      batchNo: String(r.batch_ref || '').trim(),
      volumeLiters: vol > 0 ? vol : '',
      unitCost: Math.max(0, Number(r.unit_cost_egp) || 0) || '',
      notes: String(r.notes || '').trim(),
    });
  }
  return imported;
}

export async function exportFgOpeningTemplate(rows = [], isAr = true) {
  const sheetRows = rows.map((r) => ({
    option_key: r.optionKey || '',
    product_code: r.productCode || '',
    option_code: r.optionCode || '',
    product_name: isAr ? r.nameAr || r.nameEn || '' : r.nameEn || r.nameAr || '',
    pack_label: isAr ? r.optionNameAr || r.largeUnitName || '' : r.optionNameEn || r.largeUnitName || '',
    warehouse: r.warehouse || '',
    batch_no: r.batchNo || '',
    qty_large: r.qtyLarge === '' ? 0 : Number(r.qtyLarge) || 0,
    cost_per_large_egp: r.costPerLarge === '' ? 0 : Number(r.costPerLarge) || 0,
    notes: r.notes || '',
  }));

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Finished_Goods.xlsx',
    sheets: [{ name: 'FG_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseFgOpeningImport(file, flattenedOpts = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const byKey = {};
  const byCode = {};
  flattenedOpts.forEach((o) => {
    byKey[o.optionKey] = o;
    byCode[o.optionCode] = o;
  });

  const updates = {};
  let matched = 0;
  let skipped = 0;
  for (const r of rows) {
    const meta = byKey[String(r.option_key || '').trim()] || byCode[String(r.option_code || '').trim()];
    if (!meta) {
      skipped += 1;
      continue;
    }
    const qtyLarge = Math.max(0, Number(r.qty_large) || 0);
    const costPerLarge = Math.max(0, Number(r.cost_per_large_egp) || 0);
    updates[meta.optionKey] = {
      warehouse: String(r.warehouse || meta.defaultWarehouse || '').trim(),
      batchNo: String(r.batch_no || '').trim(),
      qtyLarge: qtyLarge > 0 ? String(qtyLarge) : '',
      costPerLarge: costPerLarge > 0 ? String(costPerLarge) : '',
      notes: String(r.notes || '').trim(),
    };
    matched += 1;
  }
  return { updates, matched, skipped };
}

// =========================================================================
// PHASE 4: PARTNERS & STAFF TEMPLATES (Clients, Suppliers, Staff Custodies)
// =========================================================================

export async function exportClientsOpeningTemplate(rows = [], isAr = true) {
  const sheetRows =
    rows.length > 0
      ? rows.map((r) => ({
          type: r.recordKind === 'client_advance' ? 'ADVANCE' : 'INVOICE',
          client_id: r.clientId || '',
          client_name: r.clientName || '',
          doc_type: r.recordKind === 'client_advance' ? '' : r.docType || 'Tawoos',
          serial_or_ref: r.recordKind === 'client_advance' ? r.referenceNo || '' : r.serialNo || '',
          issue_date: r.recordKind === 'client_advance' ? r.receivedDate || '' : r.invoiceDate || '',
          due_date: r.recordKind === 'client_advance' ? '' : r.dueDate || '',
          original_total: r.recordKind === 'client_advance' ? '' : Number(r.originalTotal) || 0,
          pre_cutover_paid: r.recordKind === 'client_advance' ? '' : Number(r.preCutoverPaid) || 0,
          remaining_or_amount:
            r.recordKind === 'client_advance' ? Number(r.amount) || 0 : Number(r.remainingAmount) || 0,
          notes: r.notes || '',
        }))
      : [
          {
            type: 'INVOICE',
            client_id: '',
            client_name: '',
            doc_type: 'Tawoos',
            serial_or_ref: 'INV-0001',
            issue_date: '2025-12-01',
            due_date: '2025-12-31',
            original_total: 0,
            pre_cutover_paid: 0,
            remaining_or_amount: 0,
            notes: '',
          },
        ];

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Clients.xlsx',
    sheets: [{ name: 'Clients_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseClientsOpeningImport(file, clients = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const byKey = {};
  (clients || []).forEach((c) => {
    if (c.id) byKey[c.id] = c;
    if (c.code) byKey[c.code] = c;
  });

  const imported = [];
  for (const r of rows) {
    const rawType = String(r.type || 'INVOICE').toUpperCase().trim();
    const isAdv = rawType === 'ADVANCE' || rawType === 'ADV';
    const key = String(r.client_id || '').trim();
    const cli = byKey[key];
    const amt = Math.max(0, Number(r.remaining_or_amount) || 0);
    const orig = Math.max(0, Number(r.original_total) || 0);
    if (!key && amt === 0 && orig === 0) continue;

    if (isAdv) {
      imported.push({
        recordKind: 'client_advance',
        clientId: cli?.id || key,
        clientName: cli?.nameAr || cli?.name || String(r.client_name || '').trim(),
        referenceNo: String(r.serial_or_ref || '').trim(),
        receivedDate: String(r.issue_date || '').slice(0, 10),
        amount: amt > 0 ? amt : '',
        notes: String(r.notes || '').trim(),
      });
    } else {
      const paid = Math.max(0, Number(r.pre_cutover_paid) || 0);
      const rem = orig > 0 ? Math.max(0, orig - paid) : amt;
      imported.push({
        recordKind: 'client_invoice',
        clientId: cli?.id || key,
        clientName: cli?.nameAr || cli?.name || String(r.client_name || '').trim(),
        branchName: '',
        docType: ['Tawoos', 'DeliveryNote', 'PL'].includes(String(r.doc_type || '').trim())
          ? String(r.doc_type).trim()
          : 'Tawoos',
        serialNo: String(r.serial_or_ref || '').trim(),
        invoiceDate: String(r.issue_date || '').slice(0, 10),
        dueDate: String(r.due_date || r.issue_date || '').slice(0, 10),
        originalTotal: orig > 0 ? orig : '',
        preCutoverPaid: paid > 0 ? paid : '',
        remainingAmount: rem > 0 ? rem : '',
        notes: String(r.notes || '').trim(),
      });
    }
  }
  return imported;
}

export async function exportSuppliersOpeningTemplate(rows = [], isAr = true) {
  const sheetRows =
    rows.length > 0
      ? rows.map((r) => ({
          type: r.recordKind === 'supplier_advance' ? 'ADVANCE' : 'BILL',
          supplier_id: r.supplierId || '',
          supplier_name: r.supplierName || '',
          ap_gl_code: r.recordKind === 'supplier_advance' ? '1020407' : r.payableGlCode || '2020101',
          bill_or_ref: r.recordKind === 'supplier_advance' ? r.referenceNo || '' : r.billNumber || '',
          bill_date: r.recordKind === 'supplier_advance' ? r.paidDate || '' : r.billDate || '',
          due_date: r.recordKind === 'supplier_advance' ? '' : r.dueDate || '',
          tax_official: r.isTaxOfficial ? 'YES' : 'NO',
          original_total: r.recordKind === 'supplier_advance' ? '' : Number(r.originalTotal) || 0,
          pre_cutover_paid: r.recordKind === 'supplier_advance' ? '' : Number(r.preCutoverPaid) || 0,
          remaining_or_amount:
            r.recordKind === 'supplier_advance' ? Number(r.amount) || 0 : Number(r.remainingAmount) || 0,
          notes: r.notes || '',
        }))
      : [
          {
            type: 'BILL',
            supplier_id: '',
            supplier_name: '',
            ap_gl_code: '2020101',
            bill_or_ref: 'BILL-0001',
            bill_date: '2025-12-01',
            due_date: '2025-12-31',
            tax_official: 'NO',
            original_total: 0,
            pre_cutover_paid: 0,
            remaining_or_amount: 0,
            notes: '',
          },
        ];

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Suppliers.xlsx',
    sheets: [{ name: 'Suppliers_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseSuppliersOpeningImport(file, suppliers = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const byKey = {};
  (suppliers || []).forEach((s) => {
    if (s.id) byKey[s.id] = s;
    if (s.code) byKey[s.code] = s;
  });

  const imported = [];
  for (const r of rows) {
    const rawType = String(r.type || 'BILL').toUpperCase().trim();
    const isAdv = rawType === 'ADVANCE' || rawType === 'ADV';
    const key = String(r.supplier_id || '').trim();
    const sup = byKey[key];
    const amt = Math.max(0, Number(r.remaining_or_amount) || 0);
    const orig = Math.max(0, Number(r.original_total) || 0);
    if (!key && amt === 0 && orig === 0) continue;

    if (isAdv) {
      imported.push({
        recordKind: 'supplier_advance',
        supplierId: sup?.id || key,
        supplierName: sup?.nameAr || sup?.name || String(r.supplier_name || '').trim(),
        referenceNo: String(r.bill_or_ref || '').trim(),
        paidDate: String(r.bill_date || '').slice(0, 10),
        amount: amt > 0 ? amt : '',
        notes: String(r.notes || '').trim(),
      });
    } else {
      const paid = Math.max(0, Number(r.pre_cutover_paid) || 0);
      const rem = orig > 0 ? Math.max(0, orig - paid) : amt;
      const gl = String(r.ap_gl_code || '').trim() === '2020102' ? '2020102' : '2020101';
      imported.push({
        recordKind: 'supplier_bill',
        supplierId: sup?.id || key,
        supplierName: sup?.nameAr || sup?.name || String(r.supplier_name || '').trim(),
        payableGlCode: gl,
        billNumber: String(r.bill_or_ref || '').trim(),
        billDate: String(r.bill_date || '').slice(0, 10),
        dueDate: String(r.due_date || r.bill_date || '').slice(0, 10),
        isTaxOfficial: ['YES', 'TRUE', '1', 'نعم'].includes(String(r.tax_official || '').toUpperCase().trim()),
        originalTotal: orig > 0 ? orig : '',
        preCutoverPaid: paid > 0 ? paid : '',
        remainingAmount: rem > 0 ? rem : '',
        notes: String(r.notes || '').trim(),
      });
    }
  }
  return imported;
}

export async function exportStaffOpeningTemplate(rows = [], isAr = true) {
  const sheetRows =
    rows.length > 0
      ? rows.map((r) => ({
          type: r.recordKind === 'staff_loan' ? 'LOAN' : 'CUSTODY',
          worker_id: r.workerId || '',
          worker_name: r.workerName || '',
          issue_date: r.issuedDate || '',
          reference_no: r.referenceNo || '',
          amount_egp: Number(r.amount) || 0,
          notes: r.notes || '',
        }))
      : [
          {
            type: 'CUSTODY',
            worker_id: '',
            worker_name: '',
            issue_date: '2025-12-15',
            reference_no: 'CUST-001',
            amount_egp: 0,
            notes: '',
          },
        ];

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Staff_Custodies.xlsx',
    sheets: [{ name: 'Staff_Opening', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseStaffOpeningImport(file, workers = []) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const byKey = {};
  (workers || []).forEach((w) => {
    if (w.id) byKey[w.id] = w;
    if (w.code) byKey[w.code] = w;
  });

  const imported = [];
  for (const r of rows) {
    const rawType = String(r.type || 'CUSTODY').toUpperCase().trim();
    const isLoan = rawType === 'LOAN' || rawType === 'ADVANCE';
    const key = String(r.worker_id || '').trim();
    const w = byKey[key];
    const amt = Math.max(0, Number(r.amount_egp) || 0);
    if (!key && amt === 0) continue;

    imported.push({
      recordKind: isLoan ? 'staff_loan' : 'staff_custody',
      workerId: w?.id || key,
      workerName: w?.nameAr || w?.name || String(r.worker_name || '').trim(),
      issuedDate: String(r.issue_date || '').slice(0, 10),
      referenceNo: String(r.reference_no || '').trim(),
      amount: amt > 0 ? amt : '',
      notes: String(r.notes || '').trim(),
    });
  }
  return imported;
}

// =========================================================================
// PHASE 5: BALANCE SHEET & EQUITY TEMPLATE
// =========================================================================

export async function exportBalanceSheetOpeningTemplate(rows = [], isAr = true) {
  const sheetRows = (rows || []).map((r) => ({
    account_code: r.accountCode || '',
    account_name: isAr ? r.nameAr || r.nameEn || '' : r.nameEn || r.nameAr || '',
    group: r.groupId || 'custom',
    debit_egp: r.debit === '' ? 0 : Number(r.debit) || 0,
    credit_egp: r.credit === '' ? 0 : Number(r.credit) || 0,
    notes: r.notes || '',
  }));

  await exportSheetsToXlsx({
    fileName: 'Opening_Balances_Balance_Sheet.xlsx',
    sheets: [{ name: 'Balance_Sheet', rows: sheetRows, rtl: isAr }],
  });
}

export async function parseBalanceSheetOpeningImport(file) {
  const buf = await file.arrayBuffer();
  const rows = await readXlsxBufferToRows(buf);
  const updates = {};
  let matched = 0;

  for (const r of rows) {
    const code = String(r.account_code || '').trim();
    if (!code || code === '20105') continue;
    const debit = Math.max(0, Number(r.debit_egp) || 0);
    const credit = Math.max(0, Number(r.credit_egp) || 0);
    if (debit > 0 && credit > 0) continue; // invalid row with both DR and CR
    updates[code] = {
      accountCode: code,
      nameAr: String(r.account_name || code).trim(),
      nameEn: String(r.account_name || code).trim(),
      groupId: String(r.group || 'custom').trim(),
      debit: debit > 0 ? String(debit) : '',
      credit: credit > 0 ? String(credit) : '',
      notes: String(r.notes || '').trim(),
    };
    matched += 1;
  }

  return { updates, matched };
}
