/**
 * Al-Tawoos ERP — HR Module Core Helpers & Document Renewal Engine (Phase 1)
 *
 * Pure utility module (no React/Firebase imports) serving as the Single Source
 * of Truth for:
 *  - Default renewable document type catalog
 *  - Employee HR profile normalization (job info, promotions, documents,
 *    payment method / bank account details, basic medical insurance)
 *  - Document expiry evaluation & manual check aggregation
 *  - Safe placeholders for upcoming HR phases (Social Insurance, Salary, Leaves)
 */

export const HR_DOCUMENT_TYPES = [
  {
    id: 'national_id',
    labelAr: 'البطاقة الشخصية (الرقم القومي)',
    labelEn: 'National ID Card',
    defaultRequiresRenewal: true,
    defaultAlertDays: 60,
    requiredFromEmployee: true,
  },
  {
    id: 'driving_license',
    labelAr: 'رخصة القيادة (إن وجدت)',
    labelEn: 'Driving License (if applicable)',
    defaultRequiresRenewal: true,
    defaultAlertDays: 60,
    requiredFromEmployee: true,
  },
  {
    id: 'education_certificate',
    labelAr: 'شهادة المؤهل الدراسي',
    labelEn: 'Education Certificate',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: true,
  },
  {
    id: 'experience_certificate',
    labelAr: 'شهادات الخبرة والدورات',
    labelEn: 'Experience / Courses Certificates',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: true,
  },
  {
    id: 'criminal_record',
    labelAr: 'فيش وتشبيه (صحيفة حالة جنائية)',
    labelEn: 'Criminal Record Certificate',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: true,
  },
  {
    id: 'military_status',
    labelAr: 'شهادة الموقف التجنيدي',
    labelEn: 'Military Status Certificate',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: true,
  },
  {
    id: 'insurance_form_6',
    labelAr: 'استمارة 6 تأمينات',
    labelEn: 'Insurance Form 6',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: true,
  },
  {
    id: 'insurance_form_1',
    labelAr: 'استمارة 1 تأمينات (مرفق داخلي)',
    labelEn: 'Insurance Form 1 (HR Attached)',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: false,
  },
  {
    id: 'work_contract',
    labelAr: 'عقد العمل (مرفق داخلي)',
    labelEn: 'Employment Contract (HR Attached)',
    defaultRequiresRenewal: true,
    defaultAlertDays: 60,
    requiredFromEmployee: false,
  },
  {
    id: 'other',
    labelAr: 'مستند آخر (باسم مخصص)',
    labelEn: 'Other Document (Custom Label)',
    defaultRequiresRenewal: false,
    defaultAlertDays: 30,
    requiredFromEmployee: false,
  },
];

export const HR_DOCUMENT_TYPES_MAP = Object.fromEntries(
  HR_DOCUMENT_TYPES.map((t) => [t.id, t])
);

export const HR_PAYMENT_METHODS = [
  { value: 'cash', labelAr: 'نقدي (خزينة)', labelEn: 'Cash' },
  { value: 'bank_transfer', labelAr: 'تحويل بنكي', labelEn: 'Bank Transfer' },
];

export const HR_GENDER_OPTIONS = [
  { value: 'male', labelAr: 'ذكر', labelEn: 'Male' },
  { value: 'female', labelAr: 'أنثى', labelEn: 'Female' },
];

export const HR_MARITAL_STATUS_OPTIONS = [
  { value: 'single', labelAr: 'أعزب', labelEn: 'Single' },
  { value: 'married', labelAr: 'متزوج', labelEn: 'Married' },
  { value: 'divorced', labelAr: 'مطلق', labelEn: 'Divorced' },
  { value: 'widowed', labelAr: 'أرمل', labelEn: 'Widowed' },
];

export const HR_MILITARY_STATUS_OPTIONS = [
  { value: 'completed', labelAr: 'أدى الخدمة', labelEn: 'Completed' },
  { value: 'exempt', labelAr: 'معفى', labelEn: 'Exempt' },
  { value: 'postponed', labelAr: 'مؤجل', labelEn: 'Postponed' },
  { value: 'not_applicable', labelAr: 'غير مطلوب', labelEn: 'N/A' },
];

export const EMPLOYEE_CATEGORIES = [
  {
    value: 'basic',
    prefix: 'WOR',
    labelAr: 'ياقة زرقاء — عمال (WOR)',
    labelEn: 'Blue Collar (WOR)',
    shortAr: 'ياقة زرقاء',
    shortEn: 'Blue Collar',
    codeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    value: 'pro',
    prefix: 'EMP',
    labelAr: 'ياقة بيضاء — موظفين (EMP)',
    labelEn: 'White Collar (EMP)',
    shortAr: 'ياقة بيضاء',
    shortEn: 'White Collar',
    codeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
];

export function getEmployeeCategoryMeta(category) {
  return EMPLOYEE_CATEGORIES.find((c) => c.value === category) || EMPLOYEE_CATEGORIES[0];
}

/**
 * Applies the collar prefix (`WOR-` for Blue Collar / basic, `EMP-` for White Collar / pro)
 * to an existing employee code while keeping its numeric suffix intact.
 */
export function formatEmployeeCodeWithCollar(rawCode, category = 'basic') {
  const meta = getEmployeeCategoryMeta(category);
  const str = String(rawCode || '').trim().toUpperCase();
  if (!str) return `${meta.prefix}-001`;
  const match = str.match(/^(?:EMP|WOR)[-_]?(.+)$/i);
  if (match && match[1]) {
    return `${meta.prefix}-${match[1]}`;
  }
  return str;
}

export const DEFAULT_BANK_ACCOUNT = {
  bankName: '',
  branch: '',
  accountNumber: '',
  iban: '',
  accountHolderName: '',
  customerId: '',
};

export const DEFAULT_MEDICAL_INSURANCE = {
  enrolled: false,
  provider: '',
  policyNumber: '',
  cardNumber: '',
  expiryDate: '',
  notes: '',
};

/**
 * Returns today's ISO date (YYYY-MM-DD) in local/Cairo-friendly format.
 */
export function getTodayIsoDate() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Normalizes an employee's full HR profile cleanly without breaking legacy fields.
 */
export function normalizeHrProfile(employee = {}) {
  const raw = employee?.hrProfile && typeof employee.hrProfile === 'object' ? employee.hrProfile : {};
  const joinDate = String(raw.joinDate || raw.hireDate || employee?.hireDate || '').trim();
  const jobTitle = String(raw.jobTitle || employee?.jobTitle || '').trim();

  const bankRaw = raw.bankAccount && typeof raw.bankAccount === 'object' ? raw.bankAccount : {};
  const medRaw = raw.medicalInsurance && typeof raw.medicalInsurance === 'object' ? raw.medicalInsurance : {};
  const emergencyRaw = raw.emergencyContact && typeof raw.emergencyContact === 'object' ? raw.emergencyContact : {};

  return {
    nationalId: String(raw.nationalId || '').trim(),
    hireDate: joinDate,
    joinDate,
    terminationDate: String(raw.terminationDate || '').trim(),
    terminationReason: String(raw.terminationReason || '').trim(),
    statusOverride: raw.statusOverride === 'active' || raw.statusOverride === 'inactive' ? raw.statusOverride : 'auto',
    employeeCategory: raw.employeeCategory === 'pro' || employee?.employeeCategory === 'pro' ? 'pro' : 'basic',
    contractType: String(raw.contractType || '').trim(),
    shiftType: String(raw.shiftType || '').trim(),
    workStartTime: /^\d{2}:\d{2}$/.test(String(raw.workStartTime || '').trim()) ? String(raw.workStartTime).trim() : '',
    workEndTime: /^\d{2}:\d{2}$/.test(String(raw.workEndTime || '').trim()) ? String(raw.workEndTime).trim() : '',
    leaveEntitlements: {
      annual: Math.max(0, Number(raw.leaveEntitlements?.annual ?? 0) || 0),
      casual: Math.max(0, Number(raw.leaveEntitlements?.casual ?? 0) || 0),
      sick: Math.max(0, Number(raw.leaveEntitlements?.sick ?? 0) || 0),
    },
    notes: String(raw.notes || '').trim(),
    jobTitle,
    jobDescription: String(raw.jobDescription || '').trim(),
    // Section B: Personal & Emergency Details
    dateOfBirth: String(raw.dateOfBirth || '').trim(),
    gender: String(raw.gender || '').trim(),
    maritalStatus: String(raw.maritalStatus || '').trim(),
    militaryStatus: String(raw.militaryStatus || '').trim(),
    homeAddress: String(raw.homeAddress || '').trim(),
    cityArea: String(raw.cityArea || '').trim(),
    secondaryPhone: String(raw.secondaryPhone || '').trim(),
    education: String(raw.education || '').trim(),
    emergencyContact: {
      name: String(emergencyRaw.name || '').trim(),
      relationship: String(emergencyRaw.relationship || '').trim(),
      phone: String(emergencyRaw.phone || '').trim(),
    },
    promotions: Array.isArray(raw.promotions) ? raw.promotions : [],
    documents: Array.isArray(raw.documents) ? raw.documents : [],
    paymentMethod: raw.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
    bankAccount: {
      bankName: String(bankRaw.bankName || '').trim(),
      branch: String(bankRaw.branch || '').trim(),
      accountNumber: String(bankRaw.accountNumber || '').trim(),
      iban: String(bankRaw.iban || '').trim(),
      accountHolderName: String(bankRaw.accountHolderName || '').trim(),
      customerId: String(bankRaw.customerId || '').trim(),
    },
    medicalInsurance: {
      enrolled: Boolean(medRaw.enrolled),
      provider: String(medRaw.provider || '').trim(),
      policyNumber: String(medRaw.policyNumber || '').trim(),
      cardNumber: String(medRaw.cardNumber || '').trim(),
      expiryDate: String(medRaw.expiryDate || '').trim(),
      notes: String(medRaw.notes || '').trim(),
    },
  };
}

/**
 * Evaluates a single document's renewal status against `todayIso`.
 * Returns `{ status: 'no_expiry' | 'valid' | 'expiring_soon' | 'expired', daysRemaining }`.
 */
export function evaluateDocumentExpiry(docItem, todayIso = getTodayIsoDate(), defaultAlertDays = 30) {
  if (!docItem || !docItem.expiryDate) {
    return { status: 'no_expiry', daysRemaining: null };
  }
  const expiryStr = String(docItem.expiryDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryStr)) {
    return { status: 'no_expiry', daysRemaining: null };
  }
  const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
  const expiryMs = new Date(`${expiryStr}T00:00:00Z`).getTime();
  const daysRemaining = Math.round((expiryMs - todayMs) / 86400000);

  if (daysRemaining < 0) {
    return { status: 'expired', daysRemaining };
  }

  const typeMeta = HR_DOCUMENT_TYPES_MAP[docItem.type];
  const alertWindow = Number(docItem.alertDaysBefore) > 0
    ? Number(docItem.alertDaysBefore)
    : Number(typeMeta?.defaultAlertDays) > 0
      ? Number(typeMeta.defaultAlertDays)
      : Number(defaultAlertDays) || 30;

  if (daysRemaining <= alertWindow) {
    return { status: 'expiring_soon', daysRemaining };
  }
  return { status: 'valid', daysRemaining };
}

/**
 * Scans all active employees' renewable documents and groups expiring/expired items.
 */
export function evaluateAllEmployeesExpiringDocuments(employees = [], { todayIso = getTodayIsoDate(), includeNonRenewable = false } = {}) {
  const expired = [];
  const expiringSoon = [];
  const byEmployeeId = {};

  for (const emp of employees || []) {
    if (!emp || emp.status === 'inactive' || emp.isActive === false) continue;
    const empId = emp.id || emp.employeeCode || '';
    const profile = normalizeHrProfile(emp);
    const empExpired = [];
    const empExpiring = [];

    for (const d of profile.documents) {
      if (!d || (!includeNonRenewable && d.requiresRenewal === false)) continue;
      const res = evaluateDocumentExpiry(d, todayIso);
      if (res.status === 'expired' || res.status === 'expiring_soon') {
        const typeMeta = HR_DOCUMENT_TYPES_MAP[d.type] || HR_DOCUMENT_TYPES_MAP.other;
        const entry = {
          employeeId: empId,
          employeeCode: emp.employeeCode || empId,
          employeeNameAr: emp.nameAr || emp.nameEn || empId,
          employeeNameEn: emp.nameEn || emp.nameAr || empId,
          docId: d.id || '',
          docType: d.type || 'other',
          docLabelAr: d.labelAr || typeMeta.labelAr,
          docLabelEn: d.labelEn || typeMeta.labelEn,
          docNumber: d.docNumber || '',
          expiryDate: d.expiryDate,
          daysRemaining: res.daysRemaining,
          status: res.status,
        };
        if (res.status === 'expired') {
          expired.push(entry);
          empExpired.push(entry);
        } else {
          expiringSoon.push(entry);
          empExpiring.push(entry);
        }
      }
    }

    if (empExpired.length > 0 || empExpiring.length > 0) {
      byEmployeeId[empId] = {
        expired: empExpired,
        expiringSoon: empExpiring,
        expiredCount: empExpired.length,
        expiringCount: empExpiring.length,
      };
    }
  }

  expired.sort((a, b) => a.daysRemaining - b.daysRemaining);
  expiringSoon.sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    expired,
    expiringSoon,
    totalFlagged: expired.length + expiringSoon.length,
    byEmployeeId,
  };
}

/**
 * Returns deduplicated list of direct manager IDs for an employee,
 * preserving backward compatibility with legacy single `managerId`.
 */
export function getEmployeeManagerIds(emp = {}) {
  if (!emp) return [];
  const rawList = Array.isArray(emp.managerIds) ? emp.managerIds : [];
  const combined = [
    ...rawList,
    ...(emp.managerId ? [emp.managerId] : []),
  ]
    .map((id) => String(id || '').trim())
    .filter((id) => id && id !== emp.id);
  return Array.from(new Set(combined));
}

/**
 * Derives employment status from joinDate and terminationDate, allowing manual override.
 * - `statusOverride`: 'auto' | 'active' | 'inactive'
 * - Returns `{ status: 'active' | 'inactive', source: 'override' | 'terminated' | 'not_started' | 'auto' }`
 */
export function deriveEmploymentStatus({
  joinDate = '',
  terminationDate = '',
  statusOverride = 'auto',
  legacyStatus = 'active',
  todayIso = getTodayIsoDate(),
} = {}) {
  if (statusOverride === 'active' || statusOverride === 'inactive') {
    return { status: statusOverride, source: 'override' };
  }
  const term = String(terminationDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(term) && term <= todayIso) {
    return { status: 'inactive', source: 'terminated' };
  }
  const join = String(joinDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(join) && join > todayIso) {
    return { status: 'inactive', source: 'not_started' };
  }
  if (!term && !join && legacyStatus === 'inactive') {
    return { status: 'inactive', source: 'override' };
  }
  return { status: 'active', source: 'auto' };
}

/**
 * Returns all subordinate employee IDs (direct + indirect reports) strictly below
 * `managerEmpId` in the `#hr_org` reporting hierarchy. Cycle-safe BFS.
 */
export function getSubordinateEmployeeIds(managerEmpId, employees = []) {
  const root = String(managerEmpId || '').trim();
  if (!root) return [];
  const childrenMap = new Map();
  for (const emp of Array.isArray(employees) ? employees : []) {
    if (!emp || !emp.id) continue;
    const mgrs = getEmployeeManagerIds(emp);
    for (const m of mgrs) {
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
    const kids = childrenMap.get(curr) || [];
    for (const k of kids) {
      if (!visited.has(k)) queue.push(k);
    }
  }
  return result;
}

/**
 * Returns ordered ancestor managers up the `#hr_org` reporting chain for `empId`.
 * Cycle-safe BFS returning `[{ employeeId, linkedUserId, level }]`.
 */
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
    for (const m of getEmployeeManagerIds(startEmp)) {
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
      for (const nextMgr of getEmployeeManagerIds(emp)) {
        if (!visited.has(nextMgr)) queue.push({ id: nextMgr, level: level + 1 });
      }
    }
  }
  return result;
}

/**
 * Returns true if `targetEmpId` falls under `actorEmpId`'s `#hr_org` umbrella
 * (or if `isGeneralAdmin` is true).
 */
export function isEmployeeUnderUmbrella(actorEmpId, targetEmpId, employees = [], isGeneralAdmin = false) {
  if (isGeneralAdmin) return true;
  const actor = String(actorEmpId || '').trim();
  const target = String(targetEmpId || '').trim();
  if (!actor || !target || actor === target) return false;
  return getSubordinateEmployeeIds(actor, employees).includes(target);
}

/**
 * Returns the employee IDs visible to `actorEmpId` inside `#hr_org`:
 * - General Admin: ALL employee IDs.
 * - Non-admin with linked employee: self + all superiors (ancestors) + all subordinates (descendants).
 * - Non-admin with no linked employee: empty array.
 */
export function getVisibleOrgChartEmployeeIds(actorEmpId, employees = [], isGeneralAdmin = false) {
  const list = Array.isArray(employees) ? employees : [];
  if (isGeneralAdmin) {
    return list.map((e) => String(e?.id || '')).filter(Boolean);
  }
  const actor = String(actorEmpId || '').trim();
  if (!actor) return [];
  const exists = list.some((e) => String(e?.id || '') === actor);
  if (!exists) return [];
  const ids = new Set([actor]);
  for (const anc of getAncestorManagerIds(actor, list)) {
    if (anc?.employeeId) ids.add(String(anc.employeeId));
  }
  for (const subId of getSubordinateEmployeeIds(actor, list)) {
    if (subId) ids.add(String(subId));
  }
  return Array.from(ids);
}
