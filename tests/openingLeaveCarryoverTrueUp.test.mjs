import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeOpeningLeaveCarryover as normalizeClient,
  computeOpeningCarryoverClearance as clearClient,
  summarizeEmployeeMonthlyAdjustments as sumAdjClient,
} from '../src/utils/hrDrop2And3Helpers.js';
import {
  normalizeOpeningLeaveCarryover as normalizeServer,
  computeOpeningCarryoverClearance as clearServer,
  summarizeEmployeeMonthlyAdjustments as sumAdjServer,
} from '../functions/hr/hrDrop2And3Helpers.js';
import { buildPayrollAccrualJournalEntry as buildJeClient } from '../src/utils/hrPayrollHelpers.js';
import { buildPayrollAccrualJournalEntry as buildJeServer } from '../functions/hr/hrPayrollHelpers.js';
import { TAB_OWNED_GL_CODES } from '../src/utils/openingBalancesClosingHelpers.js';

test('TAB_OWNED_GL_CODES reserves 2020306 so Balance Sheet tab cannot double-count it', () => {
  assert.equal(TAB_OWNED_GL_CODES.has('2020306'), true);
});

test('computeOpeningCarryoverClearance handles partial slices and zeroes remaining liability without drift', () => {
  const emp = {
    hrProfile: {
      openingLeaveCarryover: {
        year: 2026,
        days: 10,
        encashedDays: 0,
        openingBaseSalary: 9000,
        openingDailyRate: 300,
        openingLiabilityEgp: 3000,
        clearedLiabilityEgp: 0,
      },
    },
  };

  for (const [norm, clear] of [[normalizeClient, clearClient], [normalizeServer, clearServer]]) {
    const co1 = norm(emp);
    assert.equal(co1.remainingLiabilityEgp, 3000);

    // Partial encashment of 4 days AFTER a 10% raise (330/day => 1,320 EGP paid)
    const slice1 = clear(co1, 4, 1320);
    assert.equal(slice1.liabilityClearEgp, 1200);
    assert.equal(slice1.raiseVarianceEgp, 120);
    assert.equal(slice1.nextClearedLiabilityEgp, 1200);

    // Final slice of remaining 6 days AFTER same raise (330/day => 1,980 EGP paid)
    const co2 = norm({
      hrProfile: {
        openingLeaveCarryover: {
          ...emp.hrProfile.openingLeaveCarryover,
          encashedDays: 4,
          clearedLiabilityEgp: slice1.nextClearedLiabilityEgp,
        },
      },
    });
    const slice2 = clear(co2, 6, 1980);
    assert.equal(slice2.liabilityClearEgp, 1800);
    assert.equal(slice2.raiseVarianceEgp, 180);
    assert.equal(slice2.nextClearedLiabilityEgp, 3000);
  }
});

test('buildPayrollAccrualJournalEntry clears DR 2020306 and expenses ONLY the salary raise variance with clear AR/EN description', () => {
  for (const buildJe of [buildJeClient, buildJeServer]) {
    // Employee monthly salary 9,900 + leave encashment after raise 3,300 (10d * 330) = 13,200 netEarnings
    // Opening liability booked at cutover (old 9,000/30 = 300/d * 10d) = 3,000 EGP
    // Expected JE:
    //   DR Salaries Expense (3020201) = 13,200 - 3,000 = 10,200 (9,900 salary + 300 raise variance!)
    //   DR 2020306 Accrued Leave Carryover = 3,000
    //   CR 2020301 Accrued Wages = 13,200
    const je = buildJe({
      run: {
        id: 'PAY-2027-03',
        monthKey: '2027-03',
        lines: [
          {
            employeeId: 'EMP-001',
            employeeNameAr: 'أحمد محمد',
            employeeNameEn: 'Ahmed Mohamed',
            expenseBucket: 'admin',
            netEarnings: 13200,
            companySiShare: 0,
            employeeSiShare: 0,
            loanDeduction: 0,
            netPay: 13200,
          },
        ],
      },
      actorName: 'Admin',
      openingLeaveClearItems: [
        {
          encashmentId: 'ENC-1',
          employeeId: 'EMP-001',
          employeeNameAr: 'أحمد محمد',
          employeeNameEn: 'Ahmed Mohamed',
          expenseBucket: 'admin',
          days: 10,
          year: 2026,
          encashAmountEgp: 3300,
          liabilityClearEgp: 3000,
          raiseVarianceEgp: 300,
        },
      ],
    });

    assert.equal(je.totalDebit, 13200);
    assert.equal(je.totalCredit, 13200);

    const expLine = je.lines.find((l) => l.debit === 10200);
    const liabLine = je.lines.find((l) => l.accountCode === '2020306');
    const wagesLine = je.lines.find((l) => l.accountCode === '2020301');

    assert.ok(expLine, 'Expense line should equal 10,200 (salary + 300 raise delta only)');
    assert.ok(liabLine, 'Should include DR 2020306 clearing line');
    assert.equal(liabLine.debit, 3000);
    assert.equal(liabLine.credit, 0);
    assert.equal(liabLine.subledgerType, 'worker');
    assert.equal(liabLine.subledgerId, 'EMP-001');
    assert.ok(liabLine.notes.includes('2020306'));
    assert.ok(liabLine.notes.includes('300.00'));
    assert.ok(je.descriptionAr.includes('2020306'));
    assert.ok(je.descriptionAr.includes('300.00'));
    assert.ok(je.descriptionEn.includes('2020306'));
    assert.equal(wagesLine.credit, 13200);
  }
});

test('buildPayrollAccrualJournalEntry handles negative variance (salary decrease) keeping JE balanced and non-negative lines', () => {
  const je = buildJeServer({
    run: {
      id: 'PAY-2027-04',
      monthKey: '2027-04',
      lines: [
        {
          employeeId: 'EMP-002',
          employeeNameAr: 'سارة علي',
          expenseBucket: 'admin',
          netEarnings: 2500,
          companySiShare: 0,
          employeeSiShare: 0,
          loanDeduction: 0,
          netPay: 2500,
        },
      ],
    },
    openingLeaveClearItems: [
      {
        employeeId: 'EMP-002',
        employeeNameAr: 'سارة علي',
        expenseBucket: 'admin',
        days: 10,
        year: 2026,
        encashAmountEgp: 2500,
        liabilityClearEgp: 3000,
        raiseVarianceEgp: -500,
      },
    ],
  });

  assert.equal(je.totalDebit, 3000);
  assert.equal(je.totalCredit, 3000);
  assert.ok(je.lines.every((l) => l.debit >= 0 && l.credit >= 0));
  const liabLine = je.lines.find((l) => l.accountCode === '2020306');
  assert.equal(liabLine.debit, 3000);
  const expCreditLine = je.lines.find((l) => l.credit === 500);
  assert.ok(expCreditLine, 'Negative expense delta should be posted on credit side');
});

test('summarizeEmployeeMonthlyAdjustments includes approved leave encashment awards alongside active awards and excludes reversed', () => {
  const sample = [
    { id: 'ADJ-ENC-1', employeeId: 'EMP-001', monthKey: '2027-02', kind: 'award', mode: 'fixed_egp', value: 2200, amountEgp: 2200, source: 'leave_encashment', status: 'approved' },
    { id: 'ADJ-ACT-1', employeeId: 'EMP-001', monthKey: '2027-02', kind: 'award', mode: 'fixed_egp', value: 300, amountEgp: 300, status: 'active' },
    { id: 'ADJ-REV-1', employeeId: 'EMP-001', monthKey: '2027-02', kind: 'award', mode: 'fixed_egp', value: 999, amountEgp: 999, status: 'reversed' },
  ];
  for (const sumAdj of [sumAdjClient, sumAdjServer]) {
    const res = sumAdj(sample, 'EMP-001', '2027-02', 0);
    assert.equal(res.awardsTotal, 2500);
    assert.equal(res.regularAwardsTotal, 2500);
    assert.equal(res.activeItems.length, 2);
  }
});
