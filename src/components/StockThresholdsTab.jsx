import React, { useState, useMemo, useCallback } from 'react';
import { db } from '../firebase';
import { doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import {
  Search,
  Save,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Warehouse,
  AlertTriangle,
  CheckCircle2,
  Bell,
  Copy,
  ShieldAlert,
  ArrowLeftRight,
  Layers,
  Ban,
} from 'lucide-react';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import PeacockLoader from './PeacockLoader';
import { useNotification } from '../context/NotificationContext';
import { isUsableWarehouse, getQuarantineWarehouses } from '../utils/warehouseClassifier';
import {
  LOW_STOCK_LEVELS,
  evaluateAllItemsLowStock,
  getItemThresholds,
  getVariationThresholds,
  getNormalizedVariations,
  normalizeThresholds,
  hasAnyThreshold,
  validateThresholdOrder,
  toDisplayThreshold,
  toStoredSmallThreshold,
} from '../utils/lowStockThresholds';
import { syncLowStockAlertsToFirestore } from '../utils/lowStockAlertSync';
import { resolveItemAllowFractions, formatQuantity } from '../utils/stockResolver';
import HairlineEmptyState from './HairlineEmptyState';

function SeverityBadge({ severity, isAr }) {
  const meta = LOW_STOCK_LEVELS[severity] || LOW_STOCK_LEVELS.healthy;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-extrabold whitespace-nowrap ${meta.badgeClass}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
      {isAr ? meta.labelAr : meta.labelEn}
    </span>
  );
}

function ThresholdInput({
  value,
  onChange,
  disabled,
  tone = 'slate',
  ariaLabel,
  placeholder = '0',
}) {
  const focusRing =
    tone === 'sky'
      ? 'focus:ring-sky-400 focus:border-sky-400'
      : tone === 'amber'
        ? 'focus:ring-amber-400 focus:border-amber-400'
        : tone === 'rose'
          ? 'focus:ring-rose-400 focus:border-rose-400'
          : 'focus:ring-brand-500 focus:border-brand-500';

  return (
    <input
      type="number"
      inputMode="decimal"
      min="0"
      step="any"
      dir="ltr"
      aria-label={ariaLabel}
      disabled={disabled}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-24 px-2 py-1 text-xs font-mono font-bold text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed ${focusRing}`}
    />
  );
}

export default function StockThresholdsTab({
  itemsMaster = [],
  warehouses = [],
  categories = [],
  varMap = {},
  currentUser = {},
  canManage = false,
  isAr = true,
}) {
  const { showAlert, toast } = useNotification();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'configured' | 'unconfigured' | 'watch' | 'reorder' | 'critical' | 'out_of_stock' | 'wh_alert'
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [useLargeUnit, setUseLargeUnit] = useState(false);
  const [expandedRows, setExpandedRows] = useState({});
  const [expandedWhRows, setExpandedWhRows] = useState({});
  const [drafts, setDrafts] = useState({}); // { [itemIdOrCode]: { evalMode, thresholds, variations: { [resolvedCode]: { watch, reorder, critical } }, warehouseThresholds: { [whId]: { watch, reorder, critical } } } }
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingAlerts, setIsSyncingAlerts] = useState(false);

  const usableWarehouses = useMemo(
    () => (warehouses || []).filter((w) => isUsableWarehouse(w)),
    [warehouses]
  );
  const excludedWarehouses = useMemo(
    () => getQuarantineWarehouses(warehouses || []),
    [warehouses]
  );

  // Build effective items array merging unsaved drafts for live preview
  const activeItems = useMemo(
    () => (itemsMaster || []).filter((it) => it && it.isActive !== false && it.isStocklessUtility !== true),
    [itemsMaster]
  );

  const evaluation = useMemo(
    () => evaluateAllItemsLowStock(activeItems, { varMap, warehouses }),
    [activeItems, varMap, warehouses]
  );

  const dirtyItemKeys = useMemo(() => Object.keys(drafts), [drafts]);
  const dirtyCount = dirtyItemKeys.length;

  const getItemKey = useCallback((item) => item?.code || item?.id || '', []);
  const getItemDocId = useCallback((item) => item?.id || item?.code || '', []);

  const ensureDraft = useCallback((item, prevDrafts) => {
    const key = getItemKey(item);
    if (prevDrafts[key]) return prevDrafts[key];
    const variations = {};
    getNormalizedVariations(item).forEach((v) => {
      variations[v.resolvedCode] = getVariationThresholds(v);
    });
    const whOverrides = {};
    if (item.warehouseThresholds && typeof item.warehouseThresholds === 'object') {
      Object.entries(item.warehouseThresholds).forEach(([whId, val]) => {
        whOverrides[whId] = normalizeThresholds(val);
      });
    }
    return {
      evalMode: item.lowStockEvalMode === 'per_variation' ? 'per_variation' : 'combined',
      thresholds: getItemThresholds(item),
      variations,
      warehouseThresholds: whOverrides,
    };
  }, [getItemKey]);

  const updateItemThreshold = (item, levelKey, rawDisplayVal) => {
    const key = getItemKey(item);
    const allowFrac = resolveItemAllowFractions(item);
    const ratio = Number(item.packagingRatio || item.variations?.[0]?.packagingRatio || 1);
    const smallVal = toStoredSmallThreshold(rawDisplayVal, ratio, useLargeUnit, allowFrac);
    setDrafts((prev) => {
      const curr = ensureDraft(item, prev);
      return {
        ...prev,
        [key]: {
          ...curr,
          thresholds: { ...curr.thresholds, [levelKey]: smallVal },
        },
      };
    });
  };

  const updateItemEvalMode = (item, nextMode) => {
    const key = getItemKey(item);
    setDrafts((prev) => {
      const curr = ensureDraft(item, prev);
      return { ...prev, [key]: { ...curr, evalMode: nextMode } };
    });
    if (nextMode === 'per_variation') {
      setExpandedRows((prev) => ({ ...prev, [key]: true }));
    }
  };

  const updateVariationThreshold = (item, variantObj, levelKey, rawDisplayVal) => {
    const key = getItemKey(item);
    const allowFrac = resolveItemAllowFractions(item);
    const ratio = Number(variantObj.packagingRatio || item.packagingRatio || 1);
    const smallVal = toStoredSmallThreshold(rawDisplayVal, ratio, useLargeUnit, allowFrac);
    setDrafts((prev) => {
      const curr = ensureDraft(item, prev);
      const currVar = curr.variations[variantObj.resolvedCode] || { watch: null, reorder: null, critical: null };
      return {
        ...prev,
        [key]: {
          ...curr,
          variations: {
            ...curr.variations,
            [variantObj.resolvedCode]: { ...currVar, [levelKey]: smallVal },
          },
        },
      };
    });
  };

  const copyItemThresholdsToVariations = (item) => {
    const key = getItemKey(item);
    const vars = getNormalizedVariations(item);
    setDrafts((prev) => {
      const curr = ensureDraft(item, prev);
      const nextVars = { ...curr.variations };
      vars.forEach((v) => {
        nextVars[v.resolvedCode] = { ...curr.thresholds };
      });
      return {
        ...prev,
        [key]: { ...curr, evalMode: 'per_variation', variations: nextVars },
      };
    });
    setExpandedRows((prev) => ({ ...prev, [key]: true }));
  };

  const updateWarehouseThreshold = (item, whId, levelKey, rawDisplayVal) => {
    const key = getItemKey(item);
    const allowFrac = resolveItemAllowFractions(item);
    const ratio = Number(item.packagingRatio || item.variations?.[0]?.packagingRatio || 1);
    const smallVal = toStoredSmallThreshold(rawDisplayVal, ratio, useLargeUnit, allowFrac);
    setDrafts((prev) => {
      const curr = ensureDraft(item, prev);
      const currWh = curr.warehouseThresholds[whId] || { watch: null, reorder: null, critical: null };
      return {
        ...prev,
        [key]: {
          ...curr,
          warehouseThresholds: {
            ...curr.warehouseThresholds,
            [whId]: { ...currWh, [levelKey]: smallVal },
          },
        },
      };
    });
  };

  const getEffectiveDraft = (item) => {
    const key = getItemKey(item);
    if (drafts[key]) return drafts[key];
    const variations = {};
    getNormalizedVariations(item).forEach((v) => {
      variations[v.resolvedCode] = getVariationThresholds(v);
    });
    const whOverrides = {};
    if (item.warehouseThresholds && typeof item.warehouseThresholds === 'object') {
      Object.entries(item.warehouseThresholds).forEach(([whId, val]) => {
        whOverrides[whId] = normalizeThresholds(val);
      });
    }
    return {
      evalMode: item.lowStockEvalMode === 'per_variation' ? 'per_variation' : 'combined',
      thresholds: getItemThresholds(item),
      variations,
      warehouseThresholds: whOverrides,
    };
  };

  const handleDiscard = () => setDrafts({});

  const handleSaveBatch = async () => {
    if (!canManage || dirtyCount === 0) return;

    // Validate all dirty items before writing
    const validationErrors = [];
    const itemsByKey = new Map(activeItems.map((it) => [getItemKey(it), it]));

    for (const key of dirtyItemKeys) {
      const item = itemsByKey.get(key);
      const draft = drafts[key];
      if (!item || !draft) continue;

      const itemCheck = validateThresholdOrder(draft.thresholds);
      if (!itemCheck.valid) {
        validationErrors.push(`${item.code}: ${isAr ? itemCheck.errorAr : itemCheck.errorEn}`);
      }
      for (const [vCode, vt] of Object.entries(draft.variations || {})) {
        const vCheck = validateThresholdOrder(vt);
        if (!vCheck.valid) {
          validationErrors.push(`${vCode}: ${isAr ? vCheck.errorAr : vCheck.errorEn}`);
        }
      }
      for (const [whId, wt] of Object.entries(draft.warehouseThresholds || {})) {
        const wCheck = validateThresholdOrder(wt);
        if (!wCheck.valid) {
          validationErrors.push(`${item.code} @ ${whId}: ${isAr ? wCheck.errorAr : wCheck.errorEn}`);
        }
      }
    }

    if (validationErrors.length > 0) {
      showAlert({
        variant: 'warning',
        title: isAr ? 'تحقق من ترتيب الحدود' : 'Invalid Threshold Ordering',
        message: validationErrors.slice(0, 6).join('\n'),
      });
      return;
    }

    setIsSaving(true);
    try {
      const batch = writeBatch(db);
      const updatedItemsForAlert = activeItems.map((it) => ({ ...it }));

      dirtyItemKeys.forEach((key) => {
        const item = itemsByKey.get(key);
        const draft = drafts[key];
        if (!item || !draft) return;

        const cleanItemThresholds = normalizeThresholds(draft.thresholds);
        const cleanWhThresholds = {};
        Object.entries(draft.warehouseThresholds || {}).forEach(([whId, wt]) => {
          const norm = normalizeThresholds(wt);
          if (hasAnyThreshold(norm)) {
            cleanWhThresholds[whId] = norm;
          }
        });

        const patch = {
          lowStockEvalMode: draft.evalMode,
          lowStockThresholds: cleanItemThresholds,
          reorderLevel: cleanItemThresholds.reorder ?? 0,
          warehouseThresholds: cleanWhThresholds,
          updatedAt: serverTimestamp(),
        };

        if (Array.isArray(item.variations) && item.variations.length > 0) {
          const normVars = getNormalizedVariations(item);
          patch.variations = item.variations.map((origV, idx) => {
            const vCode = normVars[idx]?.resolvedCode || '';
            const vThresh = normalizeThresholds(draft.variations?.[vCode]);
            return {
              ...origV,
              lowStockThresholds: vThresh,
            };
          });
        }

        const docRef = doc(db, 'items', getItemDocId(item));
        batch.set(docRef, patch, { merge: true });

        const targetIdx = updatedItemsForAlert.findIndex((x) => getItemKey(x) === key);
        if (targetIdx >= 0) {
          updatedItemsForAlert[targetIdx] = {
            ...updatedItemsForAlert[targetIdx],
            ...patch,
          };
        }
      });

      await batch.commit();
      setDrafts({});

      // Immediately sync low-stock alert transitions after saving
      const freshEval = evaluateAllItemsLowStock(updatedItemsForAlert, { varMap, warehouses });
      const alertRes = await syncLowStockAlertsToFirestore(freshEval, { triggeredBy: currentUser });

      toast.success(
        isAr
          ? `تم حفظ ${dirtyCount} صنف بنجاح${alertRes.triggered || alertRes.resolved ? ` (تنبيهات جديدة: ${alertRes.triggered} | تم حلها: ${alertRes.resolved})` : ''}`
          : `Saved ${dirtyCount} item(s)${alertRes.triggered || alertRes.resolved ? ` (triggered: ${alertRes.triggered}, resolved: ${alertRes.resolved})` : ''}`
      );
    } catch (err) {
      console.error('Error saving batch thresholds:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'تعذر حفظ حدود المخزون. يرجى المحاولة مرة أخرى.' : 'Failed to save thresholds.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleManualAlertSync = async () => {
    setIsSyncingAlerts(true);
    try {
      const res = await syncLowStockAlertsToFirestore(evaluation, { triggeredBy: currentUser });
      toast.info(
        isAr
          ? `تم فحص التنبيهات: ${res.triggered} جديد | ${res.resolved} تم حله تلقائياً`
          : `Alerts checked: ${res.triggered} triggered, ${res.resolved} auto-resolved`
      );
    } catch (err) {
      console.error('Alert sync error:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'فشل فحص ومزامنة تنبيهات المخزون.' : 'Failed to sync low-stock alerts.',
      });
    } finally {
      setIsSyncingAlerts(false);
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((item) => {
      const code = getItemKey(item);
      const res = evaluation.byItemCode[code];
      const matchesSearch =
        !q ||
        code.toLowerCase().includes(q) ||
        (item.nameAr || '').toLowerCase().includes(q) ||
        (item.nameEn || '').toLowerCase().includes(q);
      const matchesCat = categoryFilter === 'all' || String(item.categoryId) === String(categoryFilter);

      const configured =
        hasAnyThreshold(getItemThresholds(item)) ||
        (res?.variationResults || []).some((vr) => vr.hasCustomThresholds) ||
        Object.keys(item.warehouseThresholds || {}).length > 0;

      let matchesStatus = true;
      if (statusFilter === 'configured') matchesStatus = configured;
      else if (statusFilter === 'unconfigured') matchesStatus = !configured;
      else if (statusFilter === 'wh_alert') matchesStatus = (res?.warehouseAlerts?.length || 0) > 0;
      else if (['watch', 'reorder', 'critical', 'out_of_stock'].includes(statusFilter)) {
        matchesStatus = res?.severity === statusFilter;
      }

      return matchesSearch && matchesCat && matchesStatus;
    });
  }, [activeItems, evaluation, searchQuery, categoryFilter, statusFilter, getItemKey]);

  const filterCount = [
    searchQuery.trim() !== '',
    categoryFilter !== 'all',
    statusFilter !== 'all',
  ].filter(Boolean).length;

  const counts = evaluation.summaryCounts;

  return (
    <div className="space-y-3">
      {/* Status Summary Pills + Excluded Warehouses Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
          {[
            { id: 'all', label: isAr ? `الكل (${activeItems.length})` : `All (${activeItems.length})`, cls: 'bg-slate-100 text-slate-700 border-slate-200' },
            { id: 'watch', label: `${isAr ? 'مراقبة' : 'Watch'}: ${counts.watch || 0}`, cls: LOW_STOCK_LEVELS.watch.badgeClass },
            { id: 'reorder', label: `${isAr ? 'إعادة طلب' : 'Reorder'}: ${counts.reorder || 0}`, cls: LOW_STOCK_LEVELS.reorder.badgeClass },
            { id: 'critical', label: `${isAr ? 'حرج' : 'Critical'}: ${counts.critical || 0}`, cls: LOW_STOCK_LEVELS.critical.badgeClass },
            { id: 'out_of_stock', label: `${isAr ? 'نفذ' : 'Out'}: ${counts.out_of_stock || 0}`, cls: LOW_STOCK_LEVELS.out_of_stock.badgeClass },
            { id: 'wh_alert', label: `${isAr ? 'تحويل مخزن' : 'WH Replenish'}: ${counts.warehouseAlertsCount || 0}`, cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === pill.id ? 'all' : pill.id))}
              className={`px-2.5 py-1 rounded-full border transition cursor-pointer ${pill.cls} ${
                statusFilter === pill.id ? 'ring-2 ring-brand-500 ring-offset-1' : 'hover:opacity-90'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {excludedWarehouses.length > 0 && (
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold"
            title={excludedWarehouses.map((w) => `${w.code || w.id}: ${isAr ? w.nameAr : w.nameEn || w.nameAr}`).join(' | ')}
          >
            <Ban className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              {isAr
                ? `مستبعد: ${excludedWarehouses.map((w) => w.code || w.nameAr).join('، ')}`
                : `Excluded: ${excludedWarehouses.map((w) => w.code || w.nameEn || w.nameAr).join(', ')}`}
            </span>
          </div>
        )}
      </div>

      {/* Action Ribbon */}
      <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'بحث...' : 'Search...'}
              title={isAr ? 'بحث بالكود أو الاسم' : 'Search code or name'}
              className="w-56 ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setUseLargeUnit(false)}
              title={isAr ? 'عرض وتعديل الحدود بالوحدة الصغرى' : 'View/edit thresholds in small unit'}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${!useLargeUnit ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {isAr ? 'وحدة صغرى' : 'Small'}
            </button>
            <button
              type="button"
              onClick={() => setUseLargeUnit(true)}
              title={isAr ? 'عرض وتعديل الحدود بالوحدة الكبرى' : 'View/edit thresholds in large unit'}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${useLargeUnit ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {isAr ? 'وحدة كبرى' : 'Large'}
            </button>
          </div>

          <FilterToggleButton
            size="sm"
            isOpen={isFiltersOpen}
            onClick={() => setIsFiltersOpen((v) => !v)}
            activeCount={filterCount}
            isAr={isAr}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isSyncingAlerts}
            onClick={handleManualAlertSync}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer disabled:opacity-60"
            title={isAr ? 'فحص وتحديث التنبيهات' : 'Check & sync low-stock alerts'}
          >
            {isSyncingAlerts ? <PeacockLoader size="xxs" inline /> : <Bell className="w-3.5 h-3.5 text-brand-600" />}
            <span>{isAr ? 'فحص التنبيهات' : 'Sync Alerts'}</span>
          </button>

          {dirtyCount > 0 && (
            <button
              type="button"
              onClick={handleDiscard}
              disabled={isSaving}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isAr ? 'تراجع' : 'Discard'}
            </button>
          )}

          {canManage && (
            <button
              type="button"
              onClick={handleSaveBatch}
              disabled={isSaving || dirtyCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? <PeacockLoader size="xxs" variant="white" inline /> : <Save className="w-3.5 h-3.5" />}
              <span>
                {isAr
                  ? `حفظ${dirtyCount > 0 ? ` (${dirtyCount})` : ''}`
                  : `Save${dirtyCount > 0 ? ` (${dirtyCount})` : ''}`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Filters */}
      {isFiltersOpen && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs">
          <div>
            <label className="block font-bold text-slate-600 mb-1">{isAr ? 'الفئة' : 'Category'}</label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-800 cursor-pointer"
            >
              <option value="all">{isAr ? 'جميع الفئات' : 'All Categories'}</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {isAr ? cat.nameAr : cat.nameEn || cat.nameAr}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">{isAr ? 'الحالة' : 'Status'}</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-800 cursor-pointer"
            >
              <option value="all">{isAr ? 'الكل' : 'All'}</option>
              <option value="configured">{isAr ? 'مُعد' : 'Configured'}</option>
              <option value="unconfigured">{isAr ? 'غير مُعد' : 'Unconfigured'}</option>
              <option value="watch">{isAr ? 'مراقبة' : 'Watch'}</option>
              <option value="reorder">{isAr ? 'إعادة طلب' : 'Reorder'}</option>
              <option value="critical">{isAr ? 'حرج' : 'Critical'}</option>
              <option value="out_of_stock">{isAr ? 'نفذ' : 'Out of Stock'}</option>
              <option value="wh_alert">{isAr ? 'تحويل مخزن' : 'WH Transfer'}</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
                setStatusFilter('all');
              }}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
            >
              {isAr ? 'إعادة ضبط' : 'Reset'}
            </button>
          </div>
        </div>
      )}

      {!canManage && (
        <div
          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-semibold"
          title={isAr ? 'ليس لديك صلاحية تعديل حدود المخزون الدنيا' : 'You do not have permission to edit thresholds'}
        >
          <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0" />
          <span>{isAr ? 'للعرض فقط' : 'Read-only'}</span>
        </div>
      )}

      {/* Batch Thresholds Spreadsheet Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-600">
              <tr>
                <th className="py-2.5 px-3 text-start" title={isAr ? 'الصنف / المادة' : 'Item / Material'}>{isAr ? 'الصنف' : 'Item'}</th>
                <th className="py-2.5 px-2 text-start" title={isAr ? 'الرصيد الصالح للاستخدام' : 'Usable Stock'}>{isAr ? 'الرصيد الصالح' : 'Usable'}</th>
                <th className="py-2.5 px-2 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-2.5 px-2 text-center">{isAr ? 'النطاق' : 'Scope'}</th>
                <th className="py-2.5 px-2 text-center text-sky-700">{isAr ? 'مراقبة' : 'Watch'}</th>
                <th className="py-2.5 px-2 text-center text-amber-700">{isAr ? 'إعادة طلب' : 'Reorder'}</th>
                <th className="py-2.5 px-2 text-center text-rose-700">{isAr ? 'حرج' : 'Critical'}</th>
                <th className="py-2.5 px-3 text-center" title={isAr ? 'حدود مخصصة لكل مستودع' : 'Warehouse Overrides'}>{isAr ? 'المستودعات' : 'Warehouses'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map((item) => {
                const key = getItemKey(item);
                const isDirty = Boolean(drafts[key]);
                const draft = getEffectiveDraft(item);
                const res = evaluation.byItemCode[key] || { usableTotalQty: 0, excludedTotalQty: 0, severity: 'healthy', variationResults: [], warehouseAlerts: [] };
                const vars = getNormalizedVariations(item);
                const hasMultiVars = vars.length > 1;
                const isExpanded = Boolean(expandedRows[key]);
                const isWhExpanded = Boolean(expandedWhRows[key]);
                const allowFrac = resolveItemAllowFractions(item);
                const ratio = Number(item.packagingRatio || item.variations?.[0]?.packagingRatio || 1);
                const unitLabel = useLargeUnit && ratio > 1 ? (item.largeUnitName || item.smallUnit) : (item.smallUnit || '');
                const activeWhCount = Object.values(draft.warehouseThresholds || {}).filter(hasAnyThreshold).length;

                return (
                  <React.Fragment key={key}>
                    <tr className={`transition ${isDirty ? 'bg-brand-50/40' : 'hover:bg-slate-50/70'}`}>
                      <td className="py-2 px-3">
                        <div className="flex items-start gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedRows((p) => ({ ...p, [key]: !p[key] }))}
                            className={`mt-0.5 p-0.5 rounded hover:bg-slate-200 cursor-pointer ${hasMultiVars || draft.evalMode === 'per_variation' ? 'text-slate-600' : 'text-slate-300'}`}
                            title={isAr ? 'عرض التنوعات' : 'Toggle variations'}
                          >
                            {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />}
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-extrabold text-slate-900 break-words">
                                {isAr ? item.nameAr : item.nameEn || item.nameAr}
                              </span>
                              {isDirty && <span className="w-1.5 h-1.5 rounded-full bg-brand-600" title={isAr ? 'تعديل غير محفوظ' : 'Unsaved'} />}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              <CopyableCode code={item.code || key} />
                              {hasMultiVars && (
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 text-[10px] font-bold">
                                  {vars.length} {isAr ? 'تنوع' : 'vars'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap">
                        <div className="font-mono font-extrabold text-slate-900">
                          {formatQuantity(res.usableTotalQty, allowFrac)} <span className="text-[10px] font-semibold text-slate-500">{item.smallUnit}</span>
                        </div>
                        {res.excludedTotalQty > 0 && (
                          <div
                            className="text-[10px] font-bold text-amber-700"
                            title={isAr ? 'كمية في مخازن غير صالحة مستبعدة من الرصيد الكلي' : 'Stock in excluded/quarantine warehouses'}
                          >
                            +{formatQuantity(res.excludedTotalQty, allowFrac)} {isAr ? 'مستبعد' : 'excl.'}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 text-center">
                        <SeverityBadge severity={res.severity} isAr={isAr} />
                      </td>

                      <td className="py-2 px-2 text-center">
                        <select
                          disabled={!canManage}
                          value={draft.evalMode}
                          onChange={(e) => updateItemEvalMode(item, e.target.value)}
                          className="px-1.5 py-1 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-700 cursor-pointer disabled:opacity-60"
                        >
                          <option value="combined">{isAr ? 'مجمع' : 'Combined'}</option>
                          <option value="per_variation">{isAr ? 'لكل تنوع' : 'Per Variant'}</option>
                        </select>
                      </td>

                      <td className="py-2 px-2 text-center">
                        <ThresholdInput
                          tone="sky"
                          disabled={!canManage}
                          ariaLabel={`${key} Watch (${unitLabel})`}
                          value={toDisplayThreshold(draft.thresholds.watch, ratio, useLargeUnit, allowFrac)}
                          onChange={(val) => updateItemThreshold(item, 'watch', val)}
                        />
                      </td>

                      <td className="py-2 px-2 text-center">
                        <ThresholdInput
                          tone="amber"
                          disabled={!canManage}
                          ariaLabel={`${key} Reorder (${unitLabel})`}
                          value={toDisplayThreshold(draft.thresholds.reorder, ratio, useLargeUnit, allowFrac)}
                          onChange={(val) => updateItemThreshold(item, 'reorder', val)}
                        />
                      </td>

                      <td className="py-2 px-2 text-center">
                        <ThresholdInput
                          tone="rose"
                          disabled={!canManage}
                          ariaLabel={`${key} Critical (${unitLabel})`}
                          value={toDisplayThreshold(draft.thresholds.critical, ratio, useLargeUnit, allowFrac)}
                          onChange={(val) => updateItemThreshold(item, 'critical', val)}
                        />
                      </td>

                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => setExpandedWhRows((p) => ({ ...p, [key]: !p[key] }))}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold transition cursor-pointer ${
                            res.warehouseAlerts?.length > 0
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-300'
                              : activeWhCount > 0
                                ? 'bg-brand-50 text-brand-700 border-brand-200'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Warehouse className="w-3 h-3" />
                          <span>{activeWhCount > 0 ? activeWhCount : '+'}</span>
                        </button>
                      </td>
                    </tr>

                    {/* Expanded Variation Rows (Aligned Under Table Column Headers) */}
                    {isExpanded && (
                      <>
                        <tr className="bg-slate-50/80 border-t border-slate-200/70">
                          <td colSpan={4} className="py-1.5 ps-9 pe-3">
                            <span
                              className="text-[11px] font-extrabold text-slate-600 inline-flex items-center gap-1.5"
                              title={isAr ? 'حدود التنوعات الفردية' : 'Per-Variation Thresholds'}
                            >
                              <Layers className="w-3.5 h-3.5 text-brand-600" />
                              {isAr ? 'حدود التنوعات' : 'Variation Thresholds'} ({unitLabel})
                            </span>
                          </td>
                          <td colSpan={4} className="py-1.5 px-3 text-end">
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => copyItemThresholdsToVariations(item)}
                                title={isAr ? 'نسخ قيم الصنف لكل التنوعات' : 'Copy item threshold values to all variations'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[10px] font-bold cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                                {isAr ? 'تعميم على التنوعات' : 'Apply to All'}
                              </button>
                            )}
                          </td>
                        </tr>

                        {vars.map((v) => {
                          const vRes = res.variationResults?.find((x) => x.variantCode === v.resolvedCode);
                          const vRatio = Number(v.packagingRatio || ratio || 1);
                          const vDraft = draft.variations?.[v.resolvedCode] || { watch: null, reorder: null, critical: null };
                          const vPrimaryName =
                            v.supplierName ||
                            v.specs ||
                            (v.name && v.name !== v.resolvedCode ? v.name : '') ||
                            (isAr ? item.nameAr : item.nameEn || item.nameAr);
                          return (
                            <tr key={v.resolvedCode} className="bg-slate-50/50 hover:bg-slate-100/50 transition">
                              <td className="py-1.5 ps-9 pe-3 border-s-2 border-brand-200">
                                <div className="text-xs font-extrabold text-slate-800 break-words">{vPrimaryName}</div>
                                <div className="mt-0.5">
                                  <CopyableCode code={v.resolvedCode} />
                                </div>
                              </td>

                              <td className="py-1.5 px-2 whitespace-nowrap">
                                <span className="font-mono text-[11px] font-bold text-slate-700">
                                  {formatQuantity(vRes?.usableQty || 0, allowFrac)}{' '}
                                  <span className="text-[10px] font-semibold text-slate-500">{item.smallUnit}</span>
                                </span>
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <SeverityBadge severity={vRes?.severity || 'healthy'} isAr={isAr} />
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <span className="text-[10px] font-semibold text-slate-400">
                                  {draft.evalMode === 'per_variation' ? (isAr ? 'مفعّل' : 'Active') : (isAr ? 'مجمّع' : 'Pooled')}
                                </span>
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="sky"
                                  disabled={!canManage}
                                  ariaLabel={`${v.resolvedCode} Watch`}
                                  value={toDisplayThreshold(vDraft.watch, vRatio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateVariationThreshold(item, v, 'watch', val)}
                                />
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="amber"
                                  disabled={!canManage}
                                  ariaLabel={`${v.resolvedCode} Reorder`}
                                  value={toDisplayThreshold(vDraft.reorder, vRatio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateVariationThreshold(item, v, 'reorder', val)}
                                />
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="rose"
                                  disabled={!canManage}
                                  ariaLabel={`${v.resolvedCode} Critical`}
                                  value={toDisplayThreshold(vDraft.critical, vRatio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateVariationThreshold(item, v, 'critical', val)}
                                />
                              </td>

                              <td className="py-1.5 px-3" />
                            </tr>
                          );
                        })}
                      </>
                    )}

                    {/* Expanded Per-Warehouse Overrides Rows (Aligned Under Table Column Headers) */}
                    {isWhExpanded && (
                      <>
                        <tr className="bg-indigo-50/70 border-t border-indigo-200/70">
                          <td colSpan={8} className="py-1.5 ps-9 pe-3">
                            <span
                              className="text-[11px] font-extrabold text-indigo-900 inline-flex items-center gap-1.5"
                              title={isAr
                                ? 'حدود مخازن محددة (تنبيه تحويل داخلي منفصل عن الشراء)'
                                : 'Warehouse-specific thresholds trigger internal transfer replenishment separately from purchasing'}
                            >
                              <Warehouse className="w-3.5 h-3.5 text-indigo-600" />
                              {isAr ? 'حدود المستودعات' : 'Warehouse Thresholds'}
                            </span>
                          </td>
                        </tr>
                        {usableWarehouses.map((w) => {
                          const whId = w.id || w.code;
                          const whDraft = draft.warehouseThresholds?.[whId] || { watch: null, reorder: null, critical: null };
                          const whAlert = res.warehouseAlerts?.find((a) => a.warehouseId === whId || a.warehouseCode === w.code);
                          const whQty = res.itemByWarehouse?.[whId] ?? res.itemByWarehouse?.[w.code] ?? 0;

                          return (
                            <tr key={whId} className="bg-indigo-50/30 hover:bg-indigo-50/60 transition">
                              <td className="py-1.5 ps-9 pe-3 border-s-2 border-indigo-300">
                                <div className="text-xs font-extrabold text-slate-800 break-words">
                                  {isAr ? w.nameAr : w.nameEn || w.nameAr}
                                </div>
                                <div className="mt-0.5">
                                  <CopyableCode code={w.code} className="text-indigo-400 hover:text-indigo-700" />
                                </div>
                              </td>

                              <td className="py-1.5 px-2 whitespace-nowrap">
                                <span className="font-mono text-[11px] font-bold text-slate-700">
                                  {formatQuantity(whQty, allowFrac)}{' '}
                                  <span className="text-[10px] font-semibold text-slate-500">{item.smallUnit}</span>
                                </span>
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                {whAlert ? (
                                  <SeverityBadge severity={whAlert.severity} isAr={isAr} />
                                ) : (
                                  <span className="text-[10px] font-semibold text-slate-400">—</span>
                                )}
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <span className="text-[10px] font-bold text-indigo-600">{isAr ? 'مخزن' : 'WH'}</span>
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="sky"
                                  disabled={!canManage}
                                  ariaLabel={`${key} ${w.code} Watch`}
                                  value={toDisplayThreshold(whDraft.watch, ratio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateWarehouseThreshold(item, whId, 'watch', val)}
                                />
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="amber"
                                  disabled={!canManage}
                                  ariaLabel={`${key} ${w.code} Reorder`}
                                  value={toDisplayThreshold(whDraft.reorder, ratio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateWarehouseThreshold(item, whId, 'reorder', val)}
                                />
                              </td>

                              <td className="py-1.5 px-2 text-center">
                                <ThresholdInput
                                  tone="rose"
                                  disabled={!canManage}
                                  ariaLabel={`${key} ${w.code} Critical`}
                                  value={toDisplayThreshold(whDraft.critical, ratio, useLargeUnit, allowFrac)}
                                  onChange={(val) => updateWarehouseThreshold(item, whId, 'critical', val)}
                                />
                              </td>

                              <td className="py-1.5 px-3 text-center">
                                {whAlert && (
                                  <a
                                    href={`#transfers?module=materials&prefillDestWh=${encodeURIComponent(whId)}&prefillItem=${encodeURIComponent(key)}&prefillQty=${encodeURIComponent(String(whAlert.suggestedTransferQty || 0))}`}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold hover:bg-indigo-700 whitespace-nowrap"
                                  >
                                    <ArrowLeftRight className="w-3 h-3" />
                                    {isAr ? `تحويل (${whAlert.suggestedTransferQty})` : `Transfer (${whAlert.suggestedTransferQty})`}
                                  </a>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </>
                    )}
                  </React.Fragment>
                );
              })}

              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد أصناف مطابقة للفلاتر الحالية' : 'No items match the current filters'}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
