import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EMPLOYEE_BULK_COLUMNS,
  COLUMN_BY_KEY,
  buildBlankEmployeeTemplateSheets,
  buildExportEmployeesSheets,
  normalizeNameForMatch,
  computeNameSimilarity,
  analyzeEmployeeImportRows,
  buildRowFieldDiff,
  buildCommitPayloadForRow,
} from '../src/utils/hrEmployeeBulkImportHelpers.js';

const DEPTS = [
  { id: 'DEPT-PROD', code: 'PROD', nameAr: 'إدارة الإنتاج والتصنيع', nameEn: 'Production & Manufacturing' },
  { id: 'DEPT-WH', code: 'WH', nameAr: 'إدارة المخازن واللوجستيات', nameEn: 'Warehouses & Logistics' },
];

const EXISTING = [
  {
    id: 'EMP-001',
    employeeCode: 'EMP-001',
    nameAr: 'أحمد محمد إبراهيم',
    nameEn: 'Ahmed Mohamed Ibrahim',
    phone: '01011112222',
    email: 'ahmed@altawoos.com',
    departmentIds: ['DEPT-PROD'],
    jobTitle: 'مشرف إنتاج',
    hrProfile: {
      employeeCategory: 'pro',
      nationalId: '29005051234567',
      paymentMethod: 'bank_transfer',
      salaryStructure: { baseSalary: 8000, incentives: 500, allowances: 0, expenseBucket: 'factory' },
      bankAccount: { bankName: 'QNB', branch: '0012', accountNumber: '12345678901', accountHolderName: 'AHMED IBRAHIM', customerId: '1000000001', iban: '' },
    },
  },
];

test('Excel template and export NEVER include an Employee Code column and include Reference & Syntax sheet', () => {
  assert.equal(EMPLOYEE_BULK_COLUMNS.some((c) => /code/i.test(c.key)), false);
  const blank = buildBlankEmployeeTemplateSheets(DEPTS);
  assert.equal(blank.length, 2);
  assert.equal(blank[0].name, 'Employees');
  assert.equal(blank[1].name, 'Reference & Syntax');
  const blankHeaders = Object.keys(blank[0].rows[0]);
  assert.equal(blankHeaders.some((h) => /كود الموظف|Employee Code/i.test(h)), false);

  const exported = buildExportEmployeesSheets({ employees: EXISTING, departments: DEPTS });
  assert.equal(exported.length, 2);
  assert.equal(exported[0].rows[0][COLUMN_BY_KEY.nameAr.header], 'أحمد محمد إبراهيم');
  assert.equal(exported[0].rows[0][COLUMN_BY_KEY.baseSalary.header], 8000);
  assert.equal(exported[0].rows[0][COLUMN_BY_KEY.departments.header], 'PROD');
});

test('normalizeNameForMatch and computeNameSimilarity match Arabic variants and fuzzy typos', () => {
  assert.equal(normalizeNameForMatch('أحمد محمد إبراهيم'), normalizeNameForMatch('احمد محمد ابراهيم'));
  assert.equal(normalizeNameForMatch('فاطمة'), normalizeNameForMatch('فاطمه'));
  assert.ok(computeNameSimilarity('احمد محمد ابراهيم', 'أحمد محمد إبراهم') >= 0.75);
  assert.ok(computeNameSimilarity('أحمد محمد', 'سعيد علي') < 0.5);
});

test('analyzeEmployeeImportRows prioritizes National ID > Exact Name > Fuzzy, flags intra-file duplicates, and ignores Reference sheet rows', () => {
  const rawRows = [
    // Reference sheet noise — must be ignored
    { البند: 'إدارة الإنتاج', الكود_المرجعي: 'DEPT-PROD', القيم_المقبولة: 'Production' },
    // 1. Exact National ID match with phone conflict + blank email (blank must NOT clear existing!)
    {
      [COLUMN_BY_KEY.nameAr.header]: 'أحمد مختلف',
      [COLUMN_BY_KEY.nationalId.header]: '٢٩٠٠٥٠٥١٢٣٤٥٦٧',
      [COLUMN_BY_KEY.phone.header]: '01099998888',
      [COLUMN_BY_KEY.departments.header]: 'PROD, WH',
    },
    // 2. Fuzzy name match (no nationalId)
    {
      [COLUMN_BY_KEY.nameAr.header]: 'احمد محمد ابراهم',
      [COLUMN_BY_KEY.jobTitle.header]: 'مدير إنتاج',
    },
    // 3. New employee
    {
      [COLUMN_BY_KEY.nameAr.header]: 'خالد عبد الرحمن سالم',
      [COLUMN_BY_KEY.employeeCategory.header]: 'basic',
      [COLUMN_BY_KEY.baseSalary.header]: '4500',
      [COLUMN_BY_KEY.joinDate.header]: '15/02/2026',
    },
    // 4. Duplicate of row 3 inside same file
    {
      [COLUMN_BY_KEY.nameAr.header]: 'خالد عبد الرحمن سالم',
      [COLUMN_BY_KEY.employeeCategory.header]: 'basic',
    },
  ];

  const res = analyzeEmployeeImportRows({ rawRows, existingEmployees: EXISTING, departments: DEPTS });
  assert.equal(res.length, 4);

  // Row 1: exact national ID match
  assert.equal(res[0].matchType, 'exact_national_id');
  assert.equal(res[0].selectedEmpId, 'EMP-001');
  const diff1 = buildRowFieldDiff(res[0].values, res[0].candidates[0].existingFlat);
  assert.equal(diff1.some((d) => d.key === 'email'), false, 'blank email must never appear as diff/clear');
  assert.equal(diff1.find((d) => d.key === 'phone').isConflict, true);
  assert.equal(res[0].fieldChoices.phone, 'existing', 'conflicting field defaults safely to existing');

  // Row 2: fuzzy name match >= 75%
  assert.equal(res[1].matchType, 'fuzzy_name');
  assert.ok(res[1].candidates[0].score >= 0.75);

  // Row 3 & Row 4: intra-file duplicate detected + DD/MM/YYYY normalized
  assert.equal(res[2].matchType, 'new');
  assert.equal(res[2].values.joinDate, '2026-02-15');
  assert.deepEqual(res[2].intraFileDupOf, [4]);
  assert.deepEqual(res[3].intraFileDupOf, [3]);

  // Verify commit payload only includes chosen uploaded fields
  res[0].fieldChoices.phone = 'uploaded';
  const payload = buildCommitPayloadForRow(res[0]);
  assert.equal(payload.action, 'merge');
  assert.equal(payload.targetEmpId, 'EMP-001');
  assert.equal(payload.fields.phone, '01099998888');
  assert.equal(payload.fields.email, undefined);
});

test('hrBulkImportEmployees enforces General Admin only on the server', () => {
  const src = fs.readFileSync(
    new URL('../functions/hr/hrEmployeeEngine.js', import.meta.url),
    'utf8'
  );
  assert.ok(src.includes('export const hrBulkImportEmployees = onCall'));
  assert.ok(src.includes('if (!caller.isGeneralAdmin)'));
});
