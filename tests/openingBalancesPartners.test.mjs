import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIENTS_AR_CODE,
  CLIENT_ADVANCES_CODE,
  SUPPLIERS_RAW_AP_CODE,
  SUPPLIERS_SERVICE_AP_CODE,
  SUPPLIER_ADVANCES_CODE,
  STAFF_CUSTODIES_CODE,
  STAFF_LOANS_CODE,
  OPENING_SUSPENSE_CODE,
  resolveSupplierPayableGl,
  summarizeClientsOpening,
  buildClientsOpeningJeLines,
  summarizeSuppliersOpening,
  buildSuppliersOpeningJeLines,
  summarizeStaffOpening,
  buildStaffOpeningJeLines,
} from '../src/utils/openingBalancesPartnersHelpers.js';

import { buildPartnerStatementData } from '../src/utils/partyStatementHelpers.js';

test('Clients opening summary & balanced JE lines (1020301 AR + 2020205 Advances <-> 20105)', () => {
  const rows = [
    {
      id: 'OBREC-clients-1',
      recordKind: 'client_invoice',
      clientId: 'CLI-1',
      clientName: 'Alpha Foods',
      docType: 'Tawoos',
      serialNo: 'INV-100',
      invoiceDate: '2025-12-01',
      dueDate: '2025-12-31',
      originalTotal: 10000,
      preCutoverPaid: 2500,
    },
    {
      id: 'OBREC-clients-2',
      recordKind: 'client_advance',
      clientId: 'CLI-1',
      clientName: 'Alpha Foods',
      receivedDate: '2025-12-20',
      amount: 1500,
    },
    {
      id: 'OBREC-clients-att',
      recordKind: 'tab_attachment',
      clientId: 'CLI-1',
      amount: 99999,
    },
  ];

  const sum = summarizeClientsOpening(rows);
  assert.equal(sum.invoiceCount, 1);
  assert.equal(sum.advanceCount, 1);
  assert.equal(sum.totalReceivableAr, 7500);
  assert.equal(sum.totalCustomerAdvances, 1500);
  assert.equal(sum.byClient['CLI-1'].netOpeningBalance, 6000);
  assert.equal(sum.netSuspenseDeltaEgp, 6000);

  const je = buildClientsOpeningJeLines(rows, '2025-12-31');
  assert.equal(je.totalDebit, je.totalCredit);
  assert.equal(je.totalDebit, 7500);

  const arLine = je.lines.find((l) => l.accountCode === CLIENTS_AR_CODE);
  const advLine = je.lines.find((l) => l.accountCode === CLIENT_ADVANCES_CODE);
  const susLine = je.lines.find((l) => l.accountCode === OPENING_SUSPENSE_CODE);
  assert.equal(arLine.debit, 7500);
  assert.equal(advLine.credit, 1500);
  assert.equal(susLine.credit, 6000);
});

test('Suppliers opening summary auto-routes raw (2020101) vs service (2020102) & advances (1020407)', () => {
  const supplierMap = {
    'SUP-RAW': { id: 'SUP-RAW', nameAr: 'Raw Co', supplierType: 'raw' },
    'SUP-SRV': { id: 'SUP-SRV', nameAr: 'Transport Co', supplierType: 'service' },
  };
  assert.equal(resolveSupplierPayableGl(supplierMap['SUP-RAW']), SUPPLIERS_RAW_AP_CODE);
  assert.equal(resolveSupplierPayableGl(supplierMap['SUP-SRV']), SUPPLIERS_SERVICE_AP_CODE);

  const rows = [
    {
      id: 'OBREC-sup-1',
      recordKind: 'supplier_bill',
      supplierId: 'SUP-RAW',
      billNumber: 'B-1',
      originalTotal: 20000,
      preCutoverPaid: 5000,
    },
    {
      id: 'OBREC-sup-2',
      recordKind: 'supplier_bill',
      supplierId: 'SUP-SRV',
      billNumber: 'S-1',
      remainingAmount: 4000,
    },
    {
      id: 'OBREC-sup-3',
      recordKind: 'supplier_advance',
      supplierId: 'SUP-RAW',
      amount: 3000,
    },
  ];

  const sum = summarizeSuppliersOpening(rows, supplierMap);
  assert.equal(sum.totalRawAp, 15000);
  assert.equal(sum.totalServiceAp, 4000);
  assert.equal(sum.totalSupplierAdvances, 3000);
  assert.equal(sum.netSuspenseDeltaEgp, -16000);

  const je = buildSuppliersOpeningJeLines(rows, supplierMap, '2025-12-31');
  assert.equal(je.totalDebit, je.totalCredit);
  assert.equal(je.lines.find((l) => l.accountCode === SUPPLIERS_RAW_AP_CODE).credit, 15000);
  assert.equal(je.lines.find((l) => l.accountCode === SUPPLIERS_SERVICE_AP_CODE).credit, 4000);
  assert.equal(je.lines.find((l) => l.accountCode === SUPPLIER_ADVANCES_CODE).debit, 3000);
  assert.equal(je.lines.find((l) => l.accountCode === OPENING_SUSPENSE_CODE).debit, 16000);
});

test('Staff custodies (1020401) & loans (1020402) summary and balanced JE', () => {
  const rows = [
    { id: '1', recordKind: 'staff_custody', workerId: 'W-1', workerName: 'Ahmed', amount: 1200 },
    { id: '2', recordKind: 'staff_loan', workerId: 'W-1', workerName: 'Ahmed', amount: 800 },
  ];
  const sum = summarizeStaffOpening(rows);
  assert.equal(sum.totalCustodies, 1200);
  assert.equal(sum.totalLoans, 800);
  assert.equal(sum.totalDebitEgp, 2000);

  const je = buildStaffOpeningJeLines(rows, '2025-12-31');
  assert.equal(je.totalDebit, 2000);
  assert.equal(je.totalCredit, 2000);
  assert.equal(je.lines.find((l) => l.accountCode === STAFF_CUSTODIES_CODE).debit, 1200);
  assert.equal(je.lines.find((l) => l.accountCode === STAFF_LOANS_CODE).debit, 800);
  assert.equal(je.lines.find((l) => l.accountCode === OPENING_SUSPENSE_CODE).credit, 2000);
});

test('Party Statement produces ZERO double-counting for OB-BILL-* + JE-OB-SUPPLIERS', () => {
  const goodsReceipts = [
    {
      id: 'OB-BILL-OBREC-sup-1',
      isOpeningBalance: true,
      originModule: 'opening_balances',
      docType: 'opening_balance_bill',
      status: 'approved',
      supplierId: 'SUP-RAW',
      supplierName: 'Raw Co',
      receiptDate: '2025-12-01',
      financials: { netPayable: 15000, grandTotal: 15000 },
    },
  ];
  const journalEntries = [
    {
      id: 'JE-OB-SUPPLIERS',
      entryDate: '2025-12-31',
      originType: 'opening_balance',
      sourceDocType: 'opening_balances_suppliers',
      status: 'posted',
      lines: [
        {
          accountCode: '2020101',
          subledgerId: 'SUP-RAW',
          subledgerName: 'Raw Co',
          debit: 0,
          credit: 15000,
        },
        {
          accountCode: '20105',
          debit: 15000,
          credit: 0,
        },
      ],
    },
  ];

  const { transactions } = buildPartnerStatementData({
    partyType: 'supplier',
    partyId: 'SUP-RAW',
    partyName: 'Raw Co',
    accountScope: 'combined',
    goodsReceipts,
    journalEntries,
    isAr: false,
  });

  // Must appear EXACTLY ONCE (from JE-OB-SUPPLIERS), NEVER twice!
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].id, 'JE-OB-SUPPLIERS');
  assert.equal(transactions[0].credit, 15000);
  assert.equal(transactions[0].typeLabel, 'Opening Balance');
});
