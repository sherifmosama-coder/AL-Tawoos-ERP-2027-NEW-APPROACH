import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ShoppingCart,
  Factory,
  TrendingUp,
  BadgeDollarSign,
  Users,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Globe,
  Lock,
  Package,
  Building2,
  ArrowDownLeft,
  ArrowLeftRight,
  Boxes,
  ClipboardCheck,
  Wrench,
  FlaskConical,
  Cog,
  Activity,
  Layers,
  CheckCircle2,
  Scale,
  Sparkles,
  SlidersHorizontal,
  Palette,
  Bookmark,
  Workflow,
  AlertOctagon,
  BarChart3,
  Database,
  FolderKanban,
  PackageCheck,
  Warehouse,
  Settings,
  Vault,
  Coins,
  UserCheck,
  Landmark,
  Truck,
  FileText,
  Receipt,
  GitBranch,
  Handshake,
  LogOut,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  GripVertical,
  RotateCcw,
  QrCode,
  Wallet,
  Percent
} from 'lucide-react';
import { OPENING_BALANCE_TABS, toOpeningRouteTabId } from '../utils/openingBalancesSchema';
import {
  getStoredTabConfigs,
  getStoredModuleOrder,
  getStoredModuleAppearance,
  updateModuleAppearance,
  resetModuleAppearance,
  flushModuleAppearanceToFirestore,
  DEFAULT_MODULE_APPEARANCE,
  sortModulesByOrder,
  moveModuleInOrder,
  reorderModuleByDrag,
  resetModuleOrder,
  flushModuleOrderToFirestore,
  getIconComponent,
  hexToRgb
} from '../utils/tabAppearanceConfig';
import ModuleAppearanceModal from './ModuleAppearanceModal';
import LandingWatchersDashboard from './LandingWatchersDashboard';

export default function LandingPage({
  currentUser = {},
  effectivePermissions = {},
  onSelectModule,
  onOpenAdminPermissions,
  usersList = [],
  onSelectUser = null,
  onSignOut = null,
  onToggleLanguage = () => {},
  onOpenAdminPanel = () => {},
  onUpdateDefaultTab = () => {},
  onOpenQrScanner = null,
  canSeeOpeningBalances = false,
  assignedOpeningDomainIds = [],
  openingBalancesConfig = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser.isGeneralAdmin || currentUser.role === 'general_admin';

  // Dynamic tab appearance, global module order & module appearance sync
  const [tabConfigs, setTabConfigs] = useState(() => getStoredTabConfigs());
  const [moduleOrder, setModuleOrder] = useState(() => getStoredModuleOrder());
  const [moduleAppearance, setModuleAppearance] = useState(() => getStoredModuleAppearance());
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [editingModuleMeta, setEditingModuleMeta] = useState(null);
  const [draggedModuleId, setDraggedModuleId] = useState(null);
  const [dragOverModuleId, setDragOverModuleId] = useState(null);
  const [orderSyncFeedback, setOrderSyncFeedback] = useState(null); // { type: 'saving' | 'saved' | 'error', text }

  useEffect(() => {
    const handleTabConfigUpdated = () => {
      setTabConfigs(getStoredTabConfigs());
      setModuleOrder(getStoredModuleOrder());
      setModuleAppearance(getStoredModuleAppearance());
    };
    window.addEventListener('app_tab_config_updated', handleTabConfigUpdated);
    return () => window.removeEventListener('app_tab_config_updated', handleTabConfigUpdated);
  }, []);

  // Hovered tab preview state per module card
  const [hoveredTabByModule, setHoveredTabByModule] = useState({});

  const MODULE_CARDS = [
    {
      id: 'master_data',
      defaultTab: 'items',
      titleAr: 'قاعدة البيانات الأساسية',
      titleEn: 'Master Database',
      icon: Database,
      color: 'indigo',
      status: 'active',
      permissionModuleKey: 'master_data',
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
        { id: 'production_processes', moduleKey: 'production_processes', labelAr: 'مسارات وعمليات التشغيل (SOP)', labelEn: 'Production Processes & SOPs', icon: Workflow },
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
      defaultTab: 'orders',
      titleAr: 'الخامات والمشتريات',
      titleEn: 'Materials & Procurement',
      icon: ShoppingCart,
      color: 'emerald',
      status: 'active',
      permissionModuleKey: 'purchases',
      tabs: [
        { id: 'orders', moduleKey: 'purchase_orders', labelAr: 'أوامر الشراء (PO)', labelEn: 'Purchase Orders', icon: ShoppingCart },
        { id: 'receipts', moduleKey: 'goods_receipts', labelAr: 'أذون الاستلام (GRN)', labelEn: 'Goods Receipt', icon: ArrowDownLeft },
        { id: 'transfers', moduleKey: 'transfers', labelAr: 'التحويلات المخزنية', labelEn: 'Stock Transfers', icon: ArrowLeftRight },
        { id: 'stock', moduleKey: 'stock', labelAr: 'أرصدة المخازن', labelEn: 'Stock Balances', icon: Boxes },
        { id: 'stock_count', moduleKey: 'stock_count', labelAr: 'الجرد والتسوية', labelEn: 'Stock Count', icon: ClipboardCheck },
        { id: 'spare_parts', moduleKey: 'spare_parts_issue', labelAr: 'صرف قطع الغيار (X)', labelEn: 'Spare Parts', icon: Wrench },
      ]
    },
    {
      id: 'production',
      defaultTab: 'work_orders',
      titleAr: 'الإنتاج والتشغيل',
      titleEn: 'Production & Manufacturing',
      icon: Factory,
      color: 'blue',
      status: 'active',
      permissionModuleKey: 'production',
      tabs: [
        { id: 'work_orders', moduleKey: 'work_orders', labelAr: 'أوامر التشغيل والإنتاج', labelEn: 'Work Orders', icon: Factory },
        { id: 'liquid_tanks', moduleKey: 'liquid_tanks', labelAr: 'تانكات وتشغيل الخامات (M)', labelEn: 'Bulk Liquid Tanks', icon: Cog },
        { id: 'liquid_storage', moduleKey: 'liquid_storage', labelAr: 'خزانات وتدفق السوائل (M)', labelEn: 'Floor Liquid Storage (M)', icon: Activity },
        { id: 'faulty_fg', moduleKey: 'faulty_fg', labelAr: 'مرتجعات ومعيب المنتج التام', labelEn: 'Faulty FG & Returns', icon: AlertOctagon },
        { id: 'fg_inward', moduleKey: 'fg_inward', labelAr: 'استلام المنتج التام', labelEn: 'FG Inward', icon: CheckCircle2 },
        { id: 'fg_balances', moduleKey: 'fg_balances', labelAr: 'أرصدة مخزون المنتج التام', labelEn: 'FG Stock Balances', icon: Boxes },
        { id: 'production_reports', moduleKey: 'production_reports', labelAr: 'تقارير الإنتاجية والأداء التنفيذي', labelEn: 'Production & Performance Reports', icon: BarChart3 },
      ]
    },
    {
      id: 'finance',
      defaultTab: 'cash_safes',
      titleAr: 'المالية والحسابات والسيولة',
      titleEn: 'Finance, Accounts & Treasury',
      icon: BadgeDollarSign,
      color: 'teal',
      status: 'active',
      permissionModuleKey: 'finance',
      tabs: [
        { id: 'cash_safes', moduleKey: 'cash_safes', labelAr: 'الخزائن النقدية والعهد', labelEn: 'Cash Safes & Vaults', icon: Coins },
        { id: 'banks', moduleKey: 'banks', labelAr: 'الحسابات البنكية والشيكات', labelEn: 'Bank Accounts & Cheques', icon: Landmark },
        { id: 'dues_tracking', moduleKey: 'dues_tracking', labelAr: 'متابعة الاستحقاقات والدفعات', labelEn: 'Dues & Installments Tracking', icon: Receipt },
        { id: 'party_statements', moduleKey: 'party_statements', labelAr: 'كشوف حسابات الموردين والعملاء', labelEn: 'Partner Statements', icon: FileText },
        { id: 'accounts', moduleKey: 'accounts', labelAr: 'دليل الحسابات والأستاذ العام', labelEn: 'Chart of Accounts & GL', icon: BadgeDollarSign },
        { id: 'financial_statements', moduleKey: 'financial_statements', labelAr: 'القوائم المالية والتقارير', labelEn: 'Financial Statements', icon: BarChart3 },
        { id: 'gl_routing', moduleKey: 'gl_routing', labelAr: 'التوجيه والترحيل المحاسبي', labelEn: 'GL Routing & Classification', icon: GitBranch },
      ]
    },
    {
      id: 'sales',
      defaultTab: 'sales_orders',
      titleAr: 'المبيعات والتوزيع',
      titleEn: 'Sales & Distribution',
      icon: TrendingUp,
      color: 'amber',
      status: 'active',
      permissionModuleKey: 'sales',
      tabs: [
        { id: 'sales_orders', moduleKey: 'sales_orders', labelAr: 'أوامر البيع والتوريد', labelEn: 'Sales Orders', icon: ShoppingCart },
        { id: 'loading_plan', moduleKey: 'loading_plan', labelAr: 'خطة التحميل', labelEn: 'Loading Plan', icon: Truck },
        { id: 'truck_dispatch', moduleKey: 'truck_dispatch', labelAr: 'تسليم واستلام الشاحنات', labelEn: 'Truck Dispatch & Receiving', icon: PackageCheck },
        { id: 'sales_invoicing', moduleKey: 'sales_invoicing', labelAr: 'الفواتير وإذون التسليم', labelEn: 'Sales Invoicing', icon: Receipt },
        { id: 'price_lists', moduleKey: 'price_lists', labelAr: 'قوائم الأسعار', labelEn: 'Price Lists', icon: BadgeDollarSign },
        { id: 'client_contracts', moduleKey: 'client_contracts', labelAr: 'عقود وخصومات العملاء', labelEn: 'Client Contracts', icon: Handshake },
      ]
    },
    {
      id: 'hr',
      defaultTab: 'employees',
      titleAr: 'الموارد البشرية',
      titleEn: 'Human Resources (HR)',
      icon: Users,
      color: 'rose',
      status: 'active',
      permissionModuleKey: 'hr',
      tabs: [
        { id: 'employees', moduleKey: 'employees', labelAr: 'الموظفون والملفات الوظيفية', labelEn: 'Employees & Profiles', icon: Users },
        { id: 'hr_org', moduleKey: 'hr_org', labelAr: 'الهيكل الإداري والمستخدمون', labelEn: 'Org & Users', icon: Building2 },
        { id: 'hr_insurance', moduleKey: 'hr_insurance', labelAr: 'التأمينات', labelEn: 'Insurance', icon: ShieldCheck },
        { id: 'hr_attendance', moduleKey: 'hr_attendance', labelAr: 'الحضور والإجازات', labelEn: 'Attendance & Leaves', icon: Clock },
        { id: 'hr_payroll', moduleKey: 'hr_payroll', labelAr: 'الرواتب والأجور', labelEn: 'Salaries & Payroll', icon: BadgeDollarSign },
        { id: 'hr_commissions', moduleKey: 'hr_commissions', labelAr: 'العمولات', labelEn: 'Commissions', icon: Percent },
        { id: 'hr_config', moduleKey: 'hr_config', labelAr: 'السياسات والإعدادات', labelEn: 'HR Policies & Config', icon: Settings },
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
              defaultTab: permittedObTabs[0]?.id || 'ob_safes',
              titleAr: 'الأرصدة الافتتاحية',
              titleEn: 'Opening Balances',
              icon: Scale,
              color: 'blue',
              status: 'active',
              permissionModuleKey: 'opening_balances',
              tabs: permittedObTabs,
            },
          ];
        })()
      : []),
  ];

  const getColorClasses = (color) => {
    switch (color) {
      case 'indigo':
        return {
          cardBorder: 'hover:border-indigo-400 hover:shadow-indigo-500/10',
          iconBg: 'bg-indigo-50 text-indigo-600 border-indigo-200',
          chipActive: 'bg-indigo-50 text-indigo-800 border-indigo-300 font-bold',
        };
      case 'teal':
        return {
          cardBorder: 'hover:border-teal-400 hover:shadow-teal-500/10',
          iconBg: 'bg-teal-50 text-teal-600 border-teal-200',
          chipActive: 'bg-teal-50 text-teal-800 border-teal-300 font-bold',
        };
      case 'emerald':
        return {
          cardBorder: 'hover:border-emerald-400 hover:shadow-emerald-500/10',
          iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-200',
          chipActive: 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold',
        };
      case 'blue':
        return {
          cardBorder: 'hover:border-blue-400 hover:shadow-blue-500/10',
          iconBg: 'bg-blue-50 text-blue-600 border-blue-200',
          chipActive: 'bg-blue-50 text-blue-800 border-blue-300 font-bold',
        };
      case 'amber':
        return {
          cardBorder: 'hover:border-amber-400 hover:shadow-amber-500/10',
          iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
          chipActive: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'violet':
        return {
          cardBorder: 'hover:border-violet-400 hover:shadow-violet-500/10',
          iconBg: 'bg-violet-50 text-violet-600 border-violet-200',
          chipActive: 'bg-violet-50 text-violet-800 border-violet-200',
        };
      default:
        return {
          cardBorder: 'hover:border-rose-400 hover:shadow-rose-500/10',
          iconBg: 'bg-rose-50 text-rose-600 border-rose-200',
          chipActive: 'bg-rose-50 text-rose-800 border-rose-200',
        };
    }
  };

  const getPermittedTabs = (card) => {
    if (!card.tabs) return [];
    return card.tabs
      .map((tab) => {
        const customConf = tabConfigs[tab.id];
        return {
          ...tab,
          order: typeof customConf?.order === 'number' ? customConf.order : 99,
        };
      })
      .filter((tab) => {
        if (isGeneralAdmin) return true;
        if (card.id === 'opening_balances') return canSeeOpeningBalances;
        const key = tab.moduleKey || tab.id;
        return effectivePermissions?.modules?.[key] !== false;
      })
      .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
  };

  const orderedModuleCards = sortModulesByOrder(
    MODULE_CARDS.filter((card) => {
      if (isGeneralAdmin) return true;
      if (card.id === 'opening_balances') return canSeeOpeningBalances && getPermittedTabs(card).length > 0;
      if (card.status === 'upcoming') return true;
      return getPermittedTabs(card).length > 0;
    }),
    (m) => m.id,
    moduleOrder
  );

  return (
    <div className="space-y-6">
      {/* 1. Utility Header Limited to Landing Page (normal flow so it never overlaps cards on scroll) */}
      <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        {/* Left: Hub Badge */}
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-brand-50 border border-brand-200 flex items-center justify-center text-brand-600 font-bold">
            <Bookmark className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900 leading-tight">
              {isAr ? 'بوابة النظام المركزية' : 'ERP Central Hub'}
            </h2>
            <p className="text-[10px] text-slate-500 font-medium">
              {isAr ? `مرحباً، ${currentUser.nameAr || currentUser.name}` : `Welcome, ${currentUser.name}`}
            </p>
          </div>
        </div>

        {/* Right: Global Floating Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {typeof onOpenQrScanner === 'function' && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white border border-blue-600 text-xs font-bold transition cursor-pointer shadow-xs"
              title={isAr ? 'مسح كود QR بالكاميرا لفتح الشاشات الميدانية أو ملصق الباليتة' : 'Scan QR code with camera to open field workflows or pallet tags'}
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" />
              <span>{isAr ? 'مسح كود QR' : 'Scan QR'}</span>
            </button>
          )}

          {/* Admin Control Panel & Module Reorder Toggle (Only for General Admin) */}
          {isGeneralAdmin && (
            <>
              <button
                type="button"
                onClick={() => {
                  setIsReorderMode((prev) => !prev);
                  setDraggedModuleId(null);
                  setDragOverModuleId(null);
                }}
                aria-pressed={isReorderMode}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shadow-2xs border ${
                  isReorderMode
                    ? 'bg-brand-600 hover:bg-brand-700 text-white border-brand-600'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                }`}
                title={isAr ? 'تخصيص ترتيب وألوان وأيقونات الوحدات للجميع' : 'Customize module order, colors & icons globally'}
              >
                <SlidersHorizontal className={`h-3.5 w-3.5 shrink-0 ${isReorderMode ? 'text-white' : 'text-brand-600'}`} />
                <span>
                  {isReorderMode
                    ? (isAr ? 'إنهاء التخصيص' : 'Done Editing')
                    : (isAr ? 'تخصيص الوحدات' : 'Edit Modules')}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenAdminPanel}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold transition cursor-pointer shadow-2xs"
                title={isAr ? 'فتح لوحة التحكم المركزية' : 'Open General Admin Control Panel'}
              >
                <ShieldAlert className="h-3.5 w-3.5 text-brand-600 shrink-0" />
                <span>{isAr ? 'لوحة التحكم' : 'Admin Panel'}</span>
              </button>
            </>
          )}

          {/* User Persona Switcher (Admin Only) or Authenticated Identity Pill */}
          {typeof onSelectUser === 'function' ? (
            <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200 shadow-2xs">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-600 shrink-0" />
              <select
                value={currentUser.id}
                onChange={(e) => onSelectUser(e.target.value)}
                className="bg-transparent text-xs text-slate-800 font-bold focus:outline-none cursor-pointer max-w-[170px] truncate"
                title={isAr ? 'تبديل المستخدم' : 'Switch live user persona'}
              >
                {usersList.map((u) => {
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
            <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-800">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-600 shrink-0" />
              <span>{isAr ? (currentUser.nameAr || currentUser.name) : (currentUser.name || currentUser.nameAr)}</span>
            </div>
          )}

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="flex items-center gap-1.5 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold transition cursor-pointer text-slate-700 shadow-2xs"
              title={isAr ? 'تسجيل الخروج' : 'Sign Out'}
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>{isAr ? 'خروج' : 'Sign Out'}</span>
            </button>
          )}

          {/* Language Toggle */}
          <button
            type="button"
            onClick={onToggleLanguage}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold transition cursor-pointer text-slate-700 shadow-2xs"
            title={isAr ? 'تبديل اللغة' : 'Toggle Language'}
          >
            <Globe className="h-3.5 w-3.5 text-brand-600 shrink-0" />
            <span>{isAr ? 'English' : 'العربية'}</span>
          </button>
        </div>
      </div>

      {/* Module Order Sync Feedback Pill (brief saved or error banner) */}
      {isGeneralAdmin && orderSyncFeedback && (
        <div
          className={`rounded-2xl px-4 py-2.5 text-xs font-bold border flex items-center justify-between gap-2 animate-in fade-in duration-150 ${
            orderSyncFeedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : orderSyncFeedback.type === 'saving'
              ? 'bg-slate-100 border-slate-200 text-slate-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{orderSyncFeedback.text}</span>
          {orderSyncFeedback.type === 'error' && (
            <button
              type="button"
              onClick={() => setOrderSyncFeedback(null)}
              className="text-rose-600 hover:text-rose-800 cursor-pointer font-black"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {/* General Admin Module Reordering Hint Banner */}
      {isGeneralAdmin && isReorderMode && (
        <div className="bg-brand-50 border border-brand-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-150">
          <div className="flex items-center gap-2.5 text-xs text-brand-950 font-semibold">
            <ArrowUpDown className="h-4 w-4 text-brand-700 shrink-0" />
            <span>
              {isAr
                ? 'وضع تخصيص الوحدات مفعل: اسحب البطاقات أو استخدم أزرار الترتيب، واضغط زر الألوان والأيقونة لتغيير لون كل وحدة وأيقونتها عبر الرئيسية وشريط التنقل وأيقونة التبويب للجميع.'
                : 'Module Edit Mode: Drag cards or use move buttons to reorder, and click Color & Icon to update module colors & icons across Home, Top Navbar, and Tab Favicons for all users.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setModuleOrder(resetModuleOrder());
                setModuleAppearance(resetModuleAppearance());
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-brand-200 text-xs font-bold transition cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
              <span>{isAr ? 'استعادة الافتراضي' : 'Reset Default'}</span>
            </button>
            <button
              type="button"
              disabled={orderSyncFeedback?.type === 'saving'}
              onClick={async () => {
                setOrderSyncFeedback({
                  type: 'saving',
                  text: isAr ? 'جاري حفظ ومزامنة إعدادات الوحدات لجميع الأجهزة...' : 'Syncing module settings to all users & devices...',
                });
                const [orderRes, appRes] = await Promise.all([
                  flushModuleOrderToFirestore(moduleOrder),
                  flushModuleAppearanceToFirestore(moduleAppearance),
                ]);
                if (orderRes?.ok && appRes?.ok) {
                  setIsReorderMode(false);
                  setOrderSyncFeedback({
                    type: 'saved',
                    text: isAr
                      ? 'تم حفظ ومزامنة ترتيب وألوان وأيقونات الوحدات سحابياً لجميع المستخدمين ✓'
                      : 'Module order, colors & icons saved & synced across all users ✓',
                  });
                  setTimeout(() => setOrderSyncFeedback(null), 3500);
                } else {
                  setOrderSyncFeedback({
                    type: 'error',
                    text: isAr
                      ? `تعذر مزامنة الإعدادات مع السحابة: ${orderRes?.error || appRes?.error || 'خطأ غير معروف'}`
                      : `Failed syncing module settings: ${orderRes?.error || appRes?.error || 'Unknown error'}`,
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-xs font-bold transition cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isAr ? 'حفظ وإنهاء' : 'Done'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Smart ERP Watchers Dashboard (1-read snapshot, permission-gated) */}
      <LandingWatchersDashboard
        currentUser={currentUser}
        effectivePermissions={effectivePermissions}
        onSelectModule={onSelectModule}
      />

      {/* 2. Module Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {orderedModuleCards.map((card, cardIndex) => {
          const defApp = DEFAULT_MODULE_APPEARANCE[card.id] || { color: '#014EA8', iconName: 'Package' };
          const modApp = moduleAppearance[card.id] || defApp;
          const modColorHex = modApp.color || defApp.color;
          const modIconName = modApp.iconName || defApp.iconName;
          const modTitleAr = modApp.labelAr || card.titleAr;
          const modTitleEn = modApp.labelEn || card.titleEn;
          const Icon = modIconName ? getIconComponent(modIconName) : card.icon;
          const { r: modR, g: modG, b: modB } = hexToRgb(modColorHex);
          const styling = getColorClasses(card.color);
          const isTempModule = card.id === 'opening_balances';
          const permittedTabs = getPermittedTabs(card);
          const isPermittedForUser =
            isGeneralAdmin ||
            (card.id === 'opening_balances' && canSeeOpeningBalances && permittedTabs.length > 0) ||
            permittedTabs.length > 0;
          const isAccessible = card.status === 'active' && isPermittedForUser;
          const userSavedDefault = currentUser.defaultModuleTabs?.[card.id];
          const isUserDefaultPermitted = userSavedDefault && permittedTabs.some((t) => t.id === userSavedDefault);
          const isCardDefaultPermitted = permittedTabs.some((t) => t.id === card.defaultTab);

          // Strictly pick from visible/permitted tabs
          const effectiveDefaultTab =
            (isUserDefaultPermitted ? userSavedDefault : null) ||
            (isCardDefaultPermitted ? card.defaultTab : null) ||
            permittedTabs[0]?.id ||
            card.defaultTab;

          // Dedicated preview resolution: hovered tab or active default
          const activeHoveredTabId = hoveredTabByModule[card.id];
          const activeHoveredTab = activeHoveredTabId
            ? permittedTabs.find((t) => t.id === activeHoveredTabId)
            : null;
          const displayTab = activeHoveredTab || permittedTabs.find((t) => t.id === effectiveDefaultTab) || permittedTabs[0];

          let displayTabLabel = '';
          let DisplayTabIcon = Package;
          let displayTabColor = '#014EA8';

          if (displayTab) {
            const displayConf = tabConfigs[displayTab.id];
            displayTabLabel = isAr
              ? (displayConf?.labelAr || displayTab.labelAr)
              : (displayConf?.labelEn || displayTab.labelEn);
            DisplayTabIcon = displayConf?.iconName
              ? getIconComponent(displayConf.iconName)
              : (displayTab.icon || Package);
            displayTabColor = displayConf?.color || '#014EA8';
          }

          return (
            <div
              key={card.id}
              draggable={isGeneralAdmin && isReorderMode}
              onDragStart={(e) => {
                if (!isGeneralAdmin || !isReorderMode) return;
                setDraggedModuleId(card.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', card.id);
              }}
              onDragOver={(e) => {
                if (!isGeneralAdmin || !isReorderMode || !draggedModuleId) return;
                e.preventDefault();
                if (dragOverModuleId !== card.id) {
                  setDragOverModuleId(card.id);
                }
              }}
              onDragLeave={() => {
                if (dragOverModuleId === card.id) setDragOverModuleId(null);
              }}
              onDrop={(e) => {
                if (!isGeneralAdmin || !isReorderMode) return;
                e.preventDefault();
                const srcId = draggedModuleId || e.dataTransfer.getData('text/plain');
                if (srcId && srcId !== card.id) {
                  const next = reorderModuleByDrag(srcId, card.id);
                  setModuleOrder(next);
                }
                setDraggedModuleId(null);
                setDragOverModuleId(null);
              }}
              onDragEnd={() => {
                setDraggedModuleId(null);
                setDragOverModuleId(null);
              }}
              onClick={() => {
                if (isGeneralAdmin && isReorderMode) return;
                if (isAccessible) {
                  onSelectModule(card.id, effectiveDefaultTab);
                }
              }}
              className={`rounded-2xl p-5 flex flex-col justify-between transition-all duration-200 shadow-2xs ${
                isTempModule
                  ? 'bg-amber-50/40 border-2 border-dashed border-amber-400/90 hover:border-amber-500 hover:bg-amber-50/70'
                  : 'bg-white border'
              } ${
                isGeneralAdmin && isReorderMode
                  ? `cursor-grab active:cursor-grabbing ${
                      dragOverModuleId === card.id && draggedModuleId !== card.id
                        ? 'border-brand-500 ring-2 ring-brand-400/40 scale-[1.01]'
                        : draggedModuleId === card.id
                        ? 'border-brand-300 opacity-60'
                        : isTempModule ? '' : 'border-brand-200 shadow-sm'
                    }`
                  : isTempModule
                  ? `hover:shadow-md ${isAccessible ? 'cursor-pointer' : 'opacity-80'}`
                  : `border-slate-200 hover:shadow-md ${isAccessible ? `${styling.cardBorder} cursor-pointer` : 'opacity-80'}`
              } group`}
            >
              <div className="space-y-4">
                {/* Top Row: Module Icon + Reorder Controls / Admin Permissions Shortcut */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div
                      className={`p-3 rounded-xl border ${
                        isTempModule ? 'border-dashed' : ''
                      }`}
                      style={{
                        backgroundColor: `rgba(${modR}, ${modG}, ${modB}, 0.12)`,
                        borderColor: `rgba(${modR}, ${modG}, ${modB}, 0.34)`,
                        color: modColorHex,
                      }}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    {isTempModule && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-dashed border-amber-400 text-amber-900 text-[10px] font-black tracking-wide">
                        {isAr ? 'مؤقت • تجهيز الإطلاق' : 'Temporary • Cutover'}
                      </span>
                    )}
                    {isGeneralAdmin && isReorderMode && (
                      <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-brand-50 border border-brand-200 text-brand-800 text-xs font-black">
                        <GripVertical className="h-3.5 w-3.5 text-brand-600" />
                        <span>#{cardIndex + 1}</span>
                      </div>
                    )}
                  </div>

                  {isGeneralAdmin && isReorderMode ? (
                    <div
                      className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setEditingModuleMeta({
                            id: card.id,
                            titleAr: modTitleAr,
                            titleEn: modTitleEn,
                            color: modColorHex,
                            iconName: modIconName,
                          })
                        }
                        title={isAr ? `تعديل لون وأيقونة ${card.titleAr}` : `Edit color & icon for ${card.titleEn}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition cursor-pointer shadow-2xs"
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-white shadow-2xs shrink-0"
                          style={{ backgroundColor: modColorHex }}
                        />
                        <Palette className="h-3.5 w-3.5 shrink-0" style={{ color: modColorHex }} />
                        <span className="hidden sm:inline">{isAr ? 'مظهر' : 'Style'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={cardIndex === 0}
                        onClick={() => setModuleOrder(moveModuleInOrder(card.id, 'prev'))}
                        title={isAr ? 'تقديم الوحدة للأمام' : 'Move module earlier'}
                        aria-label={isAr ? `تقديم ${card.titleAr}` : `Move ${card.titleEn} earlier`}
                        className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-brand-50 hover:border-brand-300 hover:text-brand-700 text-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={cardIndex === orderedModuleCards.length - 1}
                        onClick={() => setModuleOrder(moveModuleInOrder(card.id, 'next'))}
                        title={isAr ? 'تأخير الوحدة للخلف' : 'Move module later'}
                        aria-label={isAr ? `تأخير ${card.titleAr}` : `Move ${card.titleEn} later`}
                        className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-brand-50 hover:border-brand-300 hover:text-brand-700 text-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                    </div>
                  ) : isGeneralAdmin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAdminPermissions('module', card.id || card.permissionModuleKey);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-brand-700 hover:bg-brand-50 transition border border-transparent hover:border-brand-200 cursor-pointer"
                      title={isAr ? `صلاحيات ومصفوفة وحدة: ${card.titleAr}` : `Configure Permissions: ${card.titleEn}`}
                    >
                      <ShieldAlert className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Module Title */}
                <h3 className="text-base font-bold text-slate-900 group-hover:text-brand-700 transition">
                  {isAr ? modTitleAr : modTitleEn}
                </h3>

                {/* Tab Chips with Dedicated Preview Header (Option 2) */}
                {isAccessible && permittedTabs.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-100 space-y-2">
                    {/* Dedicated Preview Slot */}
                    <div className="flex items-center justify-between min-h-[22px] px-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <DisplayTabIcon
                          className="h-3.5 w-3.5 shrink-0 transition-colors"
                          style={{ color: displayTabColor }}
                        />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {displayTabLabel}
                        </span>
                        {!activeHoveredTab && (
                          <span className="text-[10px] text-slate-400 font-normal shrink-0">
                            ({isAr ? 'الافتراضي' : 'Default'})
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 font-medium shrink-0 ms-1.5">
                        {permittedTabs.length} {isAr ? 'شاشات' : 'tabs'}
                      </span>
                    </div>

                    {/* Chips Grid (Fixed dimensions to prevent any card shaking) */}
                    <div
                      className="flex flex-wrap gap-1.5"
                      onMouseLeave={() => setHoveredTabByModule((prev) => ({ ...prev, [card.id]: null }))}
                    >
                      {permittedTabs.map((tab) => {
                        const customConf = tabConfigs[tab.id];
                        const tabLabel = isAr ? (customConf?.labelAr || tab.labelAr) : (customConf?.labelEn || tab.labelEn);
                        const TabIcon = customConf?.iconName ? getIconComponent(customConf.iconName) : (tab.icon || Package);
                        const tabColor = customConf?.color || '#059669';
                        const { r, g, b } = hexToRgb(tabColor);

                        const isDefault = effectiveDefaultTab === tab.id;
                        const isHovered = activeHoveredTabId === tab.id;

                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectModule(card.id, tab.id);
                            }}
                            onMouseEnter={() => {
                              setHoveredTabByModule((prev) => ({ ...prev, [card.id]: tab.id }));
                            }}
                            style={isDefault ? {
                              background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.16) 0%, rgba(${r}, ${g}, ${b}, 0.05) 100%)`,
                              borderColor: `rgba(${r}, ${g}, ${b}, 0.4)`,
                              color: tabColor
                            } : isHovered ? {
                              borderColor: tabColor,
                              backgroundColor: `rgba(${r}, ${g}, ${b}, 0.08)`,
                              color: tabColor
                            } : undefined}
                            className={`w-7 h-7 flex items-center justify-center rounded-xl border transition-all duration-150 cursor-pointer ${
                              isDefault
                                ? 'shadow-2xs font-bold'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 hover:border-slate-300'
                            } ${isHovered ? 'scale-105 shadow-2xs' : ''}`}
                            title={tabLabel}
                            aria-label={tabLabel}
                          >
                            <TabIcon
                              className="h-3.5 w-3.5 shrink-0 transition-colors"
                              style={(isDefault || isHovered) ? { color: tabColor } : undefined}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Row: Wide & Discreet Default Tab Picker */}
              <div className="pt-3 mt-4 border-t border-slate-100">
                {isAccessible && permittedTabs.length > 0 ? (
                  <div
                    className="flex items-center gap-2 bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 rounded-xl px-2.5 py-1.5 transition"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <SlidersHorizontal className="h-3 w-3 text-slate-400 shrink-0" />
                    <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                      {isAr ? 'الافتراضي:' : 'Default:'}
                    </span>
                    <select
                      value={effectiveDefaultTab}
                      onChange={(e) => {
                        e.stopPropagation();
                        onUpdateDefaultTab(card.id, e.target.value);
                      }}
                      className="w-full bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer truncate"
                      title={isAr ? 'تحديد الشاشة الافتراضية عند فتح الوحدة' : 'Default entry tab'}
                    >
                      {permittedTabs.map((tab) => {
                        const customConf = tabConfigs[tab.id];
                        const tabLabel = isAr ? (customConf?.labelAr || tab.labelAr) : (customConf?.labelEn || tab.labelEn);
                        return (
                          <option key={tab.id} value={tab.id}>
                            {tabLabel}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-1.5 text-slate-400 text-xs font-medium py-1">
                    <Lock className="h-3.5 w-3.5" />
                    <span>{isAr ? 'قيد التطوير' : 'Coming Soon'}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Module Appearance (Color + Full Icon Library) Editor Modal */}
      <ModuleAppearanceModal
        isOpen={Boolean(editingModuleMeta)}
        moduleMeta={editingModuleMeta}
        isAr={isAr}
        onClose={() => setEditingModuleMeta(null)}
        onSave={async (moduleId, patch) => {
          const next = updateModuleAppearance(moduleId, patch);
          setModuleAppearance(next);
          setOrderSyncFeedback({
            type: 'saving',
            text: isAr
              ? 'جاري حفظ ومزامنة مظهر الوحدة سحابياً...'
              : 'Saving & syncing module appearance to cloud...',
          });
          const res = await flushModuleAppearanceToFirestore(next);
          if (res?.ok) {
            setOrderSyncFeedback({
              type: 'saved',
              text: isAr
                ? 'تم حفظ لون وأيقونة واسم الوحدة وتطبيقها عبر النظام ✓'
                : 'Module color, icon & name saved & synced across the app ✓',
            });
            setTimeout(() => setOrderSyncFeedback(null), 3500);
          } else {
            setOrderSyncFeedback({
              type: 'error',
              text: isAr
                ? `تعذر حفظ إعدادات الوحدة: ${res?.error || 'خطأ غير معروف'}`
                : `Failed saving module appearance: ${res?.error || 'Unknown error'}`,
            });
          }
        }}
      />
    </div>
  );
}