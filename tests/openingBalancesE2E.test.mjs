import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isLiveOpeningRecord,
  getRecordNumericValue,
  resolveRecordIdentityKey,
  resolveRecordDisplayLabel,
  summarizeSessionSnapshot,
  detectAndMergeCumulativeSessions,
} from '../src/utils/openingBalanceSessionsHelpers.js';

/**
 * Real Firestore record payloads copied verbatim from each of the 10 Opening Balances tabs'
 * `batch.set(doc(db, OPENING_RECORDS_COLLECTION, ...), {...})` calls.
 */
const REAL_TAB_FIXTURES = [
  {
    tabId: 'safes',
    labelCheck: 'Main Safe',
    recA: {
      id: 'OBREC-safes-SAFE-1',
      tabId: 'safes',
      entityId: 'SAFE-1',
      entityNameAr: 'الخزنة الرئيسية',
      entityNameEn: 'Main Safe',
      denominations: { '200': 10, '100': 5 },
      openingBalance: 2500,
    },
    recB: {
      id: 'OBREC-safes-SAFE-2',
      tabId: 'safes',
      entityId: 'SAFE-2',
      entityNameAr: 'خزنة المصنع',
      entityNameEn: 'Factory Safe',
      openingBalance: 1000,
    },
    zeroCloneA: {
      id: 'OBREC-safes-SAFE-1',
      tabId: 'safes',
      entityId: 'SAFE-1',
      openingBalance: 0,
      denominations: {},
    },
    conflictA: {
      id: 'OBREC-safes-SAFE-1',
      tabId: 'safes',
      entityId: 'SAFE-1',
      entityNameEn: 'Main Safe',
      openingBalance: 999,
    },
  },
  {
    tabId: 'banks',
    labelCheck: 'CIB EGP',
    recA: {
      id: 'OBREC-banks-BNK-1',
      tabId: 'banks',
      entityId: 'BNK-1',
      entityNameAr: 'بنك CIB',
      entityNameEn: 'CIB EGP',
      nature: 'bank',
      openingBalance: 150000,
    },
    recB: {
      id: 'OBREC-banks-BNK-2',
      tabId: 'banks',
      entityId: 'BNK-2',
      entityNameAr: 'صندوق استثمار',
      entityNameEn: 'Money Market Fund',
      nature: 'investment_fund',
      openingUnits: 100,
      openingNav: 25,
    },
    zeroCloneA: { id: 'OBREC-banks-BNK-1', tabId: 'banks', entityId: 'BNK-1', openingBalance: 0 },
    conflictA: { id: 'OBREC-banks-BNK-1', tabId: 'banks', entityId: 'BNK-1', entityNameEn: 'CIB EGP', openingBalance: 200000 },
  },
  {
    tabId: 'cheques',
    labelCheck: 'CHQ-100',
    recA: {
      id: 'OBREC-cheques-1',
      tabId: 'cheques',
      entityId: 'c1',
      direction: 'in',
      chequeSerial: 'CHQ-100',
      bankAccountId: 'BNK-1',
      partnerName: 'Alpha Co',
      amount: 45000,
    },
    recB: {
      id: 'OBREC-cheques-2',
      tabId: 'cheques',
      entityId: 'c2',
      direction: 'out',
      chequeSerial: 'CHQ-200',
      bankAccountId: 'BNK-1',
      partnerName: 'Raw Supplier',
      amount: 20000,
    },
    zeroCloneA: { id: 'OBREC-cheques-1', tabId: 'cheques', entityId: 'c1', direction: 'in', chequeSerial: 'CHQ-100', bankAccountId: 'BNK-1', amount: 0 },
    conflictA: { id: 'OBREC-cheques-1', tabId: 'cheques', entityId: 'c1', direction: 'in', chequeSerial: 'CHQ-100', bankAccountId: 'BNK-1', amount: 50000 },
  },
  {
    tabId: 'raw_materials',
    labelCheck: 'RM-01',
    recA: {
      id: 'OBREC-raw-1',
      tabId: 'raw_materials',
      variantKey: 'RM-01::A',
      itemCode: 'RM-01',
      nameEn: 'Sugar',
      warehouse: 'WH-01',
      batchNo: 'LOT-1',
      qtySmall: 500,
      unitCost: 22,
    },
    recB: {
      id: 'OBREC-raw-2',
      tabId: 'raw_materials',
      variantKey: 'RM-02::A',
      itemCode: 'RM-02',
      nameEn: 'Salt',
      warehouse: 'WH-01',
      batchNo: 'LOT-2',
      qtySmall: 300,
      unitCost: 5,
    },
    zeroCloneA: { id: 'OBREC-raw-1', tabId: 'raw_materials', variantKey: 'RM-01::A', warehouse: 'WH-01', batchNo: 'LOT-1', qtySmall: 0 },
    conflictA: { id: 'OBREC-raw-1', tabId: 'raw_materials', variantKey: 'RM-01::A', itemCode: 'RM-01', warehouse: 'WH-01', batchNo: 'LOT-1', qtySmall: 600 },
  },
  {
    tabId: 'wip_liquids',
    labelCheck: 'T-1',
    recA: {
      id: 'OBREC-wip-1',
      tabId: 'wip_liquids',
      entryType: 'tank',
      tankNumber: '1',
      materialCode: 'LIQ-1',
      materialNameAr: 'خلطة 1',
      batchNo: 'B1',
      volumeLiters: 1200,
      unitCost: 15,
    },
    recB: {
      id: 'OBREC-wip-2',
      tabId: 'wip_liquids',
      entryType: 'vessel',
      tankNumber: '2',
      materialCode: 'LIQ-2',
      materialNameAr: 'خلطة 2',
      batchNo: 'B2',
      volumeLiters: 400,
      unitCost: 10,
    },
    zeroCloneA: { id: 'OBREC-wip-1', tabId: 'wip_liquids', entryType: 'tank', tankNumber: '1', materialCode: 'LIQ-1', batchNo: 'B1', volumeLiters: 0 },
    conflictA: { id: 'OBREC-wip-1', tabId: 'wip_liquids', entryType: 'tank', tankNumber: '1', materialCode: 'LIQ-1', batchNo: 'B1', volumeLiters: 1500 },
  },
  {
    tabId: 'finished_goods',
    labelCheck: 'FG-10',
    recA: {
      id: 'OBREC-fg-1',
      tabId: 'finished_goods',
      optionKey: 'FG-10::A',
      productCode: 'FG-10',
      nameEn: 'Juice 1L',
      warehouse: 'WH-FG',
      batchNo: 'FG-B1',
      qtyLarge: 700,
      costPerLarge: 80,
    },
    recB: {
      id: 'OBREC-fg-2',
      tabId: 'finished_goods',
      optionKey: 'FG-11::A',
      productCode: 'FG-11',
      nameEn: 'Juice 200ml',
      warehouse: 'WH-FG',
      batchNo: 'FG-B2',
      qtyLarge: 200,
      costPerLarge: 50,
    },
    zeroCloneA: { id: 'OBREC-fg-1', tabId: 'finished_goods', optionKey: 'FG-10::A', warehouse: 'WH-FG', batchNo: 'FG-B1', qtyLarge: 0 },
    conflictA: { id: 'OBREC-fg-1', tabId: 'finished_goods', optionKey: 'FG-10::A', productCode: 'FG-10', warehouse: 'WH-FG', batchNo: 'FG-B1', qtyLarge: 750 },
  },
  {
    tabId: 'clients',
    labelCheck: 'INV-10',
    recA: {
      id: 'OBREC-cli-1',
      tabId: 'clients',
      recordKind: 'client_invoice',
      clientId: 'CLI-1',
      clientName: 'Alpha Market',
      serialNo: 'INV-10',
      remainingAmount: 18500,
    },
    recB: {
      id: 'OBREC-cli-2',
      tabId: 'clients',
      recordKind: 'client_advance',
      clientId: 'CLI-1',
      clientName: 'Alpha Market',
      referenceNo: 'ADV-1',
      amount: 5000,
    },
    zeroCloneA: { id: 'OBREC-cli-1', tabId: 'clients', recordKind: 'client_invoice', clientId: 'CLI-1', serialNo: 'INV-10', remainingAmount: 0 },
    conflictA: { id: 'OBREC-cli-1', tabId: 'clients', recordKind: 'client_invoice', clientId: 'CLI-1', serialNo: 'INV-10', remainingAmount: 19000 },
  },
  {
    tabId: 'suppliers',
    labelCheck: 'BILL-77',
    recA: {
      id: 'OBREC-sup-1',
      tabId: 'suppliers',
      recordKind: 'supplier_bill',
      supplierId: 'SUP-1',
      supplierName: 'Raw Co',
      billNumber: 'BILL-77',
      remainingAmount: 32000,
    },
    recB: {
      id: 'OBREC-sup-2',
      tabId: 'suppliers',
      recordKind: 'supplier_advance',
      supplierId: 'SUP-1',
      supplierName: 'Raw Co',
      referenceNo: 'SADV-1',
      amount: 4000,
    },
    zeroCloneA: { id: 'OBREC-sup-1', tabId: 'suppliers', recordKind: 'supplier_bill', supplierId: 'SUP-1', billNumber: 'BILL-77', remainingAmount: 0 },
    conflictA: { id: 'OBREC-sup-1', tabId: 'suppliers', recordKind: 'supplier_bill', supplierId: 'SUP-1', billNumber: 'BILL-77', remainingAmount: 33000 },
  },
  {
    tabId: 'staff_custodies',
    labelCheck: 'Ahmed',
    recA: {
      id: 'OBREC-stf-1',
      tabId: 'staff_custodies',
      recordKind: 'staff_custody',
      workerId: 'W-1',
      workerName: 'Ahmed',
      referenceNo: 'C-1',
      amount: 2500,
    },
    recB: {
      id: 'OBREC-stf-2',
      tabId: 'staff_custodies',
      recordKind: 'staff_loan',
      workerId: 'W-1',
      workerName: 'Ahmed',
      referenceNo: 'L-1',
      amount: 1000,
    },
    zeroCloneA: { id: 'OBREC-stf-1', tabId: 'staff_custodies', recordKind: 'staff_custody', workerId: 'W-1', referenceNo: 'C-1', amount: 0 },
    conflictA: { id: 'OBREC-stf-1', tabId: 'staff_custodies', recordKind: 'staff_custody', workerId: 'W-1', referenceNo: 'C-1', amount: 2600 },
  },
  {
    tabId: 'balance_sheet',
    labelCheck: '1010101',
    recA: {
      id: 'OBREC-bs-1010101',
      tabId: 'balance_sheet',
      recordKind: 'bs_account',
      accountCode: '1010101',
      nameEn: 'Land',
      debit: 500000,
      credit: 0,
    },
    recB: {
      id: 'OBREC-bs-20101',
      tabId: 'balance_sheet',
      recordKind: 'bs_account',
      accountCode: '20101',
      nameEn: 'Share Capital',
      debit: 0,
      credit: 500000,
    },
    zeroCloneA: { id: 'OBREC-bs-1010101', tabId: 'balance_sheet', recordKind: 'bs_account', accountCode: '1010101', debit: 0, credit: 0 },
    conflictA: { id: 'OBREC-bs-1010101', tabId: 'balance_sheet', recordKind: 'bs_account', accountCode: '1010101', nameEn: 'Land', debit: 600000, credit: 0 },
  },
];

for (const fx of REAL_TAB_FIXTURES) {
  test(`E2E session schema parity across tab: ${fx.tabId}`, () => {
    assert.equal(isLiveOpeningRecord(fx.recA), true);
    assert.ok(getRecordNumericValue(fx.tabId, fx.recA) > 0, `${fx.tabId} recA must be non-zero`);
    assert.ok(getRecordNumericValue(fx.tabId, fx.recB) > 0, `${fx.tabId} recB must be non-zero`);
    assert.equal(getRecordNumericValue(fx.tabId, fx.zeroCloneA), 0, `${fx.tabId} zeroCloneA must be 0`);

    assert.notEqual(
      resolveRecordIdentityKey(fx.tabId, fx.recA),
      resolveRecordIdentityKey(fx.tabId, fx.recB),
      `${fx.tabId} keys must be distinct`
    );

    const label = resolveRecordDisplayLabel(fx.tabId, fx.recA, false);
    assert.ok(label.includes(fx.labelCheck), `${fx.tabId} label "${label}" should contain "${fx.labelCheck}"`);

    const sum = summarizeSessionSnapshot(fx.tabId, [fx.recA, fx.zeroCloneA, fx.recB]);
    assert.equal(sum.completedItems, 2, `${fx.tabId} should count exactly 2 non-zero entries`);
    assert.equal(sum.totalItems, 3);

    // Option A cumulative merge: zero treated as null => merges cleanly!
    const okMerge = detectAndMergeCumulativeSessions(
      fx.tabId,
      [
        { id: 'S1', sessionNumber: 1, sessionLabel: 'S1', rows: [fx.recA] },
        { id: 'S2', sessionNumber: 2, sessionLabel: 'S2', rows: [fx.zeroCloneA, fx.recB] },
      ],
      false
    );
    assert.equal(okMerge.ok, true, `${fx.tabId} cumulative merge with zero-as-null should succeed`);
    assert.equal(okMerge.mergedRows.length, 2);

    // Option A conflict detection: two non-zero entries on same key => MUST fail!
    const conflictMerge = detectAndMergeCumulativeSessions(
      fx.tabId,
      [
        { id: 'S1', sessionNumber: 1, sessionLabel: 'S1', rows: [fx.recA] },
        { id: 'S2', sessionNumber: 2, sessionLabel: 'S2', rows: [fx.conflictA] },
      ],
      false
    );
    assert.equal(conflictMerge.ok, false, `${fx.tabId} conflict must be blocked`);
    assert.equal(conflictMerge.conflicts.length, 1);
  });
}
