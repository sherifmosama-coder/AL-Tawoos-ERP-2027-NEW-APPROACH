/**
 * Unified Smart Audience & Workflow Event Routing Engine (Phase 2A)
 *
 * Bridges:
 *  - `departments` + `employees` (isSystemUser, departmentIds[], operationalTags[])
 *  - 3-Layer Permissions (`resolveEffectivePermissions`, `canAccessAction`, `canAccessField`)
 *  - Admin Routing Overrides (`system_config/notifications_config.eventRoutingOverrides`)
 *
 * Consumed by Notifications, Action Required Tasks, Notification Control Center, and Comments (@Department).
 */

import {
  DEFAULT_ROLE_PERMISSIONS,
  resolveEffectivePermissions,
  canAccessAction,
  getPermissionCellMeta,
} from '../config/appArchitecture.js';
import { getRecordDepartmentIds } from './personnelDirectory.js';
import { SMART_WATCHER_DEFINITIONS } from './smartWatchersCore.js';

export const WORKFLOW_MODULE_GROUPS = [
  { id: 'sales', labelAr: 'المبيعات وأوامر البيع', labelEn: 'Sales & Orders' },
  { id: 'dispatch', labelAr: 'خطة التحميل وصرف الشاحنات', labelEn: 'Loading Plan & Truck Dispatch' },
  { id: 'production', labelAr: 'الإنتاج والمنتج التام', labelEn: 'Production & FG' },
  { id: 'purchases', labelAr: 'المشتريات والمخازن', labelEn: 'Purchases & Inventory' },
  { id: 'finance', labelAr: 'المالية والخزائن', labelEn: 'Finance & Safes' },
  { id: 'hr', labelAr: 'الموارد البشرية', labelEn: 'Human Resources (HR)' },
  { id: 'opening_balances', labelAr: 'الأرصدة الافتتاحية', labelEn: 'Opening Balances' },
  { id: 'collaboration', labelAr: 'التعليقات والتعاون', labelEn: 'Comments & Collaboration' },
];

/**
 * Legacy / emitter-specific actionType keys mapped to their canonical SSOT eventKey
 * so every existing client & server emitter automatically obeys the General Admin SSOT
 * without breaking historical Firestore document IDs.
 */
export const WORKFLOW_EVENT_ALIASES = {
  po_approval: 'po_pending_approval',
  stock_transfer_verification: 'stock_transfer_pending_receive',
  fg_inward_verification: 'fg_inward_pending_receipt',
  faulty_fg_floor_confirm: 'faulty_fg_return_logged',
  approve_cash_voucher: 'cash_voucher_pending_approval',
  truck_return_wh_confirm: 'trip_return_expected_warehouse',
  truck_return_accountant_review: 'trip_return_variance_accounting',
};

export function canonicalizeEventKey(rawKey) {
  const clean = String(rawKey || '').trim();
  if (!clean) return '';
  return WORKFLOW_EVENT_ALIASES[clean] || clean;
}

export const WORKFLOW_EVENT_CATALOG = [
  // 1. Sales & Orders
  {
    key: 'sales_order_pending_approval',
    module: 'sales',
    kind: 'action_required',
    labelAr: 'أمر بيع بانتظار الاعتماد',
    labelEn: 'Sales Order Pending Approval',
    requiredPermission: { tabId: 'sales_orders', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'sales_order_approved',
    module: 'sales',
    kind: 'notification',
    labelAr: 'اعتماد أمر بيع وتجهيزه للتحميل',
    labelEn: 'Sales Order Approved',
    requiredPermission: { tabId: 'loading_plan', actionKey: 'canManageLoadingPlan' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'sales_order_partial_rejection',
    module: 'sales',
    kind: 'action_required',
    labelAr: 'رفض جزئي / مرتجع من العميل بعد الصرف',
    labelEn: 'Client Partial Rejection / Post-Dispatch Return',
    requiredPermission: { tabId: 'sales_orders', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },

  // 2. Loading Plan & Truck Dispatch
  {
    key: 'trip_ready_to_load',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'رحلة جاهزة للتحميل والصرف بالمخزن (Preparing)',
    labelEn: 'Trip Ready for Warehouse Loading',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canDispatchTruck' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'trip_post_dispatch_plan_drift',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'تعديل خطة التحميل بعد اعتماد الصرف (تنبيه عاجل)',
    labelEn: 'Loading Plan Modified After Dispatch (Urgent)',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canEditDispatchedTrip' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'trip_dispatched_out',
    module: 'dispatch',
    kind: 'notification',
    labelAr: 'خروج الشاحنة للتوصيل واعتماد الصرف',
    labelEn: 'Truck Dispatched Out for Delivery',
    requiredPermission: { tabId: 'loading_plan', actionKey: 'canManageLoadingPlan' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'truck_dispatch_exception_approval',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'طلب اعتماد استثناء صرف شاحنة (تجاوز رصيد / باليتات)',
    labelEn: 'Truck Dispatch Exception Approval Request',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canApproveException' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'trip_return_variance_accounting',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'فروقات في مرتجعات الرحلة تتطلب مراجعة الحسابات',
    labelEn: 'Trip Return Variance Requiring Accounting Review',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canRegisterAccountantReturn' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'trip_return_expected_warehouse',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'تسجيل مرتجع متوقع للرحلة بانتظار استلام المخزن',
    labelEn: 'Expected Trip Return Awaiting Warehouse Receipt',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canReceiveWarehouseReturn' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'trip_return_alignment_accounting',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'استلام مخزني مطابق لمرتجع الرحلة بانتظار تأكيد الحسابات',
    labelEn: 'Matched Warehouse Trip Return Pending Accounting Alignment',
    requiredPermission: { tabId: 'truck_dispatch', actionKey: 'canRegisterAccountantReturn' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'trip_return_order_settlement_task',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'مهمة تعديل أو إضافة أوامر بيع لتسوية مرتجع رحلة',
    labelEn: 'Sales Order Adjustment / Creation Task for Trip Return Settlement',
    requiredPermission: { tabId: 'sales_orders', actionKey: 'canEdit' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'retail_settlement_pending',
    module: 'dispatch',
    kind: 'action_required',
    labelAr: 'تسوية رحلة تجزئة بانتظار تأكيد الكميات المباعة',
    labelEn: 'Retail Route Pending Sold-Qty Settlement',
    requiredPermission: { tabId: 'loading_plan', actionKey: 'canManageLoadingPlan' },
    defaultIncludeGeneralAdmins: false,
  },

  // 3. Production & FG
  {
    key: 'work_order_created',
    module: 'production',
    kind: 'notification',
    labelAr: 'إصدار أمر تشغيل وإنتاج جديد',
    labelEn: 'New Production Work Order Created',
    requiredPermission: { tabId: 'work_orders', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'fg_inward_pending_receipt',
    module: 'production',
    kind: 'action_required',
    labelAr: 'بالتات منتج تام بانتظار الاستلام بالمخزن',
    labelEn: 'FG Pallets Pending Warehouse Receipt',
    requiredPermission: { tabId: 'fg_inward', actionKey: 'canConfirm' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'faulty_fg_return_logged',
    module: 'production',
    kind: 'action_required',
    labelAr: 'تسجيل مرتجع / معيب منتج تام للفحص',
    labelEn: 'Faulty FG Return Logged for Inspection',
    requiredPermission: { tabId: 'faulty_fg', actionKey: 'canResolve' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'liquid_tank_qa',
    module: 'production',
    kind: 'action_required',
    labelAr: 'فحص جودة / اعتماد خزان سوائل',
    labelEn: 'Liquid Tank QA Inspection Required',
    requiredPermission: { tabId: 'liquid_tanks', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },

  // 4. Purchases & Inventory
  {
    key: 'po_pending_approval',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'أمر شراء (PO) بانتظار الاعتماد',
    labelEn: 'Purchase Order Pending Approval',
    requiredPermission: { tabId: 'purchase_orders', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'grn_pending_receipt',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'خامات معتمدة بانتظار الاستلام المخزني (GRN)',
    labelEn: 'Approved PO Pending Goods Receipt',
    requiredPermission: { tabId: 'goods_receipts', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'stock_transfer_pending_receive',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'تحويل مخزني بانتظار تأكيد الاستلام',
    labelEn: 'Stock Transfer Pending Confirmation',
    requiredPermission: { tabId: 'transfers', actionKey: 'canConfirm' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'stock_count_variance',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'فروقات جرد مخزني بانتظار المراجعة والاعتماد',
    labelEn: 'Physical Stock Count Variance Review',
    requiredPermission: { tabId: 'stock_count', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'stock_level_watch',
    module: 'purchases',
    kind: 'notification',
    labelAr: 'تنبيه مخزون: مستوى المراقبة (Watch)',
    labelEn: 'Low Stock Alert: Watch Level',
    requiredPermission: { tabId: 'stock', actionKey: 'canManageThresholds' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'stock_level_reorder',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'تنبيه مخزون: الوصول لحد إعادة الطلب (Reorder)',
    labelEn: 'Low Stock Alert: Reorder Level',
    requiredPermission: { tabId: 'purchase_orders', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'stock_level_critical',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'تنبيه مخزون عاجل: مستوى حرج (Critical)',
    labelEn: 'Low Stock Alert: Critical Level',
    requiredPermission: { tabId: 'purchase_orders', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'stock_level_out_of_stock',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'تنبيه مخزون عاجل: نفاذ الرصيد (Out of Stock)',
    labelEn: 'Low Stock Alert: Out of Stock',
    requiredPermission: { tabId: 'purchase_orders', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'warehouse_replenishment_needed',
    module: 'purchases',
    kind: 'action_required',
    labelAr: 'طلب تعزيز مخزن محدد (تحويل داخلي)',
    labelEn: 'Warehouse Replenishment Needed (Transfer)',
    requiredPermission: { tabId: 'transfers', actionKey: 'canCreate' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'fg_stocktake_variance',
    module: 'production',
    kind: 'action_required',
    labelAr: 'فروقات جرد يومي للمنتج التام بانتظار الاعتماد',
    labelEn: 'FG Daily Stocktake Variance Review',
    requiredPermission: { tabId: 'fg_balances', actionKey: 'canApproveDailyStocktake' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'hr_document_expiring',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'مستندات موظفين منتهية أو قريبة الانتهاء (تحتاج تجديد)',
    labelEn: 'Employee Documents Expired / Expiring Soon',
    requiredPermission: { tabId: 'employees', actionKey: 'canCheckDocExpiry' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'hr_leave_pending_approval',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'طلب إجازة بانتظار الاعتماد',
    labelEn: 'Leave Request Pending Approval',
    requiredPermission: { tabId: 'hr_attendance', actionKey: 'canManageLeaves' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'hr_leave_decision',
    module: 'hr',
    kind: 'notification',
    labelAr: 'قرار اعتماد / رفض طلب إجازة',
    labelEn: 'Leave Request Decision (Approved / Rejected)',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'hr_insurance_renewal_due',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'تجديد تأمين طبي لموظفين (قريب الانتهاء / منتهي)',
    labelEn: 'Medical Insurance Renewal Due / Expired',
    requiredPermission: { tabId: 'hr_insurance', actionKey: 'canManageMedicalInsurance' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'hr_kpi_published',
    module: 'hr',
    kind: 'notification',
    labelAr: 'نشر تقييم مؤشرات الأداء (KPIs)',
    labelEn: 'KPI Scorecard Published',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'hr_payroll_pending_approval',
    module: 'hr',
    kind: 'action_required',
    labelAr: 'مسير رواتب بانتظار الاعتماد والترحيل المحاسبي',
    labelEn: 'Payroll Run Pending Approval & GL Posting',
    requiredPermission: { tabId: 'hr_payroll', actionKey: 'canRunPayroll' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'hr_payroll_approved',
    module: 'hr',
    kind: 'notification',
    labelAr: 'اعتماد مسير الرواتب وترحيل قيد الاستحقاق',
    labelEn: 'Payroll Run Approved & Accrued to GL',
    requiredPermission: { tabId: 'hr_payroll', actionKey: 'canRunPayroll' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'hr_adjustment_added',
    module: 'hr',
    kind: 'notification',
    labelAr: 'إضافة خصم أو مكافأة على الراتب',
    labelEn: 'Salary Deduction / Award Added',
    requiredPermission: { tabId: 'hr_attendance', actionKey: 'canManageAdjustments' },
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'hr_adjustment_rejected',
    module: 'hr',
    kind: 'notification',
    labelAr: 'رفض خصم أو مكافأة من مدير أعلى',
    labelEn: 'Salary Deduction / Award Rejected by Manager',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },

  // 5. Finance & Safes
  {
    key: 'cash_voucher_pending_approval',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'إذن صرف / قبض نقدي بانتظار الاعتماد',
    labelEn: 'Cash Voucher Pending Approval',
    requiredPermission: { tabId: 'cash_safes', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'custody_settlement_review',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'تسوية عهدة بانتظار المراجعة المالية',
    labelEn: 'Custody Settlement Pending Financial Review',
    requiredPermission: { tabId: 'cash_safes', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'confirm_inter_safe_transfer',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'تأكيد استلام تحويل بين الخزائن',
    labelEn: 'Inter-Safe Cash Transfer Confirmation',
    requiredPermission: { tabId: 'cash_safes', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },
  {
    key: 'dues_cash_payment_finalize',
    module: 'finance',
    kind: 'action_required',
    labelAr: 'اعتماد وصرف دفعة مورد نقداً (من جدول المستحقات)',
    labelEn: 'Finalize Supplier Cash Payout (Dues Batch)',
    requiredPermission: { tabId: 'cash_safes', actionKey: 'canApprove' },
    defaultIncludeGeneralAdmins: true,
  },

  // 5b. Opening Balances
  {
    key: 'opening_balance_ready_for_review',
    module: 'opening_balances',
    kind: 'notification',
    labelAr: 'تبويب أرصدة افتتاحية جاهز للمراجعة والاعتماد',
    labelEn: 'Opening Balances Tab Ready for Review',
    requiredPermission: { tabId: 'opening_balances', actionKey: null },
    defaultIncludeGeneralAdmins: true,
  },

  // 6. Comments & Collaboration
  {
    key: 'comment_added',
    module: 'collaboration',
    kind: 'notification',
    labelAr: 'إضافة تعليق جديد على سجل أو خلية',
    labelEn: 'New Comment Added on Record / Cell',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },
  {
    key: 'comment_reply',
    module: 'collaboration',
    kind: 'notification',
    labelAr: 'رد جديد في محادثة تعليقات',
    labelEn: 'New Reply on Comment Thread',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },
  // 7. Built-In Smart ERP Business Watchers (cross-document live calculators)
  ...SMART_WATCHER_DEFINITIONS.map((def) => ({
    key: def.key,
    module: def.module,
    kind: def.kind,
    labelAr: def.labelAr,
    labelEn: def.labelEn,
    requiredPermission: def.requiredPermission,
    defaultIncludeGeneralAdmins: def.defaultIncludeGeneralAdmins,
    isSmartWatcher: true,
    watcherType: def.watcherType,
    targetModule: def.targetModule,
    targetTab: def.targetTab,
    subTab: def.subTab || '',
    instantOnBankTx: Boolean(def.instantOnBankTx),
    defaultParams: { ...def.defaultParams },
  })),
  {
    key: 'comment_task',
    module: 'collaboration',
    kind: 'action_required',
    labelAr: 'مهمة / إجراء مطلوب عبر تعليق (@إشارة)',
    labelEn: 'Action Required Task Assigned via Comment',
    requiredPermission: null,
    defaultIncludeGeneralAdmins: false,
  },
];

export const WORKFLOW_EVENTS_BY_KEY = Object.fromEntries(
  WORKFLOW_EVENT_CATALOG.map((ev) => [ev.key, ev])
);

/**
 * Returns the legacy/emitter alias keys pointing to a given canonical eventKey.
 */
export function getEventAliases(canonicalKey) {
  return Object.entries(WORKFLOW_EVENT_ALIASES)
    .filter(([, target]) => target === canonicalKey)
    .map(([alias]) => alias);
}

/**
 * Returns true if an admin routing override diverges from the 3-Layer default for an event.
 */
export function isEventRuleCustomized(rule, catalogEv = null) {
  if (!rule || typeof rule !== 'object') return false;
  if (rule.enabled === false) return true;
  if (rule.mode && rule.mode !== 'auto_permission') return true;
  if (Array.isArray(rule.userIds) && rule.userIds.length > 0) return true;
  if (Array.isArray(rule.ccUserIds) && rule.ccUserIds.length > 0) return true;
  if (Array.isArray(rule.departmentIds) && rule.departmentIds.length > 0) return true;
  if (
    catalogEv &&
    rule.includeGeneralAdmins !== undefined &&
    Boolean(rule.includeGeneralAdmins) !== Boolean(catalogEv.defaultIncludeGeneralAdmins)
  ) {
    return true;
  }
  return false;
}

/**
 * Normalizes active system user accounts by merging `users` with linked `employees`
 * so `departmentIds`, `operationalTags`, and `isSystemUser` are always accurate.
 * Non-system workers (`isSystemUser === false`) are strictly excluded.
 */
export function buildActiveSystemUsers({ users = [], employees = [], departments = [] } = {}) {
  const empByLinkedUser = {};
  (employees || []).forEach((emp) => {
    if (emp?.linkedUserId) empByLinkedUser[emp.linkedUserId] = emp;
  });

  const activeList = [];
  const seenIds = new Set();

  (users || []).forEach((u) => {
    if (!u?.id || seenIds.has(u.id)) return;
    const linkedEmp = empByLinkedUser[u.id] || null;

    // Exclude inactive accounts or employees explicitly marked as non-system workers
    if (u.status === 'inactive' || u.isActive === false) return;
    if (linkedEmp && (linkedEmp.status === 'inactive' || linkedEmp.isActive === false || linkedEmp.isSystemUser === false)) {
      return;
    }

    seenIds.add(u.id);
    const mergedDeptIds = getRecordDepartmentIds(linkedEmp || u, departments);
    const mergedTags = Array.isArray(linkedEmp?.operationalTags)
      ? linkedEmp.operationalTags
      : Array.isArray(u.operationalTags)
      ? u.operationalTags
      : [];

    activeList.push({
      ...u,
      id: u.id,
      nameAr: linkedEmp?.nameAr || u.nameAr || u.name || u.id,
      name: linkedEmp?.nameEn || u.name || u.nameAr || u.id,
      departmentId: mergedDeptIds[0] || u.departmentId || '',
      departmentIds: mergedDeptIds,
      operationalTags: mergedTags,
      isGeneralAdmin: Boolean(u.isGeneralAdmin || u.role === 'general_admin' || linkedEmp?.isGeneralAdmin),
      isSystemUser: true,
    });
  });

  return activeList;
}

/**
 * Unified Smart Audience Resolver used by Notifications, Action Required Tasks & Routing Matrix Preview.
 */
export function resolveTargetUsers({
  eventKey = null,
  requiredPermission = null, // { tabId, actionKey }
  departmentIds = [],
  operationalTags = [],
  explicitUserIds = [],
  onlyExplicitUsers = false,
  includeGeneralAdmins = undefined,
  excludeActorId = null,
  users = [],
  employees = [],
  departments = [],
  departmentOverrides = {},
  userOverrides = {},
  eventRoutingOverrides = {},
  customEvents = [],
  defaultRolePermissions = DEFAULT_ROLE_PERMISSIONS,
} = {}) {
  const resolvedKey = eventKey ? canonicalizeEventKey(eventKey) : '';
  const customCatalogMatch =
    resolvedKey && Array.isArray(customEvents)
      ? customEvents.find((ce) => ce && ce.key === resolvedKey)
      : null;
  const catalogEv = resolvedKey
    ? WORKFLOW_EVENTS_BY_KEY[resolvedKey] ||
      (customCatalogMatch
        ? {
            ...customCatalogMatch,
            requiredPermission: customCatalogMatch.targetTab
              ? { tabId: customCatalogMatch.targetTab, actionKey: null }
              : null,
          }
        : null)
    : null;
  const adminRule =
    eventRoutingOverrides && (resolvedKey || eventKey)
      ? eventRoutingOverrides[resolvedKey] || eventRoutingOverrides[eventKey] || null
      : null;

  // If admin explicitly disabled this workflow event in SSOT
  if (adminRule && adminRule.enabled === false) {
    return {
      enabled: false,
      targetUserIds: [],
      targetDepartmentIds: [],
      resolvedUsers: [],
      includeGeneralAdmins: false,
      mode: adminRule.mode || 'auto_permission',
    };
  }

  const effectiveIncludeGM =
    adminRule && adminRule.includeGeneralAdmins !== undefined
      ? Boolean(adminRule.includeGeneralAdmins)
      : includeGeneralAdmins !== undefined
      ? Boolean(includeGeneralAdmins)
      : catalogEv
      ? Boolean(catalogEv.defaultIncludeGeneralAdmins)
      : true;

  const mode = adminRule?.mode || 'auto_permission'; // 'auto_permission' | 'custom'
  const effPermission = requiredPermission || catalogEv?.requiredPermission || null;
  const ruleDeptIds = Array.isArray(adminRule?.departmentIds) ? adminRule.departmentIds.filter(Boolean) : [];
  const ruleUserIds = Array.isArray(adminRule?.userIds) ? adminRule.userIds.filter(Boolean) : [];
  const ruleCcUserIds = Array.isArray(adminRule?.ccUserIds) ? adminRule.ccUserIds.filter(Boolean) : [];

  const callerDeptIds = Array.isArray(departmentIds) ? departmentIds.filter(Boolean) : [];
  const targetDeptIds = Array.from(new Set([...callerDeptIds, ...ruleDeptIds]));
  const explicitSet = new Set([
    ...(Array.isArray(explicitUserIds) ? explicitUserIds.filter(Boolean) : []),
    ...ruleCcUserIds,
    ...(mode === 'custom' ? ruleUserIds : []),
  ]);
  const tagFilterSet = new Set(Array.isArray(operationalTags) ? operationalTags.filter(Boolean) : []);

  const activeUsers = buildActiveSystemUsers({ users, employees, departments });
  const matchedUsers = [];
  const matchedIds = new Set();

  activeUsers.forEach((u) => {
    if (excludeActorId && u.id === excludeActorId) return;

    // 1. Explicit user target / CC always matches
    if (explicitSet.has(u.id)) {
      matchedIds.add(u.id);
      matchedUsers.push(u);
      return;
    }

    // Strict explicit-assignee mode (e.g. "Pick Specific Users" on Settlement Task Delegation)
    if (onlyExplicitUsers && explicitSet.size > 0) {
      return;
    }

    // 2. General Admin inclusion rule
    if (u.isGeneralAdmin) {
      if (effectiveIncludeGM) {
        matchedIds.add(u.id);
        matchedUsers.push(u);
      }
      return;
    }

    // 3. Mode-based matching for standard active system users
    if (mode === 'custom') {
      // Custom admin override: match only explicitly selected users (above) or selected departments
      if (targetDeptIds.length > 0 && u.departmentIds.some((dId) => targetDeptIds.includes(dId))) {
        matchedIds.add(u.id);
        matchedUsers.push(u);
      }
      return;
    }

    // In auto_permission (3-Layer) mode, admin-added departmentIds act as extra additive audience
    if (ruleDeptIds.length > 0 && u.departmentIds.some((dId) => ruleDeptIds.includes(dId))) {
      matchedIds.add(u.id);
      matchedUsers.push(u);
      return;
    }

    // Auto-by-Permission mode
    const effPerms = resolveEffectivePermissions({
      user: u,
      departmentIds: u.departmentIds,
      departmentOverrides,
      userOverrides,
      defaultRolePermissions,
    });

    let permOk = true;
    if (effPermission?.tabId) {
      if (effPermission.actionKey) {
        permOk = canAccessAction(effPerms, effPermission.tabId, effPermission.actionKey, u);

        // Department fallback for return receiving events when standard defaults are false
        // and no explicit override denies access for DEPT-WH / DEPT-FIN members
        if (
          !permOk &&
          effPermission.tabId === 'truck_dispatch' &&
          effPerms.modules?.truck_dispatch !== false
        ) {
          const dottedMeta = getPermissionCellMeta({
            user: u,
            departmentIds: u.departmentIds,
            departmentOverrides,
            userOverrides,
            kind: 'actions',
            key: `truck_dispatch.${effPermission.actionKey}`,
            defaultRolePermissions,
          });
          const shortMeta = getPermissionCellMeta({
            user: u,
            departmentIds: u.departmentIds,
            departmentOverrides,
            userOverrides,
            kind: 'actions',
            key: effPermission.actionKey,
            defaultRolePermissions,
          });
          const activeMeta =
            dottedMeta.source === 'user_override' || dottedMeta.source === 'department'
              ? dottedMeta
              : shortMeta;
          const explicitDeny =
            (activeMeta.source === 'user_override' || activeMeta.source === 'department') &&
            activeMeta.effectiveValue === false;

          if (!explicitDeny) {
            const matchesWh =
              effPermission.actionKey === 'canReceiveWarehouseReturn' &&
              (u.departmentIds.includes('DEPT-WH') ||
                u.departmentIds.some(
                  (id) => String(departments.find((d) => d.id === id)?.code || '').toUpperCase() === 'WH'
                ));
            const matchesFin =
              effPermission.actionKey === 'canRegisterAccountantReturn' &&
              (u.departmentIds.includes('DEPT-FIN') ||
                u.departmentIds.some(
                  (id) => String(departments.find((d) => d.id === id)?.code || '').toUpperCase() === 'FIN'
                ));
            if (matchesWh || matchesFin) {
              permOk = true;
            }
          }
        }
      } else {
        permOk = effPerms.modules?.[effPermission.tabId] !== false;
      }
    }

    const deptOk =
      callerDeptIds.length === 0 ||
      u.departmentIds.some((dId) => callerDeptIds.includes(dId));

    const tagOk =
      tagFilterSet.size === 0 ||
      u.operationalTags.some((t) => tagFilterSet.has(t));

    if (permOk && deptOk && tagOk) {
      matchedIds.add(u.id);
      matchedUsers.push(u);
    }
  });

  return {
    enabled: true,
    targetUserIds: Array.from(matchedIds),
    targetDepartmentIds: mode === 'custom' ? targetDeptIds : [],
    resolvedUsers: matchedUsers,
    includeGeneralAdmins: effectiveIncludeGM,
    mode,
  };
}

/**
 * Expands a `@Department` mention or group comment task into all active system users
 * belonging to that department who have 3-layer RBAC access to the target tab.
 */
export function expandDepartmentToAuthorizedUsers({
  deptId,
  targetTab,
  isSensitive = false,
  users = [],
  employees = [],
  departments = [],
  departmentOverrides = {},
  userOverrides = {},
  excludeUserId = null,
  defaultRolePermissions = DEFAULT_ROLE_PERMISSIONS,
} = {}) {
  if (!deptId) return [];
  const activeUsers = buildActiveSystemUsers({ users, employees, departments });

  return activeUsers.filter((u) => {
    if (excludeUserId && u.id === excludeUserId) return false;
    if (!u.departmentIds.includes(deptId)) return false;

    if (u.isGeneralAdmin) return true;
    const effPerms = resolveEffectivePermissions({
      user: u,
      departmentIds: u.departmentIds,
      departmentOverrides,
      userOverrides,
      defaultRolePermissions,
    });

    if (targetTab && effPerms.modules?.[targetTab] === false) return false;
    if (isSensitive && effPerms.sensitive?.canViewPrices === false && effPerms.sensitive?.canViewTotals === false) {
      return false;
    }
    return true;
  });
}
