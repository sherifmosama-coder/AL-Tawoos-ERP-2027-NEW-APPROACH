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
 * Single-line trigger / use-case description (AR & EN) for every canonical event.
 */
export const WORKFLOW_EVENT_TRIGGERS = {
  // Sales & Orders
  sales_order_pending_approval: {
    ar: 'يُطلق عند حفظ أمر بيع جديد يحتاج اعتماداً قبل دخوله خطة التحميل.',
    en: 'Fires when a new sales order is saved awaiting approval before loading plan.',
  },
  sales_order_approved: {
    ar: 'يُطلق فور اعتماد أمر البيع ليصبح جاهزاً للإضافة في خطة التحميل.',
    en: 'Fires once a sales order is approved and ready to be scheduled on a loading plan.',
  },
  sales_order_partial_rejection: {
    ar: 'يُطلق عند تسجيل رفض جزئي أو مرتجع من العميل بعد خروج الشاحنة.',
    en: 'Fires when a client partially rejects or returns items after truck dispatch.',
  },

  // Dispatch & Loading Plan
  trip_ready_to_load: {
    ar: 'يُطلق عند تحويل رحلة في خطة التحميل إلى جاهزة للتحميل والصرف بالمخزن.',
    en: 'Fires when a loading plan trip enters Preparing status for warehouse loading.',
  },
  trip_post_dispatch_plan_drift: {
    ar: 'يُطلق عند تعديل خطة التحميل بعد اعتماد صرف الشاحنة فعلياً (تنبيه عاجل).',
    en: 'Fires urgently if a loading plan is modified after the truck was already dispatched.',
  },
  trip_dispatched_out: {
    ar: 'يُطلق عند تأكيد خروج الشاحنة للتوصيل واعتماد إذن الصرف.',
    en: 'Fires when a truck is confirmed dispatched out for delivery.',
  },
  truck_dispatch_exception_approval: {
    ar: 'يُطلق عند طلب تجاوز انتقاء الباليتات أو حفظ مؤقت مع نقص رصيد أثناء الصرف.',
    en: 'Fires when dispatch requests an exception for pallet bypass or insufficient stock.',
  },
  trip_return_variance_accounting: {
    ar: 'يُطلق عند وجود فرق بين كميات مرتجع الرحلة المسجلة والمستلمة بالمخزن.',
    en: 'Fires when trip return quantities differ between submitted and warehouse-received counts.',
  },
  trip_return_expected_warehouse: {
    ar: 'يُطلق عند تسجيل مرتجع متوقع للرحلة بانتظار تأكيد الاستلام الفعلي بالمخزن.',
    en: 'Fires when expected trip returns are logged awaiting physical warehouse receipt.',
  },
  trip_return_alignment_accounting: {
    ar: 'يُطلق بعد تطابق الاستلام المخزني لمرتجع الرحلة ليؤكده المحاسب.',
    en: 'Fires after warehouse return receipt matches and awaits accounting alignment.',
  },
  trip_return_order_settlement_task: {
    ar: 'يُطلق عند إسناد مهمة تعديل أو إنشاء أمر بيع لتسوية مرتجع رحلة.',
    en: 'Fires when a sales order edit/creation task is assigned to settle a trip return.',
  },
  retail_settlement_pending: {
    ar: 'يُطلق عند عودة رحلة تجزئة (Retail Route) بانتظار إدخال الكميات المباعة.',
    en: 'Fires when a retail route trip awaits sold-quantity settlement.',
  },

  // Production & FG
  work_order_created: {
    ar: 'يُطلق عند إنشاء أمر تشغيل وإنتاج جديد بصالة الإنتاج.',
    en: 'Fires when a new production work order is created.',
  },
  fg_inward_pending_receipt: {
    ar: 'يُطلق عند ترحيل باليتات منتج تام من الإنتاج بانتظار استلام مخزن التام.',
    en: 'Fires when finished goods pallets are transferred awaiting FG warehouse receipt.',
  },
  faulty_fg_return_logged: {
    ar: 'يُطلق عند إصدار إذن مرتجع أو معيب منتج تام يحتاج استلاماً وفحصاً بالإنتاج.',
    en: 'Fires when a faulty FG return is issued awaiting production floor acceptance.',
  },
  liquid_tank_qa: {
    ar: 'يُطلق عند تحويل دفعة بخزان سوائل بانتظار فحص وموافقة الجودة (QA).',
    en: 'Fires when a liquid tank batch requires QA inspection and sign-off.',
  },
  fg_stocktake_variance: {
    ar: 'يُطلق عند حفظ جرد يومي للمنتج التام بوجود فروقات بانتظار الاعتماد.',
    en: 'Fires when an FG daily stocktake is saved with discrepancies awaiting approval.',
  },

  // Purchases & Inventory
  po_pending_approval: {
    ar: 'يُطلق عند إنشاء أمر شراء (PO) أو طلب تعديل عليه بانتظار الاعتماد.',
    en: 'Fires when a purchase order is submitted or sent back for adjustments.',
  },
  grn_pending_receipt: {
    ar: 'يُطلق بعد اعتماد أمر شراء لبدء استلام الخامات في إذن الاستلام (GRN).',
    en: 'Fires when an approved PO awaits physical Goods Receipt (GRN).',
  },
  stock_transfer_pending_receive: {
    ar: 'يُطلق عند إنشاء تحويل مخزني بين مخزنين بانتظار تأكيد أمين المخزن المستلم.',
    en: 'Fires when an inter-warehouse stock transfer awaits receiver confirmation.',
  },
  stock_count_variance: {
    ar: 'يُطلق عند حفظ جرد خامات بوجود فروقات تحتاج مراجعة واعتماداً.',
    en: 'Fires when a raw materials stock count records variances pending review.',
  },
  stock_level_watch: {
    ar: 'يُطلق عند هبوط رصيد صنف إلى مستوى المراقبة (Watch) دون حد إعادة الطلب.',
    en: 'Fires once when an item drops into the Watch threshold band.',
  },
  stock_level_reorder: {
    ar: 'يُطلق عند وصول رصيد صنف إلى حد إعادة الطلب لإنشاء أمر شراء.',
    en: 'Fires once when an item crosses down to its Reorder threshold.',
  },
  stock_level_critical: {
    ar: 'يُطلق عند وصول رصيد صنف إلى المستوى الحرج (Critical).',
    en: 'Fires once when an item drops into the Critical stock level.',
  },
  stock_level_out_of_stock: {
    ar: 'يُطلق عند نفاد الرصيد المتاح تماماً لصنف أو خامة.',
    en: 'Fires once when an item reaches zero usable stock (Out of Stock).',
  },
  warehouse_replenishment_needed: {
    ar: 'يُطلق عند هبوط رصيد مخزن فرعي تحت الحد المطلوب مع اقتراح تحويل داخلي.',
    en: 'Fires when a specific warehouse falls below its minimum override and needs transfer.',
  },

  // HR
  hr_document_expiring: {
    ar: 'يُطلق عند اكتشاف مستند موظف منتهٍ أو قريب الانتهاء من شاشة الموظفين.',
    en: 'Fires from the Employees screen when a worker document is expired or expiring soon.',
  },
  hr_leave_pending_approval: {
    ar: 'يُطلق عند تقديم موظف طلب إجازة جديد بانتظار قرار المدير.',
    en: 'Fires when a new employee leave request is submitted for approval.',
  },
  hr_leave_decision: {
    ar: 'يُطلق عند اعتماد أو رفض طلب الإجازة لإبلاغ المعنيين.',
    en: 'Fires when a leave request is approved or rejected.',
  },
  hr_insurance_renewal_due: {
    ar: 'يُطلق عند اقتراب موعد تجديد التأمين الطبي لموظف أو انتهائه.',
    en: 'Fires when an employee medical insurance policy is due for renewal or expired.',
  },
  hr_kpi_published: {
    ar: 'يُطلق عند نشر تقييم مؤشرات الأداء (KPIs) للموظف.',
    en: 'Fires when an employee KPI scorecard is published.',
  },
  hr_payroll_pending_approval: {
    ar: 'يُطلق عند تجهيز مسير الرواتب وإرساله للاعتماد والترحيل المحاسبي.',
    en: 'Fires when a payroll run is submitted for approval and GL accrual posting.',
  },
  hr_payroll_approved: {
    ar: 'يُطلق فور اعتماد مسير الرواتب وترحيل قيد الاستحقاق.',
    en: 'Fires once a payroll run is approved and accrued to the general ledger.',
  },
  hr_adjustment_added: {
    ar: 'يُطلق عند إضافة خصم أو مكافأة على راتب موظف.',
    en: 'Fires when a salary deduction or award is added to an employee.',
  },
  hr_adjustment_rejected: {
    ar: 'يُطلق عند رفض مدير أعلى لخصم أو مكافأة مسجلة.',
    en: 'Fires when a senior manager rejects a salary deduction or award.',
  },

  // Finance
  cash_voucher_pending_approval: {
    ar: 'يُطلق عند إنشاء إذن صرف أو قبض نقدي يحتاج اعتماداً.',
    en: 'Fires when a cash receipt or payment voucher awaits approval.',
  },
  custody_settlement_review: {
    ar: 'يُطلق عند إرسال تسوية عهدة للمراجعة والاعتماد المالي.',
    en: 'Fires when a custody settlement is submitted for financial review.',
  },
  confirm_inter_safe_transfer: {
    ar: 'يُطلق عند تحويل نقدية بين خزنتين بانتظار تأكيد أمين الخزنة المستلمة.',
    en: 'Fires when cash is transferred between safes awaiting receiver confirmation.',
  },
  dues_cash_payment_finalize: {
    ar: 'يُطلق عند جدولة دفعة مورد نقداً من المستحقات لعد الفئات والاعتماد.',
    en: 'Fires when a supplier cash payout is queued from Dues for banknote counting.',
  },

  // Opening Balances
  opening_balance_ready_for_review: {
    ar: 'يُطلق عند تحويل أحد تبويبات الأرصدة الافتتاحية إلى جاهز لمراجعة المدير العام.',
    en: 'Fires when an opening balance tab is marked ready for General Admin review.',
  },

  // Collaboration
  comment_added: {
    ar: 'يُطلق عند إضافة تعليق جديد على سجل أو خلية في النظام.',
    en: 'Fires when a new comment is posted on a record or cell.',
  },
  comment_reply: {
    ar: 'يُطلق عند إضافة رد جديد داخل محادثة تعليقات قائمة.',
    en: 'Fires when a reply is added to an existing comment thread.',
  },
  comment_task: {
    ar: 'يُطلق عند إسناد مهمة لمستخدم عبر إشارة (@) داخل التعليقات.',
    en: 'Fires when an action task is assigned via @mention in a comment thread.',
  },

  // Smart Watchers
  supplier_payment_due_soon: {
    ar: 'مراقب يومي يفحص فواتير الموردين غير المسددة المستحقة خلال الأيام القادمة.',
    en: 'Daily watcher scanning unpaid supplier bills approaching their due date.',
  },
  supplier_payment_overdue: {
    ar: 'مراقب يومي يفحص فواتير الموردين المتجاوزة لتاريخ الاستحقاق.',
    en: 'Daily watcher flagging unpaid supplier bills past their due date.',
  },
  bank_insufficient_funds: {
    ar: 'مراقب فوري عند حركات البنوك + فحص يومي لاكتشاف عجز رصيد لتغطية شيك/قسط.',
    en: 'Instant on bank tx + daily watcher detecting shortfall for upcoming cheques/installments.',
  },
  client_payment_due_soon: {
    ar: 'مراقب يومي يفحص فواتير العملاء المستحقة قريباً للتحصيل.',
    en: 'Daily watcher tracking client invoices approaching their collection due date.',
  },
  client_payment_overdue: {
    ar: 'مراقب يومي يفحص تحصيلات العملاء المتأخرة عن تاريخ الاستحقاق.',
    en: 'Daily watcher flagging client invoices overdue for collection.',
  },
  stock_approaching_minimum: {
    ar: 'مراقب يومي يقارن أرصدة الخامات والمنتج التام بالحد الأدنى + هامش الاقتراب.',
    en: 'Daily watcher comparing raw/FG balances against minimum stock plus buffer.',
  },
  hr_documents_expiring: {
    ar: 'مراقب يومي يفحص تواريخ انتهاء مستندات جميع الموظفين النشطين.',
    en: 'Daily watcher scanning expiry dates on active employee documents.',
  },
  hr_insurance_expiring: {
    ar: 'مراقب يومي يفحص تواريخ تجديد وثائق التأمين الطبي للموظفين.',
    en: 'Daily watcher scanning active employee medical insurance renewal dates.',
  },
  hr_pending_leaves: {
    ar: 'مراقب يومي يلخّص طلبات الإجازات المعلقة بانتظار الاعتماد.',
    en: 'Daily watcher summarizing pending leave requests awaiting approval.',
  },
  hr_payroll_pending: {
    ar: 'مراقب يومي يرصد مسيرات الرواتب غير المعتمدة أو غير المصروفة.',
    en: 'Daily watcher detecting payroll runs still pending approval or disbursement.',
  },
};

export function getEventTriggerDescription(ev, isAr = false) {
  if (!ev) return '';
  const entry = WORKFLOW_EVENT_TRIGGERS[ev.key];
  if (entry) return isAr ? entry.ar : entry.en;
  if (ev.isCustom) {
    if (ev.triggerType === 'scheduled_condition') {
      const hr = `${String(ev.scheduleHour ?? 9).padStart(2, '0')}:00`;
      return isAr
        ? `مجدول يومياً الساعة ${hr} لفحص جدول ${ev.collection || '—'} وفق الشروط المخصصة.`
        : `Scheduled daily at ${hr} scanning ${ev.collection || '—'} against custom conditions.`;
    }
    return isAr
      ? `يُطلق فورياً عند تنفيذ حركة على جدول ${ev.collection || '—'} وفق الشروط المخصصة.`
      : `Fires immediately on ${ev.collection || '—'} activity matching custom conditions.`;
  }
  return '';
}

/**
 * Metadata for events whose actual runtime recipients come from the specific record
 * (e.g., leave requester, evaluated employee, @mentioned user, destination custodian)
 * rather than broadcasting to every user with tab access.
 * - `hintOnly: false` (default): strictly record-scoped; SSOT preview shows dynamic target instead of all users.
 * - `hintOnly: true`: operational handoff; SSOT keeps 3-Layer preview plus a subtle contextual hint.
 */
export const RECORD_SCOPED_EVENTS = {
  hr_leave_decision: {
    hintOnly: false,
    shortAr: 'صاحب طلب الإجازة',
    shortEn: 'Leave requester',
    detailAr: 'يُحدَّد تلقائياً من السجل وقت القرار (الموظف مقدم طلب الإجازة فقط) ولا يُرسل لجميع المستخدمين.',
    detailEn: 'Resolved dynamically from the leave request (requester only) — never broadcast company-wide.',
  },
  hr_kpi_published: {
    hintOnly: false,
    shortAr: 'الموظف صاحب التقييم',
    shortEn: 'Evaluated employee',
    detailAr: 'يُحدَّد تلقائياً من تقييم الأداء المنشور (الموظف المعني فقط) ولا يُرسل لجميع المستخدمين.',
    detailEn: 'Resolved dynamically from the published KPI scorecard (evaluated employee only).',
  },
  hr_adjustment_rejected: {
    hintOnly: false,
    shortAr: 'منشئ الخصم/المكافأة',
    shortEn: 'Adjustment submitter',
    detailAr: 'يُحدَّد تلقائياً من السجل (المستخدم الذي سجّل الخصم أو المكافأة المرفوضة فقط).',
    detailEn: 'Resolved dynamically from the rejected adjustment (original submitter only).',
  },
  comment_added: {
    hintOnly: false,
    shortAr: 'المشاركون و@الإشارات',
    shortEn: 'Participants & @mentions',
    detailAr: 'يُحدَّد تلقائياً من المحادثة (المشاركون ومن تم ذكرهم بـ @ فقط).',
    detailEn: 'Resolved dynamically from the comment thread (participants and @mentioned users only).',
  },
  comment_reply: {
    hintOnly: false,
    shortAr: 'المشاركون و@الإشارات',
    shortEn: 'Participants & @mentions',
    detailAr: 'يُحدَّد تلقائياً من المحادثة (المشاركون وصاحب التعليق ومن تم ذكرهم فقط).',
    detailEn: 'Resolved dynamically from the comment thread (participants, author, and @mentioned users only).',
  },
  comment_task: {
    hintOnly: false,
    shortAr: 'المكلّف عبر @إشارة',
    shortEn: 'Assigned @mention user(s)',
    detailAr: 'مهمة معزولة تماماً تُرسل فقط للمستخدم/المستخدمين المذكورين عبر (@) في التعليق.',
    detailEn: 'Strictly isolated task delivered only to the @mentioned assignee(s) in the comment.',
  },
  stock_transfer_pending_receive: {
    hintOnly: true,
    shortAr: 'أمين المخزن المستلم',
    shortEn: 'Destination WH custodian',
    detailAr: 'يُوجَّه وقت التنفيذ لأمين المخزن المستلم المحدد في إذن التحويل (مع احترام قواعد SSOT).',
    detailEn: 'At runtime, targets the destination warehouse custodian assigned on the transfer.',
  },
  confirm_inter_safe_transfer: {
    hintOnly: true,
    shortAr: 'أمين الخزنة المستلمة',
    shortEn: 'Destination safe custodian',
    detailAr: 'يُوجَّه وقت التنفيذ لأمين الخزنة المستلمة المحدد في التحويل (مع احترام قواعد SSOT).',
    detailEn: 'At runtime, targets the destination safe custodian assigned on the transfer.',
  },
  trip_return_order_settlement_task: {
    hintOnly: true,
    shortAr: 'المعيّنون لتسوية الرحلة',
    shortEn: 'Trip settlement assignees',
    detailAr: 'يُوجَّه وقت التنفيذ للمستخدمين المعيّنين لتسوية مرتجع الرحلة.',
    detailEn: 'At runtime, targets the user(s) assigned to settle the trip return.',
  },
};

export function getRecordScopeMeta(eventKey) {
  const canonical = canonicalizeEventKey(eventKey);
  return RECORD_SCOPED_EVENTS[canonical] || null;
}

export function isStrictlyRecordScopedEvent(eventKey) {
  const meta = getRecordScopeMeta(eventKey);
  return Boolean(meta && !meta.hintOnly);
}

/**
 * Returns the effective delivery kind ('action_required' | 'notification') for an event,
 * respecting any General Admin `kindOverride` stored in SSOT.
 */
export function getEffectiveEventKind(catalogEv, rule = null) {
  if (rule?.kindOverride === 'action_required' || rule?.kindOverride === 'notification') {
    return rule.kindOverride;
  }
  return catalogEv?.kind === 'action_required' ? 'action_required' : 'notification';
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
  if (Array.isArray(rule.excludedUserIds) && rule.excludedUserIds.length > 0) return true;
  if (Array.isArray(rule.departmentIds) && rule.departmentIds.length > 0) return true;
  if (
    (rule.kindOverride === 'action_required' || rule.kindOverride === 'notification') &&
    (!catalogEv || rule.kindOverride !== catalogEv.kind)
  ) {
    return true;
  }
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
  const excludedUserSet = new Set(
    Array.isArray(adminRule?.excludedUserIds) ? adminRule.excludedUserIds.filter(Boolean) : []
  );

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
    // Admin explicitly removed this user from this event's audience
    if (excludedUserSet.has(u.id)) return;

    // 1. Explicit user target / CC always matches
    if (explicitSet.has(u.id)) {
      matchedIds.add(u.id);
      matchedUsers.push(u);
      return;
    }

    // Strict explicit-assignee mode (e.g. leave decision / KPI published / settlement delegation)
    // Still honors explicit admin CC opt-in for General Admins in SSOT.
    if (onlyExplicitUsers && explicitSet.size > 0) {
      if (u.isGeneralAdmin && adminRule?.includeGeneralAdmins === true) {
        matchedIds.add(u.id);
        matchedUsers.push(u);
      }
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
