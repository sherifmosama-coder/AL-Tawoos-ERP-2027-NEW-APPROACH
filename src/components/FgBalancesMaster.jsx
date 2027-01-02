import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import CountBreakdownAuditBadge from './shared/CountBreakdownAuditBadge';
import {
  Search,
  ChevronDown,
  ChevronRight,
  Download,
  History,
  Printer,
  X,
  AlertTriangle,
  CheckCircle2,
  PackageCheck,
  Clock,
  Layers,
  RotateCcw,
  Truck,
  Factory,
  Boxes,
  Lock,
  ShieldAlert,
  Calendar,
  ClipboardCheck,
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import FgDailyStocktakePanel from './FgDailyStocktakePanel';
import FilterToggleButton from './FilterToggleButton';
import FolderTabs from './FolderTabs';
import CopyableCode from './CopyableCode';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  parseFgBalancesHash,
  setOrDeleteParam,
} from '../utils/productionDeepLinkHelpers';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import { useNotification } from '../context/NotificationContext';
import { buildFgStockMatrix } from '../utils/fgStockEngine';
import { canAccessAction, canAccessField } from '../config/appArchitecture';
import HairlineEmptyState from './HairlineEmptyState';

const MOVEMENT_TYPE_META = {
  OPENING_BALANCE: {
    labelAr: 'رصيد افتتاحي',
    labelEn: 'Opening Balance',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  FG_INWARD: {
    labelAr: 'استلام إنتاج',
    labelEn: 'FG Inward',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
  SALES_RETURN: {
    labelAr: 'مرتجع مبيعات',
    labelEn: 'Sales Return',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-300',
  },
  FAULTY_PULL: {
    labelAr: 'سحب تالف',
    labelEn: 'Faulty Pull',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  SALES_DISPATCH: {
    labelAr: 'صرف مبيعات',
    labelEn: 'Sales Dispatch',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-300',
  },
  TRIP_EXTRAS_OUT: {
    labelAr: 'زيادات منصرفة',
    labelEn: 'Extras Out',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-300',
  },
  TRIP_EXTRAS_RETURN: {
    labelAr: 'مرتجع زيادات',
    labelEn: 'Extras Return',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  TRIP_CLIENT_RETURN: {
    labelAr: 'مرتجع عميل',
    labelEn: 'Client Return',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-300',
  },
  STOCKTAKE_ADJUST: {
    labelAr: 'تسوية جرد',
    labelEn: 'Stocktake Adjust',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-300',
  },
};

function fmtNum(n, decimals = 2) {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function TransactionEquationStrip({ item, largeUnitName, smallUnit, isAr, compact = false }) {
  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${compact ? 'text-[10px]' : 'text-[11px]'} bg-white p-2 rounded-xl border border-slate-200`}
      title={isAr ? 'معادلة حركة الرصيد خلال الفترة المحددة' : 'Balance movement flow for the selected period'}
    >
      <span className="font-extrabold text-slate-600 me-1">{isAr ? 'حركة الرصيد:' : 'Flow:'}</span>
      <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-slate-800">
        {isAr ? 'افتتاحي:' : 'OB:'} {fmtNum(item.openingLarge)}
      </span>
      <span className="px-1.5 py-0.5 rounded bg-emerald-50 font-mono font-bold text-emerald-800">
        {isAr ? 'إنتاج:' : 'Prod:'} +{fmtNum(item.producedInLarge)}
      </span>
      <span className="px-1.5 py-0.5 rounded bg-cyan-50 font-mono font-bold text-cyan-800">
        {isAr ? 'مرتجع بيع:' : 'Sales Ret:'} +{fmtNum(item.salesReturnedInLarge)}
      </span>
      <span className="px-1.5 py-0.5 rounded bg-amber-50 font-mono font-bold text-amber-800">
        {isAr ? 'تالف:' : 'Faulty:'} -{fmtNum(item.faultyOutLarge)}
      </span>
      <span className="px-1.5 py-0.5 rounded bg-indigo-50 font-mono font-bold text-indigo-800">
        {isAr ? 'صرف مبيعات:' : 'Disp:'} -{fmtNum(item.dispatchedOutLarge)}
      </span>
      {Math.abs(Number(item.stocktakeAdjustLarge) || 0) > 0.0001 && (
        <span className="px-1.5 py-0.5 rounded bg-purple-50 font-mono font-bold text-purple-800 border border-purple-200">
          {isAr ? 'تسوية جرد:' : 'Adj:'}{' '}
          {Number(item.stocktakeAdjustLarge) > 0 ? `+${fmtNum(item.stocktakeAdjustLarge)}` : fmtNum(item.stocktakeAdjustLarge)}
        </span>
      )}
      <span className="px-2 py-0.5 rounded bg-emerald-700 text-white font-mono font-extrabold">
        = {fmtNum(item.physicalOnHandLarge)} {largeUnitName} ({fmtNum(item.physicalOnHandSmall, 0)} {smallUnit})
      </span>
    </div>
  );
}

export default function FgBalancesMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  // RBAC Gates
  const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
  const canExport = canAccessAction(permissions, 'fg_balances', 'canExport', currentUser);
  const canViewKardex = canAccessAction(permissions, 'fg_balances', 'canViewKardex', currentUser);
  const canPrintKardex = canAccessAction(permissions, 'fg_balances', 'canPrint', currentUser);
  const canPerformDailyStocktake = canAccessAction(permissions, 'fg_balances', 'canPerformDailyStocktake', currentUser);
  const canApproveDailyStocktake = Boolean(isGeneralAdmin);
  const canViewPrices = canAccessField(permissions, 'fg_balances', 'unitCost', currentUser);
  const canViewTotals = canAccessField(permissions, 'fg_balances', 'totalValue', currentUser);

  const VALID_FG_SUBTABS = ['balances', 'stocktake'];
  const initialDeep = useMemo(() => parseFgBalancesHash(), []);
  const [activeSubTab, setActiveSubTab] = useState(() => {
    const params = getScopedHashParams(['fg_balances']);
    const s = params.get('subTab');
    if (s && VALID_FG_SUBTABS.includes(s)) return s;
    if (params.get('stocktakeDate') || params.get('mobileStocktake')) return 'stocktake';
    const focus = typeof window !== 'undefined' ? window.__appFocusFgBalances : null;
    if (focus?.subTab && VALID_FG_SUBTABS.includes(focus.subTab)) return focus.subTab;
    return 'balances';
  }); // 'balances' | 'stocktake'

  useEffect(() => {
    const applyFocus = (detail) => {
      if (!detail) return;
      const targetSub = detail.subTab || (detail.stocktakeDate || detail.mobileStocktake ? 'stocktake' : '');
      if (targetSub && VALID_FG_SUBTABS.includes(targetSub)) {
        setActiveSubTab(targetSub);
      }
    };
    const onFocusEvent = (e) => applyFocus(e?.detail);
    const onHash = () => {
      if (!window.location.hash.startsWith('#fg_balances')) return;
      const p = parseFgBalancesHash();
      setActiveSubTab(p.subTab);
      setLineFilter(p.line);
      setBrandFilter(p.brand);
      setHealthFilter(p.health);
      setShowInactive(p.inactive);
      setPeriodStartDate(p.from);
      setPeriodEndDate(p.to);
      setIsFiltersOpen(p.filters);
      setKardexSkuCode(p.sku || null);
      setKardexTypeFilter(p.kardexType);
      setKardexOptionFilter(p.kardexOption);
      setKardexStartDate(p.kardexFrom);
      setKardexEndDate(p.kardexTo);
      setIsKardexFiltersOpen(p.kardexFilters);
    };
    window.addEventListener('app_focus_fg_balances', onFocusEvent);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('app_focus_fg_balances', onFocusEvent);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  // Filters & Period State
  const [isFiltersOpen, setIsFiltersOpen] = useState(initialDeep.filters);
  const [searchTerm, setSearchTerm] = useState('');
  const [lineFilter, setLineFilter] = useState(initialDeep.line);
  const [brandFilter, setBrandFilter] = useState(initialDeep.brand);
  const [healthFilter, setHealthFilter] = useState(initialDeep.health);
  const [showInactive, setShowInactive] = useState(initialDeep.inactive);
  const { showToast } = useNotification();

  useRecordDeepLinkTarget({
    routeTabId: 'fg_balances',
    extraIdParams: ['sku'],
    loading,
    onSubTabChange: (sub) => {
      if (sub) setActiveSubTab(sub);
    },
    onRevealRecord: () => {
      const hadFilters = Boolean(
        searchTerm.trim() ||
          lineFilter !== 'all' ||
          brandFilter !== 'all' ||
          healthFilter !== 'all' ||
          !showInactive
      );
      setSearchTerm('');
      setLineFilter('all');
      setBrandFilter('all');
      setHealthFilter('all');
      setShowInactive(true);
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار المنتج التام' : 'Filters cleared to show the target SKU', 'info');
      }
    },
  });
  const [periodStartDate, setPeriodStartDate] = useState(initialDeep.from);
  const [periodEndDate, setPeriodEndDate] = useState(initialDeep.to);

  // Expandable SKU rows & Option Movement Accordions
  const [expandedSkus, setExpandedSkus] = useState({});
  const [expandedOptionMovements, setExpandedOptionMovements] = useState({});

  // Lightbox Image Preview
  const [imagePreview, setImagePreview] = useState(null);

  // Kardex Modal State
  const [kardexSkuCode, setKardexSkuCode] = useState(initialDeep.sku || null);
  const [isKardexFiltersOpen, setIsKardexFiltersOpen] = useState(initialDeep.kardexFilters);
  const [kardexTypeFilter, setKardexTypeFilter] = useState(initialDeep.kardexType);
  const [kardexOptionFilter, setKardexOptionFilter] = useState(initialDeep.kardexOption);
  const [kardexStartDate, setKardexStartDate] = useState(initialDeep.kardexFrom);
  const [kardexEndDate, setKardexEndDate] = useState(initialDeep.kardexTo);

  useEffect(() => {
    syncTabHashParams(['fg_balances'], 'production', (params) => {
      params.set('subTab', activeSubTab);
      if (activeSubTab !== 'stocktake') {
        params.delete('stocktakeDate');
        params.delete('mobileStocktake');
        params.delete('status');
        setOrDeleteParam(params, 'line', lineFilter, 'all');
        setOrDeleteParam(params, 'brand', brandFilter, 'all');
        setOrDeleteParam(params, 'health', healthFilter, 'all');
        setOrDeleteParam(params, 'inactive', showInactive);
        setOrDeleteParam(params, 'from', periodStartDate);
        setOrDeleteParam(params, 'to', periodEndDate);
        setOrDeleteParam(params, 'filters', isFiltersOpen);
        setOrDeleteParam(params, 'sku', kardexSkuCode || '');
        if (kardexSkuCode) {
          params.set('modal', 'kardex');
          setOrDeleteParam(params, 'kardexType', kardexTypeFilter, 'all');
          setOrDeleteParam(params, 'kardexOption', kardexOptionFilter, 'all');
          setOrDeleteParam(params, 'kardexFrom', kardexStartDate);
          setOrDeleteParam(params, 'kardexTo', kardexEndDate);
          setOrDeleteParam(params, 'kardexFilters', isKardexFiltersOpen);
        } else {
          if (params.get('modal') === 'kardex') params.delete('modal');
          params.delete('kardexType');
          params.delete('kardexOption');
          params.delete('kardexFrom');
          params.delete('kardexTo');
          params.delete('kardexFilters');
        }
      } else {
        params.delete('brand');
        params.delete('health');
        params.delete('inactive');
        params.delete('from');
        params.delete('to');
        params.delete('sku');
        params.delete('kardexType');
        params.delete('kardexOption');
        params.delete('kardexFrom');
        params.delete('kardexTo');
        params.delete('kardexFilters');
        if (params.get('modal') === 'kardex') params.delete('modal');
      }
    });
  }, [
    activeSubTab,
    lineFilter,
    brandFilter,
    healthFilter,
    showInactive,
    periodStartDate,
    periodEndDate,
    isFiltersOpen,
    kardexSkuCode,
    kardexTypeFilter,
    kardexOptionFilter,
    kardexStartDate,
    kardexEndDate,
    isKardexFiltersOpen,
  ]);

  // Firestore Collections State
  const [finishedProducts, setFinishedProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [stagedPallets, setStagedPallets] = useState([]);
  const [stockTransfers, setStockTransfers] = useState([]);
  const [faultyReturns, setFaultyReturns] = useState([]);
  const [salesOrders, setSalesOrders] = useState([]);
  const [truckDispatches, setTruckDispatches] = useState([]);
  const [fgStocktakes, setFgStocktakes] = useState([]);
  const [companyProfile, setCompanyProfile] = useState({});
  const [loading, setLoading] = useState(true);

  // Subscribe to all SSOT Firestore Streams
  useEffect(() => {
    let mounted = true;
    const loadedFlags = { prod: false, pallets: false };
    const checkDone = () => {
      if (mounted && loadedFlags.prod && loadedFlags.pallets) {
        setLoading(false);
      }
    };

    const unsubProducts = onSnapshot(collection(db, 'finished_products'), (snap) => {
      setFinishedProducts(snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id })));
      loadedFlags.prod = true;
      checkDone();
    });

    const unsubCategories = onSnapshot(collection(db, 'finished_product_categories'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, key: d.data().key || d.id }));
      list.sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
      setCategories(list);
    });

    const unsubPallets = onSnapshot(collection(db, 'staged_floor_pallets'), (snap) => {
      setStagedPallets(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
      loadedFlags.pallets = true;
      checkDone();
    });

    const unsubTransfers = onSnapshot(collection(db, 'stock_transfers'), (snap) => {
      setStockTransfers(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubFaulty = onSnapshot(collection(db, 'faulty_fg_returns'), (snap) => {
      setFaultyReturns(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubOrders = onSnapshot(collection(db, 'sales_orders'), (snap) => {
      setSalesOrders(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubDispatches = onSnapshot(collection(db, 'truck_dispatches'), (snap) => {
      setTruckDispatches(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubStocktakes = onSnapshot(collection(db, 'fg_daily_stocktakes'), (snap) => {
      setFgStocktakes(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubCompany = onSnapshot(doc(db, 'system_config', 'company_profile'), (snap) => {
      if (snap.exists()) setCompanyProfile(snap.data() || {});
    });

    return () => {
      mounted = false;
      unsubProducts();
      unsubCategories();
      unsubPallets();
      unsubTransfers();
      unsubFaulty();
      unsubOrders();
      unsubDispatches();
      unsubStocktakes();
      unsubCompany();
    };
  }, []);

  const pendingStocktakeDiscrepancies = useMemo(
    () =>
      fgStocktakes.filter(
        (s) =>
          s.status === 'discrepancy_pending' ||
          (s.status === 'draft' && (s.hasDiscrepancy || Number(s.discrepancyCount) > 0))
      ).length,
    [fgStocktakes]
  );

  // Build SSOT Matrix scoped to chosen [periodStartDate, periodEndDate]
  const { skuList, skuMap, totals } = useMemo(() => {
    return buildFgStockMatrix({
      finishedProducts,
      stagedPallets,
      stockTransfers,
      faultyReturns,
      salesOrders,
      truckDispatches,
      fgStocktakes,
      startDate: periodStartDate,
      endDate: periodEndDate,
    });
  }, [finishedProducts, stagedPallets, stockTransfers, faultyReturns, salesOrders, truckDispatches, fgStocktakes, periodStartDate, periodEndDate]);

  const categoryMap = useMemo(() => {
    const map = {};
    categories.forEach((c) => {
      map[c.key || c.id] = c;
    });
    return map;
  }, [categories]);

  const applyPeriodPreset = (preset) => {
    const today = new Date();
    const fmt = (d) => d.toISOString().slice(0, 10);
    if (preset === 'all') {
      setPeriodStartDate('');
      setPeriodEndDate('');
    } else if (preset === 'today') {
      const s = fmt(today);
      setPeriodStartDate(s);
      setPeriodEndDate(s);
    } else if (preset === 'last7') {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      setPeriodStartDate(fmt(start));
      setPeriodEndDate(fmt(today));
    } else if (preset === 'last30') {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      setPeriodStartDate(fmt(start));
      setPeriodEndDate(fmt(today));
    } else if (preset === 'this_month') {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      setPeriodStartDate(fmt(start));
      setPeriodEndDate(fmt(today));
    }
  };

  // Apply Table Filters
  const filteredSkus = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return skuList.filter((sku) => {
      if (!showInactive && sku.status === 'inactive' && sku.physicalOnHandSmall === 0 && sku.preparingSmall === 0) {
        return false;
      }
      if (lineFilter !== 'all' && sku.productionLine !== lineFilter) return false;
      if (brandFilter !== 'all' && sku.brandOwnership !== brandFilter) return false;

      if (healthFilter === 'in_stock' && sku.physicalOnHandSmall <= 0) return false;
      if (healthFilter === 'low' && sku.healthStatus !== 'low') return false;
      if (healthFilter === 'out_or_negative' && sku.healthStatus !== 'out' && sku.healthStatus !== 'negative') return false;
      if (healthFilter === 'has_preparing' && sku.preparingSmall <= 0) return false;
      if (healthFilter === 'has_pipeline' && sku.pendingTransferSmall <= 0 && sku.stagedOnFloorSmall <= 0) return false;

      if (q) {
        const optionMatch = (sku.optionsBreakdown || []).some(
          (o) => (o.optionCode || '').toLowerCase().includes(q) || (o.nameAr || '').toLowerCase().includes(q)
        );
        const matches =
          sku.code.toLowerCase().includes(q) ||
          (sku.nameAr || '').toLowerCase().includes(q) ||
          (sku.nameEn || '').toLowerCase().includes(q) ||
          (sku.shortName || '').toLowerCase().includes(q) ||
          optionMatch;
        if (!matches) return false;
      }

      return true;
    });
  }, [skuList, showInactive, lineFilter, brandFilter, healthFilter, searchTerm]);

  const toggleExpandSku = (code) => {
    setExpandedSkus((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const toggleOptionMovements = (optionKey) => {
    setExpandedOptionMovements((prev) => ({ ...prev, [optionKey]: !prev[optionKey] }));
  };

  // CSV Export Handler (Strictly Units, NO Tons/Weight)
  const handleExportCsv = () => {
    if (!canExport) return;
    const headers = [
      'SKU Code',
      'Product Name (AR)',
      'Product Name (EN)',
      'Production Line',
      'Brand',
      'Ratio',
      'Period Start',
      'Period End',
      'Opening (Cartons)',
      'Opening (Units)',
      'FG Inward (Cartons)',
      'FG Inward (Units)',
      'Sales Returns (Cartons)',
      'Faulty Pull (Cartons)',
      'Sales Dispatched (Cartons)',
      'Physical On-Hand (Cartons)',
      'Physical On-Hand (Units)',
      'Preparing / Committed (Cartons)',
      'Preparing / Committed (Units)',
      'Net Available (Cartons)',
      'Net Available (Units)',
      'Pending Inward (Cartons)',
      'Staged on Floor (Cartons)',
      'Reorder Level (Units)',
      'Health Status',
    ];
    if (canViewPrices) headers.push('Avg Cost / Carton (EGP)');
    if (canViewTotals) headers.push('Stock Value (EGP)');

    const rows = filteredSkus.map((s) => {
      const cat = categoryMap[s.productionLine];
      const base = [
        s.code,
        s.nameAr,
        s.nameEn,
        cat ? (isAr ? cat.nameAr : cat.nameEn) : s.productionLine,
        s.brandOwnership === 'private_label' ? 'Private Label' : 'Al-Tawoos',
        s.packagingRatio,
        periodStartDate || 'All',
        periodEndDate || 'Live',
        s.openingLarge,
        s.openingSmall,
        s.producedInLarge,
        s.producedInSmall,
        s.salesReturnedInLarge,
        s.faultyOutLarge,
        s.dispatchedOutLarge,
        s.physicalOnHandLarge,
        s.physicalOnHandSmall,
        s.preparingLarge,
        s.preparingSmall,
        s.netAvailableLarge,
        s.netAvailableSmall,
        s.pendingTransferLarge,
        s.stagedOnFloorLarge,
        s.reorderLevel,
        s.healthStatus,
      ];
      if (canViewPrices) base.push(s.avgCostPerLarge);
      if (canViewTotals) base.push(s.stockValue);
      return base
        .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
        .join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `FG_Stock_Balances_${periodStartDate || 'All'}_${periodEndDate || new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Kardex Target & Period Calculations
  const kardexTarget = kardexSkuCode ? skuMap[kardexSkuCode] || null : null;

  const kardexSummary = useMemo(() => {
    if (!kardexTarget) {
      return {
        filtered: [],
        periodOpeningSmall: 0,
        periodOpeningLarge: 0,
        periodInSmall: 0,
        periodInLarge: 0,
        periodOutSmall: 0,
        periodOutLarge: 0,
        periodClosingSmall: 0,
        periodClosingLarge: 0,
      };
    }

    const baseMovements =
      kardexOptionFilter === 'all'
        ? kardexTarget.movements || []
        : (kardexTarget.optionsBreakdown || []).find((o) => o.suffix === kardexOptionFilter)?.movements || [];

    let priorSmall = 0;
    let priorLarge = 0;
    if (kardexStartDate) {
      const prior = baseMovements.filter((m) => (m.date || '') < kardexStartDate);
      if (prior.length > 0) {
        priorSmall = prior[prior.length - 1].runningSmall;
        priorLarge = prior[prior.length - 1].runningLarge;
      }
    }

    const filtered = baseMovements.filter((m) => {
      if (kardexStartDate && (m.date || '') < kardexStartDate) return false;
      if (kardexEndDate && (m.date || '') > kardexEndDate) return false;
      if (kardexTypeFilter !== 'all' && m.type !== kardexTypeFilter) return false;
      return true;
    });

    let inSmall = 0;
    let inLarge = 0;
    let outSmall = 0;
    let outLarge = 0;
    filtered.forEach((m) => {
      inSmall += Number(m.qtyInSmall || 0);
      inLarge += Number(m.qtyInLarge || 0);
      outSmall += Number(m.qtyOutSmall || 0);
      outLarge += Number(m.qtyOutLarge || 0);
    });

    const closingSmall =
      filtered.length > 0 && kardexTypeFilter === 'all'
        ? filtered[filtered.length - 1].runningSmall
        : Math.round((priorSmall + inSmall - outSmall) * 1000) / 1000;
    const closingLarge =
      filtered.length > 0 && kardexTypeFilter === 'all'
        ? filtered[filtered.length - 1].runningLarge
        : Math.round((priorLarge + inLarge - outLarge) * 1000) / 1000;

    return {
      filtered,
      periodOpeningSmall: priorSmall,
      periodOpeningLarge: priorLarge,
      periodInSmall: Math.round(inSmall * 1000) / 1000,
      periodInLarge: Math.round(inLarge * 1000) / 1000,
      periodOutSmall: Math.round(outSmall * 1000) / 1000,
      periodOutLarge: Math.round(outLarge * 1000) / 1000,
      periodClosingSmall: closingSmall,
      periodClosingLarge: closingLarge,
    };
  }, [kardexTarget, kardexStartDate, kardexEndDate, kardexTypeFilter, kardexOptionFilter]);

  const handleOpenKardex = (skuCode, optionSuffix = 'all') => {
    if (!canViewKardex) return;
    setKardexSkuCode(skuCode);
    setKardexTypeFilter('all');
    setKardexOptionFilter(optionSuffix || 'all');
    setKardexStartDate(periodStartDate || '');
    setKardexEndDate(periodEndDate || '');
  };

  const handlePrintKardex = () => {
    if (!kardexTarget || !canPrintKardex) return;
    const prevTitle = document.title;
    document.title = `FG-Kardex-${kardexTarget.code}`;
    try {
      window.print();
    } catch (e) {
      console.warn('Print failed:', e);
    }
    setTimeout(() => {
      document.title = prevTitle;
    }, 800);
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <PeacockLoader message={isAr ? 'جاري تحميل الأرصدة...' : 'Loading balances...'} />
      </div>
    );
  }

  const hasPeriodFilter = Boolean(periodStartDate || periodEndDate);

  return (
    <div className="space-y-4 pb-12" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Folder-Style Subtab Bar + Merged Workspace Canvas */}
      <div>
        <div className="print:hidden">
          <FolderTabs
            size="md"
            ariaLabel={isAr ? 'أرصدة وجرد المنتج التام' : 'FG Balances & Stocktake'}
            activeId={activeSubTab}
            onChange={setActiveSubTab}
            tabs={[
              {
                id: 'balances',
                icon: Boxes,
                label: isAr ? 'أرصدة التام' : 'FG Balances',
                title: isAr ? 'أرصدة مخزون المنتج التام' : 'Finished Goods Stock Balances',
              },
              {
                id: 'stocktake',
                icon: ClipboardCheck,
                label: isAr ? 'الجرد اليومي' : 'Daily Stocktake',
                title: isAr ? 'الجرد اليومي للمنتج التام (أيام العمل)' : 'Daily Stocktake (Working Days)',
                badge:
                  pendingStocktakeDiscrepancies > 0 ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-rose-600 text-white">
                      {pendingStocktakeDiscrepancies} !
                    </span>
                  ) : null,
              },
            ]}
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-4 relative z-10">
          {activeSubTab === 'stocktake' ? (
        <FgDailyStocktakePanel
          finishedProducts={finishedProducts}
          categories={categories}
          stagedPallets={stagedPallets}
          stockTransfers={stockTransfers}
          faultyReturns={faultyReturns}
          salesOrders={salesOrders}
          truckDispatches={truckDispatches}
          fgStocktakes={fgStocktakes}
          companyProfile={companyProfile}
          currentUser={currentUser}
          canPerformStocktake={canPerformDailyStocktake}
          canApproveStocktake={canApproveDailyStocktake}
          canExport={canExport}
          isAr={isAr}
        />
      ) : (
        <>
      {/* KPI Summary Strip (Strictly Cartons & Small Units — NO Weight / Tons) */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 print:hidden">
        <div
          className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs"
          title={isAr ? 'إجمالي الأصناف النشطة وتنبيهات المخزون' : 'Total active SKUs and stock alerts'}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-1">
            <span>{isAr ? 'المنتجات التامة' : 'Total SKUs'}</span>
            <Boxes className="h-4 w-4 text-slate-400" />
          </div>
          <div className="text-xl font-black text-slate-900 font-mono">{totals.activeSkus}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[10px] font-bold">
            {totals.lowStockCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                {totals.lowStockCount} {isAr ? 'منخفض' : 'Low'}
              </span>
            )}
            {totals.outOrNegativeCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                {totals.outOrNegativeCount} {isAr ? 'نفذ/سالب' : 'Out/Neg'}
              </span>
            )}
            {totals.lowStockCount === 0 && totals.outOrNegativeCount === 0 && (
              <span className="text-emerald-600">{isAr ? 'متزن' : 'Healthy'}</span>
            )}
          </div>
        </div>

        <div
          className="bg-emerald-50/70 rounded-2xl border border-emerald-200 p-3.5 shadow-xs"
          title={
            hasPeriodFilter
              ? (isAr ? 'الرصيد بنهاية الفترة المحددة' : 'Closing stock balance at end of selected period')
              : (isAr ? 'الرصيد الفعلي بالمخزن (كرتونة / عبوة)' : 'Physical finished goods on-hand in warehouse (cartons / units)')
          }
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800 mb-1">
            <span>{hasPeriodFilter ? (isAr ? 'إقفال الفترة' : 'Period Closing') : (isAr ? 'الرصيد الفعلي' : 'On-Hand')}</span>
            <PackageCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="text-xl font-black text-emerald-950 font-mono">
            {fmtNum(totals.physicalOnHandLarge)}{' '}
            <span className="text-xs font-bold text-emerald-700">{isAr ? 'كرتونة' : 'Ctn'}</span>
          </div>
          <div className="text-[11px] font-bold text-emerald-700 font-mono mt-0.5">
            {fmtNum(totals.physicalOnHandSmall, 0)} {isAr ? 'عبوة' : 'Units'}
          </div>
        </div>

        <div
          className="bg-amber-50/70 rounded-2xl border border-amber-200 p-3.5 shadow-xs"
          title={isAr ? 'كميات محجوزة لأوامر بيع قيد التجهيز' : 'Quantities committed to sales orders currently being prepared'}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-amber-800 mb-1">
            <span>{isAr ? 'تحت التجهيز' : 'Preparing'}</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="text-xl font-black text-amber-950 font-mono">
            {fmtNum(totals.preparingLarge)}{' '}
            <span className="text-xs font-bold text-amber-700">{isAr ? 'كرتونة' : 'Ctn'}</span>
          </div>
          <div className="text-[11px] font-bold text-amber-700 font-mono mt-0.5">
            {fmtNum(totals.preparingSmall, 0)} {isAr ? 'عبوة' : 'Units'}
          </div>
        </div>

        <div
          className="bg-indigo-50/70 rounded-2xl border border-indigo-200 p-3.5 shadow-xs"
          title={isAr ? 'الصافي المتاح للبيع بعد خصم المحجوز' : 'Net available for sale after deducting preparing commitments'}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-indigo-800 mb-1">
            <span>{isAr ? 'الصافي المتاح' : 'Net Available'}</span>
            <CheckCircle2 className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="text-xl font-black text-indigo-950 font-mono">
            {fmtNum(totals.netAvailableLarge)}{' '}
            <span className="text-xs font-bold text-indigo-700">{isAr ? 'كرتونة' : 'Ctn'}</span>
          </div>
          <div className="text-[11px] font-bold text-indigo-700 font-mono mt-0.5">
            {fmtNum(totals.netAvailableSmall, 0)} {isAr ? 'عبوة' : 'Units'}
          </div>
        </div>

        <div
          className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs"
          title={isAr ? 'كميات قيد التحويل للمخزن أو جاهزة على أرض الصالة' : 'Stock pending inward transfer or staged on the production floor'}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1">
            <span>{isAr ? 'قيد التوريد' : 'Pipeline'}</span>
            <Factory className="h-4 w-4 text-sky-600" />
          </div>
          <div className="text-sm font-black text-sky-900 font-mono">
            +{fmtNum(totals.pendingTransferLarge)} <span className="text-[10px] font-bold text-sky-700">{isAr ? 'قيد الاستلام' : 'Pending'}</span>
          </div>
          <div className="text-xs font-bold text-slate-600 font-mono mt-1">
            +{fmtNum(totals.stagedOnFloorLarge)} <span className="text-[10px] font-semibold">{isAr ? 'بالصالة' : 'On Floor'}</span>
          </div>
        </div>

        <div
          className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs"
          title={isAr ? 'إجمالي قيمة المخزون التام بحسب متوسط تكلفة البالتات' : 'Total finished goods valuation based on average pallet cost'}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1">
            <span>{isAr ? 'قيمة المخزون' : 'Stock Value'}</span>
            {!canViewTotals && <Lock className="h-3.5 w-3.5 text-slate-400" />}
          </div>
          {canViewTotals ? (
            <>
              <div className="text-lg font-black text-slate-900 font-mono">
                {fmtNum(totals.totalStockValue, 2)}{' '}
                <span className="text-[10px] font-bold text-slate-500">EGP</span>
              </div>
              <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                {isAr ? 'متوسط التكلفة' : 'Avg cost'}
              </div>
            </>
          ) : (
            <div className="text-base font-black text-slate-400 font-mono mt-1">••••••</div>
          )}
        </div>
      </div>

      {/* Primary Actions & Filter Toggle Ribbon */}
      {(() => {
        const balancesFilterCount = [
          searchTerm.trim() !== '',
          lineFilter !== 'all',
          brandFilter !== 'all',
          healthFilter !== 'all',
          showInactive,
          Boolean(periodStartDate || periodEndDate),
        ].filter(Boolean).length;

        return (
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {hasPeriodFilter && (
                  <span
                    className="text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg"
                    title={isAr ? 'الفترة الزمنية المحددة لعرض الأرصدة والحركة' : 'Selected date range for balances and movements'}
                  >
                    {isAr
                      ? `${periodStartDate || 'البداية'} ← ${periodEndDate || 'الآن'}`
                      : `${periodStartDate || 'start'} → ${periodEndDate || 'now'}`}
                  </span>
                )}
                {balancesFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setLineFilter('all');
                      setBrandFilter('all');
                      setHealthFilter('all');
                      setShowInactive(false);
                      applyPeriodPreset('all');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ms-auto">
                <FilterToggleButton
                  isOpen={isFiltersOpen}
                  onClick={() => setIsFiltersOpen((prev) => !prev)}
                  activeCount={balancesFilterCount}
                  isAr={isAr}
                />
                {canExport && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white shadow-xs transition cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                  </button>
                )}
              </div>
            </div>

            {isFiltersOpen && (
              <div className="pt-3 border-t border-slate-100 space-y-3 animate-in fade-in duration-150">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="h-4 w-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder={isAr ? 'بحث منتج / كود...' : 'Search SKU / name...'}
                      title={isAr ? 'ابحث باسم المنتج التام، كود الصنف، أو خيار التعبئة' : 'Search by product name, SKU code, or packaging option'}
                      className="w-full ps-9 pe-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                    />
                  </div>

                  <select
                    value={lineFilter}
                    onChange={(e) => setLineFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب خط الإنتاج' : 'Filter by production line'}
                    className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white text-slate-800"
                  >
                    <option value="all">{isAr ? 'كل الخطوط' : 'All Lines'}</option>
                    {categories.map((cat) => (
                      <option key={cat.key || cat.id} value={cat.key || cat.id}>
                        {isAr ? cat.nameAr : cat.nameEn || cat.nameAr}
                      </option>
                    ))}
                  </select>

                  <select
                    value={brandFilter}
                    onChange={(e) => setBrandFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب العلامة التجارية (خاصة بالطاووس أو تصنيع للغير)' : 'Filter by brand ownership (Al-Tawoos own brand or private label)'}
                    className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white text-slate-800"
                  >
                    <option value="all">{isAr ? 'كل العلامات' : 'All Brands'}</option>
                    <option value="own_brand">{isAr ? 'الطاووس' : 'Al-Tawoos'}</option>
                    <option value="private_label">{isAr ? 'تصنيع للغير' : 'Private Label'}</option>
                  </select>

                  <select
                    value={healthFilter}
                    onChange={(e) => setHealthFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب حالة توفر المخزون (متاح > 0، حد إعادة الطلب، صفري/سالب، محجوز، قيد التحويل)' : 'Filter by stock health status (>0, reorder level, zero/negative, preparing orders, pipeline stock)'}
                    className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white text-slate-800"
                  >
                    <option value="all">{isAr ? 'كل الحالات' : 'All Health'}</option>
                    <option value="in_stock">{isAr ? 'متاح فقط' : 'In Stock'}</option>
                    <option value="low">{isAr ? 'مخزون منخفض' : 'Low Stock'}</option>
                    <option value="out_or_negative">{isAr ? 'نفذ / سالب' : 'Out / Negative'}</option>
                    <option value="has_preparing">{isAr ? 'تحت التجهيز' : 'Has Preparing'}</option>
                    <option value="has_pipeline">{isAr ? 'قيد التوريد' : 'Has Pipeline'}</option>
                  </select>

                  <label
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer select-none"
                    title={isAr ? 'إظهار المنتجات المعطلة ذات الرصيد الصفري' : 'Show inactive products with zero stock balance'}
                  >
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setShowInactive(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>{isAr ? 'إظهار المعطل' : 'Show Inactive'}</span>
                  </label>
                </div>

                {/* Period Selection Strip */}
                <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 font-extrabold text-slate-700"
                      title={isAr ? 'فترة عرض الأرصدة وحركات المنتج التام' : 'Date range for displaying balances and movements'}
                    >
                      <Calendar className="h-3.5 w-3.5 text-teal-700" />
                      <span>{isAr ? 'الفترة:' : 'Period:'}</span>
                    </span>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-500">{isAr ? 'من:' : 'From:'}</span>
                      <input
                        type="date"
                        value={periodStartDate}
                        onChange={(e) => setPeriodStartDate(e.target.value)}
                        className="px-2.5 py-1 border border-slate-300 rounded-lg bg-slate-50 font-mono text-xs font-bold text-slate-800 focus:bg-white focus:border-teal-600 outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-500">{isAr ? 'إلى:' : 'To:'}</span>
                      <input
                        type="date"
                        value={periodEndDate}
                        onChange={(e) => setPeriodEndDate(e.target.value)}
                        className="px-2.5 py-1 border border-slate-300 rounded-lg bg-slate-50 font-mono text-xs font-bold text-slate-800 focus:bg-white focus:border-teal-600 outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1 ms-1">
                      {[
                        { id: 'all', labelAr: 'الكل', labelEn: 'All', titleAr: 'كل الفترات (الرصيد الحالي المباشر)', titleEn: 'All time (live balance)' },
                        { id: 'today', labelAr: 'اليوم', labelEn: 'Today', titleAr: 'حركات اليوم فقط', titleEn: 'Today only' },
                        { id: 'last7', labelAr: '7 أيام', labelEn: '7 Days', titleAr: 'آخر 7 أيام', titleEn: 'Last 7 days' },
                        { id: 'last30', labelAr: '30 يوم', labelEn: '30 Days', titleAr: 'آخر 30 يوم', titleEn: 'Last 30 days' },
                        { id: 'this_month', labelAr: 'هذا الشهر', labelEn: 'This Month', titleAr: 'من بداية الشهر الحالي', titleEn: 'Month to date' },
                      ].map((p) => {
                        const isActivePreset = p.id === 'all' && !hasPeriodFilter;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => applyPeriodPreset(p.id)}
                            title={isAr ? p.titleAr : p.titleEn}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              isActivePreset
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {isAr ? p.labelAr : p.labelEn}
                          </button>
                        );
                      })}

                      {hasPeriodFilter && (
                        <button
                          type="button"
                          onClick={() => applyPeriodPreset('all')}
                          title={isAr ? 'مسح فلتر الفترة' : 'Clear period filter'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isAr ? 'مسح' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Main FG Balances Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden print:hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-900 text-white text-[11px] font-extrabold">
                <th className="py-3 px-3 text-start w-10">#</th>
                <th className="py-3 px-3 text-start">{isAr ? 'المنتج التام' : 'Finished Good'}</th>
                <th className="py-3 px-3 text-center">{isAr ? 'الشدة' : 'Pack'}</th>
                <th
                  className="py-3 px-3 text-center bg-emerald-950/60"
                  title={hasPeriodFilter ? (isAr ? 'الرصيد بنهاية الفترة المحددة' : 'Closing stock at end of period') : (isAr ? 'الرصيد الفعلي بالمخزن' : 'Physical on-hand warehouse stock')}
                >
                  {hasPeriodFilter ? (isAr ? 'إقفال الفترة' : 'Period Closing') : (isAr ? 'الرصيد الفعلي' : 'On-Hand')}
                </th>
                <th className="py-3 px-3 text-center bg-amber-950/50">{isAr ? 'تحت التجهيز' : 'Preparing'}</th>
                <th className="py-3 px-3 text-center bg-indigo-950/60">{isAr ? 'الصافي المتاح' : 'Net Available'}</th>
                <th
                  className="py-3 px-3 text-center"
                  title={isAr ? 'تحويلات قيد الاستلام وبالتات على أرض الصالة' : 'Pending inward transfers and pallets staged on floor'}
                >
                  {isAr ? 'قيد التوريد' : 'Pipeline'}
                </th>
                <th className="py-3 px-3 text-center">{isAr ? 'الحالة' : 'Health'}</th>
                <th className="py-3 px-3 text-end">{isAr ? 'القيمة / التكلفة' : 'Cost / Value'}</th>
                <th className="py-3 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredSkus.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد نتائج' : 'No results'}
                      subtitle={isAr ? 'لا توجد منتجات مطابقة لفلاتر البحث الحالية.' : 'No finished goods match current filters.'}
                    />
                  </td>
                </tr>
              ) : (
                filteredSkus.map((sku) => {
                  const isExpanded = Boolean(expandedSkus[sku.code]);
                  const cat = categoryMap[sku.productionLine];
                  const hasPipeline = sku.pendingTransferSmall > 0 || sku.stagedOnFloorSmall > 0;
                  const displayName = isAr ? sku.nameAr : sku.nameEn || sku.nameAr;

                  return (
                    <React.Fragment key={sku.code}>
                      <tr
                        id={`row-${sku.code}`}
                        data-comment-doc={sku.code}
                        data-highlight-id={sku.code}
                        data-comment-tab="fg_balances"
                        data-comment-module="production"
                        onClick={() => toggleExpandSku(sku.code)}
                        className={`cursor-pointer transition-colors ${
                          sku.healthStatus === 'negative'
                            ? 'bg-rose-50/40 hover:bg-rose-50/80'
                            : sku.healthStatus === 'low'
                            ? 'bg-amber-50/30 hover:bg-amber-50/60'
                            : 'hover:bg-slate-50/90'
                        }`}
                      >
                        <td className="py-3 px-3 text-center">
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-100 text-slate-600">
                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </span>
                        </td>

                        {/* Product Name Prominent, Image if exists, SKU ID Subtle */}
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            {sku.imageFile && (
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setImagePreview({ src: sku.imageFile, title: displayName, code: sku.code });
                                }}
                                className="w-10 h-10 rounded-xl bg-white border border-slate-200 p-0.5 shrink-0 overflow-hidden shadow-2xs hover:border-teal-500 transition"
                                title={isAr ? 'اضغط لتكبير الصورة' : 'Click to enlarge'}
                              >
                                <img
                                  src={sku.imageFile}
                                  alt={displayName}
                                  className="w-full h-full object-contain rounded-lg"
                                />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-extrabold text-slate-900 text-xs leading-snug">
                                {displayName}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                <CopyableCode code={sku.code} />
                                {cat && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                    {isAr ? cat.nameAr : cat.nameEn || cat.nameAr}
                                  </span>
                                )}
                                {sku.brandOwnership === 'private_label' && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                    Private Label
                                  </span>
                                )}
                                {sku.status === 'inactive' && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-rose-100 text-rose-700">
                                    {isAr ? 'معطل' : 'Inactive'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center font-mono font-bold text-slate-700">
                          <div>1 × {sku.packagingRatio}</div>
                          <div className="text-[10px] text-slate-500">{sku.largeUnitName} / {sku.smallUnit}</div>
                        </td>

                        {/* Physical On-Hand (Cartons + Small Units) */}
                        <td className="py-3 px-3 text-center bg-emerald-50/40">
                          <div className={`font-mono font-black text-sm ${sku.physicalOnHandSmall < 0 ? 'text-rose-700' : 'text-emerald-950'}`}>
                            {fmtNum(sku.physicalOnHandLarge)}{' '}
                            <span className="text-[10px] font-bold text-emerald-700">{sku.largeUnitName}</span>
                          </div>
                          <div className="font-mono text-[11px] font-bold text-slate-600">
                            {fmtNum(sku.physicalOnHandSmall, 0)} {sku.smallUnit}
                          </div>
                        </td>

                        {/* Preparing / Committed */}
                        <td className="py-3 px-3 text-center bg-amber-50/30">
                          {sku.preparingSmall > 0 ? (
                            <>
                              <div className="font-mono font-black text-sm text-amber-800">
                                {fmtNum(sku.preparingLarge)}{' '}
                                <span className="text-[10px] font-bold">{sku.largeUnitName}</span>
                              </div>
                              <div className="font-mono text-[11px] font-bold text-amber-700">
                                {fmtNum(sku.preparingSmall, 0)} {sku.smallUnit}
                                {sku.preparingOrders.length > 0 && ` (${sku.preparingOrders.length})`}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-300 font-bold">—</span>
                          )}
                        </td>

                        {/* Net Available */}
                        <td className="py-3 px-3 text-center bg-indigo-50/35">
                          <div
                            className={`font-mono font-black text-sm ${
                              sku.netAvailableSmall < 0
                                ? 'text-rose-700'
                                : sku.netAvailableSmall === 0
                                ? 'text-slate-400'
                                : 'text-indigo-950'
                            }`}
                          >
                            {fmtNum(sku.netAvailableLarge)}{' '}
                            <span className="text-[10px] font-bold">{sku.largeUnitName}</span>
                          </div>
                          <div className="font-mono text-[11px] font-bold text-indigo-700">
                            {fmtNum(sku.netAvailableSmall, 0)} {sku.smallUnit}
                          </div>
                        </td>

                        {/* Pipeline: Pending Transfer + Staged on Floor */}
                        <td className="py-3 px-3 text-center">
                          {hasPipeline ? (
                            <div className="space-y-1">
                              {sku.pendingTransferLarge > 0 && (
                                <span className="inline-block px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200 font-mono text-[10px] font-bold">
                                  +{fmtNum(sku.pendingTransferLarge)} {isAr ? 'قيد الاستلام' : 'Pending'}
                                </span>
                              )}
                              {sku.stagedOnFloorLarge > 0 && (
                                <span className="inline-block px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[10px] font-bold">
                                  +{fmtNum(sku.stagedOnFloorLarge)} {isAr ? 'صالة' : 'Floor'}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300 font-bold">—</span>
                          )}
                        </td>

                        {/* Stock Health */}
                        <td className="py-3 px-3 text-center">
                          {sku.healthStatus === 'negative' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-extrabold">
                              <ShieldAlert className="h-3 w-3" />
                              {isAr ? 'رصيد سالب' : 'Negative'}
                            </span>
                          )}
                          {sku.healthStatus === 'out' && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-300 text-[10px] font-extrabold"
                              title={isAr ? 'نفذ الرصيد الفعلي بالمخزن' : 'Out of stock in warehouse'}
                            >
                              {isAr ? 'نفذ' : 'Out'}
                            </span>
                          )}
                          {sku.healthStatus === 'low' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-extrabold">
                              <AlertTriangle className="h-3 w-3" />
                              {isAr ? 'منخفض' : 'Low'}
                            </span>
                          )}
                          {sku.healthStatus === 'ok' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold">
                              <CheckCircle2 className="h-3 w-3" />
                              {isAr ? 'متزن' : 'Healthy'}
                            </span>
                          )}
                          {sku.reorderLevel > 0 && (
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              Min: {fmtNum(sku.reorderLevel, 0)}
                            </div>
                          )}
                        </td>

                        {/* Cost & Valuation (RBAC Masked) */}
                        <td className="py-3 px-3 text-end font-mono">
                          {canViewTotals ? (
                            <div className="font-extrabold text-slate-900 text-xs">
                              {sku.stockValue > 0 ? `${fmtNum(sku.stockValue, 2)} EGP` : '—'}
                            </div>
                          ) : (
                            <div className="text-slate-400 text-xs">••••</div>
                          )}
                          {canViewPrices ? (
                            <div className="text-[10px] text-slate-500">
                              {sku.avgCostPerLarge > 0 ? `${fmtNum(sku.avgCostPerLarge, 2)} / ${sku.largeUnitName}` : '—'}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400">••••</div>
                          )}
                        </td>

                        {/* Actions: Kardex & Comment */}
                        <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1.5">
                            {canViewKardex && (
                              <button
                                type="button"
                                onClick={() => handleOpenKardex(sku.code)}
                                title={isAr ? 'كارت الصنف وحركات المنتج (Kardex)' : 'Open Product Kardex'}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-extrabold text-[11px] transition cursor-pointer"
                              >
                                <History className="h-3.5 w-3.5" />
                                <span>{isAr ? 'الحركة' : 'Kardex'}</span>
                              </button>
                            )}
                            <RowCommentButton
                              docId={sku.code}
                              docNumber={sku.code}
                              tab="fg_balances"
                              module="production"
                            />
                          </div>
                        </td>
                      </tr>

                      {/* EXPANDABLE DRILL-DOWN: Packaging Options with Full Parent-Parity Transaction Details */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={10} className="p-4 border-t border-slate-200">
                            <div className="space-y-4">
                              {/* Parent Summary Equation Strip */}
                              <TransactionEquationStrip
                                item={sku}
                                largeUnitName={sku.largeUnitName}
                                smallUnit={sku.smallUnit}
                                isAr={isAr}
                              />

                              {/* Packaging Options Breakdown (Full Parity with Parent Transactions) */}
                              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                                <div
                                  className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2 text-xs font-extrabold text-slate-800"
                                  title={isAr ? 'تفصيل حركات وأرصدة كل خيار تعبئة وباركود / باليتة' : 'Per-packaging option balances, transactions, and pallet lots'}
                                >
                                  <div className="flex items-center gap-2">
                                    <Layers className="h-3.5 w-3.5 text-slate-600" />
                                    <span>{isAr ? 'خيارات التعبئة' : 'Packaging Options'}</span>
                                  </div>
                                  <span className="text-[11px] text-slate-500 font-bold">
                                    {sku.optionsBreakdown.length} {isAr ? 'خيارات' : 'Options'}
                                  </span>
                                </div>

                                <div className="divide-y divide-slate-200">
                                  {sku.optionsBreakdown.map((opt) => {
                                    const optName = isAr ? opt.nameAr : opt.nameEn || opt.nameAr;
                                    const optMoveKey = `${sku.code}-${opt.suffix}`;
                                    const isOptMovementsOpen = Boolean(expandedOptionMovements[optMoveKey]);
                                    const optFilteredMovements = (opt.movements || []).filter((m) => {
                                      if (periodStartDate && (m.date || '') < periodStartDate) return false;
                                      if (periodEndDate && (m.date || '') > periodEndDate) return false;
                                      return true;
                                    });

                                    return (
                                      <div key={opt.optionCode} className="p-3.5 space-y-2.5 bg-white">
                                        {/* Option Header Row */}
                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            {opt.imageFile && (
                                              <div
                                                onClick={() => setImagePreview({ src: opt.imageFile, title: `${displayName} — ${optName}`, code: opt.optionCode })}
                                                className="w-9 h-9 rounded-lg bg-white border border-slate-200 p-0.5 shrink-0 overflow-hidden cursor-pointer hover:border-teal-500 transition"
                                                title={isAr ? 'اضغط لتكبير الصورة' : 'Click to enlarge'}
                                              >
                                                <img
                                                  src={opt.imageFile}
                                                  alt={optName}
                                                  className="w-full h-full object-contain rounded"
                                                />
                                              </div>
                                            )}

                                            <div>
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="font-extrabold text-slate-900 text-xs">{optName}</span>
                                                <CopyableCode code={opt.optionCode} />
                                                <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-slate-600">
                                                  1 × {opt.packagingRatio}
                                                </span>
                                                {opt.isAnyPool && (
                                                  <span
                                                    className="px-1.5 py-0.2 rounded bg-cyan-50 border border-cyan-200 text-[10px] font-bold text-cyan-800"
                                                    title={isAr ? 'رصيد مشترك متاح للتخصيص المرن (Any)' : 'Shared flexible allocation pool (Any)'}
                                                  >
                                                    {isAr ? 'تخصيص مرن' : 'Any Pool'}
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          </div>

                                          {/* Option KPI Pills & Action Buttons (Parity with Parent Row) */}
                                          <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                                            <div className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 font-mono font-extrabold text-emerald-900">
                                              {isAr ? 'فعلي:' : 'On-Hand:'} {fmtNum(opt.physicalOnHandLarge)} {sku.largeUnitName}{' '}
                                              <span className="text-[10px] font-bold text-emerald-700">({fmtNum(opt.physicalOnHandSmall, 0)} {sku.smallUnit})</span>
                                            </div>

                                            {opt.preparingSmall > 0 && (
                                              <div className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 font-mono font-extrabold text-amber-800">
                                                {isAr ? 'تجهيز:' : 'Prep:'} {fmtNum(opt.preparingLarge)} ({fmtNum(opt.preparingSmall, 0)})
                                              </div>
                                            )}

                                            <div className={`px-2 py-1 rounded-lg border font-mono font-extrabold ${opt.netAvailableSmall < 0 ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-indigo-50 border-indigo-200 text-indigo-900'}`}>
                                              {isAr ? 'متاح:' : 'Net:'} {fmtNum(opt.netAvailableLarge)} ({fmtNum(opt.netAvailableSmall, 0)})
                                            </div>

                                            {(opt.pendingTransferLarge > 0 || opt.stagedOnFloorLarge > 0) && (
                                              <div className="px-2 py-1 rounded-lg bg-sky-50 border border-sky-200 font-mono font-bold text-sky-800">
                                                {opt.pendingTransferLarge > 0 ? `+${fmtNum(opt.pendingTransferLarge)} ${isAr ? 'تحويل' : 'Pending'}` : ''}
                                                {opt.pendingTransferLarge > 0 && opt.stagedOnFloorLarge > 0 ? ' | ' : ''}
                                                {opt.stagedOnFloorLarge > 0 ? `+${fmtNum(opt.stagedOnFloorLarge)} ${isAr ? 'صالة' : 'Floor'}` : ''}
                                              </div>
                                            )}

                                            {canViewTotals && opt.stockValue > 0 && (
                                              <div className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono font-bold text-slate-800">
                                                {fmtNum(opt.stockValue, 2)} EGP
                                              </div>
                                            )}

                                            <button
                                              type="button"
                                              onClick={() => toggleOptionMovements(optMoveKey)}
                                              title={isAr ? 'عرض أو إخفاء حركات هذا الخيار' : 'Show or hide movements for this option'}
                                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold transition cursor-pointer"
                                            >
                                              {isOptMovementsOpen
                                                ? (isAr ? 'إخفاء' : 'Hide')
                                                : (isAr ? `الحركات (${optFilteredMovements.length})` : `Movements (${optFilteredMovements.length})`)}
                                            </button>

                                            {canViewKardex && (
                                              <button
                                                type="button"
                                                onClick={() => handleOpenKardex(sku.code, opt.suffix)}
                                                title={isAr ? 'فتح كارت الصنف لهذا الخيار' : 'Open Kardex for this option'}
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-extrabold transition cursor-pointer"
                                              >
                                                <History className="h-3 w-3" />
                                                <span>{isAr ? 'الحركة' : 'Kardex'}</span>
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                        {/* Option-Level Transaction Equation Strip */}
                                        <TransactionEquationStrip
                                          item={opt}
                                          largeUnitName={sku.largeUnitName}
                                          smallUnit={sku.smallUnit}
                                          isAr={isAr}
                                          compact
                                        />

                                        {/* Option-Level Inline Movements Table (Same Transaction Detail as Parent Kardex) */}
                                        {isOptMovementsOpen && (
                                          <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/60">
                                            <table className="w-full text-[11px] border-collapse">
                                              <thead>
                                                <tr className="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-200">
                                                  <th className="py-1.5 px-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                                                  <th className="py-1.5 px-2.5 text-start">{isAr ? 'الحركة' : 'Type'}</th>
                                                  <th className="py-1.5 px-2.5 text-start">{isAr ? 'المستند' : 'Ref'}</th>
                                                  <th className="py-1.5 px-2.5 text-start">{isAr ? 'البيان' : 'Note'}</th>
                                                  <th className="py-1.5 px-2.5 text-center text-emerald-800">{isAr ? 'وارد (+)' : 'In (+)'}</th>
                                                  <th className="py-1.5 px-2.5 text-center text-rose-800">{isAr ? 'صادر (-)' : 'Out (-)'}</th>
                                                  <th className="py-1.5 px-2.5 text-center text-indigo-900">{isAr ? 'الرصيد' : 'Balance'}</th>
                                                </tr>
                                              </thead>
                                              <tbody className="divide-y divide-slate-200 bg-white">
                                                {optFilteredMovements.length === 0 ? (
                                                  <tr>
                                                    <td
                                                      colSpan={7}
                                                      className="py-4 text-center text-slate-400 font-bold"
                                                      title={isAr ? 'لا توجد حركات لهذه التعبئة ضمن الفترة المحددة.' : 'No movements for this option in selected period.'}
                                                    >
                                                      {isAr ? 'لا توجد حركات' : 'No movements'}
                                                    </td>
                                                  </tr>
                                                ) : (
                                                  optFilteredMovements.map((m) => {
                                                    const meta = MOVEMENT_TYPE_META[m.type] || {
                                                      labelAr: m.type,
                                                      labelEn: m.type,
                                                      badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
                                                    };
                                                    return (
                                                      <tr key={m.id} className="hover:bg-slate-50">
                                                        <td className="py-1.5 px-2.5 font-mono font-bold text-slate-800 whitespace-nowrap">{m.date || '—'}</td>
                                                        <td className="py-1.5 px-2.5">
                                                          <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-bold ${meta.badgeClass}`}>
                                                            {isAr ? meta.labelAr : meta.labelEn}
                                                          </span>
                                                        </td>
                                                        <td className="py-1.5 px-2.5">
                                                          <CopyableCode code={m.refNumber} className="text-slate-700" />
                                                        </td>
                                                        <td className="py-1.5 px-2.5 text-slate-700">
                                                          <div>{isAr ? m.noteAr : m.noteEn}</div>
                                                          {m.countBreakdown && (
                                                            <div className="mt-0.5 print:hidden">
                                                              <CountBreakdownAuditBadge
                                                                isAr={isAr}
                                                                countBreakdown={m.countBreakdown}
                                                                itemCode={m.optionCode || sku.code}
                                                                itemTitle={isAr ? sku.nameAr : sku.nameEn}
                                                                unitLabel={sku.largeUnitName}
                                                                sourceLabelAr={m.type === 'OPENING_BALANCE' ? 'تفاصيل عد الرصيد الافتتاحي (منتج تام)' : 'تفاصيل عد الجرد اليومي للمنتج التام'}
                                                                sourceLabelEn={m.type === 'OPENING_BALANCE' ? 'FG Opening Balance Breakdown' : 'FG Daily Stocktake Breakdown'}
                                                                sourceHash={m.type === 'OPENING_BALANCE' ? '#ob_finished_goods' : `#fg_balances?subTab=stocktake${m.date ? `&stocktakeDate=${m.date}` : ''}`}
                                                                meta={{
                                                                  warehouse: m.warehouse || '',
                                                                  batchNo: m.batchOrLot || '',
                                                                  date: m.date || '',
                                                                  countedBy: m.actor || '',
                                                                  docRef: m.refNumber || m.stocktakeId || '',
                                                                }}
                                                              />
                                                            </div>
                                                          )}
                                                        </td>
                                                        <td className="py-1.5 px-2.5 text-center font-mono font-bold text-emerald-700">
                                                          {m.qtyInLarge > 0 ? `+${fmtNum(m.qtyInLarge)}` : '—'}
                                                        </td>
                                                        <td className="py-1.5 px-2.5 text-center font-mono font-bold text-rose-700">
                                                          {m.qtyOutLarge > 0 ? `-${fmtNum(m.qtyOutLarge)}` : '—'}
                                                        </td>
                                                        <td className="py-1.5 px-2.5 text-center font-mono font-black text-indigo-900 bg-indigo-50/30">
                                                          {fmtNum(m.runningLarge)} ({fmtNum(m.runningSmall, 0)})
                                                        </td>
                                                      </tr>
                                                    );
                                                  })
                                                )}
                                              </tbody>
                                            </table>
                                          </div>
                                        )}

                                        {/* Option-Specific Received Pallets / OB Lots */}
                                        {opt.pallets.length > 0 && (
                                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 pt-0.5">
                                            {opt.pallets.map((pal, pIdx) => {
                                              const remLarge = pal.remainingQtyLarge !== undefined ? pal.remainingQtyLarge : pal.qtyLarge;
                                              const isDepleted = Number(remLarge) <= 0.0001;
                                              return (
                                                <div
                                                  key={`${pal.palletId}-${pIdx}`}
                                                  className={`flex items-center justify-between p-2 rounded-lg border text-[11px] ${
                                                    isDepleted
                                                      ? 'bg-slate-100/70 border-slate-200 opacity-75'
                                                      : pal.isReturnPallet
                                                      ? 'bg-amber-50/70 border-amber-200'
                                                      : 'bg-slate-50 border-slate-200'
                                                  }`}
                                                >
                                                  <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                      <CopyableCode code={pal.palletId} className="text-slate-800" />
                                                      {pal.isReturnPallet && (
                                                        <span
                                                          className="px-1 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold"
                                                          title={isAr ? 'بالتة مرتجع' : 'Return Pallet'}
                                                        >
                                                          {isAr ? 'مرتجع' : 'RET'}
                                                        </span>
                                                      )}
                                                      {pal.lotType === 'opening' && (
                                                        <span
                                                          className="px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                                                          title={isAr ? 'رصيد افتتاحي' : 'Opening Balance'}
                                                        >
                                                          {isAr ? 'افتتاحي' : 'OB'}
                                                        </span>
                                                      )}
                                                      {pal.lotType === 'stocktake' && (
                                                        <span
                                                          className="px-1 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-bold"
                                                          title={isAr ? 'تسوية جرد يومي' : 'Daily Stocktake'}
                                                        >
                                                          {isAr ? 'جرد' : 'ST'}
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 mt-0.5">
                                                      {pal.orderNumber && <CopyableCode code={pal.orderNumber} />}
                                                      {pal.batchRangeDisplay ? (
                                                        <CopyableCode code={pal.batchRangeDisplay} prefix={isAr ? 'تشغيلة:' : 'Batch:'} />
                                                      ) : (
                                                        <span>{pal.acceptedAt || '—'}</span>
                                                      )}
                                                    </div>
                                                    {Number(pal.costPerLarge || 0) > 0 && (
                                                      <div className="text-[10px] font-mono font-bold text-indigo-700">
                                                        {fmtNum(pal.costPerLarge, 2)} {isAr ? `ج.م/${sku.largeUnitName}` : `EGP/${sku.largeUnitName}`}
                                                      </div>
                                                    )}
                                                  </div>
                                                  <div className="text-end font-mono shrink-0 ms-2">
                                                    <div className={`font-extrabold ${isDepleted ? 'text-slate-400' : 'text-emerald-700'}`}>
                                                      {fmtNum(remLarge)} / {fmtNum(pal.qtyLarge)} {sku.largeUnitName}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500">
                                                      {fmtNum(pal.qtySmall, 0)} {sku.smallUnit}
                                                      {Number(pal.dispatchedQtyLarge || 0) > 0 && (
                                                        <span className="ms-1 text-amber-700">
                                                          ({isAr ? 'صرف:' : 'Out:'} {fmtNum(pal.dispatchedQtyLarge)})
                                                        </span>
                                                      )}
                                                    </div>
                                                  </div>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Preparing / Committed Sales Orders */}
                              {sku.preparingOrders.length > 0 && (
                                <div className="bg-amber-50/50 rounded-xl border border-amber-200 overflow-hidden">
                                  <div
                                    className="px-3 py-2 bg-amber-100/70 border-b border-amber-200 flex items-center gap-2 text-xs font-extrabold text-amber-950"
                                    title={isAr ? 'أوامر البيع قيد التجهيز والمرتبطة بهذا المنتج' : 'Preparing sales orders linked to this finished good'}
                                  >
                                    <Truck className="h-3.5 w-3.5 text-amber-700" />
                                    <span>{isAr ? `أوامر قيد التجهيز (${sku.preparingOrders.length})` : `Preparing Orders (${sku.preparingOrders.length})`}</span>
                                  </div>
                                  <div className="overflow-x-auto">
                                    <table className="w-full text-[11px]">
                                      <thead>
                                        <tr className="bg-amber-50 text-amber-900 font-bold border-b border-amber-200">
                                          <th className="py-1.5 px-3 text-start">{isAr ? 'التاريخ / الأمر' : 'Date / Order'}</th>
                                          <th className="py-1.5 px-3 text-start">{isAr ? 'العميل / الفرع' : 'Client / Branch'}</th>
                                          <th className="py-1.5 px-3 text-center">{isAr ? 'التعبئة' : 'Option'}</th>
                                          <th className="py-1.5 px-3 text-end">{isAr ? 'المحجوز' : 'Committed'}</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-amber-200/60 bg-white">
                                        {sku.preparingOrders.map((po, idx) => (
                                          <tr key={`${po.orderId}-${idx}`}>
                                            <td className="py-1.5 px-3">
                                              <div className="font-mono font-extrabold text-slate-900">{po.orderDate || '—'}</div>
                                              <CopyableCode code={po.orderNumber} />
                                            </td>
                                            <td className="py-1.5 px-3 font-bold text-slate-800">
                                              {po.clientName || '—'}
                                              {po.branchName ? <span className="text-slate-500 font-normal"> ({po.branchName})</span> : null}
                                            </td>
                                            <td className="py-1.5 px-3 text-center">
                                              <CopyableCode code={po.optionSuffix} />
                                            </td>
                                            <td className="py-1.5 px-3 text-end font-mono font-extrabold text-amber-800">
                                              {fmtNum(po.totalCartons)} {sku.largeUnitName} ({fmtNum(po.smallQty, 0)} {sku.smallUnit})
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* IMAGE PREVIEW LIGHTBOX */}
      {imagePreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setImagePreview(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-extrabold text-xs truncate">{imagePreview.title}</div>
                <CopyableCode code={imagePreview.code} className="text-slate-300 hover:text-white" />
              </div>
              <button
                type="button"
                onClick={() => setImagePreview(null)}
                title={isAr ? 'إغلاق' : 'Close'}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 bg-slate-50 flex items-center justify-center">
              <img
                src={imagePreview.src}
                alt={imagePreview.title}
                className="max-h-[65vh] object-contain rounded-xl"
              />
            </div>
          </div>
        </div>
      )}

      {/* KARDEX MOVEMENT LEDGER MODAL */}
      {kardexTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 print:static print:bg-white print:p-0">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden print:shadow-none print:border-none print:max-h-none">
            {/* Modal Header */}
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 print:bg-white print:text-slate-900 print:border-b-2 print:border-slate-900">
              <div className="flex items-center gap-3 min-w-0">
                {kardexTarget.imageFile && (
                  <div className="w-10 h-10 rounded-xl bg-white p-0.5 shrink-0 overflow-hidden print:hidden">
                    <img src={kardexTarget.imageFile} alt={kardexTarget.nameAr} className="w-full h-full object-contain rounded-lg" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-white/10 text-slate-200 text-[10px] font-extrabold print:bg-slate-100 print:text-slate-700">
                      {isAr ? 'كارت الصنف' : 'Kardex'}
                    </span>
                    <h3 className="text-base font-black">
                      {isAr ? kardexTarget.nameAr : kardexTarget.nameEn || kardexTarget.nameAr}
                    </h3>
                    <CopyableCode
                      code={kardexTarget.code}
                      className="text-slate-300 hover:text-white print:text-slate-600"
                      iconClassName="print:hidden"
                    />
                  </div>
                  <p
                    className="text-[11px] text-slate-300 mt-0.5 print:text-slate-600"
                    title={
                      isAr
                        ? `الوحدة الكبرى: ${kardexTarget.largeUnitName} (${kardexTarget.packagingRatio} ${kardexTarget.smallUnit}) | الرصيد الفعلي: ${fmtNum(kardexTarget.physicalOnHandLarge)} ${kardexTarget.largeUnitName}`
                        : `Pack: 1 ${kardexTarget.largeUnitName} = ${kardexTarget.packagingRatio} ${kardexTarget.smallUnit} | On-Hand: ${fmtNum(kardexTarget.physicalOnHandLarge)} ${kardexTarget.largeUnitName}`
                    }
                  >
                    1 {kardexTarget.largeUnitName} = {kardexTarget.packagingRatio} {kardexTarget.smallUnit} · {fmtNum(kardexTarget.physicalOnHandLarge)} {kardexTarget.largeUnitName}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 print:hidden">
                {canPrintKardex && (
                  <button
                    type="button"
                    onClick={handlePrintKardex}
                    title={isAr ? 'طباعة كارت حركة الصنف' : 'Print product Kardex'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{isAr ? 'طباعة' : 'Print'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setKardexSkuCode(null)}
                  title={isAr ? 'إغلاق' : 'Close'}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Kardex Filters Toggle & Expandable Strip */}
            {(() => {
              const kardexFilterCount = [
                kardexTypeFilter !== 'all',
                kardexOptionFilter !== 'all',
                Boolean(kardexStartDate),
                Boolean(kardexEndDate),
              ].filter(Boolean).length;
              return (
                <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 space-y-2 text-xs print:hidden">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FilterToggleButton
                        isOpen={isKardexFiltersOpen}
                        onClick={() => setIsKardexFiltersOpen((v) => !v)}
                        activeCount={kardexFilterCount}
                        isAr={isAr}
                        size="sm"
                      />
                      <span className="text-[11px] font-bold text-slate-500">
                        {isAr ? 'سجل الحركات' : 'Movements'}
                      </span>
                    </div>
                    {kardexFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setKardexTypeFilter('all');
                          setKardexOptionFilter('all');
                          setKardexStartDate('');
                          setKardexEndDate('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold transition cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{isAr ? 'إعادة' : 'Reset'}</span>
                      </button>
                    )}
                  </div>

                  {isKardexFiltersOpen && (
                    <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-2.5 animate-in fade-in duration-100">
                      <select
                        value={kardexTypeFilter}
                        onChange={(e) => setKardexTypeFilter(e.target.value)}
                        title={isAr ? 'تصفية حسب نوع الحركة' : 'Filter by movement type'}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-bold text-slate-800"
                      >
                        <option value="all">{isAr ? 'كل الحركات' : 'All Types'}</option>
                        {Object.entries(MOVEMENT_TYPE_META).map(([key, meta]) => (
                          <option key={key} value={key}>
                            {isAr ? meta.labelAr : meta.labelEn}
                          </option>
                        ))}
                      </select>

                      <select
                        value={kardexOptionFilter}
                        onChange={(e) => setKardexOptionFilter(e.target.value)}
                        title={isAr ? 'تصفية حسب خيار التعبئة' : 'Filter by packaging option'}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-bold text-slate-800"
                      >
                        <option value="all">{isAr ? 'كل الخيارات' : 'All Options'}</option>
                        {(kardexTarget.optionsBreakdown || []).map((o) => (
                          <option key={o.suffix} value={o.suffix}>
                            {isAr ? o.nameAr : o.nameEn || o.nameAr} ({o.optionCode})
                          </option>
                        ))}
                      </select>

                      <input
                        type="date"
                        value={kardexStartDate}
                        onChange={(e) => setKardexStartDate(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold text-slate-800"
                      />
                      <span className="text-slate-400 font-bold">→</span>
                      <input
                        type="date"
                        value={kardexEndDate}
                        onChange={(e) => setKardexEndDate(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold text-slate-800"
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Period KPI Summary */}
            <div className="px-5 py-3 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div
                className="p-2.5 rounded-xl bg-slate-50 border border-slate-200"
                title={isAr ? 'رصيد أول الفترة المحددة' : 'Opening balance at start of selected period'}
              >
                <div className="text-[10px] font-bold text-slate-500">{isAr ? 'أول الفترة' : 'Opening'}</div>
                <div className="font-mono font-black text-slate-900 mt-0.5">
                  {fmtNum(kardexSummary.periodOpeningLarge)} {kardexTarget.largeUnitName}
                  <span className="text-[10px] text-slate-500 ms-1">({fmtNum(kardexSummary.periodOpeningSmall, 0)} {kardexTarget.smallUnit})</span>
                </div>
              </div>
              <div
                className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200"
                title={isAr ? 'إجمالي الكميات الواردة خلال الفترة' : 'Total inward quantity during selected period'}
              >
                <div className="text-[10px] font-bold text-emerald-700">{isAr ? 'الوارد (+)' : 'Inward (+)'}</div>
                <div className="font-mono font-black text-emerald-900 mt-0.5">
                  +{fmtNum(kardexSummary.periodInLarge)} {kardexTarget.largeUnitName}
                  <span className="text-[10px] text-emerald-700 ms-1">({fmtNum(kardexSummary.periodInSmall, 0)} {kardexTarget.smallUnit})</span>
                </div>
              </div>
              <div
                className="p-2.5 rounded-xl bg-rose-50 border border-rose-200"
                title={isAr ? 'إجمالي الكميات المنصرفة خلال الفترة' : 'Total outward quantity during selected period'}
              >
                <div className="text-[10px] font-bold text-rose-700">{isAr ? 'المنصرف (-)' : 'Outward (-)'}</div>
                <div className="font-mono font-black text-rose-900 mt-0.5">
                  -{fmtNum(kardexSummary.periodOutLarge)} {kardexTarget.largeUnitName}
                  <span className="text-[10px] text-rose-700 ms-1">({fmtNum(kardexSummary.periodOutSmall, 0)} {kardexTarget.smallUnit})</span>
                </div>
              </div>
              <div
                className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200"
                title={isAr ? 'رصيد آخر الفترة المحددة' : 'Closing balance at end of selected period'}
              >
                <div className="text-[10px] font-bold text-indigo-700">{isAr ? 'آخر الفترة' : 'Closing'}</div>
                <div className="font-mono font-black text-indigo-950 mt-0.5">
                  {fmtNum(kardexSummary.periodClosingLarge)} {kardexTarget.largeUnitName}
                  <span className="text-[10px] text-indigo-700 ms-1">({fmtNum(kardexSummary.periodClosingSmall, 0)} {kardexTarget.smallUnit})</span>
                </div>
              </div>
            </div>

            {/* Kardex Table */}
            <div className="flex-1 overflow-y-auto p-5">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 border-b border-slate-300 font-extrabold text-[11px]">
                    <th className="py-2 px-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'الحركة' : 'Type'}</th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'المستند' : 'Ref'}</th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'البيان' : 'Description'}</th>
                    <th className="py-2 px-2.5 text-center text-emerald-800">{isAr ? 'وارد (+)' : 'In (+)'}</th>
                    <th className="py-2 px-2.5 text-center text-rose-800">{isAr ? 'صادر (-)' : 'Out (-)'}</th>
                    <th
                      className="py-2 px-2.5 text-center text-indigo-900"
                      title={isAr ? 'الرصيد التراكمي بعد كل حركة' : 'Running cumulative balance after each movement'}
                    >
                      {isAr ? 'الرصيد' : 'Balance'}
                    </th>
                    <th className="py-2 px-2.5 text-start">{isAr ? 'بواسطة' : 'Actor'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {kardexSummary.filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد حركات' : 'No movements'}
                          subtitle={isAr ? 'لا توجد حركات مسجلة في هذه الفترة.' : 'No movements found in selected range.'}
                        />
                      </td>
                    </tr>
                  ) : (
                    kardexSummary.filtered.map((m) => {
                      const meta = MOVEMENT_TYPE_META[m.type] || {
                        labelAr: m.type,
                        labelEn: m.type,
                        badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
                      };
                      return (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="py-2 px-2.5 font-mono font-bold text-slate-800 whitespace-nowrap">{m.date || '—'}</td>
                          <td className="py-2 px-2.5 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${meta.badgeClass}`}>
                              {isAr ? meta.labelAr : meta.labelEn}
                            </span>
                          </td>
                          <td className="py-2 px-2.5">
                            <div>
                              <CopyableCode code={m.refNumber} className="text-slate-800" iconClassName="print:hidden" />
                            </div>
                            <div>
                              <CopyableCode code={m.optionCode} iconClassName="print:hidden" />
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-slate-700 font-semibold">
                            <div>{isAr ? m.noteAr : m.noteEn}</div>
                            {m.countBreakdown && (
                              <div className="mt-0.5 print:hidden">
                                <CountBreakdownAuditBadge
                                  isAr={isAr}
                                  countBreakdown={m.countBreakdown}
                                  itemCode={m.optionCode || kardexTarget?.code || ''}
                                  itemTitle={isAr ? (kardexTarget?.nameAr || m.optionCode || '') : (kardexTarget?.nameEn || m.optionCode || '')}
                                  unitLabel={kardexTarget?.largeUnitName || ''}
                                  sourceLabelAr={m.type === 'OPENING_BALANCE' ? 'تفاصيل عد الرصيد الافتتاحي (منتج تام)' : 'تفاصيل عد الجرد اليومي للمنتج التام'}
                                  sourceLabelEn={m.type === 'OPENING_BALANCE' ? 'FG Opening Balance Breakdown' : 'FG Daily Stocktake Breakdown'}
                                  sourceHash={m.type === 'OPENING_BALANCE' ? '#ob_finished_goods' : `#fg_balances?subTab=stocktake${m.date ? `&stocktakeDate=${m.date}` : ''}`}
                                  meta={{
                                    warehouse: m.warehouse || '',
                                    batchNo: m.batchOrLot || '',
                                    date: m.date || '',
                                    countedBy: m.actor || '',
                                    docRef: m.refNumber || m.stocktakeId || '',
                                  }}
                                />
                              </div>
                            )}
                            {m.batchOrLot && (
                              <div>
                                <CopyableCode code={m.batchOrLot} iconClassName="print:hidden" />
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono font-bold text-emerald-700">
                            {m.qtyInLarge > 0 ? (
                              <>
                                <div>+{fmtNum(m.qtyInLarge)}</div>
                                <div className="text-[10px] text-emerald-600">({fmtNum(m.qtyInSmall, 0)})</div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono font-bold text-rose-700">
                            {m.qtyOutLarge > 0 ? (
                              <>
                                <div>-{fmtNum(m.qtyOutLarge)}</div>
                                <div className="text-[10px] text-rose-600">({fmtNum(m.qtyOutSmall, 0)})</div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono font-black text-indigo-950 bg-indigo-50/40">
                            <div>{fmtNum(m.runningLarge)} {kardexTarget.largeUnitName}</div>
                            <div className="text-[10px] text-indigo-700">({fmtNum(m.runningSmall, 0)} {kardexTarget.smallUnit})</div>
                          </td>
                          <td className="py-2 px-2.5 text-[11px] font-bold text-slate-600">{m.actor}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
        </>
      )}
        </div>
      </div>
    </div>
  );
}
