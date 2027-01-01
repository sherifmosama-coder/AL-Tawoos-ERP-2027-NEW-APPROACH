import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OPENING_SUSPENSE_CODE,
  TAB_OWNED_GL_CODES,
  summarizeBalanceSheetOpening,
  buildBalanceSheetOpeningJeLines,
  computeTenTabReconciliation,
  validateSerialCounters,
  buildOpeningSignOffPrintHtml,
} from '../src/utils/openingBalancesClosingHelpers.js';

test('Balance Sheet rejects dual DR/CR on same account and skips tab attachments & 20105', () => {
  assert.ok(TAB_OWNED_GL_CODES.has('20105'));
  assert.ok(TAB_OWNED_GL_CODES.has('1020301'));
  assert.ok(TAB_OWNED_GL_CODES.has('2020101'));

  assert.throws(() =>
    buildBalanceSheetOpeningJeLines(
      [{ accountCode: '1010101', nameAr: 'الأراضي', debit: 100, credit: 50 }],
      '2025-12-31'
    )
  );

  const sum = summarizeBalanceSheetOpening([
    { accountCode: '1010101', groupId: 'ppe', debit: 500000, credit: 0 },
    { accountCode: '1010202', groupId: 'accum_depr', debit: 0, credit: 50000 },
    { accountCode: '20105', debit: 9999, credit: 0 }, // ignored
    { recordKind: 'tab_attachment', debit: 8888, credit: 0 }, // ignored
    { recordKind: 'serial_counters', debit: 7777, credit: 0 }, // ignored
  ]);
  assert.equal(sum.totalDebitEgp, 500000);
  assert.equal(sum.totalCreditEgp, 50000);
  assert.equal(sum.completedItems, 2);
});

test('Full 10-tab Trial Balance equation reconciles Suspense 20105 to exact 0.00 EGP', () => {
  // Construct realistic balanced company cutover across all 10 tabs:
  // Assets DR:
  //   safes: 50,000 | banks: 200,000 | cheques(NR): 40,000 | raw: 120,000 | wip: 30,000 | fg: 180,000
  //   clients(AR): 150,000 | suppliers(Adv): 20,000 | staff: 10,000 | BS PPE+Other: 500,000
  //   Total Assets DR = 1,300,000
  // Liabilities & Equity CR:
  //   banks(loan): 100,000 | cheques(NP): 25,000 | clients(Adv): 15,000 | suppliers(AP): 110,000
  //   BS AccumDepr(50,000) + Accruals(40,000) + Capital(800,000) + Retained(160,000) = 1,050,000
  //   Total L&E CR = 1,300,000
  const sessionsMap = {
    safes: { status: 'posted_locked', totalDebitEgp: 50000, totalCreditEgp: 0, postedJeId: 'JE-OB-SAFES' },
    banks: { status: 'posted_locked', totalDebitEgp: 200000, totalCreditEgp: 100000, postedJeId: 'JE-OB-BANKS' },
    cheques: { status: 'posted_locked', totalDebitEgp: 40000, totalCreditEgp: 25000, postedJeId: 'JE-OB-CHEQUES' },
    raw_materials: { status: 'posted_locked', totalDebitEgp: 120000, totalCreditEgp: 0, postedJeId: 'JE-OB-RAW' },
    wip_liquids: { status: 'posted_locked', totalDebitEgp: 30000, totalCreditEgp: 0, postedJeId: 'JE-OB-WIP' },
    finished_goods: { status: 'posted_locked', totalDebitEgp: 180000, totalCreditEgp: 0, postedJeId: 'JE-OB-FG' },
    clients: { status: 'posted_locked', totalDebitEgp: 150000, totalCreditEgp: 15000, postedJeId: 'JE-OB-CLIENTS' },
    suppliers: { status: 'posted_locked', totalDebitEgp: 20000, totalCreditEgp: 110000, postedJeId: 'JE-OB-SUPPLIERS' },
    staff_custodies: { status: 'posted_locked', totalDebitEgp: 10000, totalCreditEgp: 0, postedJeId: 'JE-OB-STAFF' },
    staff_leaves: { status: 'posted_locked', totalDebitEgp: 0, totalCreditEgp: 25000, postedJeId: 'JE-OB-STAFF-LEAVES' },
    balance_sheet: { status: 'posted_locked', totalDebitEgp: 525000, totalCreditEgp: 1050000, postedJeId: 'JE-OB-BS-EQUITY' },
  };

  const recon = computeTenTabReconciliation(sessionsMap);
  assert.equal(recon.totalDebit, 1325000);
  assert.equal(recon.totalCredit, 1325000);
  assert.equal(recon.suspense20105Balance, 0);
  assert.equal(recon.isZeroBalanced, true);
  assert.equal(recon.allTenTabsPosted, true);
  assert.equal(recon.readyForFinalLock, true);

  // Verify print report HTML renders key proof fields cleanly
  const html = buildOpeningSignOffPrintHtml({
    config: { cutoverDate: '2025-12-31', isGloballyLocked: true },
    reconciliation: recon,
    bsRows: [{ accountCode: '1010101', nameEn: 'Land', debit: 525000, credit: 0 }],
    serialCounters: { tax_invoice: 42, taxSerialPrefix: 'INV-' },
    isAr: false,
  });
  assert.ok(html.includes(OPENING_SUSPENSE_CODE));
  assert.ok(html.includes('1,325,000.00'));
  assert.ok(html.includes('/logo-en.png'));
  assert.ok(html.includes('42'));
});

test('Cutover starting serial validation guards live sequence regression', () => {
  const bad = validateSerialCounters(
    { tax_invoice: 10, taxSerialPrefix: 'INV-', delivery_note: 5 },
    { tax_invoice: 15 }
  );
  assert.equal(bad.valid, false);
  assert.match(bad.errors[0], /greater than highest live serial/i);

  const ok = validateSerialCounters(
    { tax_invoice: 16, taxSerialPrefix: 'TX-', delivery_note: 100 },
    { tax_invoice: 15 }
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.cleaned.tax_invoice, 16);
  assert.equal(ok.cleaned.taxSerialPrefix, 'TX-');
});
