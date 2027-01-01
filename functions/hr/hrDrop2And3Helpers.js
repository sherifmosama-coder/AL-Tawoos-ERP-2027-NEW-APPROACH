/**
 * Al-Tawoos ERP — HR Drop 2 & Drop 3 Pure Shared Core Helpers
 * Zero React / Firebase SDK imports — safe for Vite client bundle, Cloud Functions, and Node tests.
 *
 * Covers:
 *  - HR Configuration (`system_config/hr_config`): work policies, Egyptian official holidays,
 *    period-based Law 148/2019 social insurance rates, and GL account links
 *  - Social Insurance contribution calculations & monthly summaries
 *  - Attendance & Overtime calculations (weekday / weekend / holiday multipliers, grace mins)
 *  - Leave types, working-day counting, and annual/casual/sick/unpaid balance calculators
 *  - KPI weighted attainment scorecards & rating tiers
 */

export const DEFAULT_OFFICIAL_HOLIDAYS_2027 = [
  { id: 'hol_2027_coptic_xmas', date: '2027-01-07', nameAr: 'عيد الميلاد المجيد', nameEn: 'Coptic Christmas', isPaid: true },
  { id: 'hol_2027_jan25', date: '2027-01-25', nameAr: 'عيد الشرطة وثورة 25 يناير', nameEn: 'Revolution / Police Day', isPaid: true },
  { id: 'hol_2027_eid_fitr_1', date: '2027-03-09', nameAr: 'عيد الفطر المبارك (1)', nameEn: 'Eid El-Fitr (Day 1)', isPaid: true },
  { id: 'hol_2027_eid_fitr_2', date: '2027-03-10', nameAr: 'عيد الفطر المبارك (2)', nameEn: 'Eid El-Fitr (Day 2)', isPaid: true },
  { id: 'hol_2027_eid_fitr_3', date: '2027-03-11', nameAr: 'عيد الفطر المبارك (3)', nameEn: 'Eid El-Fitr (Day 3)', isPaid: true },
  { id: 'hol_2027_sinai', date: '2027-04-25', nameAr: 'عيد تحرير سيناء', nameEn: 'Sinai Liberation Day', isPaid: true },
  { id: 'hol_2027_labor', date: '2027-05-01', nameAr: 'عيد العمال', nameEn: 'Labor Day', isPaid: true },
  { id: 'hol_2027_sham_nessim', date: '2027-05-03', nameAr: 'شم النسيم', nameEn: 'Sham El-Nessim', isPaid: true },
  { id: 'hol_2027_arafat', date: '2027-05-15', nameAr: 'وقفة عرفات', nameEn: 'Arafat Day', isPaid: true },
  { id: 'hol_2027_eid_adha_1', date: '2027-05-16', nameAr: 'عيد الأضحى المبارك (1)', nameEn: 'Eid El-Adha (Day 1)', isPaid: true },
  { id: 'hol_2027_eid_adha_2', date: '2027-05-17', nameAr: 'عيد الأضحى المبارك (2)', nameEn: 'Eid El-Adha (Day 2)', isPaid: true },
  { id: 'hol_2027_eid_adha_3', date: '2027-05-18', nameAr: 'عيد الأضحى المبارك (3)', nameEn: 'Eid El-Adha (Day 3)', isPaid: true },
  { id: 'hol_2027_hijri', date: '2027-06-06', nameAr: 'رأس السنة الهجرية', nameEn: 'Islamic New Year', isPaid: true },
  { id: 'hol_2027_june30', date: '2027-06-30', nameAr: 'ثورة 30 يونيو', nameEn: '30 June Revolution', isPaid: true },
  { id: 'hol_2027_july23', date: '2027-07-23', nameAr: 'ثورة 23 يوليو', nameEn: '23 July Revolution', isPaid: true },
  { id: 'hol_2027_mawlid', date: '2027-08-15', nameAr: 'المولد النبوي الشريف', nameEn: 'Prophet Birthday (Mawlid)', isPaid: true },
  { id: 'hol_2027_oct6', date: '2027-10-06', nameAr: 'عيد القوات المسلحة (6 أكتوبر)', nameEn: 'Armed Forces Day (6 Oct)', isPaid: true },
];

export const PAYROLL_DAILY_RATE_DIVISOR = 30;

export const DEFAULT_DAY_PARTITION_RULES = {
  basic: {
    late: { everyMinutes: 60, dayRate: 0.125 },
    overtime: { everyMinutes: 60, dayRate: 0.125 },
  },
  pro: {
    late: { everyMinutes: 60, dayRate: 0.125 },
    overtime: { everyMinutes: 60, dayRate: 0.125 },
  },
};

export const DEFAULT_OFFICIAL_HOLIDAYS_2026 = DEFAULT_OFFICIAL_HOLIDAYS_2027;

export const DEFAULT_SOCIAL_INSURANCE_RATES = [
  {
    id: 'law148_2025',
    labelAr: 'قانون 148 لسنة 2019 — شريحة 2025',
    labelEn: 'Law 148/2019 — 2025 Bracket',
    effectiveFrom: '2025-01-01',
    effectiveTo: '2025-12-31',
    minInsurableWage: 2300,
    maxInsurableWage: 14500,
    companyRatePct: 18.75,
    employeeRatePct: 11.0,
  },
  {
    id: 'law148_2026',
    labelAr: 'قانون 148 لسنة 2019 — شريحة 2026',
    labelEn: 'Law 148/2019 — 2026 Bracket',
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    minInsurableWage: 2700,
    maxInsurableWage: 16700,
    companyRatePct: 18.75,
    employeeRatePct: 11.0,
  },
];

export const DEFAULT_HR_GL_LINKS = {
  factoryWagesAccountCode: '3010201',
  salesWagesAccountCode: '3020101',
  adminWagesAccountCode: '3020201',
  accruedWagesAccountCode: '2020301',
  socialInsurancePayableAccountCode: '2020204',
  staffLoansAccountCode: '1020402',
  employeeCustodiesAccountCode: '1020401',
  medicalInsuranceExpenseAccountCode: '3020201',
};

export const HR_EVENT_COLOR_THEMES = {
  amber: { dot: 'bg-amber-500', text: 'text-amber-600', badge: 'bg-amber-50 text-amber-800 border-amber-200', ring: 'border-amber-500 bg-amber-50/70 text-amber-900', chipIcon: 'bg-amber-100 text-amber-700 border-amber-200' },
  indigo: { dot: 'bg-indigo-600', text: 'text-indigo-600', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200', ring: 'border-indigo-600 bg-indigo-50/70 text-indigo-900', chipIcon: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
  rose: { dot: 'bg-rose-600', text: 'text-rose-600', badge: 'bg-rose-50 text-rose-700 border-rose-200', ring: 'border-rose-600 bg-rose-50/70 text-rose-900', chipIcon: 'bg-rose-100 text-rose-700 border-rose-200' },
  sky: { dot: 'bg-sky-600', text: 'text-sky-600', badge: 'bg-sky-50 text-sky-700 border-sky-200', ring: 'border-sky-600 bg-sky-50/70 text-sky-900', chipIcon: 'bg-sky-100 text-sky-700 border-sky-200' },
  orange: { dot: 'bg-orange-500', text: 'text-orange-600', badge: 'bg-orange-50 text-orange-800 border-orange-200', ring: 'border-orange-500 bg-orange-50/70 text-orange-900', chipIcon: 'bg-orange-100 text-orange-700 border-orange-200' },
  violet: { dot: 'bg-violet-600', text: 'text-violet-600', badge: 'bg-violet-50 text-violet-700 border-violet-200', ring: 'border-violet-600 bg-violet-50/70 text-violet-900', chipIcon: 'bg-violet-100 text-violet-700 border-violet-200' },
  emerald: { dot: 'bg-emerald-600', text: 'text-emerald-600', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', ring: 'border-emerald-600 bg-emerald-50/70 text-emerald-900', chipIcon: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  teal: { dot: 'bg-teal-600', text: 'text-teal-600', badge: 'bg-teal-50 text-teal-700 border-teal-200', ring: 'border-teal-600 bg-teal-50/70 text-teal-900', chipIcon: 'bg-teal-100 text-teal-700 border-teal-200' },
  slate: { dot: 'bg-slate-600', text: 'text-slate-600', badge: 'bg-slate-100 text-slate-700 border-slate-200', ring: 'border-slate-600 bg-slate-100 text-slate-900', chipIcon: 'bg-slate-100 text-slate-700 border-slate-200' },
};

export const HR_EVENT_COLOR_KEYS = Object.keys(HR_EVENT_COLOR_THEMES);

export const HR_EVENT_ICON_KEYS = [
  'Clock',
  'Timer',
  'AlarmClock',
  'UserX',
  'UserMinus',
  'CalendarCheck2',
  'CalendarPlus',
  'CalendarClock',
  'PieChart',
  'Star',
  'Sparkles',
  'AlertTriangle',
  'Ban',
  'Hourglass',
  'Sun',
];

export const DEFAULT_EVENT_APPEARANCE = {
  late: { icon: 'AlarmClock', color: 'amber' },
  overtime: { icon: 'Timer', color: 'indigo' },
  absent: { icon: 'UserX', color: 'rose' },
  approved_leave: { icon: 'CalendarCheck2', color: 'sky' },
  half_day: { icon: 'PieChart', color: 'orange' },
  extra_day: { icon: 'CalendarPlus', color: 'violet' },
};

export function resolveEventAppearance(type, workPolicies = {}) {
  const def = DEFAULT_EVENT_APPEARANCE[type] || { icon: 'Clock', color: 'slate' };
  const raw = workPolicies?.eventAppearance?.[type];
  const color = HR_EVENT_COLOR_THEMES[raw?.color] ? raw.color : def.color;
  const icon = HR_EVENT_ICON_KEYS.includes(raw?.icon) ? raw.icon : def.icon;
  return { icon, color, theme: HR_EVENT_COLOR_THEMES[color] };
}

export const DEFAULT_SALARY_TAX_CONFIG = {
  enabled: false,
  personalExemptionAnnual: 20000,
  brackets: [
    { id: 'tax_b1', fromAnnual: 0, toAnnual: 40000, ratePct: 0 },
    { id: 'tax_b2', fromAnnual: 40000, toAnnual: 55000, ratePct: 10 },
    { id: 'tax_b3', fromAnnual: 55000, toAnnual: 70000, ratePct: 15 },
    { id: 'tax_b4', fromAnnual: 70000, toAnnual: 200000, ratePct: 20 },
    { id: 'tax_b5', fromAnnual: 200000, toAnnual: 400000, ratePct: 22.5 },
    { id: 'tax_b6', fromAnnual: 400000, toAnnual: 1200000, ratePct: 25 },
    { id: 'tax_b7', fromAnnual: 1200000, toAnnual: 0, ratePct: 27.5 },
  ],
};

export function computeSalaryTaxPreview({
  monthlyGross = 0,
  monthlyEmployeeSi = 0,
  salaryTaxConfig = DEFAULT_SALARY_TAX_CONFIG,
} = {}) {
  const cfg = salaryTaxConfig && typeof salaryTaxConfig === 'object' ? salaryTaxConfig : DEFAULT_SALARY_TAX_CONFIG;
  const annualGross = round2(Math.max(0, Number(monthlyGross || 0)) * 12);
  const annualEmployeeSi = round2(Math.max(0, Number(monthlyEmployeeSi || 0)) * 12);
  const personalExemption = Math.max(0, Number(cfg.personalExemptionAnnual ?? DEFAULT_SALARY_TAX_CONFIG.personalExemptionAnnual));
  const annualTaxableBase = round2(Math.max(0, annualGross - annualEmployeeSi - personalExemption));
  // Scaffold mode: always calculates as 0 until finalized & enabled
  return {
    enabled: Boolean(cfg.enabled),
    annualGross,
    annualEmployeeSi,
    personalExemption,
    annualTaxableBase,
    annualTax: 0,
    monthlyTax: 0,
  };
}

export const DEFAULT_HR_CONFIG = {
  workPolicies: {
    workStartTime: '09:00',
    workEndTime: '17:00',
    weeklyOffDays: [5], // 0=Sun..6=Sat (5=Friday)
    dayPartitionRules: DEFAULT_DAY_PARTITION_RULES,
    officialHolidays: DEFAULT_OFFICIAL_HOLIDAYS_2027,
    eventAppearance: DEFAULT_EVENT_APPEARANCE,
  },
  socialInsuranceRates: DEFAULT_SOCIAL_INSURANCE_RATES,
  salaryTax: DEFAULT_SALARY_TAX_CONFIG,
  glLinks: DEFAULT_HR_GL_LINKS,
};

export const HR_WEEKDAYS = [
  { day: 0, shortAr: 'أحد', shortEn: 'Sun', labelAr: 'الأحد', labelEn: 'Sunday' },
  { day: 1, shortAr: 'إثنين', shortEn: 'Mon', labelAr: 'الإثنين', labelEn: 'Monday' },
  { day: 2, shortAr: 'ثلاثاء', shortEn: 'Tue', labelAr: 'الثلاثاء', labelEn: 'Tuesday' },
  { day: 3, shortAr: 'أربعاء', shortEn: 'Wed', labelAr: 'الأربعاء', labelEn: 'Wednesday' },
  { day: 4, shortAr: 'خميس', shortEn: 'Thu', labelAr: 'الخميس', labelEn: 'Thursday' },
  { day: 5, shortAr: 'جمعة', shortEn: 'Fri', labelAr: 'الجمعة', labelEn: 'Friday' },
  { day: 6, shortAr: 'سبت', shortEn: 'Sat', labelAr: 'السبت', labelEn: 'Saturday' },
];

export const HR_ATTENDANCE_TYPES = [
  { value: 'late', labelAr: 'تأخير', labelEn: 'Late Arrival', requiresMinutes: true, badgeCls: 'bg-amber-50 text-amber-800 border-amber-200', activeBtnCls: 'bg-amber-500 text-white border-amber-600 shadow-xs' },
  { value: 'overtime', labelAr: 'وقت إضافي', labelEn: 'Overtime', requiresMinutes: true, badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200', activeBtnCls: 'bg-indigo-600 text-white border-indigo-700 shadow-xs' },
  { value: 'absent', labelAr: 'غياب', labelEn: 'Absence', requiresMinutes: false, badgeCls: 'bg-rose-50 text-rose-700 border-rose-200', activeBtnCls: 'bg-rose-600 text-white border-rose-700 shadow-xs' },
  { value: 'approved_leave', labelAr: 'إجازة معتمدة', labelEn: 'Approved Leave', requiresMinutes: false, badgeCls: 'bg-sky-50 text-sky-700 border-sky-200', activeBtnCls: 'bg-sky-600 text-white border-sky-700 shadow-xs' },
  { value: 'half_day', labelAr: 'نصف يوم', labelEn: 'Half Day', requiresMinutes: false, badgeCls: 'bg-orange-50 text-orange-800 border-orange-200', activeBtnCls: 'bg-orange-500 text-white border-orange-600 shadow-xs' },
  { value: 'extra_day', labelAr: 'يوم إضافي', labelEn: 'Extra Day', requiresMinutes: false, badgeCls: 'bg-violet-50 text-violet-700 border-violet-200', activeBtnCls: 'bg-violet-600 text-white border-violet-700 shadow-xs' },
];

export const HR_ATTENDANCE_TYPES_MAP = Object.fromEntries(
  HR_ATTENDANCE_TYPES.map((t) => [t.value, t])
);

export const HR_LEAVE_TYPES = [
  { value: 'annual', labelAr: 'سنوية', labelEn: 'Annual', isPaid: true, deductsBalance: true, badgeCls: 'bg-sky-50 text-sky-700 border-sky-200' },
  { value: 'casual', labelAr: 'عارضة', labelEn: 'Casual', isPaid: true, deductsBalance: true, badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { value: 'sick', labelAr: 'مرضية', labelEn: 'Sick', isPaid: true, deductsBalance: true, badgeCls: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'unpaid', labelAr: 'بدون أجر', labelEn: 'Unpaid', isPaid: false, deductsBalance: false, badgeCls: 'bg-rose-50 text-rose-700 border-rose-200' },
  { value: 'maternity_paternity', labelAr: 'وضع / أبوة', labelEn: 'Maternity / Paternity', isPaid: true, deductsBalance: false, badgeCls: 'bg-purple-50 text-purple-700 border-purple-200' },
  { value: 'bereavement', labelAr: 'وفاة', labelEn: 'Bereavement', isPaid: true, deductsBalance: false, badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
];

export const HR_LEAVE_TYPES_MAP = Object.fromEntries(
  HR_LEAVE_TYPES.map((t) => [t.value, t])
);

export const HR_KPI_RATING_TIERS = [
  { id: 'exceptional', minScore: 110, labelAr: 'استثنائي', labelEn: 'Exceptional', badgeCls: 'bg-emerald-100 text-emerald-800 border-emerald-200', barCls: 'bg-emerald-500' },
  { id: 'exceeds', minScore: 95, labelAr: 'يفوق التوقعات', labelEn: 'Exceeds', badgeCls: 'bg-sky-100 text-sky-800 border-sky-200', barCls: 'bg-sky-500' },
  { id: 'meets', minScore: 80, labelAr: 'يلبي التوقعات', labelEn: 'Meets', badgeCls: 'bg-amber-100 text-amber-800 border-amber-200', barCls: 'bg-amber-500' },
  { id: 'needs_improvement', minScore: 0, labelAr: 'يحتاج تطوير', labelEn: 'Needs Improvement', badgeCls: 'bg-rose-100 text-rose-800 border-rose-200', barCls: 'bg-rose-500' },
];

function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function round4(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 10000) / 10000;
}

function normalizeTimeHHMM(val, fallback) {
  const s = String(val || '').trim();
  return /^\d{2}:\d{2}$/.test(s) ? s : fallback;
}

export function resolveEmployeeCategory(employeeOrCategory) {
  if (typeof employeeOrCategory === 'string') {
    return employeeOrCategory === 'pro' ? 'pro' : 'basic';
  }
  const cat = employeeOrCategory?.hrProfile?.employeeCategory || employeeOrCategory?.employeeCategory;
  return cat === 'pro' ? 'pro' : 'basic';
}

export function resolveDayPartitionRule(category = 'basic', kind = 'late', workPolicies = {}) {
  const cat = category === 'pro' ? 'pro' : 'basic';
  const k = kind === 'overtime' ? 'overtime' : 'late';
  const def = DEFAULT_DAY_PARTITION_RULES[cat][k];
  const raw = workPolicies?.dayPartitionRules?.[cat]?.[k] || {};
  const everyMinutes = Math.max(1, Math.round(Number(raw.everyMinutes ?? def.everyMinutes) || def.everyMinutes));
  const dayRate = Math.max(0, round4(raw.dayRate ?? def.dayRate));
  return { everyMinutes, dayRate };
}

/**
 * Continuous pro-rata conversion: (minutes / everyMinutes) × dayRate
 */
export function computeMinutesDayEquivalent(minutes = 0, rule = { everyMinutes: 60, dayRate: 0.125 }) {
  const m = Math.max(0, Number(minutes) || 0);
  const every = Math.max(1, Number(rule?.everyMinutes) || 60);
  const rate = Math.max(0, Number(rule?.dayRate) || 0);
  if (m === 0 || rate === 0) return 0;
  return round4((m / every) * rate);
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function toIsoDateStr(val) {
  return String(val || '').trim().slice(0, 10);
}

/**
 * Returns YYYY-MM-DD bounds for a YYYY-MM monthKey.
 */
export function getMonthBounds(monthKey = '') {
  const clean = String(monthKey || '').trim().slice(0, 7);
  const match = clean.match(/^(\d{4})-(\d{2})$/);
  if (!match) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return getMonthBounds(`${y}-${m}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    monthStart: `${year}-${String(month).padStart(2, '0')}-01`,
    monthEnd: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    lastDay,
  };
}

/**
 * Normalizes `system_config/hr_config` safely with Egyptian defaults.
 */
export function normalizeHrConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const wp = src.workPolicies && typeof src.workPolicies === 'object' ? src.workPolicies : {};
  const dWp = DEFAULT_HR_CONFIG.workPolicies;

  const weeklyOffDays = Array.isArray(wp.weeklyOffDays)
    ? Array.from(
        new Set(
          wp.weeklyOffDays
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b)
    : [...dWp.weeklyOffDays];

  const officialHolidays = Array.isArray(wp.officialHolidays)
    ? wp.officialHolidays
        .filter((h) => h && typeof h === 'object' && toIsoDateStr(h.date))
        .map((h, idx) => ({
          id: String(h.id || `hol_${toIsoDateStr(h.date)}_${idx}`).trim(),
          date: toIsoDateStr(h.date),
          nameAr: String(h.nameAr || h.nameEn || 'عطلة رسمية').trim(),
          nameEn: String(h.nameEn || h.nameAr || 'Official Holiday').trim(),
          isPaid: h.isPaid !== false,
        }))
        .sort((a, b) => a.date.localeCompare(b.date))
    : DEFAULT_OFFICIAL_HOLIDAYS_2027.map((h) => ({ ...h }));

  const rawDpr = wp.dayPartitionRules && typeof wp.dayPartitionRules === 'object' ? wp.dayPartitionRules : {};
  const dayPartitionRules = {
    basic: {
      late: {
        everyMinutes: Math.max(1, Math.round(clampNum(rawDpr?.basic?.late?.everyMinutes, 1, 1440, DEFAULT_DAY_PARTITION_RULES.basic.late.everyMinutes))),
        dayRate: round4(clampNum(rawDpr?.basic?.late?.dayRate, 0, 5, DEFAULT_DAY_PARTITION_RULES.basic.late.dayRate)),
      },
      overtime: {
        everyMinutes: Math.max(1, Math.round(clampNum(rawDpr?.basic?.overtime?.everyMinutes, 1, 1440, DEFAULT_DAY_PARTITION_RULES.basic.overtime.everyMinutes))),
        dayRate: round4(clampNum(rawDpr?.basic?.overtime?.dayRate, 0, 5, DEFAULT_DAY_PARTITION_RULES.basic.overtime.dayRate)),
      },
    },
    pro: {
      late: {
        everyMinutes: Math.max(1, Math.round(clampNum(rawDpr?.pro?.late?.everyMinutes, 1, 1440, DEFAULT_DAY_PARTITION_RULES.pro.late.everyMinutes))),
        dayRate: round4(clampNum(rawDpr?.pro?.late?.dayRate, 0, 5, DEFAULT_DAY_PARTITION_RULES.pro.late.dayRate)),
      },
      overtime: {
        everyMinutes: Math.max(1, Math.round(clampNum(rawDpr?.pro?.overtime?.everyMinutes, 1, 1440, DEFAULT_DAY_PARTITION_RULES.pro.overtime.everyMinutes))),
        dayRate: round4(clampNum(rawDpr?.pro?.overtime?.dayRate, 0, 5, DEFAULT_DAY_PARTITION_RULES.pro.overtime.dayRate)),
      },
    },
  };

  const rawRates = Array.isArray(src.socialInsuranceRates) && src.socialInsuranceRates.length > 0
    ? src.socialInsuranceRates
    : DEFAULT_SOCIAL_INSURANCE_RATES;

  const socialInsuranceRates = rawRates
    .filter((r) => r && typeof r === 'object' && toIsoDateStr(r.effectiveFrom))
    .map((r, idx) => {
      const minW = Math.max(0, round2(r.minInsurableWage ?? 0));
      const maxW = Math.max(minW, round2(r.maxInsurableWage ?? minW));
      return {
        id: String(r.id || `si_period_${idx + 1}`).trim(),
        labelAr: String(r.labelAr || r.labelEn || `فترة ${toIsoDateStr(r.effectiveFrom)}`).trim(),
        labelEn: String(r.labelEn || r.labelAr || `Period ${toIsoDateStr(r.effectiveFrom)}`).trim(),
        effectiveFrom: toIsoDateStr(r.effectiveFrom),
        effectiveTo: toIsoDateStr(r.effectiveTo),
        minInsurableWage: minW,
        maxInsurableWage: maxW,
        companyRatePct: clampNum(r.companyRatePct, 0, 100, 18.75),
        employeeRatePct: clampNum(r.employeeRatePct, 0, 100, 11.0),
      };
    })
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

  const rawGl = src.glLinks && typeof src.glLinks === 'object' ? src.glLinks : {};
  const glLinks = {};
  for (const [k, defVal] of Object.entries(DEFAULT_HR_GL_LINKS)) {
    glLinks[k] = String(rawGl[k] || defVal).trim();
  }

  const rawAppearance = wp.eventAppearance && typeof wp.eventAppearance === 'object' ? wp.eventAppearance : {};
  const eventAppearance = {};
  for (const t of HR_ATTENDANCE_TYPES) {
    const def = DEFAULT_EVENT_APPEARANCE[t.value];
    const entry = rawAppearance[t.value] || {};
    eventAppearance[t.value] = {
      icon: HR_EVENT_ICON_KEYS.includes(entry.icon) ? entry.icon : def.icon,
      color: HR_EVENT_COLOR_THEMES[entry.color] ? entry.color : def.color,
    };
  }

  const rawTax = src.salaryTax && typeof src.salaryTax === 'object' ? src.salaryTax : {};
  const rawBrackets = Array.isArray(rawTax.brackets) && rawTax.brackets.length > 0
    ? rawTax.brackets
    : DEFAULT_SALARY_TAX_CONFIG.brackets;
  const salaryTax = {
    enabled: Boolean(rawTax.enabled),
    personalExemptionAnnual: Math.max(0, round2(rawTax.personalExemptionAnnual ?? DEFAULT_SALARY_TAX_CONFIG.personalExemptionAnnual)),
    brackets: rawBrackets.map((b, idx) => ({
      id: String(b?.id || `tax_b${idx + 1}`),
      fromAnnual: Math.max(0, round2(b?.fromAnnual ?? 0)),
      toAnnual: Math.max(0, round2(b?.toAnnual ?? 0)),
      ratePct: clampNum(b?.ratePct, 0, 100, 0),
    })),
  };

  return {
    workPolicies: {
      workStartTime: normalizeTimeHHMM(wp.workStartTime, dWp.workStartTime),
      workEndTime: normalizeTimeHHMM(wp.workEndTime, dWp.workEndTime),
      weeklyOffDays,
      dayPartitionRules,
      officialHolidays,
      eventAppearance,
    },
    socialInsuranceRates:
      socialInsuranceRates.length > 0
        ? socialInsuranceRates
        : DEFAULT_SOCIAL_INSURANCE_RATES.map((r) => ({ ...r })),
    salaryTax,
    glLinks,
  };
}

// =========================================================================
// SOCIAL INSURANCE CALCULATORS
// =========================================================================

/**
 * Returns true if `isoDate` (YYYY-MM-DD) is the 1st day of its month.
 */
function isFirstDayOfMonth(isoDate) {
  const s = toIsoDateStr(isoDate);
  return /^\d{4}-\d{2}-01$/.test(s);
}

/**
 * Returns true if `isoDate` (YYYY-MM-DD) is the last day of its month.
 */
function isLastDayOfMonth(isoDate) {
  const s = toIsoDateStr(isoDate);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const { monthEnd } = getMonthBounds(`${m[1]}-${m[2]}`);
  return s === monthEnd;
}

function addDaysUtc(isoDate, deltaDays) {
  const ms = Date.parse(`${toIsoDateStr(isoDate)}T00:00:00Z`);
  if (Number.isNaN(ms)) return '';
  return new Date(ms + deltaDays * 86400_000).toISOString().slice(0, 10);
}

/**
 * Strictly validates statutory Social Insurance law periods:
 * - Every `effectiveFrom` must be the 1st of a month (`YYYY-MM-01`).
 * - Every closed `effectiveTo` must be the last day of a month (`YYYY-MM-<lastDay>`).
 * - Only the final period may have an empty/open `effectiveTo`.
 * - Consecutive periods must have zero overlaps and zero gaps.
 */
export function validateSocialInsuranceLawPeriods(rates = []) {
  const errors = [];
  if (!Array.isArray(rates) || rates.length === 0) {
    return { valid: false, errors: ['At least one social insurance law period is required.'] };
  }

  const sorted = rates
    .slice()
    .sort((a, b) => toIsoDateStr(a?.effectiveFrom).localeCompare(toIsoDateStr(b?.effectiveFrom)));

  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i] || {};
    const label = String(p.labelEn || p.labelAr || p.id || `Period ${i + 1}`);
    const from = toIsoDateStr(p.effectiveFrom);
    const to = toIsoDateStr(p.effectiveTo);

    if (!from || !isFirstDayOfMonth(from)) {
      errors.push(`${label}: Start date (${from || 'empty'}) must be the 1st day of a month (YYYY-MM-01).`);
    }
    if (to) {
      if (!isLastDayOfMonth(to)) {
        errors.push(`${label}: End date (${to}) must be the last day of a month.`);
      }
      if (from && to < from) {
        errors.push(`${label}: End date (${to}) cannot be earlier than start date (${from}).`);
      }
    } else if (i < sorted.length - 1) {
      errors.push(`${label}: Only the latest law period may leave the end date open.`);
    }

    if (i > 0) {
      const prev = sorted[i - 1] || {};
      const prevTo = toIsoDateStr(prev.effectiveTo);
      if (prevTo && from) {
        const expectedNextFrom = addDaysUtc(prevTo, 1);
        if (from < expectedNextFrom) {
          errors.push(`${label}: Overlaps with previous period ending ${prevTo}.`);
        } else if (from > expectedNextFrom) {
          errors.push(`${label}: Gap detected between ${prevTo} and ${from} (expected ${expectedNextFrom}).`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Resolves the applicable statutory law period and reports whether it fell back
 * to the latest configured period because `isoDate` fell outside all brackets.
 */
export function resolveInsuranceLawPeriodForDate(rates = [], isoDate = '') {
  const list = (Array.isArray(rates) && rates.length > 0 ? rates : DEFAULT_SOCIAL_INSURANCE_RATES)
    .slice()
    .sort((a, b) => String(a.effectiveFrom || '').localeCompare(String(b.effectiveFrom || '')));
  const target = toIsoDateStr(isoDate) || new Date().toISOString().slice(0, 10);

  const exact = list.find((p) => {
    const from = toIsoDateStr(p.effectiveFrom);
    const to = toIsoDateStr(p.effectiveTo);
    return (!from || from <= target) && (!to || target <= to);
  });
  if (exact) return { period: exact, usedFallbackLawPeriod: false };

  return { period: list[list.length - 1], usedFallbackLawPeriod: true };
}

/**
 * Finds the applicable statutory law period for a target ISO date.
 * Falls back to the latest period sorted by effectiveFrom if no exact bracket matches.
 */
export function findInsuranceLawPeriodForDate(rates = [], isoDate = '') {
  return resolveInsuranceLawPeriodForDate(rates, isoDate).period;
}

/**
 * Computes monthly Egyptian social insurance shares for a single insurance record.
 */
export function computeSocialInsuranceContribution(record = {}, hrConfig = {}, targetMonthKey = '') {
  const cfg = normalizeHrConfig(hrConfig);
  const { monthStart, monthEnd } = getMonthBounds(targetMonthKey);
  const startDate = toIsoDateStr(record?.startDate);
  const endDate = toIsoDateStr(record?.endDate);
  const status = String(record?.status || 'active').toLowerCase();

  const activeInMonth =
    status !== 'cancelled' &&
    (!startDate || startDate <= monthEnd) &&
    (!endDate || endDate >= monthStart);

  const { period, usedFallbackLawPeriod } = resolveInsuranceLawPeriodForDate(cfg.socialInsuranceRates, monthEnd);
  const rawWage = Math.max(0, round2(record?.insurableWage ?? 0));
  const minW = Math.max(0, round2(period?.minInsurableWage ?? 0));
  const maxW = Math.max(minW, round2(period?.maxInsurableWage ?? rawWage));

  const clampedWage = activeInMonth
    ? round2(Math.min(maxW, Math.max(minW, rawWage)))
    : 0;
  const isClamped = activeInMonth && Math.abs(clampedWage - rawWage) > 0.005;
  const clampedReason = !isClamped
    ? null
    : rawWage < minW
      ? 'below_min'
      : 'above_max';

  const companyRatePct = Number(period?.companyRatePct ?? 18.75);
  const employeeRatePct = Number(period?.employeeRatePct ?? 11.0);
  const companyShare = activeInMonth ? round2((clampedWage * companyRatePct) / 100) : 0;
  const employeeShare = activeInMonth ? round2((clampedWage * employeeRatePct) / 100) : 0;
  const totalDue = round2(companyShare + employeeShare);

  return {
    activeInMonth,
    rawWage,
    clampedWage,
    isClamped,
    clampedReason,
    minInsurableWage: minW,
    maxInsurableWage: maxW,
    companyRatePct,
    employeeRatePct,
    companyShare,
    employeeShare,
    totalDue,
    usedFallbackLawPeriod,
    lawPeriodId: String(period?.id || ''),
    lawPeriodLabelAr: String(period?.labelAr || ''),
    lawPeriodLabelEn: String(period?.labelEn || ''),
  };
}

/**
 * Aggregates monthly social insurance liability due to the Authority (2020204).
 */
export function summarizeMonthlySocialInsurance(records = [], hrConfig = {}, targetMonthKey = '') {
  let activeCount = 0;
  let totalInsurableWage = 0;
  let totalCompanyShare = 0;
  let totalEmployeeShare = 0;

  for (const rec of Array.isArray(records) ? records : []) {
    const calc = computeSocialInsuranceContribution(rec, hrConfig, targetMonthKey);
    if (!calc.activeInMonth) continue;
    activeCount += 1;
    totalInsurableWage += calc.clampedWage;
    totalCompanyShare += calc.companyShare;
    totalEmployeeShare += calc.employeeShare;
  }

  return {
    activeCount,
    totalInsurableWage: round2(totalInsurableWage),
    totalCompanyShare: round2(totalCompanyShare),
    totalEmployeeShare: round2(totalEmployeeShare),
    totalPayableAuthority: round2(totalCompanyShare + totalEmployeeShare),
  };
}

// =========================================================================
// ATTENDANCE & OVERTIME CALCULATORS
// =========================================================================

function getUtcDayOfWeek(isoDate) {
  const ms = Date.parse(`${toIsoDateStr(isoDate)}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).getUTCDay();
}

function buildHolidaySet(workPolicies = {}) {
  const set = new Set();
  for (const h of Array.isArray(workPolicies?.officialHolidays) ? workPolicies.officialHolidays : []) {
    const d = toIsoDateStr(h?.date);
    if (d) set.add(d);
  }
  return set;
}

/**
 * Checks whether an ISO date falls on a configured official holiday or weekly off day.
 */
export function isDateRestOrHoliday(dateStr = '', workPolicies = {}) {
  const wp = {
    ...DEFAULT_HR_CONFIG.workPolicies,
    ...(workPolicies && typeof workPolicies === 'object' ? workPolicies : {}),
  };
  const d = toIsoDateStr(dateStr);
  if (!d) return { isHoliday: false, isWeekend: false, isExtraDayAllowed: false };
  const holidaySet = buildHolidaySet(wp);
  const offDays = Array.isArray(wp.weeklyOffDays) ? wp.weeklyOffDays : [5];
  const dow = getUtcDayOfWeek(d);
  const isHoliday = holidaySet.has(d);
  const isWeekend = dow !== null && offDays.includes(dow);
  return { isHoliday, isWeekend, isExtraDayAllowed: isHoliday || isWeekend };
}

/**
 * Computes net late minutes (all-or-nothing grace rule), unified OT minutes,
 * effective extra days, and unpaid absence days for a single attendance entry.
 */
export function checkAttendanceConflict(nextType = '', existingTypes = []) {
  const type = String(nextType || '').toLowerCase();
  const others = Array.from(
    new Set(
      (Array.isArray(existingTypes) ? existingTypes : [])
        .map((t) => String(t || '').toLowerCase())
        .filter((t) => Boolean(t) && t !== type)
    )
  );
  if (!type || others.length === 0) return { conflict: false, withType: '', reasonAr: '', reasonEn: '' };

  const has = (t) => others.includes(t);
  const pairConflict = (withType, reasonAr, reasonEn) => ({
    conflict: true,
    withType,
    reasonAr,
    reasonEn,
  });

  if (type === 'absent') {
    const first = others[0];
    return pairConflict(
      first,
      `لا يمكن تسجيل "غياب" مع وجود حدث "${HR_ATTENDANCE_TYPES_MAP[first]?.labelAr || first}" في نفس اليوم.`,
      `Cannot log "Absence" on the same day as "${HR_ATTENDANCE_TYPES_MAP[first]?.labelEn || first}".`
    );
  }
  if (has('absent')) {
    return pairConflict(
      'absent',
      'لا يمكن تسجيل هذا الحدث في نفس يوم "غياب".',
      'Cannot log this event on the same day as "Absence".'
    );
  }

  if (type === 'approved_leave') {
    const first = others[0];
    return pairConflict(
      first,
      `لا يمكن تسجيل "إجازة معتمدة" مع وجود حدث "${HR_ATTENDANCE_TYPES_MAP[first]?.labelAr || first}" في نفس اليوم.`,
      `Cannot log "Approved Leave" on the same day as "${HR_ATTENDANCE_TYPES_MAP[first]?.labelEn || first}".`
    );
  }
  if (has('approved_leave')) {
    return pairConflict(
      'approved_leave',
      'لا يمكن تسجيل هذا الحدث في نفس يوم "إجازة معتمدة".',
      'Cannot log this event on the same day as "Approved Leave".'
    );
  }

  if (type === 'extra_day' && has('half_day')) {
    return pairConflict(
      'half_day',
      'لا يمكن الجمع بين "يوم إضافي" و"نصف يوم" في نفس اليوم.',
      'Cannot combine "Extra Day" and "Half Day" on the same date.'
    );
  }
  if (type === 'half_day' && has('extra_day')) {
    return pairConflict(
      'extra_day',
      'لا يمكن الجمع بين "نصف يوم" و"يوم إضافي" في نفس اليوم.',
      'Cannot combine "Half Day" and "Extra Day" on the same date.'
    );
  }

  return { conflict: false, withType: '', reasonAr: '', reasonEn: '' };
}

export function computeAttendanceEntryMetrics(entry = {}, workPolicies = {}, employeeCategory = 'basic') {
  const wp = {
    ...DEFAULT_HR_CONFIG.workPolicies,
    ...(workPolicies && typeof workPolicies === 'object' ? workPolicies : {}),
  };
  const category = resolveEmployeeCategory(employeeCategory || entry?.employeeCategory);
  const dateStr = toIsoDateStr(entry?.date);
  const entryType = String(entry?.type || '').toLowerCase();
  const { isHoliday: dateIsHoliday, isWeekend } = isDateRestOrHoliday(dateStr, wp);
  const isHoliday = dateIsHoliday;

  // No late grace: every late minute converts continuously via category day-partition rule
  const rawLateMinutes = Math.max(0, Math.round(Number(entry?.lateMinutes || 0)));
  const lateMinutesNet = rawLateMinutes;
  const lateRule = resolveDayPartitionRule(category, 'late', wp);
  const lateDayEquivalent = computeMinutesDayEquivalent(rawLateMinutes, lateRule);

  // Unified OT unit: minutes (falls back to overtimeHours * 60 for legacy records)
  const rawOtMinutes =
    entry?.overtimeMinutes !== undefined && entry?.overtimeMinutes !== null && entry?.overtimeMinutes !== ''
      ? Math.max(0, Math.round(Number(entry.overtimeMinutes)))
      : Math.max(0, Math.round(Number(entry?.overtimeHours || 0) * 60));
  const otRule = resolveDayPartitionRule(category, 'overtime', wp);
  const overtimeDayEquivalent = computeMinutesDayEquivalent(rawOtMinutes, otRule);
  const overtimeHours = round2(rawOtMinutes / 60);

  let unpaidAbsenceDays = 0;
  if (entryType === 'absent') unpaidAbsenceDays = 1;
  else if (entryType === 'half_day') unpaidAbsenceDays = 0.5;

  // Extra Day is always x1 full day
  const isExtraDay = entryType === 'extra_day';
  const extraDayMultiplier = isExtraDay ? 1 : 0;
  const effectiveExtraDays = isExtraDay ? 1 : 0;

  return {
    category,
    isHoliday,
    isWeekend,
    rawLateMinutes,
    lateMinutesNet,
    lateRule,
    lateDayEquivalent,
    overtimeMinutes: rawOtMinutes,
    overtimeHours,
    otRule,
    overtimeDayEquivalent,
    overtimeMultiplier: 1,
    effectiveOvertimeMinutes: rawOtMinutes,
    effectiveOvertimeHours: overtimeHours,
    unpaidAbsenceDays,
    extraDayMultiplier,
    effectiveExtraDays,
  };
}

/**
 * Summarizes monthly attendance logs per employee and overall.
 */
export function summarizeEmployeeMonthlyAttendance(logs = [], workPolicies = {}, monthKey = '', categoryByEmpId = {}) {
  const { monthStart, monthEnd } = getMonthBounds(monthKey);
  const byEmployee = {};
  const totals = {
    logsCount: 0,
    unpaidAbsenceDays: 0,
    lateMinutesNet: 0,
    lateDayEquivalent: 0,
    overtimeMinutes: 0,
    effectiveOvertimeMinutes: 0,
    overtimeDayEquivalent: 0,
    overtimeHours: 0,
    effectiveOvertimeHours: 0,
    effectiveExtraDays: 0,
  };

  for (const log of Array.isArray(logs) ? logs : []) {
    if (!log || !log.employeeId) continue;
    const d = toIsoDateStr(log.date);
    if (monthKey && (!d || d < monthStart || d > monthEnd)) continue;

    const empId = String(log.employeeId);
    const cat = categoryByEmpId?.[empId] || log.employeeCategory || 'basic';
    const metrics = computeAttendanceEntryMetrics(log, workPolicies, cat);
    if (!byEmployee[empId]) {
      byEmployee[empId] = {
        employeeId: empId,
        logsCount: 0,
        unpaidAbsenceDays: 0,
        lateMinutesNet: 0,
        lateDayEquivalent: 0,
        overtimeMinutes: 0,
        effectiveOvertimeMinutes: 0,
        overtimeDayEquivalent: 0,
        overtimeHours: 0,
        effectiveOvertimeHours: 0,
        effectiveExtraDays: 0,
      };
    }
    const bucket = byEmployee[empId];
    bucket.logsCount += 1;
    bucket.unpaidAbsenceDays = round2(bucket.unpaidAbsenceDays + metrics.unpaidAbsenceDays);
    bucket.lateMinutesNet += metrics.lateMinutesNet;
    bucket.lateDayEquivalent = round4(bucket.lateDayEquivalent + metrics.lateDayEquivalent);
    bucket.overtimeMinutes += metrics.overtimeMinutes;
    bucket.effectiveOvertimeMinutes = round2(bucket.effectiveOvertimeMinutes + metrics.effectiveOvertimeMinutes);
    bucket.overtimeDayEquivalent = round4(bucket.overtimeDayEquivalent + metrics.overtimeDayEquivalent);
    bucket.overtimeHours = round2(bucket.overtimeHours + metrics.overtimeHours);
    bucket.effectiveOvertimeHours = round2(bucket.effectiveOvertimeHours + metrics.effectiveOvertimeHours);
    bucket.effectiveExtraDays = round2(bucket.effectiveExtraDays + metrics.effectiveExtraDays);

    totals.logsCount += 1;
    totals.unpaidAbsenceDays = round2(totals.unpaidAbsenceDays + metrics.unpaidAbsenceDays);
    totals.lateMinutesNet += metrics.lateMinutesNet;
    totals.lateDayEquivalent = round4(totals.lateDayEquivalent + metrics.lateDayEquivalent);
    totals.overtimeMinutes += metrics.overtimeMinutes;
    totals.effectiveOvertimeMinutes = round2(totals.effectiveOvertimeMinutes + metrics.effectiveOvertimeMinutes);
    totals.overtimeDayEquivalent = round4(totals.overtimeDayEquivalent + metrics.overtimeDayEquivalent);
    totals.overtimeHours = round2(totals.overtimeHours + metrics.overtimeHours);
    totals.effectiveOvertimeHours = round2(totals.effectiveOvertimeHours + metrics.effectiveOvertimeHours);
    totals.effectiveExtraDays = round2(totals.effectiveExtraDays + metrics.effectiveExtraDays);
  }

  return { byEmployee, totals };
}

// =========================================================================
// LEAVES & BALANCES CALCULATORS
// =========================================================================

/**
 * Counts inclusive working days between `startDate` and `endDate` (YYYY-MM-DD),
 * excluding configured weekly off days and official holidays.
 */
export function countWorkingDaysBetween(startDate = '', endDate = '', workPolicies = {}) {
  const s = toIsoDateStr(startDate);
  const e = toIsoDateStr(endDate);
  if (!s || !e || e < s) return 0;

  const startMs = Date.parse(`${s}T00:00:00Z`);
  const endMs = Date.parse(`${e}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 0;

  const wp = {
    ...DEFAULT_HR_CONFIG.workPolicies,
    ...(workPolicies && typeof workPolicies === 'object' ? workPolicies : {}),
  };
  const offDays = new Set(Array.isArray(wp.weeklyOffDays) ? wp.weeklyOffDays : [5]);
  const holidaySet = buildHolidaySet(wp);

  let count = 0;
  let cursor = startMs;
  let guard = 0;
  while (cursor <= endMs && guard < 400) {
    const dt = new Date(cursor);
    const iso = dt.toISOString().slice(0, 10);
    const dow = dt.getUTCDay();
    if (!offDays.has(dow) && !holidaySet.has(iso)) {
      count += 1;
    }
    cursor += 86400_000;
    guard += 1;
  }
  return count;
}

/**
 * Auto-detects the number of working days in a target YYYY-MM month
 * based on weekly off days and official holidays (used for calendar/display).
 */
export function countMonthlyWorkingDays(monthKey = '', workPolicies = {}) {
  const { monthStart, monthEnd } = getMonthBounds(monthKey);
  return countWorkingDaysBetween(monthStart, monthEnd, workPolicies);
}

/**
 * Normalizes per-employee leave validity periods (`hrProfile.leaveEntitlementPeriods`).
 * Falls back seamlessly to a calendar-year period synthesized from legacy flat
 * `hrProfile.leaveEntitlements` when no explicit periods exist yet.
 * Returned array is sorted newest-first by `startDate` descending.
 */
export function normalizeLeaveEntitlementPeriods(employee = null, fallbackYear = new Date().getFullYear()) {
  const yr = String(fallbackYear || new Date().getFullYear()).slice(0, 4);
  const rawPeriods = Array.isArray(employee?.hrProfile?.leaveEntitlementPeriods)
    ? employee.hrProfile.leaveEntitlementPeriods
    : Array.isArray(employee?.leaveEntitlementPeriods)
      ? employee.leaveEntitlementPeriods
      : [];

  if (rawPeriods.length > 0) {
    const normalized = rawPeriods
      .map((p, idx) => {
        if (!p || typeof p !== 'object') return null;
        const startDate = toIsoDateStr(p.startDate);
        const endDate = toIsoDateStr(p.endDate);
        if (!startDate || !endDate) return null;
        return {
          id: String(p.id || `LP_${idx}`),
          startDate,
          endDate,
          annual: Math.max(0, round2(Number(p.annual ?? 0) || 0)),
          casual: Math.max(0, round2(Number(p.casual ?? 0) || 0)),
          sick: Math.max(0, round2(Number(p.sick ?? 0) || 0)),
          encashedAnnualDays: Math.max(0, round2(Number(p.encashedAnnualDays ?? 0) || 0)),
          pendingEncashDays: Math.max(0, round2(Number(p.pendingEncashDays ?? 0) || 0)),
          note: String(p.note || ''),
          updatedAt: String(p.updatedAt || ''),
          updatedByName: String(p.updatedByName || ''),
          isLegacyFallback: false,
        };
      })
      .filter(Boolean);

    if (normalized.length > 0) {
      normalized.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
      return normalized;
    }
  }

  const legacy =
    employee?.hrProfile?.leaveEntitlements ||
    employee?.leaveEntitlements ||
    null;

  if (legacy && typeof legacy === 'object') {
    const annual = Math.max(0, round2(Number(legacy.annual ?? 0) || 0));
    const casual = Math.max(0, round2(Number(legacy.casual ?? 0) || 0));
    const sick = Math.max(0, round2(Number(legacy.sick ?? 0) || 0));
    if (annual > 0 || casual > 0 || sick > 0 || Object.keys(legacy).length > 0) {
      return [
        {
          id: `LEGACY_${yr}`,
          startDate: `${yr}-01-01`,
          endDate: `${yr}-12-31`,
          annual,
          casual,
          sick,
          encashedAnnualDays: 0,
          pendingEncashDays: 0,
          note: '',
          updatedAt: '',
          updatedByName: '',
          isLegacyFallback: true,
        },
      ];
    }
  }

  return [];
}

/**
 * Validates that a candidate leave validity period has valid non-reversed ISO dates
 * and does not overlap with any other period on the same employee.
 */
export function validateLeavePeriodOverlap(periods = [], candidate = {}, excludeId = '') {
  const startDate = toIsoDateStr(candidate?.startDate);
  const endDate = toIsoDateStr(candidate?.endDate);
  if (!startDate || !endDate) {
    return { valid: false, reason: 'Start date and end date are required (YYYY-MM-DD).' };
  }
  if (startDate > endDate) {
    return { valid: false, reason: 'Start date must be on or before end date.' };
  }

  const cleanExclude = String(excludeId || '').trim();
  for (const p of Array.isArray(periods) ? periods : []) {
    if (!p || p.isLegacyFallback) continue;
    if (cleanExclude && String(p.id) === cleanExclude) continue;
    const pStart = toIsoDateStr(p.startDate);
    const pEnd = toIsoDateStr(p.endDate);
    if (!pStart || !pEnd) continue;
    if (startDate <= pEnd && endDate >= pStart) {
      return {
        valid: false,
        reason: `Period overlaps with existing period (${pStart} → ${pEnd}).`,
        conflictPeriod: p,
      };
    }
  }

  return { valid: true };
}

/**
 * Finds the leave validity period covering a given ISO date (`YYYY-MM-DD`), or null.
 */
export function findLeavePeriodForDate(periods = [], isoDate = '') {
  const cleanDate = toIsoDateStr(isoDate);
  if (!cleanDate) return null;
  for (const p of Array.isArray(periods) ? periods : []) {
    if (!p) continue;
    const pStart = toIsoDateStr(p.startDate);
    const pEnd = toIsoDateStr(p.endDate);
    if (pStart && pEnd && pStart <= cleanDate && cleanDate <= pEnd) {
      return p;
    }
  }
  return null;
}

/**
 * Normalizes an employee's opening Annual leave carryover (`hrProfile.openingLeaveCarryover`).
 * Strictly Annual leave only — encash-only (NEVER usable for taking leave days).
 */
export function normalizeOpeningLeaveCarryover(employee = null) {
  const raw = employee?.hrProfile?.openingLeaveCarryover || employee?.openingLeaveCarryover || {};
  const days = Math.max(0, round2(Number(raw.days ?? 0) || 0));
  const encashedDays = Math.max(0, round2(Number(raw.encashedDays ?? 0) || 0));
  const pendingEncashDays = Math.max(0, round2(Number(raw.pendingEncashDays ?? 0) || 0));
  const remainingDays = round2(Math.max(0, days - encashedDays - pendingEncashDays));
  const openingBaseSalary = Math.max(0, round2(Number(raw.openingBaseSalary ?? 0) || 0));
  const openingDailyRate = Math.max(
    0,
    round2(Number(raw.openingDailyRate ?? (openingBaseSalary > 0 ? openingBaseSalary / 30 : 0)) || 0)
  );
  const openingLiabilityEgp = Math.max(0, round2(Number(raw.openingLiabilityEgp ?? 0) || 0));
  const clearedLiabilityEgp = Math.max(0, round2(Number(raw.clearedLiabilityEgp ?? 0) || 0));
  const remainingLiabilityEgp = round2(Math.max(0, openingLiabilityEgp - clearedLiabilityEgp));
  return {
    year: Number(raw.year || 0) || (new Date().getFullYear() - 1),
    days,
    encashedDays,
    pendingEncashDays,
    remainingDays,
    openingBaseSalary,
    openingDailyRate,
    openingLiabilityEgp,
    clearedLiabilityEgp,
    remainingLiabilityEgp,
    jeId: String(raw.jeId || ''),
    note: String(raw.note || ''),
    postedAt: String(raw.postedAt || ''),
    postedByName: String(raw.postedByName || ''),
  };
}

/**
 * Computes proportional opening liability draw-down (`2020306`) and salary raise variance
 * when encashing `days` of prior-year opening leave carryover.
 */
export function computeOpeningCarryoverClearance(carryover = {}, daysToEncash = 0, encashAmountEgp = 0) {
  const days = Math.max(0, round2(Number(carryover?.days ?? 0) || 0));
  const encashedDays = Math.max(0, round2(Number(carryover?.encashedDays ?? 0) || 0));
  const openingLiabilityEgp = Math.max(0, round2(Number(carryover?.openingLiabilityEgp ?? 0) || 0));
  const clearedLiabilityEgp = Math.max(0, round2(Number(carryover?.clearedLiabilityEgp ?? 0) || 0));
  const openingDailyRate = Math.max(
    0,
    round2(Number(carryover?.openingDailyRate ?? (days > 0 ? openingLiabilityEgp / days : 0)) || 0)
  );
  const reqDays = Math.max(0, round2(Number(daysToEncash ?? 0) || 0));
  const amount = Math.max(0, round2(Number(encashAmountEgp ?? 0) || 0));

  const remainingLiability = Math.max(0, round2(openingLiabilityEgp - clearedLiabilityEgp));
  if (remainingLiability <= 0 || reqDays <= 0) {
    return {
      liabilityClearEgp: 0,
      raiseVarianceEgp: amount,
      nextClearedLiabilityEgp: clearedLiabilityEgp,
    };
  }

  const isFinalSlice = encashedDays + reqDays >= days - 0.001;
  const liabilityClearEgp = isFinalSlice
    ? remainingLiability
    : round2(Math.min(remainingLiability, round2(openingDailyRate * reqDays)));

  return {
    liabilityClearEgp,
    raiseVarianceEgp: round2(amount - liabilityClearEgp),
    nextClearedLiabilityEgp: round2(clearedLiabilityEgp + liabilityClearEgp),
  };
}

/**
 * Computes Annual leave encashment value strictly using Base Salary / 30 × days
 * (excluding monthly and daily allowances).
 */
export function computeLeaveEncashmentAmount(baseSalary = 0, days = 0) {
  const base = Math.max(0, Number(baseSalary || 0));
  const d = Math.max(0, Number(days || 0));
  if (!Number.isFinite(base) || !Number.isFinite(d)) return 0;
  return round2((base / 30) * d);
}

/**
 * Computes annual/casual/sick/unpaid leave balances for one employee in a given year or ISO date.
 * - Matches an active per-employee validity period (`hrProfile.leaveEntitlementPeriods`, with
 *   backward-compatible fallback to `hrProfile.leaveEntitlements`).
 * - Deducts both `approvedDays` AND `encashedAnnualDays` + `pendingEncashDays` from Annual balance.
 * - NEVER adds `openingLeaveCarryover` into takeable leave balance (strictly encash-only).
 */
export function computeEmployeeLeaveBalances(employeeId, leaveRequests = [], workPolicies = {}, yearOrDate = new Date().getFullYear(), employeeOrEntitlements = null) {
  const wp = {
    ...DEFAULT_HR_CONFIG.workPolicies,
    ...(workPolicies && typeof workPolicies === 'object' ? workPolicies : {}),
  };
  const rawYearOrDate = String(yearOrDate || new Date().getFullYear()).trim();
  const isFullDate = /^\d{4}-\d{2}-\d{2}$/.test(rawYearOrDate);
  const targetYear = rawYearOrDate.slice(0, 4);

  const isEmployeeObject = Boolean(
    employeeOrEntitlements &&
    typeof employeeOrEntitlements === 'object' &&
    (employeeOrEntitlements.hrProfile !== undefined ||
      employeeOrEntitlements.id !== undefined ||
      employeeOrEntitlements.leaveEntitlementPeriods !== undefined ||
      employeeOrEntitlements.openingLeaveCarryover !== undefined)
  );

  let matchedPeriod = null;
  if (isEmployeeObject) {
    const periods = normalizeLeaveEntitlementPeriods(employeeOrEntitlements, targetYear);
    if (isFullDate) {
      matchedPeriod = findLeavePeriodForDate(periods, rawYearOrDate);
    } else {
      matchedPeriod = findLeavePeriodForDate(periods, `${targetYear}-06-15`);
      if (!matchedPeriod) {
        const yearStart = `${targetYear}-01-01`;
        const yearEnd = `${targetYear}-12-31`;
        matchedPeriod =
          periods.find((p) => p.startDate <= yearEnd && p.endDate >= yearStart) || null;
      }
    }
  } else if (employeeOrEntitlements && typeof employeeOrEntitlements === 'object') {
    const legacy = employeeOrEntitlements.leaveEntitlements || employeeOrEntitlements;
    matchedPeriod = {
      id: `LEGACY_${targetYear}`,
      startDate: `${targetYear}-01-01`,
      endDate: `${targetYear}-12-31`,
      annual: Math.max(0, round2(Number(legacy.annual ?? 0) || 0)),
      casual: Math.max(0, round2(Number(legacy.casual ?? 0) || 0)),
      sick: Math.max(0, round2(Number(legacy.sick ?? 0) || 0)),
      encashedAnnualDays: 0,
      pendingEncashDays: 0,
      note: '',
      updatedAt: '',
      updatedByName: '',
      isLegacyFallback: true,
    };
  }

  const openingCarryover = isEmployeeObject
    ? normalizeOpeningLeaveCarryover(employeeOrEntitlements)
    : normalizeOpeningLeaveCarryover(null);

  const balances = {
    period: matchedPeriod,
    hasValidPeriod: Boolean(matchedPeriod),
    openingCarryover,
    annual: {
      entitlement: matchedPeriod ? matchedPeriod.annual : 0,
      approvedDays: 0,
      pendingDays: 0,
      encashedDays: matchedPeriod ? matchedPeriod.encashedAnnualDays : 0,
      pendingEncashDays: matchedPeriod ? matchedPeriod.pendingEncashDays : 0,
      remainingDays: 0,
    },
    casual: {
      entitlement: matchedPeriod ? matchedPeriod.casual : 0,
      approvedDays: 0,
      pendingDays: 0,
      remainingDays: 0,
    },
    sick: {
      entitlement: matchedPeriod ? matchedPeriod.sick : 0,
      approvedDays: 0,
      pendingDays: 0,
      remainingDays: 0,
    },
    unpaid: {
      entitlement: 0,
      approvedDays: 0,
      pendingDays: 0,
      remainingDays: 0,
    },
  };

  for (const req of Array.isArray(leaveRequests) ? leaveRequests : []) {
    if (!req || String(req.employeeId) !== String(employeeId)) continue;
    const reqStart = toIsoDateStr(req.startDate);
    if (!reqStart) continue;

    if (matchedPeriod) {
      if (reqStart < matchedPeriod.startDate || reqStart > matchedPeriod.endDate) continue;
    } else if (reqStart.slice(0, 4) !== targetYear) {
      continue;
    }

    const type = String(req.leaveType || 'annual').toLowerCase();
    const bucket = balances[type];
    if (!bucket) continue;

    const status = String(req.status || 'pending').toLowerCase();
    const days = Math.max(0, round2(req.daysCount ?? countWorkingDaysBetween(req.startDate, req.endDate, wp)));
    if (status === 'approved') {
      bucket.approvedDays = round2(bucket.approvedDays + days);
    } else if (status === 'pending') {
      bucket.pendingDays = round2(bucket.pendingDays + days);
    }
  }

  balances.annual.remainingDays = round2(
    Math.max(
      0,
      balances.annual.entitlement -
        balances.annual.approvedDays -
        balances.annual.encashedDays -
        balances.annual.pendingEncashDays
    )
  );
  for (const key of ['casual', 'sick']) {
    balances[key].remainingDays = round2(
      Math.max(0, balances[key].entitlement - balances[key].approvedDays)
    );
  }
  balances.unpaid.remainingDays = 0;

  return balances;
}

// =========================================================================
// KPI SCORECARD CALCULATORS
// =========================================================================

/**
 * Computes weighted attainment score (0..150) for a KPI scorecard's items.
 * Supports `direction: 'higher_better'` (default) and `'lower_better'`.
 */
export function computeKpiWeightedScore(items = []) {
  const list = Array.isArray(items) ? items : [];
  let totalWeight = 0;
  let weightedSum = 0;

  const computedItems = list.map((item) => {
    const target = Number(item?.target ?? 0);
    const actual = Number(item?.actual ?? 0);
    const weight = Math.max(0, Number(item?.weight ?? 0));
    const direction = item?.direction === 'lower_better' ? 'lower_better' : 'higher_better';

    let attainmentPct = 0;
    if (direction === 'lower_better') {
      if (target <= 0) {
        attainmentPct = actual <= 0 ? 100 : 0;
      } else if (actual <= 0) {
        attainmentPct = 150;
      } else {
        attainmentPct = (target / actual) * 100;
      }
    } else if (target <= 0) {
      attainmentPct = actual > 0 ? 100 : 0;
    } else {
      attainmentPct = (actual / target) * 100;
    }

    const capped = round2(Math.min(150, Math.max(0, attainmentPct)));
    totalWeight += weight;
    weightedSum += capped * weight;

    return {
      ...item,
      target: round2(target),
      actual: round2(actual),
      weight: round2(weight),
      direction,
      attainmentPct: capped,
    };
  });

  const overallScore = totalWeight > 0 ? round2(weightedSum / totalWeight) : 0;
  const ratingTier = getKpiRatingTier(overallScore);

  return {
    items: computedItems,
    totalWeight: round2(totalWeight),
    overallScore,
    ratingTier: ratingTier.id,
  };
}

/**
 * Maps an overall weighted KPI score to a bilingual rating tier.
 */
export function getKpiRatingTier(score = 0) {
  const n = Number(score || 0);
  if (n >= 110) return HR_KPI_RATING_TIERS[0];
  if (n >= 95) return HR_KPI_RATING_TIERS[1];
  if (n >= 80) return HR_KPI_RATING_TIERS[2];
  return HR_KPI_RATING_TIERS[3];
}

// =========================================================================
// ORG UMBRELLA, HIERARCHY LEAVE VETO & SALARY ADJUSTMENTS (SHARED)
// =========================================================================

function getEmpManagersPure(emp = {}) {
  if (!emp) return [];
  const raw = Array.isArray(emp.managerIds) ? emp.managerIds : [];
  return Array.from(
    new Set(
      [...raw, ...(emp.managerId ? [emp.managerId] : [])]
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== emp.id)
    )
  );
}

export function getSubordinateEmployeeIds(managerEmpId, employees = []) {
  const root = String(managerEmpId || '').trim();
  if (!root) return [];
  const childrenMap = new Map();
  for (const emp of Array.isArray(employees) ? employees : []) {
    if (!emp?.id) continue;
    for (const m of getEmpManagersPure(emp)) {
      if (!childrenMap.has(m)) childrenMap.set(m, []);
      childrenMap.get(m).push(String(emp.id));
    }
  }
  const visited = new Set([root]);
  const result = [];
  const queue = [...(childrenMap.get(root) || [])];
  while (queue.length > 0) {
    const curr = queue.shift();
    if (!curr || visited.has(curr)) continue;
    visited.add(curr);
    result.push(curr);
    for (const k of childrenMap.get(curr) || []) {
      if (!visited.has(k)) queue.push(k);
    }
  }
  return result;
}

export function getAncestorManagerIds(empId, employees = []) {
  const start = String(empId || '').trim();
  if (!start) return [];
  const byId = new Map();
  for (const emp of Array.isArray(employees) ? employees : []) {
    if (emp?.id) byId.set(String(emp.id), emp);
  }
  const visited = new Set([start]);
  const result = [];
  const queue = [];
  const startEmp = byId.get(start);
  if (startEmp) {
    for (const m of getEmpManagersPure(startEmp)) {
      queue.push({ id: m, level: 1 });
    }
  }
  while (queue.length > 0) {
    const { id, level } = queue.shift();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const emp = byId.get(id);
    result.push({
      employeeId: id,
      linkedUserId: String(emp?.linkedUserId || ''),
      level,
    });
    if (emp) {
      for (const nextMgr of getEmpManagersPure(emp)) {
        if (!visited.has(nextMgr)) queue.push({ id: nextMgr, level: level + 1 });
      }
    }
  }
  return result;
}

export function isEmployeeUnderUmbrella(actorEmpId, targetEmpId, employees = [], isGeneralAdmin = false) {
  if (isGeneralAdmin) return true;
  const actor = String(actorEmpId || '').trim();
  const target = String(targetEmpId || '').trim();
  if (!actor || !target || actor === target) return false;
  return getSubordinateEmployeeIds(actor, employees).includes(target);
}

/**
 * Resolves final leave request status from `managerDecisions`:
 * - ANY `'rejected'` decision vetoes all approvals → `'rejected'`.
 * - Else if at least one `'approved'` decision exists (unanswered managers ignored) → `'approved'`.
 * - Else → `'pending'`.
 */
export function resolveLeaveHierarchyStatus(managerDecisions = {}) {
  const values = Object.values(managerDecisions && typeof managerDecisions === 'object' ? managerDecisions : {})
    .map((entry) => String(typeof entry === 'string' ? entry : entry?.decision || '').toLowerCase());
  if (values.includes('rejected')) return 'rejected';
  if (values.includes('approved')) return 'approved';
  return 'pending';
}

/**
 * Evaluates a single salary deduction/award record in EGP (`fixed_egp` or `days`).
 */
export function computeSalaryAdjustmentValue(adj = {}, dailyRate = 0) {
  const val = Math.max(0, Number(adj?.value || 0));
  if (String(adj?.valueMode || 'fixed_egp').toLowerCase() === 'days') {
    return round2(val * Math.max(0, Number(dailyRate || 0)));
  }
  return round2(val);
}

export const COMMISSION_TYPE_META = {
  delivery: {
    key: 'delivery',
    labelAr: 'عمولة توصيل',
    labelEn: 'Delivery Commission',
    shortAr: 'توصيل',
    shortEn: 'Delivery',
  },
  sales: {
    key: 'sales',
    labelAr: 'عمولة مبيعات',
    labelEn: 'Sales Commission',
    shortAr: 'مبيعات',
    shortEn: 'Sales',
  },
  loading: {
    key: 'loading',
    labelAr: 'عمولة تحميل وتعتيق',
    labelEn: 'Loading Commission',
    shortAr: 'تحميل',
    shortEn: 'Loading',
  },
  quality: {
    key: 'quality',
    labelAr: 'عمولة جودة إنتاج',
    labelEn: 'Quality Commission',
    shortAr: 'جودة',
    shortEn: 'Quality',
  },
  other: {
    key: 'other',
    labelAr: 'عمولة',
    labelEn: 'Commission',
    shortAr: 'عمولة',
    shortEn: 'Comm.',
  },
};

/**
 * Classifies a salary adjustment record into regular Award, Deduction,
 * or a specific Commission type based on `sourceType` / deterministic ID prefix.
 */
export function resolveAdjustmentTypeMeta(adj = {}) {
  const kind = String(adj?.kind || '').toLowerCase();
  if (kind !== 'award') {
    return {
      isCommission: false,
      commissionType: null,
      labelAr: 'خصم',
      labelEn: 'Deduction',
      shortAr: 'خصم',
      shortEn: 'Ded.',
    };
  }
  const src = String(adj?.sourceType || '').trim().toLowerCase();
  const id = String(adj?.id || '').trim().toUpperCase();
  let cType = null;
  if (src === 'hr_commissions_delivery' || id.startsWith('ADJ-COMM-DEL-')) {
    cType = 'delivery';
  } else if (src === 'hr_commissions_sales' || id.startsWith('ADJ-COMM-SLS-')) {
    cType = 'sales';
  } else if (src === 'hr_commissions_loading' || id.startsWith('ADJ-COMM-LDG-')) {
    cType = 'loading';
  } else if (src === 'hr_commissions_quality' || id.startsWith('ADJ-COMM-QLT-')) {
    cType = 'quality';
  } else if (src === 'hr_commissions' || id.startsWith('ADJ-COMM-')) {
    cType = 'other';
  }

  if (cType && COMMISSION_TYPE_META[cType]) {
    const meta = COMMISSION_TYPE_META[cType];
    return {
      isCommission: true,
      commissionType: cType,
      labelAr: meta.labelAr,
      labelEn: meta.labelEn,
      shortAr: meta.shortAr,
      shortEn: meta.shortEn,
    };
  }

  return {
    isCommission: false,
    commissionType: null,
    labelAr: 'مكافأة',
    labelEn: 'Award',
    shortAr: 'مكافأة',
    shortEn: 'Award',
  };
}

/**
 * Sums active (non-rejected) salary awards, commissions (broken down by type), & deductions for an employee in `monthKey`.
 */
export function summarizeEmployeeMonthlyAdjustments(adjustments = [], employeeId = '', monthKey = '', dailyRate = 0) {
  const targetEmp = String(employeeId || '').trim();
  const targetMonth = String(monthKey || '').trim().slice(0, 7);
  let awardsTotal = 0;
  let regularAwardsTotal = 0;
  let commissionsTotal = 0;
  const commissionsByType = { delivery: 0, sales: 0, loading: 0, quality: 0, other: 0 };
  let deductionsTotal = 0;
  const activeItems = [];

  for (const adj of Array.isArray(adjustments) ? adjustments : []) {
    if (!adj || String(adj.employeeId) !== targetEmp) continue;
    if (String(adj.monthKey || '').slice(0, 7) !== targetMonth) continue;
    const st = String(adj.status || 'active').toLowerCase();
    if (st !== 'active' && st !== 'approved') continue;
    const amt = computeSalaryAdjustmentValue(adj, dailyRate);
    if (amt <= 0) continue;
    const typeMeta = resolveAdjustmentTypeMeta(adj);
    if (adj.kind === 'award') {
      awardsTotal += amt;
      if (typeMeta.isCommission && typeMeta.commissionType) {
        commissionsTotal += amt;
        commissionsByType[typeMeta.commissionType] = round2(
          (commissionsByType[typeMeta.commissionType] || 0) + amt
        );
      } else {
        regularAwardsTotal += amt;
      }
    } else {
      deductionsTotal += amt;
    }
    activeItems.push({ ...adj, computedAmount: amt, typeMeta });
  }

  return {
    awardsTotal: round2(awardsTotal),
    regularAwardsTotal: round2(regularAwardsTotal),
    commissionsTotal: round2(commissionsTotal),
    commissionsByType,
    deductionsTotal: round2(deductionsTotal),
    activeItems,
  };
}
