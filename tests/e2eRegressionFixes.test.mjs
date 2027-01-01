import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computePalletDeltaMap as computeClientPalletDeltaMap } from '../src/utils/palletCogsHelpers.js';
import { computePalletDeltaMap as computeServerPalletDeltaMap } from '../functions/sales/palletCogsHelpers.js';

test('notificationEngine maps hr_commissions to hrTabs and banks to financeTabs', () => {
  const src = fs.readFileSync(
    new URL('../src/utils/notificationEngine.js', import.meta.url),
    'utf8'
  );
  const financeMatch = src.match(/const financeTabs = \[([^\]]+)\]/);
  const hrMatch = src.match(/const hrTabs = \[([^\]]+)\]/);
  assert.ok(financeMatch && financeMatch[1].includes("'banks'"), 'financeTabs should include banks');
  assert.ok(hrMatch && hrMatch[1].includes("'hr_commissions'"), 'hrTabs should include hr_commissions');
});

test('computePalletDeltaMap (client & server) prefers concrete stocktake/opening lot optionCode over ANY column', () => {
  const nextColumns = [
    {
      productId: 'FG-1',
      productCode: 'FG-1',
      optionSuffix: 'ANY',
      optionCode: 'FG-1-ANY',
      palletAllocations: [
        {
          palletId: 'ST::FG-ST-20261230::FG-1-A',
          lotType: 'stocktake',
          stocktakeId: 'FG-ST-20261230',
          optionCode: 'FG-1-A',
          pickedQtyLarge: 10,
        },
        {
          palletId: 'OB-FG-1-A',
          lotType: 'opening',
          pickedQtyLarge: 5,
        },
      ],
    },
  ];

  for (const fn of [computeClientPalletDeltaMap, computeServerPalletDeltaMap]) {
    const map = fn({ prevColumns: [], nextColumns });
    assert.equal(map['ST::FG-ST-20261230::FG-1-A'].optionCode, 'FG-1-A');
    assert.equal(map['OB-FG-1-A'].optionCode, 'FG-1-A');
  }
});

test('hrPayrollEngine writes canonical bank_transactions fields (tranxType, debit, credit, postingDate)', () => {
  const src = fs.readFileSync(
    new URL('../functions/hr/hrPayrollEngine.js', import.meta.url),
    'utf8'
  );
  const matches = src.match(/tranxType:\s*"transfer_out"/g) || [];
  assert.ok(matches.length >= 2, 'Expected both hrDisbursePayrollRun and hrDisbursePayrollChips to set tranxType');
  const creditMatches = src.match(/credit:\s*amount,/g) || [];
  assert.ok(creditMatches.length >= 2, 'Expected both bank disbursement writers to set credit: amount');
});
