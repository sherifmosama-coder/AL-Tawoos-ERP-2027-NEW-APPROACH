import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  APP_ARCHITECTURE,
  getMasterCollectionsRegistry,
  isMasterCollection,
} from '../src/config/appArchitecture.js';
import {
  HR_DOCUMENT_TYPES,
  normalizeHrProfile,
  evaluateDocumentExpiry,
  evaluateAllEmployeesExpiringDocuments,
  deriveEmploymentStatus,
} from '../src/utils/hrHelpers.js';
import { normalizeUserEmails } from '../src/schemas/personnelSchema.js';

const READ = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('employees tab lives in HR module and remains protected as Master Data', () => {
  assert.equal(APP_ARCHITECTURE.modules.master_data.tabs.employees, undefined);
  assert.ok(APP_ARCHITECTURE.modules.hr?.tabs?.employees);
  assert.equal(APP_ARCHITECTURE.modules.hr.tabs.employees.isMasterData, true);

  const masterCollections = getMasterCollectionsRegistry(APP_ARCHITECTURE);
  assert.ok(masterCollections.includes('employees'));
  assert.equal(isMasterCollection('employees', APP_ARCHITECTURE), true);

  const actionKeys = APP_ARCHITECTURE.modules.hr.tabs.employees.actions.map((a) => a.key);
  assert.ok(actionKeys.includes('canViewBankDetails'));
  assert.ok(actionKeys.includes('canEditBankDetails'));
  assert.ok(actionKeys.includes('canCheckDocExpiry'));
  assert.ok(actionKeys.includes('canManageDocuments'));
  assert.ok(actionKeys.includes('canViewMedicalInsurance'));
  assert.ok(actionKeys.includes('canEditMedicalInsurance'));
});

test('HR module is active across LandingPage, TopNavbar, App sidebar, and routingEngine', () => {
  const landing = READ('../src/components/LandingPage.jsx');
  const topnav = READ('../src/components/TopNavbar.jsx');
  const routing = READ('../src/utils/routingEngine.js');
  const tabAppear = READ('../src/utils/tabAppearanceConfig.js');

  assert.doesNotMatch(landing, /id:\s*'hr'[\s\S]{0,200}status:\s*'upcoming'/);
  assert.doesNotMatch(topnav, /id:\s*'hr'[\s\S]{0,200}status:\s*'upcoming'/);
  assert.match(routing, /key:\s*'hr_document_expiring'/);
  assert.match(tabAppear, /employees:\s*\{[\s\S]{0,120}moduleKey:\s*'hr'/);
});

test('normalizeHrProfile preserves legacy fields and initializes Phase 1 profile sections', () => {
  const p = normalizeHrProfile({
    jobTitle: 'Driver',
    hrProfile: {
      nationalId: '29001011234567',
      hireDate: '2024-03-01',
      paymentMethod: 'bank_transfer',
      bankAccount: { bankName: 'QNB', customerId: 'C-991' },
      medicalInsurance: { enrolled: true, provider: 'AXA' },
    },
  });
  assert.equal(p.jobTitle, 'Driver');
  assert.equal(p.joinDate, '2024-03-01');
  assert.equal(p.paymentMethod, 'bank_transfer');
  assert.equal(p.bankAccount.bankName, 'QNB');
  assert.equal(p.bankAccount.customerId, 'C-991');
  assert.equal(p.medicalInsurance.enrolled, true);
  assert.equal(p.medicalInsurance.provider, 'AXA');
  assert.ok(Array.isArray(p.documents));
  assert.ok(Array.isArray(p.promotions));
});

test('evaluateDocumentExpiry and evaluateAllEmployeesExpiringDocuments classify correctly', () => {
  assert.ok(HR_DOCUMENT_TYPES.some((d) => d.id === 'driving_license'));
  assert.ok(HR_DOCUMENT_TYPES.some((d) => d.id === 'national_id'));

  assert.equal(evaluateDocumentExpiry({ type: 'national_id', expiryDate: '2026-12-01' }, '2026-12-22').status, 'expired');
  assert.equal(evaluateDocumentExpiry({ type: 'driving_license', expiryDate: '2027-01-10', alertDaysBefore: 30 }, '2026-12-22').status, 'expiring_soon');
  assert.equal(evaluateDocumentExpiry({ type: 'driving_license', expiryDate: '2027-06-10', alertDaysBefore: 30 }, '2026-12-22').status, 'valid');
  assert.equal(evaluateDocumentExpiry({ type: 'other', expiryDate: '' }, '2026-12-22').status, 'no_expiry');

  const summary = evaluateAllEmployeesExpiringDocuments(
    [
      {
        id: 'EMP-1',
        employeeCode: 'EMP-1',
        nameAr: 'محمد',
        status: 'active',
        hrProfile: {
          documents: [
            { id: 'd1', type: 'driving_license', requiresRenewal: true, expiryDate: '2026-12-10' },
            { id: 'd2', type: 'national_id', requiresRenewal: true, expiryDate: '2027-01-15', alertDaysBefore: 60 },
            { id: 'd3', type: 'criminal_record', requiresRenewal: false, expiryDate: '2026-01-01' },
          ],
        },
      },
      {
        id: 'EMP-2',
        status: 'inactive',
        hrProfile: {
          documents: [
            { id: 'd4', type: 'national_id', requiresRenewal: true, expiryDate: '2025-01-01' },
          ],
        },
      },
    ],
    { todayIso: '2026-12-22' }
  );

  assert.equal(summary.expired.length, 1);
  assert.equal(summary.expiringSoon.length, 1);
  assert.equal(summary.totalFlagged, 2);
  assert.equal(summary.byEmployeeId['EMP-1'].expiredCount, 1);
  assert.equal(summary.byEmployeeId['EMP-1'].expiringCount, 1);
  assert.equal(summary.byEmployeeId['EMP-2'], undefined);
});

test('deriveEmploymentStatus evaluates joinDate, terminationDate, and manual overrides', () => {
  assert.equal(deriveEmploymentStatus({ joinDate: '2025-01-01', todayIso: '2026-12-23' }).status, 'active');
  assert.equal(deriveEmploymentStatus({ joinDate: '2025-01-01', terminationDate: '2026-12-01', todayIso: '2026-12-23' }).status, 'inactive');
  assert.equal(deriveEmploymentStatus({ joinDate: '2025-01-01', terminationDate: '2026-12-30', todayIso: '2026-12-23' }).status, 'active');
  assert.equal(deriveEmploymentStatus({ joinDate: '2027-01-01', todayIso: '2026-12-23' }).status, 'inactive');
  assert.equal(deriveEmploymentStatus({ joinDate: '2025-01-01', terminationDate: '2026-12-01', statusOverride: 'active', todayIso: '2026-12-23' }).status, 'active');
  assert.equal(deriveEmploymentStatus({ joinDate: '2025-01-01', statusOverride: 'inactive', todayIso: '2026-12-23' }).status, 'inactive');
});

test('normalizeUserEmails supports more than 2 Gmail/company login emails', () => {
  const res = normalizeUserEmails({
    loginEmails: ['a@gmail.com', 'b@gmail.com', 'c@gmail.com', 'd@altawoos.com'],
  });
  assert.equal(res.loginEmails.length, 4);
  assert.equal(res.primaryEmail, 'a@gmail.com');
  assert.equal(res.secondaryEmail, 'b@gmail.com');
});
