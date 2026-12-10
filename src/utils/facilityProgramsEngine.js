/**
 * Shared Pure Banking Facilities, Egyptian CBE Loan/Overdraft Programs,
 * Amortization Schedule & Investment Fund Registry Engine (Frontend + Node 24).
 */

export const roundMoney2 = (val) =>
  Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

export const DEFAULT_FACILITY_PROGRAMS = [
  {
    id: 'CBE_5_SME_LOAN',
    code: 'CBE-5-LOAN',
    facilityType: 'loan',
    programCategory: 'cbe_initiative',
    isSystemPreset: true,
    nameAr: 'مبادرة المركزي 5% للشركات الصغيرة (قرض متوسط/طويل الأجل)',
    nameEn: 'CBE 5% SME Initiative — Term Loan',
    rateType: 'fixed',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 5,
    marginRate: 0,
    cadence: 'monthly',
    defaultTenorMonths: 48,
    gracePeriodMonths: 3,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.5,
    annualAdminFeePct: 0,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0,
    highestDebitCommissionPct: 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 1,
    notesAr:
      'تمويل مدعوم بفائدة 5% متناقصة سنوياً للمشروعات الصغيرة (مبيعات سنوية 1 إلى أقل من 50 مليون ج.م). تُضاف مصاريف إدارية مخفضة بحد أقصى 0.5%.',
    notesEn:
      'Subsidized 5% declining annual interest for SMEs (1M–50M EGP annual turnover) with low capped upfront admin fees.',
  },
  {
    id: 'CBE_5_SME_OD',
    code: 'CBE-5-OD',
    facilityType: 'overdraft',
    programCategory: 'cbe_initiative',
    isSystemPreset: true,
    nameAr: 'مبادرة المركزي 5% للشركات الصغيرة (تسهيل جاري مدين)',
    nameEn: 'CBE 5% SME Initiative — Revolving Overdraft',
    rateType: 'fixed',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 5,
    marginRate: 0,
    cadence: 'monthly',
    defaultTenorMonths: 12,
    gracePeriodMonths: 0,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.5,
    annualAdminFeePct: 0.25,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0.05,
    highestDebitCommissionPct: 0.05,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 0,
    notesAr:
      'تسهيل ائتماني متجدد لرأس المال العامل بمعدل 5% متناقص على الرصيد المسحوب يومياً + عمولة أعلى رصيد مدين + دمغة نسبية ربع سنوية.',
    notesEn:
      'Revolving working-capital overdraft at 5% declining rate on drawn daily balance plus monthly peak-debit commission & quarterly stamp duty.',
  },
  {
    id: 'CBE_11_INDUSTRIAL',
    code: 'CBE-11-IND',
    facilityType: 'loan',
    programCategory: 'cbe_initiative',
    isSystemPreset: true,
    nameAr: 'مبادرة دعم القطاعات الصناعية والزراعية 11%',
    nameEn: 'CBE 11% Industrial & Agricultural Support',
    rateType: 'fixed',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 11,
    marginRate: 0,
    cadence: 'quarterly',
    defaultTenorMonths: 60,
    gracePeriodMonths: 6,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.5,
    annualAdminFeePct: 0,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0,
    highestDebitCommissionPct: 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 2,
    notesAr:
      'مبادرة تمويل الآلات والمعدات والتوسعات الصناعية بفائدة مدعومة 11% متناقصة.',
    notesEn:
      'Subsidized 11% declining financing for industrial machinery, lines, and production expansion.',
  },
  {
    id: 'CBE_15_PRODUCTIVE',
    code: 'CBE-15-PROD',
    facilityType: 'loan',
    programCategory: 'cbe_initiative',
    isSystemPreset: true,
    nameAr: 'مبادرة التمويل الإنتاجي والمستلزمات 15%',
    nameEn: 'CBE 15% Productive Sectors Financing',
    rateType: 'fixed',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 15,
    marginRate: 0,
    cadence: 'monthly',
    defaultTenorMonths: 36,
    gracePeriodMonths: 3,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.75,
    annualAdminFeePct: 0.25,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0,
    highestDebitCommissionPct: 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 2,
    notesAr:
      'تمويل مدعوم لرأس المال العامل ومستلزمات الإنتاج بسعر عائد 15% متناقص سنوياً.',
    notesEn:
      '15% subsidized declining financing for manufacturing inputs and working capital.',
  },
  {
    id: 'COMMERCIAL_CORRIDOR_LOAN',
    code: 'COMM-CORR-LOAN',
    facilityType: 'loan',
    programCategory: 'commercial',
    isSystemPreset: true,
    nameAr: 'قرض تجاري بسعر الكوريدور + هامش البنك (متناقص)',
    nameEn: 'Commercial Term Loan (Corridor + Margin)',
    rateType: 'corridor_plus_margin',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 21,
    marginRate: 3,
    cadence: 'monthly',
    defaultTenorMonths: 36,
    gracePeriodMonths: 0,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 1,
    annualAdminFeePct: 0.5,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0,
    highestDebitCommissionPct: 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 3,
    notesAr:
      'تمويل تجاري غير مدعوم يُسعر بسعر إقراض البنك المركزي (الكوريدور) + هامش البنك السنوي، قابل للتعديل بالكامل.',
    notesEn:
      'Standard commercial term loan priced at CBE Corridor Lending Rate + Bank Spread (declining balance).',
  },
  {
    id: 'COMMERCIAL_FLAT_LOAN',
    code: 'COMM-FLAT-LOAN',
    facilityType: 'loan',
    programCategory: 'commercial',
    isSystemPreset: true,
    nameAr: 'تمويل تجاري بفائدة ثابتة / مقطوعة (Flat Rate)',
    nameEn: 'Commercial Fixed / Flat Rate Loan',
    rateType: 'fixed',
    interestMethod: 'flat',
    amortizationMode: 'equal_installment',
    baseRate: 16,
    marginRate: 0,
    cadence: 'monthly',
    defaultTenorMonths: 36,
    gracePeriodMonths: 0,
    graceInterestMode: 'none',
    upfrontAdminFeePct: 1.25,
    annualAdminFeePct: 0,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0,
    highestDebitCommissionPct: 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: 3,
    notesAr:
      'تمويل سيارات / معدات بعائد ثابت مقطوع يحسب على كامل أصل التمويل طوال المدة.',
    notesEn:
      'Flat-rate commercial asset/vehicle loan calculating interest on full initial principal across the tenor.',
  },
  {
    id: 'COMMERCIAL_CORRIDOR_OD',
    code: 'COMM-CORR-OD',
    facilityType: 'overdraft',
    programCategory: 'commercial',
    isSystemPreset: true,
    nameAr: 'تسهيل جاري مدين تجاري (كوريدور + هامش)',
    nameEn: 'Commercial Overdraft Facility (Corridor + Margin)',
    rateType: 'corridor_plus_margin',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 21,
    marginRate: 2.5,
    cadence: 'monthly',
    defaultTenorMonths: 12,
    gracePeriodMonths: 0,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.75,
    annualAdminFeePct: 0.5,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: 0.05,
    highestDebitCommissionPct: 0.1,
    unusedCommitmentFeePct: 0.5,
    earlySettlementFeePct: 0,
    notesAr:
      'حساب جاري مدين تجاري بسعر الكوريدور + هامش، شامل عمولة أعلى رصيد مدين ورسوم التزام والدمغة النسبية.',
    notesEn:
      'Commercial revolving overdraft priced at CBE Corridor + margin with peak-debit commission & quarterly stamp duty.',
  },
];

export const FACILITY_PROGRAM_MAP = Object.fromEntries(
  DEFAULT_FACILITY_PROGRAMS.map((p) => [p.id, p])
);

export const CADENCE_MONTH_STEP = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
};

export function getEffectiveAnnualRatePct(program = {}) {
  const base = Number(program?.baseRate ?? program?.interestRate ?? 0);
  const margin = program?.rateType === 'corridor_plus_margin' ? Number(program?.marginRate || 0) : Number(program?.marginRate || 0);
  return roundMoney2((Number.isFinite(base) ? base : 0) + (Number.isFinite(margin) ? margin : 0));
}

export function addMonthsIsoDate(isoDate, monthsToAdd) {
  const clean = String(isoDate || '').slice(0, 10);
  const base = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(`${clean}T00:00:00Z`) : new Date();
  const origDay = base.getUTCDate();
  const target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + Number(monthsToAdd || 0), 1));
  const lastDayOfTargetMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(origDay, lastDayOfTargetMonth));
  return target.toISOString().slice(0, 10);
}

export function diffMonthsBetweenIsoDates(startIso, endIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endIso || ''))) {
    return 0;
  }
  const [sy, sm] = startIso.split('-').map(Number);
  const [ey, em] = endIso.split('-').map(Number);
  return Math.max(0, (ey - sy) * 12 + (em - sm));
}

export function mergeFacilityProgramCatalog(customPrograms = []) {
  const customMap = new Map();
  (Array.isArray(customPrograms) ? customPrograms : []).forEach((p) => {
    if (p?.id) customMap.set(String(p.id), { ...p, isSystemPreset: Boolean(p.isSystemPreset && FACILITY_PROGRAM_MAP[p.id]) });
  });
  const merged = DEFAULT_FACILITY_PROGRAMS.map((preset) =>
    customMap.has(preset.id) ? { ...preset, ...customMap.get(preset.id), isSystemPreset: true } : preset
  );
  customMap.forEach((p, id) => {
    if (!FACILITY_PROGRAM_MAP[id]) {
      merged.push({ ...p, isSystemPreset: false });
    }
  });
  return merged;
}

/**
 * Generates an exact principal + interest + admin fee amortization schedule for a Loan account.
 * Ensures sum(principalAmount) === loanPrincipal exactly.
 */
export function generateLoanAmortizationSchedule({
  loanPrincipal = 0,
  startDate = '',
  maturityDate = '',
  tenorMonths = 0,
  program = {},
  paidInstallmentNos = [],
} = {}) {
  const principal = roundMoney2(Math.max(0, Number(loanPrincipal || 0)));
  const cleanStart = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))
    ? String(startDate).slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const cadence = CADENCE_MONTH_STEP[program?.cadence] ? program.cadence : 'monthly';
  const stepMonths = CADENCE_MONTH_STEP[cadence];

  let resolvedTenorMonths = Number(tenorMonths || 0);
  if (resolvedTenorMonths <= 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(maturityDate || ''))) {
    resolvedTenorMonths = diffMonthsBetweenIsoDates(cleanStart, String(maturityDate).slice(0, 10));
  }
  if (resolvedTenorMonths <= 0) {
    resolvedTenorMonths = Number(program?.defaultTenorMonths || 36);
  }
  resolvedTenorMonths = Math.max(stepMonths, resolvedTenorMonths);

  const totalPeriods = Math.max(1, Math.round(resolvedTenorMonths / stepMonths));
  const graceMonths = Math.max(0, Number(program?.gracePeriodMonths || 0));
  const gracePeriods = Math.min(Math.max(0, totalPeriods - 1), Math.floor(graceMonths / stepMonths));
  const amortPeriods = Math.max(1, totalPeriods - gracePeriods);

  const effectiveAnnualRatePct = getEffectiveAnnualRatePct(program);
  const periodRate = (effectiveAnnualRatePct / 100) * (stepMonths / 12);
  const interestMethod = program?.interestMethod === 'flat' ? 'flat' : 'declining';
  const amortizationMode = program?.amortizationMode === 'equal_principal' ? 'equal_principal' : 'equal_installment';
  const graceMode = program?.graceInterestMode || 'interestOnly';

  const upfrontAdminFeePct = Math.max(0, Number(program?.upfrontAdminFeePct || 0));
  const annualAdminFeePct = Math.max(0, Number(program?.annualAdminFeePct || 0));
  const cgcInsuranceFeePct = Math.max(0, Number(program?.cgcInsuranceFeePct || 0));
  const fixedAdminFeeAmount = Math.max(0, Number(program?.fixedAdminFeeAmount || 0));
  const stampDutyQuarterlyPct = Math.max(0, Number(program?.stampDutyQuarterlyPct || 0));

  const upfrontFeeAmount = roundMoney2(
    principal * ((upfrontAdminFeePct + cgcInsuranceFeePct) / 100) + fixedAdminFeeAmount
  );

  const paidSet = new Set((paidInstallmentNos || []).map((n) => Number(n)));

  const rows = [];
  if (principal <= 0) {
    return {
      rows,
      summary: {
        totalPrincipal: 0,
        totalInterest: 0,
        totalFees: upfrontFeeAmount,
        totalPayable: upfrontFeeAmount,
        periodicInstallmentEstimate: 0,
        effectiveAnnualRatePct,
        installmentCount: 0,
        maturityDate: addMonthsIsoDate(cleanStart, resolvedTenorMonths),
        upfrontFeeAmount,
        cadence,
        tenorMonths: resolvedTenorMonths,
      },
    };
  }

  let balance = principal;
  let deferredGraceInterestPool = 0;

  // Compute flat rate interest per amortization period
  const totalFlatInterest =
    interestMethod === 'flat'
      ? roundMoney2(principal * (effectiveAnnualRatePct / 100) * (resolvedTenorMonths / 12))
      : 0;
  const flatInterestPerPeriod = roundMoney2(totalFlatInterest / totalPeriods);

  // Equal installment EMI on declining principal after grace period
  let fixedDecliningEmi = 0;
  if (interestMethod === 'declining' && amortizationMode === 'equal_installment') {
    const baseAfterGrace =
      graceMode === 'deferred'
        ? roundMoney2(balance + balance * periodRate * gracePeriods)
        : balance;
    if (periodRate > 0) {
      const pow = Math.pow(1 + periodRate, amortPeriods);
      fixedDecliningEmi = roundMoney2((baseAfterGrace * periodRate * pow) / (pow - 1));
    } else {
      fixedDecliningEmi = roundMoney2(baseAfterGrace / amortPeriods);
    }
  }

  const equalPrincipalStep = roundMoney2(principal / amortPeriods);

  for (let i = 1; i <= totalPeriods; i++) {
    const dueDate = addMonthsIsoDate(cleanStart, i * stepMonths);
    const openingPrincipal = roundMoney2(balance);
    const isGrace = i <= gracePeriods;
    const isLast = i === totalPeriods;

    let principalAmount = 0;
    let interestAmount = 0;

    if (isGrace) {
      if (graceMode === 'none') {
        interestAmount = 0;
      } else if (graceMode === 'deferred') {
        const accrued = roundMoney2(openingPrincipal * periodRate);
        deferredGraceInterestPool = roundMoney2(deferredGraceInterestPool + accrued);
        interestAmount = 0;
      } else {
        // interestOnly during grace period
        interestAmount =
          interestMethod === 'flat'
            ? flatInterestPerPeriod
            : roundMoney2(openingPrincipal * periodRate);
      }
      principalAmount = 0;
    } else {
      if (interestMethod === 'flat') {
        interestAmount = flatInterestPerPeriod;
        principalAmount = isLast ? roundMoney2(openingPrincipal) : roundMoney2(principal / amortPeriods);
      } else {
        const deferredSlice =
          deferredGraceInterestPool > 0
            ? isLast
              ? roundMoney2(deferredGraceInterestPool)
              : roundMoney2(deferredGraceInterestPool / amortPeriods)
            : 0;
        const baseInterest = roundMoney2(openingPrincipal * periodRate);
        interestAmount = roundMoney2(baseInterest + deferredSlice);
        if (deferredGraceInterestPool > 0) {
          deferredGraceInterestPool = Math.max(0, roundMoney2(deferredGraceInterestPool - deferredSlice));
        }
        if (isLast) {
          principalAmount = roundMoney2(openingPrincipal);
        } else if (amortizationMode === 'equal_principal') {
          principalAmount = Math.min(openingPrincipal, equalPrincipalStep);
        } else {
          principalAmount = Math.max(0, Math.min(openingPrincipal, roundMoney2(fixedDecliningEmi - baseInterest)));
        }
      }
    }

    const periodicAnnualFee =
      annualAdminFeePct > 0 ? roundMoney2(openingPrincipal * (annualAdminFeePct / 100) * (stepMonths / 12)) : 0;
    const periodicStampFee =
      stampDutyQuarterlyPct > 0
        ? roundMoney2(openingPrincipal * (stampDutyQuarterlyPct / 100) * (stepMonths / 3))
        : 0;
    const adminFeeAmount = roundMoney2(periodicAnnualFee + periodicStampFee);

    const closingPrincipal = Math.max(0, roundMoney2(openingPrincipal - principalAmount));
    const totalPayment = roundMoney2(principalAmount + interestAmount + adminFeeAmount);
    balance = closingPrincipal;

    rows.push({
      installmentNo: i,
      dueDate,
      isGracePeriod: isGrace,
      openingPrincipal,
      principalAmount,
      interestAmount,
      adminFeeAmount,
      totalPayment,
      closingPrincipal,
      status: paidSet.has(i) ? 'paid' : 'scheduled',
    });
  }

  const totalPrincipal = roundMoney2(rows.reduce((s, r) => s + r.principalAmount, 0));
  const totalInterest = roundMoney2(rows.reduce((s, r) => s + r.interestAmount, 0));
  const recurringFees = roundMoney2(rows.reduce((s, r) => s + r.adminFeeAmount, 0));
  const totalFees = roundMoney2(upfrontFeeAmount + recurringFees);
  const firstAmortRow = rows.find((r) => !r.isGracePeriod) || rows[0];

  return {
    rows,
    summary: {
      totalPrincipal,
      totalInterest,
      totalFees,
      totalPayable: roundMoney2(totalPrincipal + totalInterest + totalFees),
      periodicInstallmentEstimate: firstAmortRow ? firstAmortRow.totalPayment : 0,
      effectiveAnnualRatePct,
      installmentCount: rows.length,
      maturityDate: rows.length > 0 ? rows[rows.length - 1].dueDate : addMonthsIsoDate(cleanStart, resolvedTenorMonths),
      upfrontFeeAmount,
      cadence,
      tenorMonths: resolvedTenorMonths,
    },
  };
}

/**
 * Estimates Overdraft period interest, peak-debit commission, stamp duty & commitment fees.
 */
export function estimateOverdraftPeriodCharges(
  program = {},
  {
    drawnBalance = 0,
    days = 30,
    creditLimit = 0,
    peakDebitBalance = 0,
    isQuarterEnd = false,
  } = {}
) {
  const drawn = Math.max(0, Number(drawnBalance || 0));
  const peak = Math.max(drawn, Number(peakDebitBalance || 0));
  const limit = Math.max(drawn, Number(creditLimit || 0));
  const periodDays = Math.max(1, Math.min(366, Number(days || 30)));
  const effectiveAnnualRatePct = getEffectiveAnnualRatePct(program);

  const interestAmount = roundMoney2((drawn * (effectiveAnnualRatePct / 100) * periodDays) / 365);
  const peakDebitCommission = roundMoney2(
    peak * (Math.max(0, Number(program?.highestDebitCommissionPct || 0)) / 100)
  );
  const unusedHeadroom = Math.max(0, limit - drawn);
  const commitmentFee = roundMoney2(
    (unusedHeadroom * (Math.max(0, Number(program?.unusedCommitmentFeePct || 0)) / 100) * periodDays) / 365
  );
  const stampDuty = isQuarterEnd
    ? roundMoney2(drawn * (Math.max(0, Number(program?.stampDutyQuarterlyPct || 0)) / 100))
    : 0;
  const totalFees = roundMoney2(peakDebitCommission + commitmentFee + stampDuty);
  const totalCharges = roundMoney2(interestAmount + totalFees);

  return {
    effectiveAnnualRatePct,
    drawnBalance: drawn,
    days: periodDays,
    interestAmount,
    peakDebitCommission,
    commitmentFee,
    stampDuty,
    totalFees,
    totalCharges,
  };
}

/**
 * Egyptian Money-Market & Investment Fund Registry (SSOT metadata + portal links).
 */
export const KNOWN_EGYPTIAN_FUND_FEEDS = [
  {
    id: 'CIB_OSOUL',
    bankAccountIds: ['BANK-12'],
    bankGroup: 'CIB',
    fundNameAr: 'صندوق أصول النقدي (CIB Osoul)',
    fundNameEn: 'CIB Osoul Money Market Fund',
    searchQuery: 'CIB Osoul mutual fund Egypt EGP NAV unit price today',
    officialPortalUrl: 'https://www.cibeg.com/en/business/treasury-and-capital-markets/mutual-funds',
    mubasherUrl: 'https://www.mubasher.info/countries/eg/funds',
    cutOffTimeCairo: '12:00 PM Sun–Thu',
    typicalYieldAnnualPct: 21.5,
  },
  {
    id: 'QNB_THEMAR',
    bankAccountIds: ['BANK-02'],
    bankGroup: 'QNB',
    fundNameAr: 'صندوق ثمار النقدي (QNB Themar)',
    fundNameEn: 'QNB Al-Ahli Themar Money Market Fund',
    searchQuery: 'QNB Al Ahli Themar money market fund Egypt EGP unit price today',
    officialPortalUrl: 'https://www.qnb.com.eg/sites/qnb/qnbegypt/page/en/enmutualfunds.html',
    mubasherUrl: 'https://www.mubasher.info/countries/eg/funds',
    cutOffTimeCairo: '12:00 PM Sun–Thu',
    typicalYieldAnnualPct: 21.2,
  },
  {
    id: 'NBE_4',
    bankAccountIds: [],
    bankGroup: 'NBE',
    fundNameAr: 'صندوق البنك الأهلي الرابع النقدي',
    fundNameEn: 'NBE 4th Money Market Fund',
    searchQuery: 'National Bank of Egypt 4th money market fund unit price EGP today',
    officialPortalUrl: 'https://www.nbe.com.eg',
    mubasherUrl: 'https://www.mubasher.info/countries/eg/funds',
    cutOffTimeCairo: '12:00 PM Sun–Thu',
    typicalYieldAnnualPct: 21.0,
  },
];

export function matchEgyptianFundProfile(bankAccount = {}) {
  const id = String(bankAccount?.id || '').toUpperCase();
  const group = String(bankAccount?.bankGroup || '').toUpperCase();
  const label = `${bankAccount?.fundName || ''} ${bankAccount?.accountLabel || ''} ${bankAccount?.bankNameEn || ''}`.toLowerCase();

  for (const feed of KNOWN_EGYPTIAN_FUND_FEEDS) {
    if (feed.bankAccountIds.includes(id)) return feed;
  }
  if (label.includes('osoul') || label.includes('أصول')) return KNOWN_EGYPTIAN_FUND_FEEDS[0];
  if (label.includes('themar') || label.includes('ثمار')) return KNOWN_EGYPTIAN_FUND_FEEDS[1];
  for (const feed of KNOWN_EGYPTIAN_FUND_FEEDS) {
    if (group && feed.bankGroup === group) return feed;
  }
  return {
    id: `CUSTOM_${id || 'FUND'}`,
    bankAccountIds: [id],
    bankGroup: group || 'EG_BANK',
    fundNameAr: bankAccount?.fundName || bankAccount?.accountLabel || 'صندوق استثمار',
    fundNameEn: bankAccount?.fundName || bankAccount?.bankNameEn || 'Investment Fund',
    searchQuery: `${bankAccount?.fundName || bankAccount?.bankNameEn || ''} fund Egypt unit price EGP today`.trim(),
    officialPortalUrl: 'https://www.mubasher.info/countries/eg/funds',
    mubasherUrl: 'https://www.mubasher.info/countries/eg/funds',
    cutOffTimeCairo: '12:00 PM Sun–Thu',
    typicalYieldAnnualPct: Number(bankAccount?.expectedYieldRate || 20),
  };
}
