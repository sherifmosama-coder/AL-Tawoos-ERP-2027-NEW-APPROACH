/**
 * Central schema, RBAC/delegation helpers, and accounting rollup utilities
 * for the Go-Live Opening Balances Hub (`#opening_balances`).
 *
 * Pure ES module (no top-level Firebase imports) so unit tests run directly in Node.
 */

export const OPENING_SUSPENSE_ACCOUNT_CODE = '20105';
export const OPENING_LEAVE_LIABILITY_ACCOUNT_CODE = '2020306';
export const OPENING_CONFIG_DOC_PATH = ['system_config', 'opening_balances_config'];
export const OPENING_SESSIONS_COLLECTION = 'opening_balance_sessions';
export const OPENING_RECORDS_COLLECTION = 'opening_balance_records';

export const OPENING_BALANCE_TABS = [
  {
    id: 'safes',
    routeTabId: 'ob_safes',
    phase: 2,
    group: 'treasury',
    labelAr: 'الخزائن النقدية وفئات العملة',
    labelEn: 'Cash Safes & Banknotes',
    shortLabelAr: 'الخزائن',
    shortLabelEn: 'Safes',
    glAccounts: ['1020101'],
    supportsMobileQr: true,
    supportsMultiplier: false,
    descriptionAr: 'الأرصدة الافتتاحية لكل خزنة مع تفصيل فئات النقدية الورقية (200 / 100 / 50 / 20 / 10 / 5 / 1 ج.م).',
    descriptionEn: 'Opening balance per safe with exact physical banknote denomination counts (200/100/50/20/10/5/1 EGP).',
    checklistAr: ['إجمالي رصيد كل خزنة', 'تطابق فئات النقدية الورقية', 'ربط كل خزنة بـ 1020101'],
    checklistEn: ['Total balance per safe', 'Exact banknote breakdown', 'Posted against 1020101'],
  },
  {
    id: 'banks',
    routeTabId: 'ob_banks',
    phase: 2,
    group: 'treasury',
    labelAr: 'البنوك والصناديق والتسهيلات والقروض',
    labelEn: 'Banks, Funds, Overdrafts & Loans',
    shortLabelAr: 'البنوك والقروض',
    shortLabelEn: 'Banks & Loans',
    glAccounts: ['1020103', '1020104', '2020401', '2020402', '20301'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'الحسابات الجارية والتوفير، صناديق الاستثمار (عدد الوثائق × NAV)، الجاري المدين، والقروض مقسمة قصير/طويل الأجل.',
    descriptionEn: 'Current/saving accounts, investment funds (Units × NAV), overdrafts, and loans split ST (≤12m) vs LT (>12m).',
    checklistAr: ['حسابات جارية/توفير وأسعار صرف العملات', 'وثائق صناديق الاستثمار وسعر الوثيقة', 'تقسيم القروض ≤12 شهر / >12 شهر'],
    checklistEn: ['Current/saving accounts & cutover FX rates', 'Fund held units × cutover NAV', 'Loans auto-split ST (≤12m) vs LT (>12m)'],
  },
  {
    id: 'cheques',
    routeTabId: 'ob_cheques',
    phase: 2,
    group: 'treasury',
    labelAr: 'الشيكات تحت التحصيل / الدفع (PDCs)',
    labelEn: 'Cheques in Transit (PDCs)',
    shortLabelAr: 'الشيكات',
    shortLabelEn: 'Cheques',
    glAccounts: ['1020302', '2020103'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'شيكات العملاء الآجلة بحوزتنا (أوراق قبض) وشيكات الموردين المصدرة قبل تاريخ القطع (أوراق دفع).',
    descriptionEn: 'Pre-ERP post-dated client cheques on hand (Notes Receivable) and supplier cheques issued (Notes Payable).',
    checklistAr: ['شيكات العملاء الآجلة → 1020302', 'شيكات الموردين المصدرة → 2020103', 'تاريخ الاستحقاق واسم البنك والطرف'],
    checklistEn: ['Client PDCs → 1020302', 'Supplier PDCs → 2020103', 'Maturity dates, bank & party link'],
  },
  {
    id: 'raw_materials',
    routeTabId: 'ob_raw_materials',
    phase: 3,
    group: 'inventory',
    labelAr: 'المواد الخام والتعبئة والتشغيلات',
    labelEn: 'Raw Materials & Lots',
    shortLabelAr: 'الخامات',
    shortLabelEn: 'Raw Materials',
    glAccounts: ['1020201'],
    supportsMobileQr: true,
    supportsMultiplier: true,
    descriptionAr: 'كافة الأصناف غير الخدمية بكافة متغيراتها (Variations) مع دعم أكثر من تشغيلة/لوط وتاريخ صلاحية لكل صنف.',
    descriptionEn: 'Every non-utility item and variation with multi-lot/batch support, expiry dates, warehouse, and multiplier counting.',
    checklistAr: ['عرض جميع المتغيرات واللوطات', 'حاسبة الضرب والجمع (باليت × وحدة + فرط)', 'تكلفة الوحدة لكل مستودع'],
    checklistEn: ['All item variations & multiple lots', 'Multiplier count calculator + loose', 'Unit cost per warehouse'],
  },
  {
    id: 'wip_liquids',
    routeTabId: 'ob_wip_liquids',
    phase: 3,
    group: 'inventory',
    labelAr: 'تحت التشغيل والسوائل بالتانكات',
    labelEn: 'WIP & Bulk Liquids',
    shortLabelAr: 'السوائل (WIP)',
    shortLabelEn: 'WIP & Liquids',
    glAccounts: ['1020202'],
    supportsMobileQr: true,
    supportsMultiplier: false,
    descriptionAr: 'أرصدة التانكات الرئيسية وخزانات الصالة والخامات الوسيطة والباليتات المرحّلة تحت التشغيل عند تاريخ القطع.',
    descriptionEn: 'Pre-existing bulk liquid tanks, floor liquid vessels, and staged WIP materials carried over at cutover.',
    checklistAr: ['أحجام التانكات والخزانات باللتر/كجم', 'تكلفة اللتر/الوحدة لكل خلطة وسيطة', 'رقم التشغيلة والملاحظات'],
    checklistEn: ['Tank & vessel volumes (L/kg)', 'Unit cost per intermediate recipe', 'Batch reference & notes'],
  },
  {
    id: 'finished_goods',
    routeTabId: 'ob_finished_goods',
    phase: 3,
    group: 'inventory',
    labelAr: 'المنتج التام وكافة خيارات التعبئة',
    labelEn: 'Finished Goods & All Packs',
    shortLabelAr: 'المنتج التام',
    shortLabelEn: 'Finished Goods',
    glAccounts: ['1020203'],
    supportsMobileQr: true,
    supportsMultiplier: true,
    descriptionAr: 'جميع المنتجات التامة بكافة خيارات التعبئة (Packaging Options) باستخدام حاسبة الضرب التفاعلية (باليت × كرتونة + فرط).',
    descriptionEn: 'Every finished product across all packaging options with multi-pair multiplier counting (pallets × cartons + loose).',
    checklistAr: ['عرض كافة خيارات التعبئة لكل منتج', 'حفظ أزواج الضرب التفصيلية للمراجعة', 'المستودع وتكلفة الوحدة الكبرى'],
    checklistEn: ['All packaging options per product', 'Saved breakdown pairs for audit', 'Warehouse & cost per large unit'],
  },
  {
    id: 'clients',
    routeTabId: 'ob_clients',
    phase: 4,
    group: 'partners',
    labelAr: 'العملاء والفواتير المفتوحة قبل النظام',
    labelEn: 'Clients & Open Invoices',
    shortLabelAr: 'العملاء',
    shortLabelEn: 'Clients',
    glAccounts: ['1020301', '2020205'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'إدخال الفواتير وإذون التسليم غير المسددة قبل تاريخ القطع (لأعمار الديون والسداد الجزئي) + الدفعات المقدمة من العملاء.',
    descriptionEn: 'Individual unpaid pre-ERP invoices/DNs (for aging & partial allocations in #dues_tracking) plus customer advances.',
    checklistAr: ['فواتير وأذون تسليم غير مسددة بتاريخها الأصلي', 'الدفعات المقدمة من العملاء → 2020205', 'عدم تكرار الرصيد بكشف الحساب'],
    checklistEn: ['Unpaid pre-ERP invoices with original dates', 'Customer advances → 2020205', 'Zero double-counting in statements'],
  },
  {
    id: 'suppliers',
    routeTabId: 'ob_suppliers',
    phase: 4,
    group: 'partners',
    labelAr: 'الموردون والفواتير المستحقة قبل النظام',
    labelEn: 'Suppliers & Open Bills',
    shortLabelAr: 'الموردون',
    shortLabelEn: 'Suppliers',
    glAccounts: ['2020101', '2020102', '1020407'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'فواتير الموردين غير المسددة (خامات 2020101 / خدمات 2020102) لتتبع الاستحقاقات والسداد الجزئي + الدفعات المقدمة للموردين.',
    descriptionEn: 'Unpaid pre-ERP supplier bills/GRNs (raw 2020101 / service 2020102) for aging & partial payments plus supplier advances.',
    checklistAr: ['توجيه تلقائي لموردي الخامات/الخدمات', 'فواتير ومطالبات مفتوحة بتاريخ استحقاقها', 'دفعات مقدمة للموردين → 1020407'],
    checklistEn: ['Auto-routed raw vs service payable GL', 'Open bills with original due dates', 'Supplier advances → 1020407'],
  },
  {
    id: 'staff_custodies',
    routeTabId: 'ob_staff_custodies',
    phase: 4,
    group: 'partners',
    labelAr: 'عهد وسلف الموظفين',
    labelEn: 'Staff Custodies & Loans',
    shortLabelAr: 'العهد والسلف',
    shortLabelEn: 'Custodies',
    glAccounts: ['1020401', '1020402'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'العهد النقدية المفتوحة والسلف الشخصية على الموظفين والعمال القابلة للتسوية لاحقاً داخل النظام.',
    descriptionEn: 'Open employee custodies and staff loans seeded for normal in-app settlement.',
    checklistAr: ['العهد المفتوحة → 1020401', 'السلف الشخصية → 1020402', 'ربط كل سجل بالموظف وتاريخ الصرف'],
    checklistEn: ['Open custodies → 1020401', 'Staff loans → 1020402', 'Linked to employee & issue date'],
  },
  {
    id: 'staff_leaves',
    routeTabId: 'ob_staff_leaves',
    phase: 4,
    group: 'partners',
    labelAr: 'رصيد الإجازات السنوية المرحّل (التزام مستحق)',
    labelEn: 'Staff Annual Leave Carryover (Liability)',
    shortLabelAr: 'الإجازات المرحّلة',
    shortLabelEn: 'Leave Carryover',
    glAccounts: ['2020306'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'رصيد الإجازات السنوية المرحّل من العام السابق لكل موظف (للتعويض المالي فقط). يُثبت كالتزام افتتاحي في حساب 2020306 مقابل 20105 بقيمة (الأساسي ÷ 30 × الأيام)، وعند الصرف لاحقاً يُقفل الالتزام وتُحمّل فقط زيادة الراتب على مصروف الرواتب.',
    descriptionEn: 'Prior-year unused Annual leave days per employee (encash-only). Booked as an opening liability in 2020306 vs 20105 at cutover (Base/30 × days). On later encashment after a raise, Payroll clears 2020306 and expenses only the raise variance.',
    checklistAr: ['إجازات سنوية فقط (ليست عارضة أو مرضية)', 'تُرحّل كالتزام افتتاحي → 2020306 مقابل 20105', 'عند الصرف بعد زيادة راتب يُحمّل الفرق فقط على المصروف'],
    checklistEn: ['Annual leave only (not casual or sick)', 'Booked as opening liability → 2020306 vs 20105', 'Future encashment clears 2020306; only raise delta expensed'],
  },
  {
    id: 'balance_sheet',
    routeTabId: 'ob_balance_sheet',
    phase: 5,
    group: 'closing',
    labelAr: 'الأصول الثابتة وحقوق الملكية والتسلسلات',
    labelEn: 'Balance Sheet, Equity & Serials',
    shortLabelAr: 'الميزانية والإقفال',
    shortLabelEn: 'BS & Closing',
    glAccounts: ['101*', '10204*', '201*', '202*', '203*'],
    supportsMobileQr: false,
    supportsMultiplier: false,
    descriptionAr: 'الأصول الثابتة ومجمعات الإهلاك، الضرائب، التأمينات، المصروفات المستحقة، رأس المال، الأرباح المرحلة، وبداية ترقيم المستندات.',
    descriptionEn: 'Fixed assets, accum. depreciation, taxes, accruals, equity, partners current accounts, starting serials, and final 20105 zeroing.',
    checklistAr: ['تصفير حساب تسوية الأرصدة الافتتاحية 20105 إلى 0.00', 'تهيئة بداية ترقيم الفواتير والإذون والأوامر', 'اعتماد وإقفال فترة القطع'],
    checklistEn: ['Reconcile Suspense 20105 to 0.00 EGP', 'Set starting document serial counters', 'Final cutover sign-off & module lock'],
  },
];

export const OPENING_TAB_IDS = OPENING_BALANCE_TABS.map((t) => t.id);
export const OPENING_ROUTE_TAB_IDS = OPENING_BALANCE_TABS.map((t) => t.routeTabId);

export function toOpeningRouteTabId(domainId) {
  const clean = String(domainId || '').trim();
  if (!clean) return '';
  if (clean.startsWith('ob_')) return OPENING_ROUTE_TAB_IDS.includes(clean) ? clean : '';
  const candidate = `ob_${clean}`;
  return OPENING_ROUTE_TAB_IDS.includes(candidate) ? candidate : '';
}

export function fromOpeningRouteTabId(routeTabId) {
  const clean = String(routeTabId || '').trim();
  if (!clean) return null;
  if (OPENING_TAB_IDS.includes(clean)) return clean;
  if (clean.startsWith('ob_')) {
    const stripped = clean.slice(3);
    return OPENING_TAB_IDS.includes(stripped) ? stripped : null;
  }
  return null;
}

export function isOpeningRouteTab(tabId) {
  const clean = String(tabId || '').trim();
  return clean === 'opening_balances' || OPENING_ROUTE_TAB_IDS.includes(clean);
}

export const OPENING_SESSION_STATUSES = {
  draft: {
    id: 'draft',
    labelAr: 'مسودة',
    labelEn: 'Draft',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  in_progress: {
    id: 'in_progress',
    labelAr: 'قيد الإدخال',
    labelEn: 'In Progress',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  ready_for_review: {
    id: 'ready_for_review',
    labelAr: 'جاهز لمراجعة المدير العام',
    labelEn: 'Ready for Review',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  posted_locked: {
    id: 'posted_locked',
    labelAr: 'معتمد ومُرحّل (مقفل)',
    labelEn: 'Approved & Posted',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
  unlocked_for_edit: {
    id: 'unlocked_for_edit',
    labelAr: 'مفتوح للتعديل (إدارة عامة)',
    labelEn: 'Unlocked for Edit',
    badgeCls: 'bg-violet-50 text-violet-800 border-violet-300',
  },
};

export function isOpeningAdmin(currentUser) {
  if (!currentUser) return false;
  return Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
}

/**
 * Returns deduplicated normalized user identifiers (`uid`, `id`, `authUid`, `email`).
 */
export function getUserIdentifiers(user) {
  const set = new Set();
  if (!user || typeof user !== 'object') return [];
  for (const val of [user.uid, user.authUid, user.id, user.email]) {
    const clean = String(val || '').trim();
    if (clean) {
      set.add(clean);
      set.add(clean.toLowerCase());
    }
  }
  return Array.from(set);
}

/**
 * Returns the list of Opening Balances tab IDs accessible to `currentUser`.
 * Fails closed (`[]`) if `config` is missing/loading for non-General-Admin users.
 */
export function getAssignedOpeningTabs(config, currentUser) {
  if (!currentUser) return [];
  if (isOpeningAdmin(currentUser)) return [...OPENING_TAB_IDS];
  if (!config || config.delegatedAccessEnabled !== true) return [];

  const assignments = config.tabAssignments;
  if (!assignments || typeof assignments !== 'object') return [];

  const userIds = new Set(getUserIdentifiers(currentUser));
  if (userIds.size === 0) return [];

  return OPENING_TAB_IDS.filter((tabId) => {
    const list = assignments[tabId];
    if (!Array.isArray(list) || list.length === 0) return false;
    return list.some((entry) => {
      const clean = String(entry || '').trim();
      return clean && (userIds.has(clean) || userIds.has(clean.toLowerCase()));
    });
  });
}

/**
 * Returns `true` iff `currentUser` may see the Landing Page module and open `#opening_balances`.
 */
export function canAccessOpeningBalancesModule(config, currentUser) {
  return getAssignedOpeningTabs(config, currentUser).length > 0;
}

/**
 * Aggregates DR/CR/Suspense `20105` totals and progress across all 10 opening balance sessions.
 */
export function computeOpeningHubRollup(sessionsMap = {}) {
  let totalDebit = 0;
  let totalCredit = 0;
  let postedTabsCount = 0;
  let readyTabsCount = 0;
  let totalRecordsCompleted = 0;
  let totalRecordsExpected = 0;

  for (const tab of OPENING_BALANCE_TABS) {
    const s = sessionsMap?.[tab.id];
    if (!s) continue;
    totalDebit += Number(s.totalDebitEgp) || 0;
    totalCredit += Number(s.totalCreditEgp) || 0;
    totalRecordsCompleted += Math.max(0, Number(s.completedItems) || 0);
    totalRecordsExpected += Math.max(0, Number(s.totalItems) || 0);
    if (s.status === 'posted_locked') postedTabsCount += 1;
    if (s.status === 'ready_for_review') readyTabsCount += 1;
  }

  const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  totalDebit = r2(totalDebit);
  totalCredit = r2(totalCredit);
  const suspenseBalance20105 = r2(totalDebit - totalCredit);

  return {
    totalDebit,
    totalCredit,
    suspenseBalance20105,
    isBalanced: Math.abs(suspenseBalance20105) < 0.01,
    postedTabsCount,
    readyTabsCount,
    totalTabsCount: OPENING_BALANCE_TABS.length,
    totalRecordsCompleted,
    totalRecordsExpected,
  };
}

/**
 * Idempotently ensures COA account `20105` exists in Firestore `chart_of_accounts`.
 * Intended to be called ONLY by General Admin upon opening the Hub.
 */
export async function ensureOpeningSuspenseAccount(db) {
  const { doc, getDoc, setDoc, serverTimestamp } = await import('firebase/firestore');
  const ref = doc(db, 'chart_of_accounts', OPENING_SUSPENSE_ACCOUNT_CODE);
  const snap = await getDoc(ref);
  if (snap.exists()) return { created: false, id: OPENING_SUSPENSE_ACCOUNT_CODE };

  await setDoc(ref, {
    code: OPENING_SUSPENSE_ACCOUNT_CODE,
    nameAr: 'تسوية الأرصدة الافتتاحية',
    nameEn: 'Opening Balance Equity / Suspense',
    level: 3,
    type: 'sub',
    parentCode: '201',
    statement: 'balance_sheet',
    reportCategory: 'equity',
    statementEffect: 'add',
    nature: 'credit',
    cashFlowCategory: 'financing',
    subType: 'equity',
    requiresCostCenter: false,
    displayOrder: 52.5,
    descriptionAr: 'حساب تسوية مؤقت لترحيل الأرصدة الافتتاحية على مراحل؛ يجب أن يصفّر إلى 0.00 بعد اكتمال القيد الافتتاحي',
    descriptionEn: 'Temporary balancing account for staged opening balance posting; reconciles to 0.00 once all opening balance tabs are posted',
    isSystemAccount: true,
    createdAt: serverTimestamp(),
  });
  return { created: true, id: OPENING_SUSPENSE_ACCOUNT_CODE };
}

/**
 * Idempotently ensures COA account `2020306` (Accrued Leave Carryover) exists in Firestore `chart_of_accounts`.
 */
export async function ensureOpeningLeaveLiabilityAccount(db) {
  const { doc, getDoc, setDoc, serverTimestamp } = await import('firebase/firestore');
  const ref = doc(db, 'chart_of_accounts', OPENING_LEAVE_LIABILITY_ACCOUNT_CODE);
  const snap = await getDoc(ref);
  if (snap.exists()) return { created: false, id: OPENING_LEAVE_LIABILITY_ACCOUNT_CODE };

  await setDoc(ref, {
    code: OPENING_LEAVE_LIABILITY_ACCOUNT_CODE,
    nameAr: 'مخصص رصيد الإجازات المرحّل',
    nameEn: 'Accrued Leave Carryover',
    level: 4,
    type: 'sub',
    parentCode: '20203',
    statement: 'balance_sheet',
    reportCategory: 'current_liabilities',
    statementEffect: 'add',
    nature: 'credit',
    cashFlowCategory: 'operating',
    subType: 'accrual',
    requiresCostCenter: false,
    displayOrder: 58.5,
    descriptionAr: 'التزام مستحق لمقابل الإجازات السنوية المرحّلة من سنوات سابقة (يُقفل عند الصرف في الرواتب مع تحميل أي فرق زيادة راتب فقط على المصروف)',
    descriptionEn: 'Accrued liability for prior-year encashable Annual leave carryover (cleared on Payroll encashment; only salary raise variance is expensed)',
    isSystemAccount: true,
    createdAt: serverTimestamp(),
  });
  return { created: true, id: OPENING_LEAVE_LIABILITY_ACCOUNT_CODE };
}
