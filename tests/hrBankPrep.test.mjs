import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_REALLOCATION_COLUMNS,
  getMonthDateBounds,
  normalizeReallocationConfig,
  resolveTemplateForMonth,
  isTemplateActiveOnDate,
  findTemplatePeriodOverlaps,
  computeReallocationMatrix,
  validateBankRowFields,
  buildConsolidatedBankSheet,
  formatBankSheetTsv,
  normalizeNameForMatch,
  parsePastedBankRows,
  matchEmployeeByName,
  validateEmployeeBankEntry,
} from '../src/utils/hrBankPrepHelpers.js';

test('exact spreadsheet scenario: zero-sum redistribution matches 220,820 before & after', () => {
  const memberIds = ['sherif', 'hany', 'sawsan', 'mohamed'];
  const declaredByEmpId = {
    sherif: 34182,
    hany: 42372,
    sawsan: 32500,
    mohamed: 111766,
  };
  const columns = [
    {
      id: 'supplementary',
      labelAr: 'يضاف تكميلي',
      labelEn: 'Supplementary',
      amounts: { sherif: 55000, hany: 55000, sawsan: -55000, mohamed: -55000 },
    },
    {
      id: 'installment',
      labelAr: 'يضاف مساهمة في القسط',
      labelEn: 'Installment Contribution',
      amounts: { sherif: 15000, hany: 15000, sawsan: -15000, mohamed: -15000 },
    },
    {
      id: 'rent',
      labelAr: 'يضاف مساهمة بالايجار',
      labelEn: 'Rent Contribution',
      amounts: { hany: 2500, sawsan: -2500 },
    },
    {
      id: 'one_card',
      labelAr: 'كارت واحد',
      labelEn: 'One Card',
      amounts: { sawsan: 30000, mohamed: -30000 },
    },
  ];
  const exceptionalByEmpId = {
    sawsan: 10000,
    mohamed: -10000,
  };

  const matrix = computeReallocationMatrix({
    memberIds,
    declaredByEmpId,
    columns,
    exceptionalByEmpId,
  });

  assert.equal(matrix.allColumnsBalanced, true);
  assert.equal(matrix.hasNegativeFinal, false);
  assert.equal(matrix.isValid, true);
  assert.equal(matrix.recurringNetBalance, 0);
  assert.equal(matrix.exceptionalBalance, 0);
  assert.equal(matrix.totalDeclared, 220820);
  assert.equal(matrix.totalFinal, 220820);

  for (const cb of matrix.columnBalances) {
    assert.equal(cb.balance, 0);
    assert.equal(cb.isBalanced, true);
  }

  const byId = Object.fromEntries(matrix.rows.map((r) => [r.employeeId, r]));

  assert.equal(byId.sherif.recurringNet, 70000);
  assert.equal(byId.sherif.positiveTotal, 70000);
  assert.equal(byId.sherif.negativeTotal, 0);
  assert.equal(byId.sherif.finalAmount, 104182);

  assert.equal(byId.hany.recurringNet, 72500);
  assert.equal(byId.hany.positiveTotal, 72500);
  assert.equal(byId.hany.negativeTotal, 0);
  assert.equal(byId.hany.finalAmount, 114872);

  assert.equal(byId.sawsan.recurringNet, -42500);
  assert.equal(byId.sawsan.positiveTotal, 10000);
  assert.equal(byId.sawsan.negativeTotal, -42500);
  assert.equal(byId.sawsan.finalAmount, 0);

  assert.equal(byId.mohamed.recurringNet, -100000);
  assert.equal(byId.mohamed.positiveTotal, 0);
  assert.equal(byId.mohamed.negativeTotal, -110000);
  assert.equal(byId.mohamed.finalAmount, 1766);
});

test('unbalanced recurring column and unbalanced exceptional column mark matrix invalid', () => {
  const baseArgs = {
    memberIds: ['a', 'b'],
    declaredByEmpId: { a: 10000, b: 10000 },
  };

  const badRecurring = computeReallocationMatrix({
    ...baseArgs,
    columns: [{ id: 'c1', labelAr: 'x', labelEn: 'x', amounts: { a: 1000, b: -500 } }],
    exceptionalByEmpId: {},
  });
  assert.equal(badRecurring.allColumnsBalanced, false);
  assert.equal(badRecurring.columnBalancesById.c1.balance, 500);
  assert.equal(badRecurring.columnBalancesById.c1.isBalanced, false);
  assert.equal(badRecurring.isValid, false);

  const badExceptional = computeReallocationMatrix({
    ...baseArgs,
    columns: [{ id: 'c1', labelAr: 'x', labelEn: 'x', amounts: { a: 500, b: -500 } }],
    exceptionalByEmpId: { a: 200 },
  });
  assert.equal(badExceptional.allColumnsBalanced, false);
  assert.equal(badExceptional.exceptionalBalance, 200);
  assert.equal(badExceptional.isValid, false);
});

test('negative final amount sets hasNegativeFinal and invalidates matrix', () => {
  const res = computeReallocationMatrix({
    memberIds: ['a', 'b'],
    declaredByEmpId: { a: 5000, b: 20000 },
    columns: [{ id: 'c1', labelAr: 'x', labelEn: 'x', amounts: { a: -6000, b: 6000 } }],
    exceptionalByEmpId: {},
  });

  assert.equal(res.allColumnsBalanced, true);
  assert.equal(res.hasNegativeFinal, true);
  assert.equal(res.isValid, false);
  assert.equal(res.rows[0].finalAmount, -1000);
  assert.equal(res.rows[0].isNegative, true);
});

test('normalizeReallocationConfig migrates legacy single-template config and cleans savedMonths', () => {
  const cfg = normalizeReallocationConfig(
    {
      memberEmployeeIds: ['e1', 'e1', ' e2 ', ''],
      columns: [],
      savedMonths: ['2026-02', 'invalid', '2026-01', '2026-02'],
    },
    '2026-01-01'
  );

  assert.equal(cfg.templates.length, 1);
  assert.equal(cfg.templates[0].startDate, '2026-01-01');
  assert.equal(cfg.templates[0].endDate, '');
  assert.deepEqual(cfg.templates[0].memberEmployeeIds, ['e1', 'e2']);
  assert.equal(cfg.templates[0].columns.length, DEFAULT_REALLOCATION_COLUMNS.length);
  assert.deepEqual(cfg.savedMonths, ['2026-01', '2026-02']);
});

test('period-based templates resolve accurately within the same year, mid-month starts, and overlaps', () => {
  const h1 = { id: 'h1', name: '2026 H1', startDate: '2026-01-01', endDate: '2026-06-30', memberEmployeeIds: ['a'], columns: [] };
  const h2 = { id: 'h2', name: '2026 H2', startDate: '2026-07-01', endDate: '', memberEmployeeIds: ['a', 'b'], columns: [] };
  const mid = { id: 'mid', name: 'Mid Apr', startDate: '2026-04-15', endDate: '', memberEmployeeIds: ['a'], columns: [] };

  // Non-overlapping H1 / H2
  assert.equal(resolveTemplateForMonth([h1, h2], '2025-12'), null);
  assert.equal(resolveTemplateForMonth([h1, h2], '2026-03')?.id, 'h1');
  assert.equal(resolveTemplateForMonth([h1, h2], '2026-06')?.id, 'h1');
  assert.equal(resolveTemplateForMonth([h1, h2], '2026-07')?.id, 'h2');
  assert.equal(resolveTemplateForMonth([h1, h2], '2027-01')?.id, 'h2');
  assert.deepEqual(findTemplatePeriodOverlaps([h1, h2]), []);

  // Leap year bounds check
  assert.deepEqual(getMonthDateBounds('2024-02'), { start: '2024-02-01', end: '2024-02-29' });
  assert.deepEqual(getMonthDateBounds('2026-02'), { start: '2026-02-01', end: '2026-02-28' });

  // Mid-month start date & overlap detection (latest startDate wins)
  assert.equal(resolveTemplateForMonth([mid], '2026-03'), null);
  assert.equal(resolveTemplateForMonth([mid], '2026-04')?.id, 'mid');
  assert.equal(resolveTemplateForMonth([mid], '2026-05')?.id, 'mid');

  assert.equal(resolveTemplateForMonth([h1, mid, h2], '2026-03')?.id, 'h1');
  assert.equal(resolveTemplateForMonth([h1, mid, h2], '2026-04')?.id, 'mid');
  assert.equal(resolveTemplateForMonth([h1, mid, h2], '2026-07')?.id, 'h2');
  assert.ok(findTemplatePeriodOverlaps([h1, mid, h2]).length >= 2);
});

test('isTemplateActiveOnDate validates template period strictly against today', () => {
  const h1 = { id: 'h1', startDate: '2026-01-01', endDate: '2026-06-30' };
  const h2 = { id: 'h2', startDate: '2026-07-01', endDate: '' };

  assert.equal(isTemplateActiveOnDate(h1, '2026-03-15'), true);
  assert.equal(isTemplateActiveOnDate(h1, '2026-01-01'), true);
  assert.equal(isTemplateActiveOnDate(h1, '2026-06-30'), true);
  assert.equal(isTemplateActiveOnDate(h1, '2026-07-01'), false);
  assert.equal(isTemplateActiveOnDate(h2, '2026-06-30'), false);
  assert.equal(isTemplateActiveOnDate(h2, '2026-12-29'), true);
  assert.equal(isTemplateActiveOnDate(null, '2026-12-29'), false);
  assert.equal(isTemplateActiveOnDate(h1, 'invalid'), false);
});

test('validateBankRowFields enforces 11/13-digit Account No. and 10-digit Employee ID', () => {
  assert.equal(
    validateBankRowFields({
      accountNumber: '12345678901', // 11 digits
      beneficiaryName: 'Sherif Mohamed',
      employeeId: '0123456789', // 10 digits
    }).isValid,
    true
  );
  assert.equal(
    validateBankRowFields({
      accountNumber: '1234567890123', // 13 digits
      beneficiaryName: 'Hany Mohamed',
      employeeId: '1234567890',
    }).isValid,
    true
  );

  // Invalid lengths: 10 and 12 digits for account no.
  assert.equal(
    validateBankRowFields({ accountNumber: '1234567890', beneficiaryName: 'A', employeeId: '1234567890' }).isValidAccountNo,
    false
  );
  assert.equal(
    validateBankRowFields({ accountNumber: '123456789012', beneficiaryName: 'A', employeeId: '1234567890' }).isValidAccountNo,
    false
  );

  // Invalid lengths: 9 and 11 digits for employee id
  assert.equal(
    validateBankRowFields({ accountNumber: '12345678901', beneficiaryName: 'A', employeeId: '123456789' }).isValidEmployeeId,
    false
  );
  assert.equal(
    validateBankRowFields({ accountNumber: '12345678901', beneficiaryName: 'A', employeeId: '12345678901' }).isValidEmployeeId,
    false
  );

  // Missing beneficiary name
  assert.equal(
    validateBankRowFields({ accountNumber: '12345678901', beneficiaryName: '   ', employeeId: '1234567890' }).isValidName,
    false
  );
});

test('buildConsolidatedBankSheet merges outsourced employees AFTER reallocation and isolates missing account numbers', () => {
  const employees = [
    {
      id: 'sherif',
      employeeCode: 'EMP-001',
      nameEn: 'Sherif Official',
      hrProfile: {
        bankAccount: { accountNumber: '11111111111', accountHolderName: 'Sherif M', customerId: '1000000001' },
      },
    },
    {
      id: 'outsourced_1',
      employeeCode: 'EMP-010',
      nameEn: 'Outsourced One',
      hrProfile: {
        bankAccount: { accountNumber: '11111111111', accountHolderName: 'Sherif M', customerId: '1000000001' },
      },
    },
    {
      id: 'sawsan',
      employeeCode: 'EMP-003',
      nameEn: 'Sawsan Zeroed',
      hrProfile: {
        bankAccount: { accountNumber: '22222222222', accountHolderName: 'Sawsan M', customerId: '1000000002' },
      },
    },
    {
      id: 'official_2',
      employeeCode: 'EMP-004',
      nameEn: 'Regular Official',
      hrProfile: {
        bankAccount: { accountNumber: '3333333333333', accountHolderName: 'Regular O', customerId: '1000000003' },
      },
    },
    {
      id: 'outsourced_2',
      employeeCode: 'EMP-011',
      nameEn: 'Outsourced Two',
      hrProfile: {
        bankAccount: { accountNumber: '3333333333333', accountHolderName: 'Regular O', customerId: '1000000003' },
      },
    },
    {
      id: 'missing_a',
      employeeCode: 'EMP-020',
      nameEn: 'Missing A',
      hrProfile: { bankAccount: { accountNumber: '', accountHolderName: 'Missing A', customerId: '1000000004' } },
    },
    {
      id: 'missing_b',
      employeeCode: 'EMP-021',
      nameEn: 'Missing B',
      hrProfile: { bankAccount: { accountNumber: '', accountHolderName: 'Missing B', customerId: '1000000005' } },
    },
  ];

  const payrollLines = [
    { employeeId: 'sherif', bankPayAmount: 34182, netPay: 34182, paymentMethod: 'bank_transfer' },
    { employeeId: 'outsourced_1', bankPayAmount: 5000, netPay: 5000, paymentMethod: 'bank_transfer' },
    { employeeId: 'sawsan', bankPayAmount: 32500, netPay: 32500, paymentMethod: 'bank_transfer' },
    { employeeId: 'official_2', bankPayAmount: 10000, netPay: 15000, paymentMethod: 'split' },
    { employeeId: 'outsourced_2', bankPayAmount: 3000, netPay: 3000, paymentMethod: 'bank_transfer' },
    { employeeId: 'missing_a', bankPayAmount: 2000, netPay: 2000, paymentMethod: 'bank_transfer' },
    { employeeId: 'missing_b', bankPayAmount: 1500, netPay: 1500, paymentMethod: 'bank_transfer' },
  ];

  const sheet = buildConsolidatedBankSheet({
    employees,
    payrollLines,
    reallocatedByEmpId: {
      sherif: 104182,
      sawsan: 0,
    },
  });

  // Sawsan (0) excluded; sherif+outsourced_1 merged; official_2+outsourced_2 merged; missing_a & missing_b kept separate
  assert.equal(sheet.rows.length, 4);
  assert.equal(sheet.invalidRowCount, 2);
  assert.equal(sheet.hasValidationErrors, true);
  assert.equal(sheet.totalAmount, 104182 + 5000 + 10000 + 3000 + 2000 + 1500);

  const sherifRow = sheet.rows.find((r) => r.accountNumber === '11111111111');
  assert.ok(sherifRow);
  assert.equal(sherifRow.amount, 109182);
  assert.equal(sherifRow.hasReallocated, true);
  assert.equal(sherifRow.mergedCount, 2);
  assert.equal(sherifRow.validation.isValid, true);

  const regularRow = sheet.rows.find((r) => r.accountNumber === '3333333333333');
  assert.ok(regularRow);
  assert.equal(regularRow.amount, 13000);
  assert.equal(regularRow.hasReallocated, false);
  assert.equal(regularRow.mergedCount, 2);

  const missingA = sheet.rows.find((r) => r.primaryEmployeeId === 'missing_a');
  const missingB = sheet.rows.find((r) => r.primaryEmployeeId === 'missing_b');
  assert.ok(missingA && missingB);
  assert.equal(missingA.amount, 2000);
  assert.equal(missingB.amount, 1500);
  assert.equal(missingA.validation.isValidAccountNo, false);
  assert.equal(missingB.validation.isValidAccountNo, false);
});

test('formatBankSheetTsv produces data rows only with 2 decimals, no commas, sanitized tabs/newlines, excluding 0 amounts', () => {
  const tsv = formatBankSheetTsv([
    {
      accountNumber: '12345678901',
      beneficiaryName: 'Sherif\tMohamed\nOsama',
      currency: 'egp',
      amount: 104182.5,
      employeeId: '0123456789',
    },
    {
      accountNumber: '99999999999',
      beneficiaryName: 'Zero Row',
      currency: 'EGP',
      amount: 0,
      employeeId: '9876543210',
    },
    {
      accountNumber: '1234567890123',
      beneficiaryName: 'Hany Mohamed',
      currency: 'EGP',
      amount: 1000,
      employeeId: '1122334455',
    },
  ]);

  const lines = tsv.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '12345678901\tSherif Mohamed Osama\tEGP\t104182.50\t0123456789');
  assert.equal(lines[1], '1234567890123\tHany Mohamed\tEGP\t1000.00\t1122334455');
});

test('parsePastedBankRows skips header row, trims spaces, and parses 4-column TSV cleanly', () => {
  const raw = [
    'Customer Name\tAccount #\tCustomer ID\tBr Code',
    'Sherif Mohamed\t12345678901\t0123456789\t0042',
    'Hany Mohamed Osama\t1234567890123\t1122334455\t0015',
  ].join('\n');

  const rows = parsePastedBankRows(raw);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].accountHolderName, 'Sherif Mohamed');
  assert.equal(rows[0].accountNumber, '12345678901');
  assert.equal(rows[0].customerId, '0123456789');
  assert.equal(rows[0].branch, '0042');
  assert.equal(rows[1].accountNumber, '1234567890123');
});

test('normalizeNameForMatch & matchEmployeeByName handle Arabic/English variants accurately', () => {
  assert.equal(normalizeNameForMatch('أحمد مُحَمَّد أسامة'), 'احمد محمد اسامه');

  const employees = [
    { id: 'e1', nameAr: 'شريف محمد اسامة', nameEn: 'Sherif Mohamed Osama' },
    { id: 'e2', nameAr: 'أحمد محمود علي', nameEn: 'Ahmed Mahmoud Ali' },
  ];

  const exactAr = matchEmployeeByName('شريف محمد أسامة', employees);
  assert.equal(exactAr?.employeeId, 'e1');
  assert.equal(exactAr?.matchType, 'exact');

  const partialEn = matchEmployeeByName('Ahmed Mahmoud', employees);
  assert.equal(partialEn?.employeeId, 'e2');
  assert.ok(partialEn?.score >= 70);

  const noMatch = matchEmployeeByName('Totally Unknown Person', employees);
  assert.equal(noMatch, null);

  assert.equal(
    validateEmployeeBankEntry({
      accountHolderName: 'Sherif Mohamed',
      accountNumber: '12345678901',
      customerId: '0123456789',
    }).isValid,
    true
  );
  assert.equal(
    validateEmployeeBankEntry({
      accountHolderName: 'Sherif Mohamed',
      accountNumber: '12345',
      customerId: '0123456789',
    }).isValid,
    false
  );
});
