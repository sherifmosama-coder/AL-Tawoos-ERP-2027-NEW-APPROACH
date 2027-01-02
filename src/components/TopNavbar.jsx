import React, { useState, useEffect, useRef } from 'react';
import { isRecentTabEntryActive } from '../utils/hrDeepLinkHelpers';
import { useTranslation } from 'react-i18next';
import {
  ShoppingCart,
  Factory,
  TrendingUp,
  BadgeDollarSign,
  Users,
  ShieldAlert,
  ShieldCheck,
  Package,
  Building2,
  ArrowDownLeft,
  ArrowLeftRight,
  Boxes,
  ClipboardCheck,
  Wrench,
  FlaskConical,
  Cog,
  Layers,
  CheckCircle2,
  Scale,
  Wallet,
  FileText,
  Workflow,
  AlertOctagon,
  Activity,
  BarChart3,
  Database,
  FolderKanban,
  PackageCheck,
  Warehouse,
  Settings,
  Bell,
  CheckCheck,
  Clock,
  History,
  Sparkles,
  Check,
  X,
  BellRing,
  Share2,
  PlusSquare,
  Smartphone,
  AlertTriangle,
  Coins,
  Vault,
  UserCheck,
  Landmark,
  Truck,
  MessageSquare,
  Receipt,
  LogOut,
  Handshake,
  Globe,
  ExternalLink,
  GitBranch,
  Percent,
} from 'lucide-react';
import { applyModuleFavicon, resetDefaultFavicon } from '../utils/dynamicFavicon';
import { HeaderPresencePill } from './UIUXComponents';
import PeacockLoader from './PeacockLoader';
import { useRecordComments } from '../context/CommentContext';
import {
  getStoredTabConfigs,
  getStoredModuleOrder,
  getStoredModuleAppearance,
  DEFAULT_MODULE_APPEARANCE,
  sortModulesByOrder,
  getIconComponent,
  hexToRgb
} from '../utils/tabAppearanceConfig';
import {
  highlightTargetRow,
  resolveModuleAndTab,
  formatStaticTriggerTime,
  reconcilePendingActions,
  playNotificationSound,
  isManuallyCompletableAction,
} from '../utils/notificationEngine';
import { OPENING_BALANCE_TABS, toOpeningRouteTabId } from '../utils/openingBalancesSchema';
import { buildRecordDeepUrl } from '../utils/urlRouting';
import { syncFcmUserDevice, requestFcmPushPermission } from '../utils/fcmPushEngine';
import { useNotification } from '../context/NotificationContext';

// =========================================================================
// MAIN TOP NAVBAR COMPONENT
// =========================================================================
export default function TopNavbar({
  activeModule,
  activeTab,
  onSelectModule,
  currentUser,
  testUsers,
  onlineTeammates = [],
  presenceLoading = false,
  onRefreshPresence = null,
  onSelectUser,
  onSignOut = null,
  effectivePermissions = null,
  onToggleLanguage = null,
  headerAlerts = null,
  canSeeOpeningBalances = false,
  assignedOpeningDomainIds = [],
  canJumpToTab = null,
  recentTabs = [],
}) {
  const { i18n } = useTranslation();
  const { showAlert, showToast } = useNotification();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';

  const [openDropdown, setOpenDropdown] = useState(null);
  const [notifFilterTab, setNotifFilterTab] = useState('unread'); // 'unread' | 'all'
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);
  const [expandedModuleId, setExpandedModuleId] = useState(null);
  const [tabConfigs, setTabConfigs] = useState(() => getStoredTabConfigs());
  const [moduleOrder, setModuleOrder] = useState(() => getStoredModuleOrder());
  const [moduleAppearance, setModuleAppearance] = useState(() => getStoredModuleAppearance());
  const [showIosGuideModal, setShowIosGuideModal] = useState(false);
  const [permissionNoticeModal, setPermissionNoticeModal] = useState(null);
  const [isLinkingDevice, setIsLinkingDevice] = useState(false);
  const [deviceLinkFeedback, setDeviceLinkFeedback] = useState(null);
  const headerRef = useRef(null);
  const recentMenuRef = useRef(null);
  const moduleChipsRef = useRef(null);
  const tabsStripRef = useRef(null);

  // Collaborative Comments & Task Drawer Context
  let commentCtx = null;
  try {
    commentCtx = useRecordComments();
  } catch (_) {}
  const commentStats = commentCtx?.stats;
  const setIsCommentsDrawerOpen = commentCtx?.setIsDrawerOpen;

  useEffect(() => {
    const handleTabConfigUpdated = () => {
      setTabConfigs(getStoredTabConfigs());
      setModuleOrder(getStoredModuleOrder());
      setModuleAppearance(getStoredModuleAppearance());
    };
    window.addEventListener('app_tab_config_updated', handleTabConfigUpdated);
    return () => window.removeEventListener('app_tab_config_updated', handleTabConfigUpdated);
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (headerRef.current && !headerRef.current.contains(e.target)) {
        setOpenDropdown(null);
      }
      if (recentMenuRef.current && !recentMenuRef.current.contains(e.target)) {
        setRecentMenuOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') closeAllMenus();
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    const handleOpenAlertsEvent = () => {
      setRecentMenuOpen(false);
      setOpenDropdown((prev) => (prev === 'notifications' ? null : 'notifications'));
    };
    window.addEventListener('app_open_alerts_popover', handleOpenAlertsEvent);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('app_open_alerts_popover', handleOpenAlertsEvent);
    };
  }, []);

  useEffect(() => {
    if (!expandedModuleId) return undefined;
    // Use capture-phase `click` (not `mousedown`) so collapsing the in-flow strip
    // doesn't shift page layout between mousedown and mouseup and swallow clicks.
    const handleOutsideStripClick = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (moduleChipsRef.current?.contains(e.target)) return;
      if (tabsStripRef.current?.contains(e.target)) return;
      setExpandedModuleId(null);
    };
    document.addEventListener('click', handleOutsideStripClick, true);
    return () => document.removeEventListener('click', handleOutsideStripClick, true);
  }, [expandedModuleId]);

  useEffect(() => {
    if (activeModule === 'landing' || activeTab === 'landing') {
      setExpandedModuleId(null);
    }
  }, [activeModule, activeTab]);

  // Publish live header height (topbar + module bar + optional tabs strip) as a CSS variable
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return undefined;
    const apply = () => {
      document.documentElement.style.setProperty(
        '--erp-header-height',
        `${Math.round(el.getBoundingClientRect().height)}px`
      );
    };
    apply();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply);
      return () => window.removeEventListener('resize', apply);
    }
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const closeAllMenus = () => {
    setOpenDropdown(null);
    setRecentMenuOpen(false);
    setExpandedModuleId(null);
  };

  const handleNavigateToAction = (act) => {
    closeAllMenus();
    let targetMod = act.targetModule;
    let targetTab = act.targetTab;

    // Protective resolution: FG transfers always route to fg_inward in production
    if (
      act.actionType === 'fg_inward_verification' ||
      act.title?.includes('منتج تام') ||
      act.titleEn?.toLowerCase().includes('finished goods') ||
      act.titleEn?.toLowerCase().includes('fg inward')
    ) {
      targetMod = 'production';
      targetTab = 'fg_inward';
    }

    const { module, tab } = resolveModuleAndTab(targetMod, targetTab);
    if (typeof canJumpToTab === 'function' && !canJumpToTab(tab, module)) {
      showToast?.(
        isAr ? 'ليس لديك صلاحية للوصول إلى هذا السجل' : 'You do not have permission to access this record',
        'warning'
      );
      return;
    }
    const hlId = act.highlightId || act.docId || '';
    const threadId = act.commentThreadId || (act.actionType === 'comment_task' ? act.docId : '');
    const subTab = act.subTab || act.metadata?.subTab || '';
    const deepHash = buildRecordDeepUrl({
      tab,
      module,
      recordId: hlId,
      commentThreadId: threadId,
      subTab,
    });
    if (onSelectModule) {
      onSelectModule(module, tab, deepHash);
    }
    if (hlId || threadId) {
      setTimeout(() => {
        highlightTargetRow(hlId || threadId, { commentThreadId: threadId, subTab, targetTab: tab });
      }, 80);
    }
  };

  const handleNavigateToNotification = (notif) => {
    if (!notif.readBy || !notif.readBy.includes(currentUser?.id)) {
      headerAlerts?.markAsRead?.(notif.id);
    }
    closeAllMenus();
    if (notif.targetTab) {
      const { module, tab } = resolveModuleAndTab(notif.targetModule, notif.targetTab);
      if (typeof canJumpToTab === 'function' && !canJumpToTab(tab, module)) {
        showToast?.(
          isAr ? 'ليس لديك صلاحية للوصول إلى هذا السجل' : 'You do not have permission to access this record',
          'warning'
        );
        return;
      }
      const hlId = notif.highlightId || notif.metadata?.targetDocId || '';
      const threadId = notif.commentThreadId || notif.metadata?.threadId || '';
      const subTab = notif.subTab || notif.metadata?.subTab || '';
      const deepHash = buildRecordDeepUrl({
        tab,
        module,
        recordId: hlId,
        commentThreadId: threadId,
        subTab,
      });
      if (onSelectModule) {
        onSelectModule(module, tab, deepHash);
      }
      if (hlId || threadId) {
        setTimeout(() => {
          highlightTargetRow(hlId || threadId, { commentThreadId: threadId, subTab, targetTab: tab });
        }, 80);
      }
    }
  };

  const RAW_ERP_STRUCTURE = [
    {
      id: 'master_data',
      labelAr: 'البيانات الأساسية',
      labelEn: 'Master Data',
      icon: Database,
      defaultTab: 'items',
      status: 'active',
      tabs: [
        { id: 'items', moduleKey: 'items', labelAr: 'كارت الأصناف والخامات', labelEn: 'Item Master', icon: Package },
        { id: 'suppliers', moduleKey: 'suppliers', labelAr: 'سجل الموردين المعتمدين', labelEn: 'Supplier Master', icon: Building2 },
        { id: 'clients', moduleKey: 'clients', labelAr: 'سجل العملاء المعتمدين', labelEn: 'Client Master', icon: UserCheck },
        { id: 'client_segments', moduleKey: 'client_segments', labelAr: 'تصنيفات وقطاعات العملاء', labelEn: 'Client Segments', icon: Layers },
        { id: 'categories', moduleKey: 'categories', labelAr: 'مجموعات وتصنيفات التكويد', labelEn: 'Raw Material Categories', icon: FolderKanban },
        { id: 'finished_products', moduleKey: 'finished_products', labelAr: 'سجل المنتجات التامة', labelEn: 'Finished Goods Master', icon: PackageCheck },
        { id: 'finished_product_categories', moduleKey: 'finished_product_categories', labelAr: 'تصنيفات ومجموعات المنتج التام', labelEn: 'FG Categories', icon: Boxes },
        { id: 'bom', moduleKey: 'bom', labelAr: 'تعبئة وتغليف المنتج التام (BOM)', labelEn: 'Packing & Filling BOM', icon: Layers },
        { id: 'intermediate_bom', moduleKey: 'intermediate_bom', labelAr: 'تصنيع الخامات الوسيطة (M)', labelEn: 'Intermediate BOM (M)', icon: FlaskConical },
        { id: 'production_processes', moduleKey: 'production_processes', labelAr: 'مسارات ومراحل التشغيل (SOP)', labelEn: 'Production Processes & SOPs', icon: Workflow },
        { id: 'warehouses', moduleKey: 'warehouses', labelAr: 'سجل المستودعات والصالات', labelEn: 'Warehouses Master', icon: Warehouse },
        { id: 'safes', moduleKey: 'safes', labelAr: 'سجل الخزائن والخزن النقدية', labelEn: 'Safes & Cash Vaults', icon: Vault },
        { id: 'bank_accounts', moduleKey: 'bank_accounts', labelAr: 'سجل الحسابات والودائع البنكية', labelEn: 'Bank Accounts Master', icon: Landmark },
        { id: 'vehicles', moduleKey: 'vehicles', labelAr: 'سجل أسطول الشاحنات والسيارات', labelEn: 'Vehicles & Fleet Master', icon: Truck },
        { id: 'departments', moduleKey: 'departments', labelAr: 'الأقسام وصلاحياتها', labelEn: 'Departments & Permissions', icon: Building2 },
        { id: 'system_config', moduleKey: 'system_config', labelAr: 'إعدادات وتهيئة النظام', labelEn: 'System Configuration', icon: Settings },
      ]
    },
    {
      id: 'purchases',
      labelAr: 'المشتريات',
      labelEn: 'Purchases',
      icon: ShoppingCart,
      defaultTab: 'orders',
      status: 'active',
      tabs: [
        { id: 'orders', moduleKey: 'purchase_orders', labelAr: 'أوامر الشراء (PO)', labelEn: 'Purchase Orders', icon: ShoppingCart },
        { id: 'receipts', moduleKey: 'goods_receipts', labelAr: 'إذن استلام خامات (GRN)', labelEn: 'Goods Receipt', icon: ArrowDownLeft },
        { id: 'transfers', moduleKey: 'transfers', labelAr: 'تحويلات المخازن (TRN)', labelEn: 'Stock Transfers', icon: ArrowLeftRight },
        {
          id: 'stock',
          moduleKey: 'stock',
          labelAr: 'أرصدة المخازن وكارت الصنف',
          labelEn: 'Stock Balances',
          icon: Boxes,
          subtabs: [
            { id: 'matrix', labelAr: 'مصفوفة المخازن واللوتات', labelEn: 'Stock Matrix' },
            { id: 'kardex', labelAr: 'كارت حركة الصنف (Kardex)', labelEn: 'Kardex Ledger' },
          ]
        },
        {
          id: 'stock_count',
          moduleKey: 'stock_count',
          labelAr: 'الجرد والتسوية المخزنية',
          labelEn: 'Stock Count',
          icon: ClipboardCheck,
          subtabs: [
            { id: 'count_sheets', labelAr: 'شيتات الجرد الفعلي', labelEn: 'Physical Count' },
            { id: 'variances', labelAr: 'تسوية الفروقات والعجز', labelEn: 'Variance Audits' },
          ]
        },
        { id: 'spare_parts', moduleKey: 'spare_parts_issue', labelAr: 'صرف قطع الغيار والمستهلكات (X)', labelEn: 'Spare Parts Issue', icon: Wrench },
      ]
    },
    {
      id: 'production',
      labelAr: 'الإنتاج',
      labelEn: 'Production',
      icon: Factory,
      defaultTab: 'work_orders',
      status: 'active',
      tabs: [
        {
          id: 'work_orders',
          moduleKey: 'work_orders',
          labelAr: 'أوامر التشغيل والإنتاج',
          labelEn: 'Work Orders',
          icon: Factory,
          subtabs: [
            { id: 'plan', labelAr: '١- إدارة وتوزيع خطة الإنتاج (Plan)', labelEn: '1. Production Plan Manager' },
            { id: 'today_prod', labelAr: '٢- تشغيل اليوم والبالتات (Today\'s Prod)', labelEn: '2. Today\'s Pallet Production' },
            { id: 'live_tracking', labelAr: '٣- المتابعة الحية للورديات (Live Tracking)', labelEn: '3. Live Shift Timeline' },
            { id: 'quality_log', labelAr: '٤- سجل جودة الإنتاج (Quality Log)', labelEn: '4. Daily Quality Log' },
          ]
        },
        { id: 'liquid_tanks', moduleKey: 'liquid_tanks', labelAr: 'تشغيل وتانكات الخامات (M)', labelEn: 'Bulk Liquid Tanks (M)', icon: Cog },
        { id: 'liquid_storage', moduleKey: 'liquid_storage', labelAr: 'خزانات وتدفق السوائل (M)', labelEn: 'Floor Liquid Storage (M)', icon: Activity },
        { id: 'faulty_fg', moduleKey: 'faulty_fg', labelAr: 'مرتجعات ومعيب المنتج التام', labelEn: 'Faulty FG & Returns', icon: AlertOctagon },
        { id: 'fg_inward', moduleKey: 'fg_inward', labelAr: 'استلام المنتج التام', labelEn: 'Finished Goods Inward', icon: CheckCircle2 },
        { id: 'fg_balances', moduleKey: 'fg_balances', labelAr: 'أرصدة مخزون المنتج التام', labelEn: 'FG Stock Balances', icon: Boxes },
        { id: 'production_reports', moduleKey: 'production_reports', labelAr: 'تقارير الإنتاجية والأداء التنفيذي', labelEn: 'Production & Performance Reports', icon: BarChart3 },
      ]
    },
    {
      id: 'finance',
      labelAr: 'المالية',
      labelEn: 'Finance',
      icon: BadgeDollarSign,
      defaultTab: 'cash_safes',
      status: 'active',
      tabs: [
        {
          id: 'cash_safes',
          moduleKey: 'cash_safes',
          labelAr: 'الخزائن النقدية والعهد',
          labelEn: 'Cash Safes & Vaults',
          icon: Coins,
          subtabs: [
            { id: 'safes_hub', labelAr: 'الخزائن والنقدية', labelEn: 'Cash Safes & Vaults' },
            { id: 'custodies_advances', labelAr: 'سجل العهد والسلف', labelEn: 'Custodies & Advances' },
          ]
        },
        {
          id: 'banks',
          moduleKey: 'banks',
          labelAr: 'الحسابات البنكية والشيكات',
          labelEn: 'Bank Accounts & Cheques',
          icon: Landmark,
          subtabs: [
            { id: 'bank_list', labelAr: 'حسابات البنوك المعتمدة', labelEn: 'Bank Accounts' },
            { id: 'cheques_ledger', labelAr: 'حافظة الشيكات', labelEn: 'Cheques Ledger' },
            { id: 'bank_reconciliation', labelAr: 'مطابقة كشف الحساب', labelEn: 'Bank Reconciliation' },
          ]
        },
        {
          id: 'dues_tracking',
          moduleKey: 'dues_tracking',
          labelAr: 'متابعة الاستحقاقات والدفعات',
          labelEn: 'Dues & Installments Tracking',
          icon: Receipt,
          subtabs: [
            { id: 'suppliers', labelAr: 'استحقاقات ودفعات الموردين', labelEn: 'Suppliers Dues & Installments' },
            { id: 'clients', labelAr: 'استحقاقات وتحصيلات العملاء', labelEn: 'Clients Receivables & Dues' },
          ]
        },
        {
          id: 'party_statements',
          moduleKey: 'party_statements',
          labelAr: 'كشوف حسابات الموردين والعملاء',
          labelEn: 'Partner Statements',
          icon: FileText,
          subtabs: [
            { id: 'supplier', labelAr: 'كشوف حسابات الموردين', labelEn: 'Supplier Statements' },
            { id: 'client', labelAr: 'كشوف حسابات العملاء', labelEn: 'Client Statements' },
          ]
        },
        {
          id: 'accounts',
          moduleKey: 'accounts',
          labelAr: 'دليل الحسابات والأستاذ العام',
          labelEn: 'Chart of Accounts & GL',
          icon: BadgeDollarSign,
          subtabs: [
            { id: 'chart_tree', labelAr: 'شجرة الحسابات', labelEn: 'Accounts Tree' },
            { id: 'journal_vouchers', labelAr: 'قيود اليومية', labelEn: 'Journal Entries' },
            { id: 'trial_balance', labelAr: 'ميزان المراجعة', labelEn: 'Trial Balance' },
          ]
        },
        {
          id: 'financial_statements',
          moduleKey: 'financial_statements',
          labelAr: 'القوائم المالية والتقارير',
          labelEn: 'Financial Statements',
          icon: BarChart3,
          subtabs: [
            { id: 'income_statement', labelAr: 'قائمة الدخل (P&L)', labelEn: 'Income Statement' },
            { id: 'balance_sheet', labelAr: 'المركز المالي', labelEn: 'Balance Sheet' },
            { id: 'cash_flow', labelAr: 'التدفقات النقدية', labelEn: 'Cash Flow' },
          ]
        },
        {
          id: 'gl_routing',
          moduleKey: 'gl_routing',
          labelAr: 'التوجيه والترحيل المحاسبي',
          labelEn: 'GL Routing & Classification',
          icon: GitBranch,
          subtabs: [
            { id: 'pending', labelAr: 'بانتظار التوجيه', labelEn: 'Pending Queue' },
            { id: 'all', labelAr: 'كافة المعاملات', labelEn: 'All Transactions' },
          ]
        },
      ]
    },
    {
      id: 'sales',
      labelAr: 'المبيعات',
      labelEn: 'Sales',
      icon: TrendingUp,
      defaultTab: 'sales_orders',
      tabs: [
        {
          id: 'sales_orders',
          moduleKey: 'sales_orders',
          labelAr: 'أوامر البيع والتوريد',
          labelEn: 'Sales Orders',
          icon: ShoppingCart,
        },
        {
          id: 'loading_plan',
          moduleKey: 'loading_plan',
          labelAr: 'خطة التحميل',
          labelEn: 'Loading Plan',
          icon: Truck,
        },
        {
          id: 'truck_dispatch',
          moduleKey: 'truck_dispatch',
          labelAr: 'تسليم واستلام الشاحنات',
          labelEn: 'Truck Dispatch & Receiving',
          icon: PackageCheck,
        },
        {
          id: 'sales_invoicing',
          moduleKey: 'sales_invoicing',
          labelAr: 'الفواتير وإذون التسليم',
          labelEn: 'Sales Invoicing',
          icon: Receipt,
        },
        {
          id: 'price_lists',
          moduleKey: 'price_lists',
          labelAr: 'قوائم الأسعار',
          labelEn: 'Price Lists',
          icon: BadgeDollarSign,
        },
        {
          id: 'client_contracts',
          moduleKey: 'client_contracts',
          labelAr: 'عقود وخصومات العملاء',
          labelEn: 'Client Contracts',
          icon: Handshake,
        },
      ]
    },
    {
      id: 'hr',
      labelAr: 'الموارد البشرية',
      labelEn: 'HR',
      icon: Users,
      defaultTab: 'employees',
      status: 'active',
      tabs: [
        { id: 'employees', moduleKey: 'employees', labelAr: 'الموظفون والملفات الوظيفية', labelEn: 'Employees & Profiles', icon: Users },
        { id: 'hr_org', moduleKey: 'hr_org', labelAr: 'الهيكل والمستخدمون', labelEn: 'Org & Users', icon: Building2 },
        { id: 'hr_insurance', moduleKey: 'hr_insurance', labelAr: 'التأمينات', labelEn: 'Insurance', icon: ShieldCheck },
        { id: 'hr_attendance', moduleKey: 'hr_attendance', labelAr: 'الحضور والإجازات', labelEn: 'Attendance & Leaves', icon: Clock },
        { id: 'hr_payroll', moduleKey: 'hr_payroll', labelAr: 'الرواتب', labelEn: 'Salaries & Payroll', icon: BadgeDollarSign },
        { id: 'hr_commissions', moduleKey: 'hr_commissions', labelAr: 'العمولات', labelEn: 'Commissions', icon: Percent },
        { id: 'hr_config', moduleKey: 'hr_config', labelAr: 'السياسات', labelEn: 'HR Policies & Config', icon: Settings },
      ]
    },
    ...(canSeeOpeningBalances
      ? (() => {
          const obIcons = {
            safes: Coins,
            banks: Landmark,
            cheques: Receipt,
            raw_materials: Boxes,
            wip_liquids: FlaskConical,
            finished_goods: PackageCheck,
            clients: Users,
            suppliers: Building2,
            staff_custodies: Wallet,
            balance_sheet: Scale,
          };
          const permittedObTabs = OPENING_BALANCE_TABS.filter((t) =>
            assignedOpeningDomainIds.includes(t.id)
          ).map((t) => ({
            id: toOpeningRouteTabId(t.id),
            moduleKey: 'opening_balances',
            labelAr: t.shortLabelAr,
            labelEn: t.shortLabelEn,
            icon: obIcons[t.id] || Scale,
          }));
          return [
            {
              id: 'opening_balances',
              labelAr: 'الأرصدة الافتتاحية',
              labelEn: 'Opening Balances',
              icon: Scale,
              defaultTab: permittedObTabs[0]?.id || 'ob_safes',
              status: 'active',
              tabs: permittedObTabs,
            },
          ];
        })()
      : []),
  ];

  const isTabPermitted = (tab) => {
    if (tab.id === 'opening_balances' || String(tab.id).startsWith('ob_')) {
      return canSeeOpeningBalances && (tab.id === 'opening_balances' || assignedOpeningDomainIds.some((d) => toOpeningRouteTabId(d) === tab.id));
    }
    if (isGeneralAdmin) return true;
    if (!effectivePermissions?.modules) return true;
    const key = tab.moduleKey || tab.id;
    return effectivePermissions.modules[key] !== false;
  };

  const isModulePermitted = (mod) => {
    if (mod.id === 'opening_balances') return canSeeOpeningBalances;
    // Module visibility is derived strictly from having at least 1 permitted tab
    // (filtered below via `mod.tabs.length > 0`). General Admin always sees all.
    return true;
  };

  const ERP_NAV_STRUCTURE = sortModulesByOrder(
    RAW_ERP_STRUCTURE
      .filter(isModulePermitted)
      .map((mod) => {
        const defApp = DEFAULT_MODULE_APPEARANCE[mod.id] || { color: '#014EA8', iconName: 'Package' };
        const modApp = moduleAppearance[mod.id] || defApp;
        return {
          ...mod,
          labelAr: modApp.labelAr || mod.labelAr,
          labelEn: modApp.labelEn || mod.labelEn,
          color: modApp.color || defApp.color,
          iconName: modApp.iconName || defApp.iconName,
          icon: modApp.iconName ? getIconComponent(modApp.iconName) : mod.icon,
          tabs: (mod.tabs || [])
            .map((tab) => {
              const customConfig = tabConfigs[tab.id];
              if (customConfig) {
                return {
                  ...tab,
                  labelAr: customConfig.labelAr || tab.labelAr,
                  labelEn: customConfig.labelEn || tab.labelEn,
                  icon: customConfig.iconName ? getIconComponent(customConfig.iconName) : tab.icon,
                  color: customConfig.color || '#059669',
                  order: typeof customConfig.order === 'number' ? customConfig.order : 99,
                };
              }
              return { ...tab, color: '#059669', order: 99 };
            })
            .filter(isTabPermitted)
            .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99)),
        };
      })
      .filter((mod) => isGeneralAdmin || mod.status === 'upcoming' || mod.tabs.length > 0),
    (mod) => mod.id,
    moduleOrder
  );

  const expandedModule = ERP_NAV_STRUCTURE.find(
    (m) => m.id === expandedModuleId && m.status !== 'upcoming'
  ) || null;

  const getModuleDefaultTabId = (mod) => {
    if (!mod || !Array.isArray(mod.tabs) || mod.tabs.length === 0) return '';
    const userDefault = currentUser?.defaultModuleTabs?.[mod.id];
    if (userDefault && mod.tabs.some((t) => t.id === userDefault)) return userDefault;
    const fallback =
      mod.id === 'master_data'
        ? 'items'
        : mod.id === 'production'
        ? 'work_orders'
        : mod.id === 'purchases'
        ? 'orders'
        : mod.id === 'finance'
        ? 'cash_safes'
        : mod.id === 'opening_balances'
        ? mod.tabs[0]?.id || 'ob_safes'
        : 'dashboard';
    if (mod.tabs.some((t) => t.id === fallback)) return fallback;
    return mod.tabs[0]?.id || '';
  };

  // Sync browser tab favicon & title with the active module
  useEffect(() => {
    if (!activeModule || activeModule === 'landing' || activeTab === 'landing') {
      resetDefaultFavicon();
      return;
    }
    const mod = ERP_NAV_STRUCTURE.find((m) => m.id === activeModule);
    if (!mod) {
      resetDefaultFavicon();
      return;
    }
    const activeTabObj = mod.tabs?.find((t) => t.id === activeTab);
    const badgeColor = mod.color || '#014EA8';
    const modTitle = isAr ? mod.labelAr : mod.labelEn;
    const tabTitle = activeTabObj ? (isAr ? activeTabObj.labelAr : activeTabObj.labelEn) : '';
    const fullTitle = tabTitle
      ? `${tabTitle} · ${modTitle} — ${isAr ? 'الطاووس ERP' : 'Al Tawoos ERP'}`
      : `${modTitle} — ${isAr ? 'الطاووس ERP' : 'Al Tawoos ERP'}`;
    applyModuleFavicon({
      IconComponent: mod.icon,
      bgColor: badgeColor,
      title: fullTitle,
    });
  }, [activeModule, activeTab, isAr, tabConfigs, moduleOrder, moduleAppearance]);

  const chipBase =
    'inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[32px] [@media(pointer:coarse)]:min-h-[38px] rounded-full border text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

  return (
    <header ref={headerRef} className="bg-white text-slate-800 border-b border-slate-200 sticky top-0 z-50 shadow-xs">
      {/* Row 1: Compact Topbar (logo + utilities + teammates + logout) */}
      <div className="px-2.5 sm:px-3 md:px-5 py-2 flex items-center justify-between gap-1.5 sm:gap-3">
        {/* Start: Brand Logo */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              closeAllMenus();
              onSelectModule('landing', 'landing');
            }}
            className="flex items-center gap-2 cursor-pointer hover:opacity-85 transition shrink-0"
            title={isAr ? 'العودة للبوابة الرئيسية' : 'Return to ERP Hub'}
            aria-label={isAr ? 'العودة للبوابة الرئيسية' : 'Return to ERP Hub'}
          >
            <img
              src="/favicon.svg"
              alt="Al Tawoos"
              className="sm:hidden h-9 w-9 object-contain"
            />
            <img
              src="/logo.svg"
              alt="Al Tawoos Logo"
              onError={(e) => { e.currentTarget.src = '/logo-inverted.svg'; }}
              className="hidden sm:block h-8 md:h-9 w-auto max-w-[160px] md:max-w-[185px] object-contain"
            />
          </button>
        </div>

        {/* Right Side: Universal Database Refresh, Actions Required, Notifications, & Online Teammates Header Presence Pill */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* 1. Actions Required Button & Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = openDropdown === 'actions' ? null : 'actions';
                setOpenDropdown(next);
                if (next === 'actions') {
                  reconcilePendingActions().catch(() => {});
                }
              }}
              className={`relative p-2 rounded-xl transition cursor-pointer border flex items-center justify-center min-w-[38px] min-h-[38px] ${
                openDropdown === 'actions'
                  ? 'bg-amber-500/10 border-amber-400 text-amber-700 shadow-xs'
                  : ((headerAlerts?.actionsBadgeCount || 0) > 0
                    ? 'bg-amber-50/80 hover:bg-amber-100 border-amber-200 text-amber-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-amber-600')
              }`}
              title={isAr ? 'الإجراءات والاعتمادات المطلوبة' : 'Actions Required'}
            >
              <ClipboardCheck className={`h-4.5 w-4.5 ${(headerAlerts?.actionsBadgeCount || 0) > 0 ? 'text-amber-600' : 'text-slate-500'}`} />
              {(headerAlerts?.actionsBadgeCount || 0) > 0 && (
                <span className="absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 bg-gradient-to-r from-amber-500 to-rose-500 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-md animate-in zoom-in-75">
                  {(headerAlerts?.actionsBadgeCount || 0) > 99 ? '99+' : headerAlerts?.actionsBadgeCount}
                </span>
              )}
            </button>

            {/* Actions Popover Dropdown */}
            {openDropdown === 'actions' && (
              <>
                {/* Mobile Backdrop */}
                <div
                  role="dialog"
                  aria-modal="true"
                  className="fixed inset-0 bg-slate-900/25 backdrop-blur-2xs z-60 sm:hidden animate-in fade-in duration-150"
                  onClick={() => setOpenDropdown(null)}
                />
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="fixed inset-x-2.5 top-[calc(var(--erp-header-height,96px)+4px)] sm:absolute sm:inset-x-auto sm:top-full sm:mt-2 sm:w-96 sm:end-0 z-70 bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
                >
                  {/* Header */}
                  <div className="px-4 py-3 bg-gradient-to-r from-amber-500 to-amber-600 text-white flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ClipboardCheck className="h-4.5 w-4.5" />
                      <span className="font-extrabold text-xs">
                        {isAr ? 'إجراءات واعتمادات مطلوبة منك' : 'Actions & Approvals Required'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="bg-white/25 text-white font-black text-[10px] px-2 py-0.5 rounded-full">
                        {headerAlerts?.actionsBadgeCount || 0} {isAr ? 'معلق' : 'pending'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpenDropdown(null)}
                        className="sm:hidden p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/20 transition cursor-pointer"
                        title={isAr ? 'إغلاق' : 'Close'}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* List */}
                  <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100 p-1.5 space-y-1">
                    {(!headerAlerts?.actionsQueue || headerAlerts.actionsQueue.length === 0) ? (
                      <div className="py-8 px-4 text-center">
                        <div className="w-10 h-10 mx-auto rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-2">
                          <Check className="h-5 w-5" />
                        </div>
                        <p className="text-xs font-bold text-slate-700">
                          {isAr ? 'لا توجد إجراءات معلقة تتطلب اعتمادك' : 'No pending actions require your action'}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {isAr ? 'كافة المعاملات والتحويلات مستوفاة' : 'All transactions and handshakes are up to date'}
                        </p>
                      </div>
                    ) : (
                      headerAlerts.actionsQueue.map((act) => {
                        const title = isAr ? (act.title || act.titleEn) : (act.titleEn || act.title);
                        const message = isAr ? (act.message || act.messageEn) : (act.messageEn || act.message);
                        const isOverdue = Boolean(act.isOverdue);
                        const overdueTooltip = isAr
                          ? `تجاوزت المهلة المحددة (${headerAlerts.actionAutoExpireHours || 48} ساعة)`
                          : `Exceeded configured threshold (${headerAlerts.actionAutoExpireHours || 48}h)`;
                        return (
                          <div
                            key={act.id}
                            className={`w-full p-2.5 rounded-xl border transition group text-start block relative ${
                              isOverdue
                                ? 'border-rose-200 bg-rose-50/40 hover:bg-rose-50/80'
                                : 'border-transparent hover:bg-amber-50/70 hover:border-amber-200/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-extrabold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-md truncate max-w-[140px]">
                                  {act.docNumber || act.docId}
                                </span>
                                {isOverdue && (
                                  <span
                                    title={overdueTooltip}
                                    className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 shrink-0"
                                  >
                                    {isAr ? 'متأخر' : 'Overdue'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-slate-400 font-medium">
                                  {formatStaticTriggerTime(act.createdAt, isAr)}
                                </span>
                                {isManuallyCompletableAction(act.actionType) && (
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      const res = await headerAlerts?.completeAction?.(
                                        act.actionType,
                                        act.docId,
                                        isAr ? 'تم الإتمام يدوياً بواسطة المستخدم' : 'Manually resolved by user',
                                        act.id,
                                        'manual_header'
                                      );
                                      if (res && res.ok === false) {
                                        showAlert({
                                          variant: 'error',
                                          message: isAr
                                            ? `تعذر إغلاق الإجراء: ${res.error || 'خطأ غير معروف'}`
                                            : `Could not complete action: ${res.error || 'Unknown error'}`,
                                        });
                                      }
                                    }}
                                    className="p-1 rounded-md bg-amber-100 hover:bg-emerald-600 hover:text-white text-amber-800 transition cursor-pointer flex items-center gap-0.5 text-[10px] font-bold shadow-2xs"
                                    title={isAr ? 'تحديد كمكتمل / إزالة من المعلق' : 'Mark as done / Unpin'}
                                  >
                                    <Check className="h-3 w-3" />
                                    <span>{isAr ? 'تم' : 'Done'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                handleNavigateToAction(act);
                              }}
                              className="cursor-pointer"
                            >
                              <div className="text-xs font-black text-slate-900 group-hover:text-amber-900 leading-snug">
                                {title}
                              </div>
                              {message && (
                                <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5 leading-relaxed font-medium">
                                  {message}
                                </p>
                              )}
                              <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 font-medium">
                                <span>
                                  {isAr ? `بطلب من: ${act.createdByName || 'النظام'}` : `By: ${act.createdByName || 'System'}`}
                                </span>
                                <div className="inline-flex items-center gap-1.5">
                                  {act.targetTab && (() => {
                                    const dest = resolveModuleAndTab(
                                      act.actionType === 'fg_inward_verification' ? 'production' : act.targetModule,
                                      act.actionType === 'fg_inward_verification' ? 'fg_inward' : act.targetTab
                                    );
                                    if (typeof canJumpToTab === 'function' && !canJumpToTab(dest.tab, dest.module)) {
                                      return null;
                                    }
                                    const href = buildRecordDeepUrl({
                                      tab: dest.tab,
                                      module: dest.module,
                                      recordId: act.highlightId || act.docId || '',
                                      commentThreadId: act.commentThreadId || (act.actionType === 'comment_task' ? act.docId : ''),
                                      subTab: act.subTab || act.metadata?.subTab || '',
                                      absolute: true,
                                    });
                                    return (
                                      <a
                                        href={href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        title={isAr ? 'فتح في تبويب جديد' : 'Open in new tab'}
                                        aria-label={isAr ? 'فتح في تبويب جديد' : 'Open in new tab'}
                                        className="p-1 rounded-md text-slate-400 hover:text-amber-700 hover:bg-amber-100/80 transition inline-flex items-center"
                                      >
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    );
                                  })()}
                                  <span className="text-amber-600 font-bold group-hover:underline">
                                    {isAr ? 'انتقال للإجراء ←' : 'Go to action →'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 2. Notifications Button & Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenDropdown(openDropdown === 'notifications' ? null : 'notifications')}
              className={`relative p-2 rounded-xl transition cursor-pointer border flex items-center justify-center min-w-[38px] min-h-[38px] ${
                openDropdown === 'notifications'
                  ? 'bg-brand-500/10 border-brand-400 text-brand-700 shadow-xs'
                  : ((headerAlerts?.notificationsBadgeCount || 0) > 0
                    ? 'bg-brand-50/80 hover:bg-brand-100 border-brand-200 text-brand-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-brand-600')
              }`}
              title={isAr ? 'الإشعارات' : 'Notifications'}
            >
              <Bell className={`h-4.5 w-4.5 ${(headerAlerts?.notificationsBadgeCount || 0) > 0 ? 'text-brand-600' : 'text-slate-500'}`} />
              {(headerAlerts?.notificationsBadgeCount || 0) > 0 && (
                <span className="absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 bg-brand-600 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-md animate-in zoom-in-75">
                  {(headerAlerts?.notificationsBadgeCount || 0) > 99 ? '99+' : headerAlerts?.notificationsBadgeCount}
                </span>
              )}
            </button>

            {/* Notifications Popover Dropdown */}
            {openDropdown === 'notifications' && (
              <>
                {/* Mobile Backdrop */}
                <div
                  role="dialog"
                  aria-modal="true"
                  className="fixed inset-0 bg-slate-900/25 backdrop-blur-2xs z-60 sm:hidden animate-in fade-in duration-150"
                  onClick={() => setOpenDropdown(null)}
                />
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="fixed inset-x-2.5 top-[calc(var(--erp-header-height,96px)+4px)] sm:absolute sm:inset-x-auto sm:top-full sm:mt-2 sm:w-96 sm:end-0 z-70 bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
                >
                  {/* Header */}
                  <div className="px-4 py-3 bg-gradient-to-r from-brand-600 to-brand-800 text-white flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bell className="h-4.5 w-4.5" />
                      <span className="font-extrabold text-xs">
                        {isAr ? 'سجل الإشعارات والتنبيهات' : 'Notifications & Alerts'}
                      </span>
                      {(headerAlerts?.notificationsBadgeCount || 0) > 0 && (
                        <span className="bg-white/25 text-white font-black text-[10px] px-2 py-0.5 rounded-full">
                          {headerAlerts?.notificationsBadgeCount} {isAr ? 'جديد' : 'new'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {(headerAlerts?.notificationsBadgeCount || 0) > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            headerAlerts?.markAllAsRead?.();
                          }}
                          className="text-[11px] font-bold text-white hover:text-brand-100 underline decoration-white/60 cursor-pointer flex items-center gap-1"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span className="hidden xs:inline">{isAr ? 'تحديد الكل كمقروء' : 'Mark all read'}</span>
                        </button>
                      )}
                      {notifFilterTab === 'all' &&
                        (headerAlerts?.notifications || []).some(
                          (n) => Array.isArray(n.readBy) && n.readBy.includes(currentUser?.id)
                        ) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              headerAlerts?.clearReadNotifications?.();
                            }}
                            className="text-[11px] font-bold text-white/90 hover:text-white underline decoration-white/60 cursor-pointer"
                            title={isAr ? 'إخفاء كافة الإشعارات المقروءة' : 'Dismiss all read notifications'}
                          >
                            {isAr ? 'مسح المقروء' : 'Clear read'}
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => setOpenDropdown(null)}
                        className="sm:hidden p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/20 transition cursor-pointer"
                        title={isAr ? 'إغلاق' : 'Close'}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Segmented Unread / All Tabs (Q5) */}
                  <div className="px-2.5 pt-2 pb-1.5 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNotifFilterTab('unread');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        notifFilterTab === 'unread'
                          ? 'bg-brand-600 text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr
                        ? `غير مقروء (${headerAlerts?.notificationsBadgeCount || 0})`
                        : `Unread (${headerAlerts?.notificationsBadgeCount || 0})`}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNotifFilterTab('all');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        notifFilterTab === 'all'
                          ? 'bg-brand-600 text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr
                        ? `الكل (${(headerAlerts?.notifications || []).length})`
                        : `All (${(headerAlerts?.notifications || []).length})`}
                    </button>
                  </div>

                  {/* Enable Mobile Alerts Banner if not granted */}
                  {headerAlerts?.permissionStatus !== 'granted' && (
                    <div className="p-3 bg-brand-50 border-b border-brand-100 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="p-1.5 bg-brand-100 text-brand-700 rounded-lg shrink-0">
                          <BellRing className="h-4 w-4 animate-bounce" />
                        </div>
                        <div
                          className="text-[11px] leading-tight"
                          title={isAr ? 'لتصلك الإشعارات والاعتمادات فوراً' : 'Receive instant alerts on your phone'}
                        >
                          <p className="font-extrabold text-brand-950">
                            {isAr ? 'تفعيل تنبيهات الهاتف' : 'Enable Mobile Alerts'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const res = await headerAlerts?.requestPermission?.();
                          if (!res?.success) {
                            if (res?.reason === 'ios_not_homescreen') {
                              setShowIosGuideModal(true);
                            } else if (res?.reason === 'insecure_origin') {
                              setPermissionNoticeModal({
                                type: 'insecure_origin',
                                title: isAr ? 'رابط مشفر مطلوب (HTTPS)' : 'HTTPS Connection Required',
                                body: isAr
                                  ? 'متصفحات الهواتف المحمولة ونظام iOS تمنع تفعيل الإشعارات عبر روابط http:// غير المشفرة. لتفعيل الإشعارات على هاتفك، يرجى فتح رابط الاستضافة الآمن (https://al-tawoos-erp.web.app).'
                                  : 'Mobile browsers and iOS require an encrypted HTTPS connection (such as https://al-tawoos-erp.web.app). Notifications cannot be enabled over plain http:// for browser security reasons.'
                              });
                            } else if (res?.reason === 'denied') {
                              setPermissionNoticeModal({
                                type: 'denied',
                                title: isAr ? 'تم حظر الإشعارات في المتصفح' : 'Notifications Blocked',
                                body: isAr
                                  ? 'تم حظر إشعارات الموقع في إعدادات متصفحك. لإعادة تفعيلها، توجه إلى إعدادات المتصفح في هاتفك واسمح بالإشعارات لهذا الموقع.'
                                  : 'Notifications are blocked in your browser settings. Please go to browser site settings and allow notifications.'
                              });
                            } else {
                              setShowIosGuideModal(true);
                            }
                          }
                        }}
                        className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-[10px] font-bold shrink-0 transition cursor-pointer shadow-xs"
                      >
                        {isAr ? 'تفعيل الآن' : 'Enable'}
                      </button>
                    </div>
                  )}

                  {/* Link Device Banner if permission is granted but this device has no FCM token yet */}
                  {headerAlerts?.permissionStatus === 'granted' &&
                    (!Array.isArray(currentUser?.fcmTokens) || currentUser.fcmTokens.length === 0) && (
                    <div className="p-2.5 bg-blue-50 border-b border-blue-100 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg shrink-0">
                            <Smartphone className="h-4 w-4" />
                          </div>
                          <div
                            className="text-[11px] leading-tight"
                            title={isAr ? 'لتصلك الإشعارات وشاشة الهاتف مقفلة' : 'To receive alerts when screen is locked'}
                          >
                            <p className="font-extrabold text-blue-950">
                              {isAr ? 'ربط هذا الجهاز بحسابك' : 'Link Device to Account'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isLinkingDevice}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setIsLinkingDevice(true);
                            setDeviceLinkFeedback(null);
                            try {
                              await requestFcmPushPermission(currentUser);
                              const res = await syncFcmUserDevice(currentUser);
                              setDeviceLinkFeedback(
                                res?.synced
                                  ? (isAr ? 'تم ربط وتفعيل هذا الجهاز بنجاح' : 'Device linked successfully')
                                  : (isAr ? 'تعذر ربط الجهاز' : 'Could not link device')
                              );
                              if (res?.synced) playNotificationSound();
                            } catch (err) {
                              setDeviceLinkFeedback(err.message);
                            } finally {
                              setIsLinkingDevice(false);
                              setTimeout(() => setDeviceLinkFeedback(null), 4000);
                            }
                          }}
                          className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-[10px] font-bold shrink-0 transition cursor-pointer shadow-xs flex items-center gap-1 disabled:opacity-50"
                        >
                          {isLinkingDevice ? <PeacockLoader size="xxs" inline variant="white" /> : null}
                          <span>{isLinkingDevice ? (isAr ? 'جاري الربط...' : 'Linking...') : (isAr ? 'ربط الآن' : 'Link Now')}</span>
                        </button>
                      </div>
                      {deviceLinkFeedback && (
                        <p className="text-[10px] font-bold text-emerald-700 animate-in fade-in">
                          {deviceLinkFeedback}
                        </p>
                      )}
                    </div>
                  )}

                  {/* List */}
                  <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100 p-1.5 space-y-1">
                    {(() => {
                      const visibleNotifs =
                        notifFilterTab === 'unread'
                          ? (headerAlerts?.unreadNotifications || [])
                          : (headerAlerts?.notifications || []);
                      if (visibleNotifs.length === 0) {
                        return (
                          <div className="py-8 px-4 text-center">
                            <div className="w-10 h-10 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-2">
                              <Bell className="h-5 w-5" />
                            </div>
                            <p className="text-xs font-bold text-slate-700">
                              {notifFilterTab === 'unread'
                                ? (isAr ? 'لا توجد إشعارات غير مقروءة' : 'No unread notifications')
                                : (isAr ? 'لا توجد إشعارات حالياً' : 'No notifications right now')}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {isAr ? 'ستظهر هنا كافة المستجدات والتحديثات' : 'System updates and alerts will appear here'}
                            </p>
                          </div>
                        );
                      }
                      return visibleNotifs.map((notif) => {
                        const isUnread = !notif.readBy || !notif.readBy.includes(currentUser?.id);
                        const title = isAr ? (notif.title || notif.titleEn) : (notif.titleEn || notif.title);
                        const message = isAr ? (notif.message || notif.messageEn) : (notif.messageEn || notif.message);
                        return (
                          <div
                            key={notif.id}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNavigateToNotification(notif);
                            }}
                            className={`w-full p-2.5 rounded-xl transition cursor-pointer text-start flex items-start gap-2 group ${
                              isUnread
                                ? 'bg-brand-50/50 hover:bg-brand-50 border border-brand-100 font-semibold'
                                : 'hover:bg-slate-50 border border-transparent text-slate-600'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                                isUnread ? 'bg-brand-500 ring-2 ring-brand-200' : 'bg-transparent'
                              }`}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 mb-0.5">
                                <span className="text-xs font-black text-slate-900 truncate">
                                  {title}
                                </span>
                                <span className="text-[10px] text-slate-400 shrink-0 font-medium">
                                  {formatStaticTriggerTime(notif.createdAt, isAr)}
                                </span>
                              </div>
                              {message && (
                                <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                                  {message}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {notif.targetTab && (() => {
                                const dest = resolveModuleAndTab(notif.targetModule, notif.targetTab);
                                if (typeof canJumpToTab === 'function' && !canJumpToTab(dest.tab, dest.module)) {
                                  return null;
                                }
                                const href = buildRecordDeepUrl({
                                  tab: dest.tab,
                                  module: dest.module,
                                  recordId: notif.highlightId || notif.metadata?.targetDocId || '',
                                  commentThreadId: notif.commentThreadId || notif.metadata?.threadId || '',
                                  subTab: notif.subTab || notif.metadata?.subTab || '',
                                  absolute: true,
                                });
                                return (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    title={isAr ? 'فتح في تبويب جديد' : 'Open in new tab'}
                                    aria-label={isAr ? 'فتح في تبويب جديد' : 'Open in new tab'}
                                    className="p-1 rounded-md text-slate-300 hover:text-brand-700 hover:bg-brand-50 transition inline-flex items-center opacity-70 group-hover:opacity-100"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </a>
                                );
                              })()}
                              <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                headerAlerts?.dismissNotification?.(notif.id);
                              }}
                              className="p-1 rounded-md text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0 opacity-70 group-hover:opacity-100"
                              title={isAr ? 'إخفاء الإشعار' : 'Dismiss notification'}
                              aria-label={isAr ? 'إخفاء الإشعار' : 'Dismiss notification'}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 2.5 Global Collaborative Comments & Tasks Drawer Button (badge = UNREAD messages ONLY — Q1!) */}
          {setIsCommentsDrawerOpen && (
            <button
              type="button"
              onClick={() => setIsCommentsDrawerOpen(true)}
              className="relative p-2 rounded-xl transition cursor-pointer border flex items-center justify-center min-w-[38px] min-h-[38px] bg-white hover:bg-brand-50/80 border-slate-200 hover:border-brand-200 text-slate-600 hover:text-brand-700 shadow-2xs"
              title={isAr ? 'مركز المحادثات والمهام التعاونية (التعليقات)' : 'Collaborative Comments & Tasks'}
            >
              <MessageSquare className="h-4.5 w-4.5 text-slate-500 hover:text-brand-600" />
              {(commentStats?.unreadMessagesCount || 0) > 0 && (
                <span className="absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 bg-[#014EA8] text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-md animate-in zoom-in-75">
                  {commentStats.unreadMessagesCount > 99 ? '99+' : commentStats.unreadMessagesCount}
                </span>
              )}
            </button>
          )}

          {/* 3. Online Teammates Header Presence Pill */}
          <HeaderPresencePill
            onlineUsers={onlineTeammates}
            presenceLoading={presenceLoading}
            onRefreshPresence={onRefreshPresence}
            currentUser={currentUser}
            isAr={isAr}
          />

          {/* 4. Header User Persona Switcher (Admin Only) or Active User Badge — desktop/tablet only (mobile uses sidebar footer) */}
          {onSelectUser && testUsers && testUsers.length > 0 ? (
            <div className="hidden sm:flex items-center gap-1.5 bg-slate-100/90 hover:bg-slate-200/80 px-2 py-1.5 rounded-xl border border-slate-200/80 shadow-2xs transition">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-600 shrink-0" />
              <select
                value={currentUser?.id || ''}
                onChange={(e) => onSelectUser(e.target.value)}
                className="bg-transparent text-xs text-slate-800 font-bold focus:outline-none cursor-pointer max-w-[130px] md:max-w-[160px] truncate"
                title={isAr ? 'تبديل المستخدم النشط' : 'Switch active user persona'}
              >
                {testUsers.map((u) => {
                  const displayName = isAr
                    ? (u.nameAr || u.name || u.id)
                    : (u.name || u.nameAr || u.id);
                  const roleBadge = u.isGeneralAdmin || u.role === 'general_admin'
                    ? (isAr ? 'مسؤول عام' : 'Admin')
                    : (isAr ? 'مستخدم' : 'User');
                  return (
                    <option key={u.id} value={u.id}>
                      {displayName} ({roleBadge})
                    </option>
                  );
                })}
              </select>
            </div>
          ) : (
            <div className="hidden lg:flex items-center gap-1.5 bg-slate-100/90 px-2.5 py-1.5 rounded-xl border border-slate-200/80 text-xs font-bold text-slate-800 max-w-[160px]">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-600 shrink-0" />
              <span className="truncate">{isAr ? (currentUser?.nameAr || currentUser?.name) : (currentUser?.name || currentUser?.nameAr)}</span>
            </div>
          )}

          {/* 4.5 Language Toggle (compact button right before Sign Out) */}
          {onToggleLanguage && (
            <button
              type="button"
              onClick={onToggleLanguage}
              title={isAr ? 'تبديل اللغة إلى الإنجليزية' : 'Switch to Arabic'}
              aria-label={isAr ? 'تبديل اللغة' : 'Toggle Language'}
              className="inline-flex items-center justify-center gap-1 min-w-[38px] min-h-[38px] px-2 rounded-xl bg-slate-100 hover:bg-brand-50 hover:text-brand-700 text-slate-700 border border-slate-200/80 text-[11px] font-black transition cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5 text-brand-600 shrink-0" />
              <span>{isAr ? 'EN' : 'ع'}</span>
            </button>
          )}

          {/* 5. Logout (outer edge) */}
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              title={isAr ? 'تسجيل الخروج' : 'Sign Out'}
              aria-label={isAr ? 'تسجيل الخروج' : 'Sign Out'}
              className="inline-flex items-center justify-center min-w-[38px] min-h-[38px] rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 border border-slate-200/80 transition cursor-pointer"
            >
              <LogOut className="h-4 w-4 rtl:rotate-180" />
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Main Module Navigation Bar (compact chip per module + far-end Recent Tabs popover) */}
      <nav
        aria-label={isAr ? 'وحدات النظام' : 'ERP Modules'}
        className="border-t border-slate-100 bg-slate-50/80"
      >
        <div className="px-2.5 sm:px-3 md:px-5 py-1.5 flex items-center justify-between gap-2">
          <ul ref={moduleChipsRef} className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto md:flex-wrap snap-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {ERP_NAV_STRUCTURE.map((mod) => {
            const ModIcon = mod.icon || FileText;
            const isUpcoming = mod.status === 'upcoming';
            const isCurrent = mod.id === activeModule && activeTab !== 'landing';
            const isExpanded = expandedModuleId === mod.id;
            const isTempModule = mod.id === 'opening_balances';
            if (isUpcoming) {
              return (
                <li key={mod.id} className="shrink-0 snap-start">
                  <button
                    type="button"
                    disabled
                    title={isAr ? 'قريباً' : 'Coming soon'}
                    className={`${chipBase} bg-white text-slate-400 border-dashed border-slate-200 cursor-not-allowed opacity-70`}
                  >
                    <ModIcon className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                    <span>{isAr ? mod.labelAr : mod.labelEn}</span>
                    <span className="text-[10px] font-semibold opacity-75">
                      ({isAr ? 'قريباً' : 'Soon'})
                    </span>
                  </button>
                </li>
              );
            }

            const defaultTabId = getModuleDefaultTabId(mod);
            const newTabHref = defaultTabId
              ? `/#${encodeURIComponent(defaultTabId)}?module=${encodeURIComponent(mod.id)}`
              : `/#landing`;

            const modColor = mod.color || '#014EA8';
            const { r: mr, g: mg, b: mb } = hexToRgb(modColor);

            const pillContainerStyle = isCurrent
              ? {
                  backgroundColor: modColor,
                  borderColor: modColor,
                  color: '#ffffff',
                  ...(isExpanded ? { boxShadow: `0 0 0 2px rgba(${mr}, ${mg}, ${mb}, 0.35)` } : {}),
                }
              : isExpanded
              ? {
                  backgroundColor: `rgba(${mr}, ${mg}, ${mb}, 0.12)`,
                  borderColor: `rgba(${mr}, ${mg}, ${mb}, 0.55)`,
                  color: modColor,
                  boxShadow: `0 0 0 2px rgba(${mr}, ${mg}, ${mb}, 0.2)`,
                }
              : {
                  backgroundColor: isTempModule ? 'rgba(255, 251, 235, 0.7)' : '#ffffff',
                  borderColor: isTempModule ? 'rgba(251, 191, 36, 0.9)' : `rgba(${mr}, ${mg}, ${mb}, 0.28)`,
                  color: isTempModule ? '#78350f' : '#334155',
                };

            const pillContainerClass = `${isTempModule ? 'border-dashed' : ''} ${isCurrent ? 'shadow-xs' : ''}`;

            const dividerStyle = isCurrent
              ? { borderInlineStartColor: 'rgba(255, 255, 255, 0.32)' }
              : { borderInlineStartColor: `rgba(${mr}, ${mg}, ${mb}, 0.25)` };

            const dividerClass = isCurrent
              ? 'text-white/85 hover:text-white hover:bg-black/15'
              : 'hover:bg-slate-200/70 text-slate-400 hover:text-slate-700';

            const mainHoverClass = isCurrent
              ? 'hover:bg-black/10'
              : 'hover:bg-slate-100/80';

            return (
              <li key={mod.id} className="shrink-0 snap-start">
                <div
                  style={pillContainerStyle}
                  className={`inline-flex items-stretch min-h-[32px] [@media(pointer:coarse)]:min-h-[38px] rounded-full border text-[11px] sm:text-xs font-bold whitespace-nowrap transition overflow-hidden ${pillContainerClass}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDropdown(null);
                      const isSameActiveModule = mod.id === activeModule && activeTab !== 'landing';
                      if (isSameActiveModule) {
                        setExpandedModuleId((prev) => (prev === mod.id ? null : mod.id));
                      } else {
                        setExpandedModuleId(mod.id);
                        if (onSelectModule) {
                          onSelectModule(mod.id);
                        }
                      }
                    }}
                    aria-expanded={isExpanded}
                    aria-controls="erp-module-tabs-strip"
                    aria-current={isCurrent ? 'true' : undefined}
                    title={
                      isTempModule
                        ? isAr ? 'وحدة مؤقتة لتجهيز الأرصدة الافتتاحية' : 'Temporary cutover setup module'
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 ps-2.5 pe-2 py-1 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-brand-500 ${mainHoverClass}`}
                  >
                    <ModIcon
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: isCurrent ? '#ffffff' : modColor }}
                    />
                    <span>{isAr ? mod.labelAr : mod.labelEn}</span>
                    {isTempModule && (
                      <span
                        className={`text-[10px] font-black px-1.5 py-0.5 rounded-full leading-none ${
                          isCurrent ? 'bg-white/25 text-white' : 'bg-amber-200/80 text-amber-950'
                        }`}
                      >
                        {isAr ? 'مؤقت' : 'Temp'}
                      </span>
                    )}
                  </button>

                  <a
                    href={newTabHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    aria-label={
                      isAr
                        ? `فتح ${mod.labelAr} في تبويب جديد`
                        : `Open ${mod.labelEn} in new tab`
                    }
                    title={
                      isAr
                        ? `فتح ${mod.labelAr} في تبويب جديد`
                        : `Open ${mod.labelEn} in new tab`
                    }
                    style={dividerStyle}
                    className={`inline-flex items-center justify-center ps-1.5 pe-2 border-s transition cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-brand-500 ${dividerClass}`}
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>

          {/* Far-end distinctive icon-only Recent Tabs button & popover */}
          <div ref={recentMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setOpenDropdown(null);
                setRecentMenuOpen((prev) => !prev);
              }}
              title={isAr ? 'التبويبات الأخيرة' : 'Recent tabs'}
              aria-label={isAr ? 'التبويبات الأخيرة' : 'Recent tabs'}
              aria-expanded={recentMenuOpen}
              aria-haspopup="menu"
              className={`relative inline-flex items-center justify-center h-8 w-8 rounded-xl border transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
                recentMenuOpen
                  ? 'bg-[#014EA8] border-[#014EA8] text-white shadow-sm'
                  : 'bg-white hover:bg-brand-50 border-slate-200/90 hover:border-brand-300 text-slate-600 hover:text-brand-700 shadow-2xs'
              }`}
            >
              <History className="h-4 w-4 shrink-0" />
              {Array.isArray(recentTabs) && recentTabs.length > 0 && !recentMenuOpen && (
                <span className="absolute -top-1 -end-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-[#014EA8] text-white text-[9px] font-black leading-[15px] text-center ring-2 ring-white tabular-nums">
                  {recentTabs.length > 9 ? '9+' : recentTabs.length}
                </span>
              )}
            </button>

            {recentMenuOpen && (
              <div
                role="menu"
                aria-label={isAr ? 'التبويبات الأخيرة' : 'Recent tabs'}
                className="absolute end-0 top-full mt-1.5 w-64 max-w-[85vw] rounded-2xl bg-white border border-slate-200/90 shadow-xl ring-1 ring-slate-900/5 py-1.5 z-50"
              >
                <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-slate-700">
                    <History className="h-3.5 w-3.5 text-brand-600 shrink-0" />
                    <span>{isAr ? 'التبويبات الأخيرة' : 'Recent Tabs'}</span>
                  </span>
                  {Array.isArray(recentTabs) && recentTabs.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold tabular-nums">
                      {recentTabs.length}
                    </span>
                  )}
                </div>

                {!Array.isArray(recentTabs) || recentTabs.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs font-semibold text-slate-400">
                    {isAr ? 'لا توجد تبويبات حديثة' : 'No recent tabs yet'}
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto py-1 px-1.5 space-y-0.5">
                    {recentTabs.map((item) => {
                      const currentHash = typeof window !== 'undefined' ? window.location.hash || '' : '';
                      const isActive = isRecentTabEntryActive(item, activeTab, currentHash);
                      const label = isAr
                        ? item.labelAr || item.labelEn || item.id
                        : item.labelEn || item.labelAr || item.id;
                      const subLabel = isAr ? item.subLabelAr : item.subLabelEn;
                      const modObj = ERP_NAV_STRUCTURE.find((m) => m.id === item.module);
                      const modLabel = modObj
                        ? isAr
                          ? modObj.labelAr
                          : modObj.labelEn
                        : isAr
                        ? item.moduleLabelAr || item.module
                        : item.moduleLabelEn || item.module;
                      const dotColor = item.color || modObj?.color || '#014EA8';

                      return (
                        <button
                          key={item.key || `${item.module}-${item.id}`}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSelectModule?.(item.module, item.id, item.hash || '');
                            setRecentMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-start transition cursor-pointer ${
                            isActive
                              ? 'bg-brand-50 text-brand-900 ring-1 ring-brand-200/80'
                              : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className={`text-xs truncate ${isActive ? 'font-black' : 'font-bold'}`}>
                              {label}
                            </div>
                            <div className="text-[10px] font-medium text-slate-400 truncate">
                              {subLabel ? `${modLabel} · ${subLabel}` : modLabel}
                            </div>
                          </div>
                          {isActive && (
                            <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-brand-600" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* Row 3: Expandable Tabs Strip for the clicked module chip */}
      {expandedModule && (() => {
        const expColor = expandedModule.color || '#014EA8';
        const { r: er, g: eg, b: eb } = hexToRgb(expColor);
        return (
        <div
          ref={tabsStripRef}
          id="erp-module-tabs-strip"
          role="region"
          aria-label={isAr ? `تبويبات ${expandedModule.labelAr}` : `${expandedModule.labelEn} tabs`}
          style={{
            backgroundColor: `rgba(${er}, ${eg}, ${eb}, 0.08)`,
            borderTopColor: `rgba(${er}, ${eg}, ${eb}, 0.25)`,
          }}
          className={`border-t animate-in fade-in duration-150 ${
            expandedModule.id === 'opening_balances' ? 'border-dashed' : ''
          }`}
        >
          <div className="px-2.5 sm:px-3 md:px-5 py-1.5 flex items-center gap-2">
            <span
              style={{ color: expColor }}
              className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-extrabold shrink-0"
            >
              <expandedModule.icon
                style={{ color: expColor }}
                className="h-3.5 w-3.5 shrink-0"
              />
              {isAr ? expandedModule.labelAr : expandedModule.labelEn}
            </span>
            <ul className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto md:flex-wrap snap-x py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {expandedModule.tabs.length === 0 && (
                <li className="text-xs font-semibold text-slate-500 px-2 py-2">
                  {isAr ? 'لا توجد تبويبات متاحة لهذه الوحدة' : 'No tabs available in this module'}
                </li>
              )}
              {expandedModule.tabs.map((tab) => {
                const TabIcon = tab.icon || FileText;
                const isTabActive = activeModule === expandedModule.id && activeTab === tab.id;
                const tabColor = tab.color || '#014EA8';
                const { r, g, b } = hexToRgb(tabColor);
                return (
                  <li key={tab.id} className="shrink-0 snap-start">
                    <button
                      type="button"
                      onClick={() => {
                        const targetModule = expandedModule.id;
                        setOpenDropdown(null);
                        onSelectModule(targetModule, tab.id);
                      }}
                      aria-current={isTabActive ? 'page' : undefined}
                      style={
                        isTabActive
                          ? {
                              backgroundColor: `rgba(${r}, ${g}, ${b}, 0.12)`,
                              borderColor: `rgba(${r}, ${g}, ${b}, 0.5)`,
                              color: tabColor,
                            }
                          : undefined
                      }
                      className={`inline-flex items-center gap-1.5 px-3 min-h-[44px] sm:min-h-[32px] rounded-xl border text-xs font-bold whitespace-nowrap transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
                        isTabActive ? 'shadow-xs' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                      }`}
                    >
                      <TabIcon className="h-3.5 w-3.5 shrink-0" style={{ color: tabColor }} />
                      <span>{isAr ? tab.labelAr : tab.labelEn}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={() => setExpandedModuleId(null)}
              aria-label={isAr ? 'إغلاق شريط التبويبات' : 'Close tabs strip'}
              title={isAr ? 'إغلاق' : 'Close'}
              className="shrink-0 inline-flex items-center justify-center min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] rounded-xl text-slate-500 hover:text-slate-800 hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        );
      })()}

      {/* iOS Safari Home Screen PWA Guide Modal */}
      {showIosGuideModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-100 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-start animate-in zoom-in-95 duration-150 relative">
            <button
              type="button"
              onClick={() => setShowIosGuideModal(false)}
              className="absolute top-4 end-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-500 to-brand-700 text-white flex items-center justify-center mb-4 shadow-lg shadow-brand-500/20">
              <Smartphone className="h-6 w-6" />
            </div>

            <h3 className="text-base font-black text-slate-900 leading-snug mb-3">
              {isAr ? 'تفعيل الإشعارات على الآيفون (iOS)' : 'Enable iPhone Push (iOS)'}
            </h3>

            <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 mb-5 text-xs">
              <div className="flex items-start gap-3">
                <div className="w-6 h-6 rounded-lg bg-brand-100 text-brand-800 font-black flex items-center justify-center shrink-0 text-xs">
                  ١
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-slate-800 flex items-center gap-1.5">
                    <span>{isAr ? 'اضغط على زر المشاركة' : 'Tap the Share button'}</span>
                    <Share2 className="h-3.5 w-3.5 text-brand-600 inline" />
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isAr ? 'الموجود في الشريط السفلي لمتصفح Safari' : 'Located in Safari’s bottom toolbar'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-6 h-6 rounded-lg bg-brand-100 text-brand-800 font-black flex items-center justify-center shrink-0 text-xs">
                  ٢
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-slate-800 flex items-center gap-1.5">
                    <span>{isAr ? 'إضافة إلى الشاشة الرئيسية' : 'Add to Home Screen'}</span>
                    <PlusSquare className="h-3.5 w-3.5 text-brand-600 inline" />
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isAr ? 'ستظهر أيقونة الطاووس ERP بين تطبيقات هاتفك' : 'Tawoos ERP icon will appear on your iPhone screen'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-6 h-6 rounded-lg bg-brand-100 text-brand-800 font-black flex items-center justify-center shrink-0 text-xs">
                  ٣
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-slate-800">
                    {isAr ? 'افتح التطبيق واضغط تفعيل' : 'Open the app and tap Enable'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isAr ? 'ستظهر لك رسالة السماح فوراً وسيعمل الرنين حتى لو الشاشة مقفلة' : 'Permission prompt will appear and alerts will ring even when locked'}
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIosGuideModal(false)}
              className="w-full py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-md shadow-brand-600/20"
            >
              {isAr ? 'فهمت، سأضيفه للشاشة الرئيسية' : 'Got it, I will add it to Home Screen'}
            </button>
          </div>
        </div>
      )}

      {/* General Permission Notice Modal (HTTPS / Denied) */}
      {permissionNoticeModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-100 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-start animate-in zoom-in-95 duration-150 relative">
            <button
              type="button"
              onClick={() => setPermissionNoticeModal(null)}
              className="absolute top-4 end-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center mb-4">
              <AlertTriangle className="h-6 w-6" />
            </div>

            <h3 className="text-base font-black text-slate-900 leading-snug">
              {permissionNoticeModal.title}
            </h3>
            <p className="text-xs text-slate-600 mt-2 mb-5 leading-relaxed">
              {permissionNoticeModal.body}
            </p>

            <button
              type="button"
              onClick={() => setPermissionNoticeModal(null)}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>
      )}
    </header>
  );
}