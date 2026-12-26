/**
 * Pure shared Custom Events & Condition Engine for Al-Tawoos ERP.
 * Zero Firebase SDK imports — safe for Vite client bundle, Cloud Functions, and Node tests.
 * Keep in sync with functions/system/customEventsCore.js.
 */

export const CUSTOM_EVENT_ENTITIES = [
  {
    collection: 'purchase_orders',
    module: 'purchases',
    defaultTab: 'orders',
    labelAr: 'أوامر الشراء (PO)',
    labelEn: 'Purchase Orders (PO)',
    docNumberField: 'poNumber',
    suggestedFields: ['status', 'totalAmount', 'currency', 'supplierName', 'paymentTerms', 'createdAt', 'expectedDeliveryDate', 'isTaxOfficial'],
  },
  {
    collection: 'goods_receipts',
    module: 'purchases',
    defaultTab: 'receipts',
    labelAr: 'أذون استلام الخامات (GRN)',
    labelEn: 'Goods Receipts (GRN)',
    docNumberField: 'grnNumber',
    suggestedFields: ['status', 'totalValue', 'supplierName', 'warehouseId', 'poNumber', 'receiptDate', 'createdAt'],
  },
  {
    collection: 'stock_transfers',
    module: 'purchases',
    defaultTab: 'transfers',
    labelAr: 'التحويلات المخزنية (TRN)',
    labelEn: 'Stock Transfers (TRN)',
    docNumberField: 'transferNumber',
    suggestedFields: ['status', 'fromWarehouseId', 'toWarehouseId', 'totalQty', 'requestedBy', 'createdAt'],
  },
  {
    collection: 'stock_counts',
    module: 'purchases',
    defaultTab: 'stock_count',
    labelAr: 'الجرد المخزني',
    labelEn: 'Stock Counts',
    docNumberField: 'sessionNumber',
    suggestedFields: ['status', 'warehouseId', 'varianceCount', 'totalVarianceValue', 'createdAt'],
  },
  {
    collection: 'sales_orders',
    module: 'sales',
    defaultTab: 'sales_orders',
    labelAr: 'أوامر البيع',
    labelEn: 'Sales Orders',
    docNumberField: 'orderNumber',
    suggestedFields: ['status', 'totalAmount', 'netTotal', 'clientName', 'branchName', 'isTaxOfficial', 'deliveryDate', 'createdAt'],
  },
  {
    collection: 'loading_plans',
    module: 'dispatch',
    defaultTab: 'loading_plan',
    labelAr: 'خطط التحميل والرحلات',
    labelEn: 'Loading Plans & Trips',
    docNumberField: 'tripNumber',
    suggestedFields: ['status', 'vehiclePlate', 'driverName', 'totalCartons', 'dispatchDate', 'createdAt'],
  },
  {
    collection: 'work_orders',
    module: 'production',
    defaultTab: 'work_orders',
    labelAr: 'أوامر التشغيل والإنتاج',
    labelEn: 'Work Orders',
    docNumberField: 'workOrderNumber',
    suggestedFields: ['status', 'productName', 'targetQty', 'producedQty', 'lineName', 'createdAt'],
  },
  {
    collection: 'finished_goods_inward',
    module: 'production',
    defaultTab: 'fg_inward',
    labelAr: 'استلام المنتج التام (FG)',
    labelEn: 'FG Inward',
    docNumberField: 'transferNumber',
    suggestedFields: ['status', 'totalCartons', 'palletCount', 'productName', 'createdAt'],
  },
  {
    collection: 'faulty_fg_returns',
    module: 'production',
    defaultTab: 'faulty_fg',
    labelAr: 'مرتجع / معيب المنتج التام',
    labelEn: 'Faulty FG Returns',
    docNumberField: 'returnNumber',
    suggestedFields: ['status', 'qty', 'reason', 'productName', 'createdAt'],
  },
  {
    collection: 'liquid_tanks',
    module: 'production',
    defaultTab: 'liquid_tanks',
    labelAr: 'خزانات السوائل',
    labelEn: 'Liquid Tanks',
    docNumberField: 'batchNumber',
    suggestedFields: ['status', 'qaStatus', 'tankCode', 'volumeLiters', 'createdAt'],
  },
  {
    collection: 'cash_transactions',
    module: 'finance',
    defaultTab: 'cash_safes',
    labelAr: 'إذون الخزينة النقدية',
    labelEn: 'Cash Safe Vouchers',
    docNumberField: 'voucherNumber',
    suggestedFields: ['status', 'type', 'amount', 'currency', 'safeId', 'counterpartyName', 'category', 'createdAt'],
  },
  {
    collection: 'bank_transactions',
    module: 'finance',
    defaultTab: 'banks',
    labelAr: 'المعاملات البنكية والشيكات',
    labelEn: 'Bank Transactions & Cheques',
    docNumberField: 'txNumber',
    suggestedFields: ['status', 'type', 'amount', 'currency', 'bankAccountId', 'chequeNumber', 'dueDate', 'counterpartyName', 'createdAt'],
  },
  {
    collection: 'custodies',
    module: 'finance',
    defaultTab: 'custodies',
    labelAr: 'العهد والسلف',
    labelEn: 'Custodies & Advances',
    docNumberField: 'custodyNumber',
    suggestedFields: ['status', 'type', 'amount', 'remainingAmount', 'holderName', 'dueDate', 'issuedAt', 'createdAt'],
  },
  {
    collection: 'journal_entries',
    module: 'finance',
    defaultTab: 'coa',
    labelAr: 'قيود اليومية العامة (JE)',
    labelEn: 'Journal Entries (JE)',
    docNumberField: 'entryNumber',
    suggestedFields: ['status', 'sourceType', 'totalDebit', 'totalCredit', 'isTaxOfficial', 'entryDate', 'createdAt'],
  },
  {
    collection: 'employees',
    module: 'hr',
    defaultTab: 'employees',
    labelAr: 'الموظفين',
    labelEn: 'Employees',
    docNumberField: 'employeeCode',
    suggestedFields: ['status', 'departmentId', 'jobTitle', 'contractEndDate', 'nationalIdExpiry', 'healthCertExpiry', 'isActive', 'createdAt'],
  },
  {
    collection: 'hr_insurance_records',
    module: 'hr',
    defaultTab: 'hr_insurance',
    labelAr: 'سجلات التأمينات الاجتماعية',
    labelEn: 'Social Insurance Records',
    docNumberField: 'insuranceNumber',
    suggestedFields: ['status', 'employeeId', 'employeeNameAr', 'insurableWage', 'startDate', 'endDate', 'form1Submitted', 'form6Submitted', 'createdAt'],
  },
  {
    collection: 'hr_attendance_logs',
    module: 'hr',
    defaultTab: 'hr_attendance',
    labelAr: 'سجلات الحضور والإضافي',
    labelEn: 'Attendance & Overtime Logs',
    docNumberField: 'id',
    suggestedFields: ['type', 'employeeId', 'employeeNameAr', 'date', 'lateMinutesNet', 'overtimeHours', 'effectiveOvertimeHours', 'unpaidAbsenceDays', 'createdAt'],
  },
  {
    collection: 'hr_leave_requests',
    module: 'hr',
    defaultTab: 'hr_attendance',
    labelAr: 'طلبات الإجازات',
    labelEn: 'Leave Requests',
    docNumberField: 'id',
    suggestedFields: ['status', 'leaveType', 'employeeId', 'employeeNameAr', 'startDate', 'endDate', 'daysCount', 'decidedByName', 'createdAt'],
  },
  {
    collection: 'hr_kpi_records',
    module: 'hr',
    defaultTab: 'hr_attendance',
    labelAr: 'تقييمات مؤشرات الأداء (KPIs)',
    labelEn: 'KPI Scorecards',
    docNumberField: 'id',
    suggestedFields: ['status', 'scope', 'periodKey', 'employeeNameAr', 'departmentNameAr', 'overallScore', 'ratingTier', 'createdAt'],
  },
  {
    collection: 'hr_payroll_runs',
    module: 'hr',
    defaultTab: 'hr_payroll',
    labelAr: 'مسيرات الرواتب الشهرية',
    labelEn: 'Monthly Payroll Runs',
    docNumberField: 'id',
    suggestedFields: ['status', 'monthKey', 'totals.employeeCount', 'totals.totalNetPay', 'totals.totalSiPayable', 'cashPaid', 'bankPaid', 'journalEntryId', 'createdAt'],
  },
  {
    collection: 'hr_salary_adjustments',
    module: 'hr',
    defaultTab: 'hr_attendance',
    labelAr: 'الخصومات والمكافآت',
    labelEn: 'Salary Deductions & Awards',
    docNumberField: 'id',
    suggestedFields: ['status', 'kind', 'valueMode', 'value', 'monthKey', 'employeeNameAr', 'reason', 'createdByName', 'createdAt'],
  },
  {
    collection: 'clients',
    module: 'sales',
    defaultTab: 'clients',
    labelAr: 'العملاء',
    labelEn: 'Clients',
    docNumberField: 'code',
    suggestedFields: ['status', 'name', 'creditLimit', 'balance', 'segmentId', 'isActive', 'createdAt'],
  },
  {
    collection: 'suppliers',
    module: 'purchases',
    defaultTab: 'suppliers',
    labelAr: 'الموردين',
    labelEn: 'Suppliers',
    docNumberField: 'code',
    suggestedFields: ['status', 'name', 'balance', 'currency', 'isActive', 'createdAt'],
  },
  {
    collection: 'items',
    module: 'purchases',
    defaultTab: 'items',
    labelAr: 'الأصناف والخامات',
    labelEn: 'Items & Raw Materials',
    docNumberField: 'sku',
    suggestedFields: ['status', 'name', 'category', 'currentStock', 'reorderLevel', 'minStock', 'unitCost', 'createdAt'],
  },
];

export const CUSTOM_EVENT_OPERATIONS = [
  { id: 'any', labelAr: 'أي عملية', labelEn: 'Any Change' },
  { id: 'create', labelAr: 'إنشاء جديد', labelEn: 'Created' },
  { id: 'update', labelAr: 'تعديل / تحديث', labelEn: 'Updated' },
  { id: 'approve', labelAr: 'اعتماد / تأكيد', labelEn: 'Approved / Confirmed' },
  { id: 'reverse', labelAr: 'عكس / إلغاء / رفض', labelEn: 'Reversed / Cancelled / Rejected' },
  { id: 'delete', labelAr: 'حذف / أرشفة', labelEn: 'Deleted / Archived' },
  { id: 'custom_keyword', labelAr: 'كلمة مفتاحية مخصصة', labelEn: 'Custom Action Keyword' },
];

export const CUSTOM_EVENT_OPERATORS = [
  { id: 'eq', labelAr: 'يساوي (=)', labelEn: 'Equals (=)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Case-insensitive text, number, or boolean match (e.g. approved, true, 100).', hintAr: 'مطابقة نص (غير حساس لحالة الأحرف) أو رقم أو قيمة منطقية.' },
  { id: 'neq', labelAr: 'لا يساوي (!=)', labelEn: 'Not Equals (!=)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Matches when the field does not equal the given value.', hintAr: 'يتطابق عندما لا تساوي قيمة الحقل القيمة المحددة.' },
  { id: 'gt', labelAr: 'أكبر من (>)', labelEn: 'Greater Than (>)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Numeric comparison (e.g. amount > 50000).', hintAr: 'مقارنة رقمية (مثال: amount > 50000).' },
  { id: 'gte', labelAr: 'أكبر أو يساوي (>=)', labelEn: 'Greater or Equal (>=)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Numeric comparison (e.g. amount >= 50000).', hintAr: 'مقارنة رقمية (مثال: amount >= 50000).' },
  { id: 'lt', labelAr: 'أقل من (<)', labelEn: 'Less Than (<)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Numeric comparison (e.g. currentStock < 100).', hintAr: 'مقارنة رقمية (مثال: currentStock < 100).' },
  { id: 'lte', labelAr: 'أقل أو يساوي (<=)', labelEn: 'Less or Equal (<=)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Numeric comparison (e.g. remainingAmount <= 0).', hintAr: 'مقارنة رقمية (مثال: remainingAmount <= 0).' },
  { id: 'contains', labelAr: 'يحتوي على', labelEn: 'Contains', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Substring match for text or element match for arrays.', hintAr: 'بحث نصي جزئي أو وجود عنصر داخل مصفوفة.' },
  { id: 'not_contains', labelAr: 'لا يحتوي على', labelEn: 'Does Not Contain', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Matches when text/array does not include the value.', hintAr: 'يتطابق عندما لا يحتوي النص أو المصفوفة على القيمة.' },
  { id: 'in', labelAr: 'ضمن القائمة', labelEn: 'In List (comma-sep)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Comma-separated list (e.g. open, partial, overdue).', hintAr: 'قائمة مفصولة بفواصل (مثال: open, partial, overdue).' },
  { id: 'not_in', labelAr: 'ليس ضمن القائمة', labelEn: 'Not In List (comma-sep)', needsValue: true, recordOnly: false, dateOnly: false, hintEn: 'Excludes comma-separated values (e.g. closed, cancelled, settled).', hintAr: 'يستثني القيم المفصولة بفواصل (مثال: closed, cancelled).' },
  { id: 'is_empty', labelAr: 'فارغ / غير موجود', labelEn: 'Is Empty', needsValue: false, recordOnly: false, dateOnly: false, hintEn: 'Matches null, undefined, "", or empty arrays.', hintAr: 'يتطابق مع القيم الفارغة أو غير الموجودة.' },
  { id: 'is_not_empty', labelAr: 'غير فارغ', labelEn: 'Is Not Empty', needsValue: false, recordOnly: false, dateOnly: false, hintEn: 'Matches any non-empty value.', hintAr: 'يتطابق مع أي قيمة غير فارغة.' },
  { id: 'changed', labelAr: 'تغيرت قيمته', labelEn: 'Value Changed', needsValue: false, recordOnly: true, dateOnly: false, hintEn: 'Instant Activity only: fires if before != after.', hintAr: 'للأحداث الفورية فقط: ينطلق إذا تغيرت القيمة بين قبل وبعد.' },
  { id: 'changed_to', labelAr: 'تغيرت قيمته إلى', labelEn: 'Changed To', needsValue: true, recordOnly: true, dateOnly: false, hintEn: 'Instant Activity only: fires if before != value AND after == value.', hintAr: 'للأحداث الفورية فقط: ينطلق عند تغير القيمة تحديداً إلى القيمة المطلوبة.' },
  { id: 'older_than_hours', labelAr: 'أقدم من (ساعات)', labelEn: 'Older Than (Hours)', needsValue: true, recordOnly: false, dateOnly: true, hintEn: 'Date field is more than N hours in the past (e.g. 48).', hintAr: 'تاريخ الحقل أقدم من عدد ساعات محدد (مثال: 48).' },
  { id: 'older_than_days', labelAr: 'أقدم من (أيام)', labelEn: 'Older Than (Days)', needsValue: true, recordOnly: false, dateOnly: true, hintEn: 'Date field is more than N days in the past (e.g. 7).', hintAr: 'تاريخ الحقل أقدم من عدد أيام محدد (مثال: 7).' },
  { id: 'expires_within_days', labelAr: 'ينتهي خلال (أيام)', labelEn: 'Expires Within (Days)', needsValue: true, recordOnly: false, dateOnly: true, hintEn: 'Future/past expiry date is <= N days from now (e.g. 30).', hintAr: 'تاريخ الانتهاء متبقٍ عليه أقل من أو يساوي N يوم (مثال: 30).' },
];

export const CUSTOM_EVENT_RECIPES = [
  {
    id: 'high_value_bank_tx',
    labelAr: 'معاملة بنكية >= 50,000',
    labelEn: 'High-Value Bank Tx >= 50,000',
    preset: {
      labelAr: 'معاملة بنكية كبيرة (>= 50,000)',
      labelEn: 'High-Value Bank Transaction (>= 50,000)',
      module: 'finance',
      kind: 'action_required',
      triggerType: 'record_activity',
      collection: 'bank_transactions',
      operation: 'any',
      operationKeyword: '',
      matchMode: 'ALL',
      conditions: [{ field: 'amount', operator: 'gte', value: '50000' }],
      targetTab: 'banks',
      targetModule: 'finance',
      titleTemplateAr: 'معاملة بنكية عالية القيمة: {{docNumber}}',
      titleTemplateEn: 'High-Value Bank Tx: {{docNumber}}',
      messageTemplateAr: 'قام {{actorName}} بتسجيل/تحديث معاملة بقيمة {{amount}} ({{status}})',
      messageTemplateEn: '{{actorName}} recorded/updated tx of {{amount}} ({{status}})',
      defaultIncludeGeneralAdmins: true,
    },
  },
  {
    id: 'po_changed_approved',
    labelAr: 'تحول أمر شراء إلى معتمد',
    labelEn: 'PO Status Changed to Approved',
    preset: {
      labelAr: 'اعتماد أمر شراء (PO)',
      labelEn: 'PO Changed to Approved',
      module: 'purchases',
      kind: 'notification',
      triggerType: 'record_activity',
      collection: 'purchase_orders',
      operation: 'any',
      operationKeyword: '',
      matchMode: 'ALL',
      conditions: [{ field: 'status', operator: 'changed_to', value: 'approved' }],
      targetTab: 'orders',
      targetModule: 'purchases',
      titleTemplateAr: 'تم اعتماد أمر الشراء {{docNumber}}',
      titleTemplateEn: 'PO Approved: {{docNumber}}',
      messageTemplateAr: 'بواسطة {{actorName}} — الإجمالي: {{totalAmount}} {{currency}}',
      messageTemplateEn: 'By {{actorName}} — Total: {{totalAmount}} {{currency}}',
      defaultIncludeGeneralAdmins: true,
    },
  },
  {
    id: 'daily_overdue_custodies',
    labelAr: 'يومياً: عهد مفتوحة > 7 أيام',
    labelEn: 'Daily: Open Custodies > 7 Days',
    preset: {
      labelAr: 'عهد مفتوحة تجاوزت 7 أيام',
      labelEn: 'Open Custodies Older Than 7 Days',
      module: 'finance',
      kind: 'action_required',
      triggerType: 'scheduled_condition',
      collection: 'custodies',
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
      matchMode: 'ALL',
      conditions: [
        { field: 'status', operator: 'not_in', value: 'settled, closed, cancelled, reversed' },
        { field: 'createdAt', operator: 'older_than_days', value: '7' },
      ],
      targetTab: 'custodies',
      targetModule: 'finance',
      titleTemplateAr: 'تنبيه عهد متأخرة ({{matchCount}})',
      titleTemplateEn: 'Overdue Custodies Alert ({{matchCount}})',
      messageTemplateAr: 'يوجد {{matchCount}} عهدة مفتوحة منذ أكثر من 7 أيام: {{matchedDocs}}',
      messageTemplateEn: '{{matchCount}} custodies open for >7 days: {{matchedDocs}}',
      defaultIncludeGeneralAdmins: true,
    },
  },
  {
    id: 'daily_expiring_hr_docs',
    labelAr: 'يومياً: انتهاء مستندات موظفين خلال 30 يوم',
    labelEn: 'Daily: Expiring Employee Docs <= 30d',
    preset: {
      labelAr: 'قرب انتهاء هوية موظفين (30 يوم)',
      labelEn: 'Employee ID Expiring Within 30 Days',
      module: 'hr',
      kind: 'notification',
      triggerType: 'scheduled_condition',
      collection: 'employees',
      scheduleHour: 9,
      scheduleDays: [0, 1, 2, 3, 4],
      deliveryMode: 'summary',
      matchMode: 'ALL',
      conditions: [
        { field: 'isActive', operator: 'neq', value: 'false' },
        { field: 'nationalIdExpiry', operator: 'expires_within_days', value: '30' },
      ],
      targetTab: 'employees',
      targetModule: 'master_data',
      titleTemplateAr: 'مستندات موظفين تقترب من الانتهاء ({{matchCount}})',
      titleTemplateEn: 'Employee Docs Expiring Soon ({{matchCount}})',
      messageTemplateAr: 'عدد {{matchCount}} موظف ينتهي إثبات هويتهم خلال 30 يوماً: {{matchedDocs}}',
      messageTemplateEn: '{{matchCount}} employee(s) have ID expiring within 30 days: {{matchedDocs}}',
      defaultIncludeGeneralAdmins: true,
    },
  },
];

export function getEntityMeta(collectionName) {
  return CUSTOM_EVENT_ENTITIES.find((e) => e.collection === collectionName) || null;
}

export function getNestedValue(obj, path) {
  if (!obj || typeof obj !== 'object' || !path) return undefined;
  const parts = String(path).trim().split('.').filter(Boolean);
  let curr = obj;
  for (const part of parts) {
    if (curr === null || curr === undefined || typeof curr !== 'object') return undefined;
    curr = curr[part];
  }
  return curr;
}

function parseToMillis(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') {
    const ms = val.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val?.seconds === 'number') {
    return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function toScalarEqual(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    const ba = a === true || String(a).toLowerCase() === 'true';
    const bb = b === true || String(b).toLowerCase() === 'true';
    return ba === bb;
  }
  const na = Number(a);
  const nb = Number(b);
  if (
    String(a).trim() !== '' &&
    String(b).trim() !== '' &&
    Number.isFinite(na) &&
    Number.isFinite(nb)
  ) {
    return na === nb;
  }
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function isEmptyVal(val) {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function parseListValue(raw) {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function matchesAuditOperation(operation = 'any', actionStr = '', keyword = '') {
  const op = String(operation || 'any').toLowerCase().trim();
  const act = String(actionStr || '').toLowerCase();
  if (op === 'any' || op === '') return true;
  if (op === 'custom_keyword') {
    const kw = String(keyword || '').toLowerCase().trim();
    return kw ? act.includes(kw) : true;
  }
  if (op === 'create') return /(create|add|insert|new|post|issue|register)/.test(act);
  if (op === 'update') return /(update|edit|modify|save|patch|upsert|align|set)/.test(act);
  if (op === 'approve') return /(approve|confirm|accept|authorize|finalize|sign)/.test(act);
  if (op === 'reverse') return /(reverse|cancel|reject|void|undo|rollback)/.test(act);
  if (op === 'delete') return /(delete|remove|archive|trash|soft_delete|purge)/.test(act);
  return true;
}

export function evaluateCondition(cond, { record = {}, before = null, nowMs = Date.now() } = {}) {
  const field = String(cond?.field || '').trim();
  const operator = String(cond?.operator || 'eq').trim();
  const expectedRaw = cond?.value ?? '';

  if (!field) {
    return { passed: true, field, operator, actualValue: undefined, beforeValue: undefined, reason: 'No field specified' };
  }

  const actualValue = getNestedValue(record, field);
  const beforeValue = before ? getNestedValue(before, field) : undefined;
  let passed = false;

  switch (operator) {
    case 'eq':
      passed = toScalarEqual(actualValue, expectedRaw);
      break;
    case 'neq':
      passed = !toScalarEqual(actualValue, expectedRaw);
      break;
    case 'gt': {
      const a = Number(actualValue);
      const b = Number(expectedRaw);
      passed = !isEmptyVal(actualValue) && Number.isFinite(a) && Number.isFinite(b) && a > b;
      break;
    }
    case 'gte': {
      const a = Number(actualValue);
      const b = Number(expectedRaw);
      passed = !isEmptyVal(actualValue) && Number.isFinite(a) && Number.isFinite(b) && a >= b;
      break;
    }
    case 'lt': {
      const a = Number(actualValue);
      const b = Number(expectedRaw);
      passed = !isEmptyVal(actualValue) && Number.isFinite(a) && Number.isFinite(b) && a < b;
      break;
    }
    case 'lte': {
      const a = Number(actualValue);
      const b = Number(expectedRaw);
      passed = !isEmptyVal(actualValue) && Number.isFinite(a) && Number.isFinite(b) && a <= b;
      break;
    }
    case 'contains': {
      const needle = String(expectedRaw).trim().toLowerCase();
      if (Array.isArray(actualValue)) {
        passed = actualValue.some((item) => String(item).trim().toLowerCase().includes(needle));
      } else {
        passed = String(actualValue ?? '').toLowerCase().includes(needle);
      }
      break;
    }
    case 'not_contains': {
      const needle = String(expectedRaw).trim().toLowerCase();
      if (Array.isArray(actualValue)) {
        passed = !actualValue.some((item) => String(item).trim().toLowerCase().includes(needle));
      } else {
        passed = !String(actualValue ?? '').toLowerCase().includes(needle);
      }
      break;
    }
    case 'in': {
      const list = parseListValue(expectedRaw);
      passed = !isEmptyVal(actualValue) && list.includes(String(actualValue).trim().toLowerCase());
      break;
    }
    case 'not_in': {
      const list = parseListValue(expectedRaw);
      passed = isEmptyVal(actualValue) || !list.includes(String(actualValue).trim().toLowerCase());
      break;
    }
    case 'is_empty':
      passed = isEmptyVal(actualValue);
      break;
    case 'is_not_empty':
      passed = !isEmptyVal(actualValue);
      break;
    case 'changed':
      passed = before !== null && before !== undefined && !toScalarEqual(beforeValue, actualValue);
      break;
    case 'changed_to':
      passed =
        before !== null &&
        before !== undefined &&
        !toScalarEqual(beforeValue, actualValue) &&
        toScalarEqual(actualValue, expectedRaw);
      break;
    case 'older_than_hours': {
      const ms = parseToMillis(actualValue);
      const hrs = Number(expectedRaw);
      passed = ms !== null && Number.isFinite(hrs) && (nowMs - ms) >= hrs * 3600_000;
      break;
    }
    case 'older_than_days': {
      const ms = parseToMillis(actualValue);
      const days = Number(expectedRaw);
      passed = ms !== null && Number.isFinite(days) && (nowMs - ms) >= days * 86400_000;
      break;
    }
    case 'expires_within_days': {
      const ms = parseToMillis(actualValue);
      const days = Number(expectedRaw);
      passed = ms !== null && Number.isFinite(days) && (ms - nowMs) <= days * 86400_000;
      break;
    }
    default:
      passed = false;
  }

  return {
    passed,
    field,
    operator,
    expectedValue: expectedRaw,
    actualValue,
    beforeValue,
  };
}

export function evaluateConditionGroup(conditions = [], matchMode = 'ALL', ctx = {}) {
  const cleanConditions = (Array.isArray(conditions) ? conditions : []).filter(
    (c) => c && String(c.field || '').trim()
  );
  if (cleanConditions.length === 0) {
    return { matched: true, results: [] };
  }
  const results = cleanConditions.map((cond) => evaluateCondition(cond, ctx));
  const mode = String(matchMode || 'ALL').toUpperCase() === 'ANY' ? 'ANY' : 'ALL';
  const matched = mode === 'ANY' ? results.some((r) => r.passed) : results.every((r) => r.passed);
  return { matched, results };
}

function formatTemplateValue(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? val.toLocaleString('en-US') : '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val?.toDate === 'function') return val.toDate().toISOString().slice(0, 10);
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function renderEventTemplate(template = '', context = {}) {
  const str = String(template || '');
  if (!str) return '';
  return str.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, rawKey) => {
    const direct = getNestedValue(context, rawKey);
    if (direct !== undefined) return formatTemplateValue(direct);
    if (context?.record) {
      const fromRecord = getNestedValue(context.record, rawKey);
      if (fromRecord !== undefined) return formatTemplateValue(fromRecord);
    }
    return '';
  });
}

export function slugifyEventKey(label = '') {
  const base = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const safe = base || `evt_${Date.now().toString().slice(-6)}`;
  return safe.startsWith('custom_') ? safe : `custom_${safe}`;
}

export function normalizeCustomEvent(raw = {}) {
  const entityMeta = getEntityMeta(raw.collection) || CUSTOM_EVENT_ENTITIES[0];
  const labelEn = String(raw.labelEn || raw.labelAr || '').trim() || 'Custom Event';
  const labelAr = String(raw.labelAr || raw.labelEn || '').trim() || labelEn;
  const key = slugifyEventKey(raw.key || labelEn);
  const triggerType = raw.triggerType === 'scheduled_condition' ? 'scheduled_condition' : 'record_activity';
  const kind = raw.kind === 'action_required' ? 'action_required' : 'notification';
  const matchMode = String(raw.matchMode || 'ALL').toUpperCase() === 'ANY' ? 'ANY' : 'ALL';
  const deliveryMode = raw.deliveryMode === 'per_record' ? 'per_record' : 'summary';

  const rawHour = Number(raw.scheduleHour);
  const scheduleHour = Number.isFinite(rawHour) ? Math.min(23, Math.max(0, Math.round(rawHour))) : 9;
  const scheduleDays = Array.isArray(raw.scheduleDays) && raw.scheduleDays.length > 0
    ? Array.from(new Set(raw.scheduleDays.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
    : [0, 1, 2, 3, 4];

  const conditions = (Array.isArray(raw.conditions) ? raw.conditions : [])
    .map((c) => ({
      field: String(c?.field || '').trim(),
      operator: String(c?.operator || 'eq').trim(),
      value: c?.value !== undefined && c?.value !== null ? String(c.value) : '',
    }))
    .filter((c) => c.field);

  return {
    key,
    isCustom: true,
    enabled: raw.enabled !== false,
    module: String(raw.module || entityMeta.module || 'purchases'),
    kind,
    labelAr,
    labelEn,
    triggerType,
    collection: entityMeta.collection,
    operation: String(raw.operation || 'any'),
    operationKeyword: String(raw.operationKeyword || '').trim(),
    matchMode,
    conditions,
    scheduleHour,
    scheduleDays,
    deliveryMode,
    targetModule: String(raw.targetModule || entityMeta.module || 'purchases'),
    targetTab: String(raw.targetTab || entityMeta.defaultTab || 'landing'),
    titleTemplateAr: String(raw.titleTemplateAr || labelAr).trim(),
    titleTemplateEn: String(raw.titleTemplateEn || labelEn).trim(),
    messageTemplateAr: String(raw.messageTemplateAr || '{{summary}}').trim(),
    messageTemplateEn: String(raw.messageTemplateEn || '{{summary}}').trim(),
    defaultIncludeGeneralAdmins: raw.defaultIncludeGeneralAdmins !== false,
    updatedAt: new Date().toISOString(),
  };
}
