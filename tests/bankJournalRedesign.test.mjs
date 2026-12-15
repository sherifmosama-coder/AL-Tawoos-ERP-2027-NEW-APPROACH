import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BANK_TX_STATUSES,
  BANK_TX_STATUS_MAP,
  resolveBankTxTargetDisplay,
  stripTargetFromBankDescription,
  resolveBankTxDirectionAndShortType,
} from '../src/utils/bankEngine.js';

test('BANK_TX_STATUSES defines exact icons, colors, short labels, and faded row gradients', () => {
  const expected = [
    { id: 'draft', iconKey: 'CircleDotDashed', colorToken: 'purple', shortEn: 'Draft' },
    { id: 'not_yet', iconKey: 'Hourglass', colorToken: 'yellow', shortEn: 'Not Yet' },
    { id: 'expected', iconKey: 'CircleDashedCheck', colorToken: 'sky', shortEn: 'Expected' },
    { id: 'done', iconKey: 'CircleCheckBig', colorToken: 'emerald', shortEn: 'Done' },
    { id: 'cancelled', iconKey: 'ArchiveX', colorToken: 'slate', shortEn: 'Canceled' },
    { id: 'rejected', iconKey: 'FileXCorner', colorToken: 'rose', shortEn: 'Rejected' },
  ];

  assert.equal(BANK_TX_STATUSES.length, expected.length);

  expected.forEach((spec, idx) => {
    const entry = BANK_TX_STATUSES[idx];
    assert.equal(entry.id, spec.id);
    assert.equal(entry.iconKey, spec.iconKey);
    assert.equal(entry.shortEn, spec.shortEn);
    assert.match(entry.badgeClass, new RegExp(spec.colorToken));
    assert.match(entry.iconColorClass, new RegExp(spec.colorToken));
    assert.match(entry.rowGradientClass, /bg-gradient-to-r/);
    assert.match(entry.rowGradientClass, new RegExp(spec.colorToken));
    assert.equal(BANK_TX_STATUS_MAP[spec.id], entry);
  });
});

test('resolveBankTxTargetDisplay prioritizes partner, then own account, then safe, then GL account', () => {
  const banksMap = new Map([
    ['BANK-CIB-1', { id: 'BANK-CIB-1', bankNameAr: 'البنك التجاري الدولي - جاري', bankNameEn: 'CIB Current', bankGroup: 'CIB' }],
  ]);
  const cashSafesMap = new Map([
    ['SAFE-MAIN', { id: 'SAFE-MAIN', nameAr: 'الخزينة الرئيسية', nameEn: 'Main Safe' }],
  ]);
  const accountsByCode = new Map([
    ['3020301', { code: '3020301', nameAr: 'مصروف ورسوم بنكية', nameEn: 'Bank Charges & Fees' }],
  ]);

  // 1. Partner
  assert.deepEqual(
    resolveBankTxTargetDisplay(
      { partnerType: 'supplier', partnerId: 'SUP-9', partnerName: 'شركة النيل للورق' },
      { accountsByCode, banksMap, cashSafesMap, isAr: true }
    ),
    { targetName: 'شركة النيل للورق', targetKind: 'supplier', targetCode: 'SUP-9' }
  );

  // 2. Own internal account
  assert.deepEqual(
    resolveBankTxTargetDisplay(
      { toOwnAccountId: 'BANK-CIB-1' },
      { accountsByCode, banksMap, cashSafesMap, isAr: false }
    ),
    { targetName: 'CIB Current', targetKind: 'own_account', targetCode: 'BANK-CIB-1' }
  );

  // 3. Cash safe
  assert.deepEqual(
    resolveBankTxTargetDisplay(
      { linkedSafeId: 'SAFE-MAIN' },
      { accountsByCode, banksMap, cashSafesMap, isAr: true }
    ),
    { targetName: 'الخزينة الرئيسية', targetKind: 'cash_safe', targetCode: 'SAFE-MAIN' }
  );

  // 4. GL account
  assert.deepEqual(
    resolveBankTxTargetDisplay(
      { counterAccountCode: '3020301' },
      { accountsByCode, banksMap, cashSafesMap, isAr: false }
    ),
    { targetName: 'Bank Charges & Fees', targetKind: 'gl_account', targetCode: '3020301' }
  );
});

test('stripTargetFromBankDescription removes target duplicate while retaining real memo', () => {
  assert.equal(
    stripTargetFromBankDescription('دفعة سداد مورد (BAT-1) — الشركة المتحدة', 'الشركة المتحدة'),
    'دفعة سداد مورد (BAT-1)'
  );
  assert.equal(
    stripTargetFromBankDescription('Acme Corp — Invoice #1024 deposit', 'Acme Corp'),
    'Invoice #1024 deposit'
  );
  assert.equal(
    stripTargetFromBankDescription('شركة النور', 'شركة النور'),
    ''
  );
  assert.equal(
    stripTargetFromBankDescription('سداد فاتورة خامات سبتمبر (الشركة العربية)', 'الشركة العربية'),
    'سداد فاتورة خامات سبتمبر'
  );
});

test('resolveBankTxDirectionAndShortType omits incoming/outgoing words and resolves arrow direction', () => {
  const inChq = resolveBankTxDirectionAndShortType({ tranxType: 'cheque_in', debit: 15000, credit: 0 }, false);
  assert.equal(inChq.direction, 'in');
  assert.equal(inChq.shortLabel, 'Cheque');

  const outXfer = resolveBankTxDirectionAndShortType({ tranxType: 'transfer_out', debit: 0, credit: 8200 }, true);
  assert.equal(outXfer.direction, 'out');
  assert.equal(outXfer.shortLabel, 'تحويل بنكي');
  assert.equal(/صادر|وارد/.test(outXfer.shortLabel), false);

  const fee = resolveBankTxDirectionAndShortType({ tranxType: 'fees', debit: 0, credit: 120 }, false);
  assert.equal(fee.direction, 'out');
  assert.equal(fee.shortLabel, 'Bank Fees');
});

test('BanksMaster defaults to journal tab and renders journal tab button first', () => {
  const src = fs.readFileSync(new URL('../src/components/BanksMaster.jsx', import.meta.url), 'utf8');
  assert.match(src, /const firstAllowedSubTab = useMemo\(\(\) => \{\s*if \(canViewJournal\) return 'journal';/);
  assert.match(src, /\}\s*return 'journal';\s*\}\);/);

  const journalIdx = src.indexOf("onClick={() => handleSelectSubTab('journal')}");
  const overviewIdx = src.indexOf("onClick={() => handleSelectSubTab('overview')}");
  const facilitiesIdx = src.indexOf("onClick={() => handleSelectSubTab('facilities')}");
  assert.ok(journalIdx > -1 && overviewIdx > -1 && facilitiesIdx > -1);
  assert.ok(journalIdx < overviewIdx && overviewIdx < facilitiesIdx);
});
