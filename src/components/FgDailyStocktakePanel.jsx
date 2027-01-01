import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import {
  Calendar,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Printer,
  Save,
  RotateCcw,
  Search,
  Check,
  CopyCheck,
  X,
  Clock,
  Info,
  ArrowUpRight,
  ArrowDownLeft,
  Factory,
  Truck,
  Flame,
  ArrowLeftRight,
  Lock,
  Unlock,
  FileWarning,
  Smartphone,
  Monitor,
  Minus,
  Plus,
} from 'lucide-react';
import {
  buildDailyStocktakeTemplateLines,
  splitSmallQtyToCartonsAndLoose,
  roundQty,
} from '../utils/fgStockEngine';
import { resolveDisplayPackingOptionLabel } from '../utils/packingOptionUtils';
import { getCairoTodayDateKey } from '../utils/cairoTime';
import { useNotification } from '../context/NotificationContext';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import FilterToggleButton from './FilterToggleButton';
import MobileDeepLinkQrButton from './MobileDeepLinkQrButton';
import PeacockLoader from './PeacockLoader';
import MultiplierCountInput from './shared/MultiplierCountInput';
import CountBreakdownAuditBadge from './shared/CountBreakdownAuditBadge';
import { formatBreakdownWithNotes } from '../utils/multiplierCountHelpers';
import HairlineEmptyState from './HairlineEmptyState';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isEgyptWorkingDay(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return true;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow !== 5 && dow !== 6;
}

function getLatestWorkingDay(baseDateStr) {
  const start = baseDateStr && /^\d{4}-\d{2}-\d{2}$/.test(baseDateStr) ? baseDateStr : getCairoTodayDateKey();
  const [y, m, d] = start.split('-').map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  for (let i = 0; i < 7; i += 1) {
    const iso = cur.toISOString().slice(0, 10);
    if (isEgyptWorkingDay(iso)) return iso;
    cur.setUTCDate(cur.getUTCDate() - 1);
  }
  return start;
}

function getRecentWorkingDays(anchorDateStr, count = 10) {
  const [y, m, d] = (anchorDateStr || getCairoTodayDateKey()).split('-').map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  const out = [];
  let guard = 0;
  while (out.length < count && guard < 40) {
    const iso = cur.toISOString().slice(0, 10);
    if (isEgyptWorkingDay(iso)) out.push(iso);
    cur.setUTCDate(cur.getUTCDate() - 1);
    guard += 1;
  }
  return out;
}

function formatDateTimeStamp(isoVal, isAr) {
  if (!isoVal) return '';
  try {
    const dt = new Date(isoVal);
    if (Number.isNaN(dt.getTime())) return String(isoVal);
    return dt.toLocaleString(isAr ? 'ar-EG' : 'en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return String(isoVal);
  }
}

/**
 * Formats closure ignoring small units completely whenever the carton count is an exact integer.
 */
function formatClosureSmart(smallQty, ratio, largeUnitName, smallUnit, isAr) {
  const r = Math.max(1, Number(ratio) || 1);
  const small = roundQty(smallQty);
  const { cartons, looseUnits } = splitSmallQtyToCartonsAndLoose(small, r);
  const cleanUnit = largeUnitName || (isAr ? 'كرتونة' : 'Ctn');
  if (r <= 1 || Math.abs(looseUnits) < 0.001) {
    return {
      text: `${cartons.toLocaleString()} ${cleanUnit}`,
      hasRemainder: false,
      cartons,
      looseUnits: 0,
      small,
    };
  }
  return {
    text: `${cartons.toLocaleString()} ${cleanUnit} + ${looseUnits.toLocaleString()} ${smallUnit}`,
    hasRemainder: true,
    cartons,
    looseUnits,
    small,
  };
}

function isBlankVal(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

const MOVEMENT_BADGE_CONFIG = {
  FG_INWARD: {
    labelAr: 'إنتاج واستلام تام',
    labelEn: 'Production Inward',
    sign: '+',
    pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: Factory,
  },
  SALES_DISPATCH: {
    labelAr: 'صرف مبيعات',
    labelEn: 'Sales Dispatch',
    sign: '-',
    pillClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    icon: Truck,
  },
  TRIP_EXTRAS_OUT: {
    labelAr: 'صرف زيادات رحلة',
    labelEn: 'Trip Extras Out',
    sign: '-',
    pillClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    icon: ArrowUpRight,
  },
  SALES_RETURN: {
    labelAr: 'مرتجع مبيعات',
    labelEn: 'Sales Return',
    sign: '+',
    pillClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    icon: ArrowDownLeft,
  },
  TRIP_CLIENT_RETURN: {
    labelAr: 'مرتجع عميل من رحلة',
    labelEn: 'Client Trip Return',
    sign: '+',
    pillClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    icon: ArrowDownLeft,
  },
  TRIP_EXTRAS_RETURN: {
    labelAr: 'مرتجع زيادات رحلة',
    labelEn: 'Trip Extras Return',
    sign: '+',
    pillClass: 'bg-sky-50 text-sky-800 border-sky-200',
    icon: ArrowDownLeft,
  },
  FAULTY_PULL: {
    labelAr: 'مرتجع تالف لصالة الإنتاج',
    labelEn: 'Faulty FG to Floor',
    sign: '-',
    pillClass: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: Flame,
  },
};

export default function FgDailyStocktakePanel({
  finishedProducts = [],
  categories = [],
  stagedPallets = [],
  stockTransfers = [],
  faultyReturns = [],
  salesOrders = [],
  truckDispatches = [],
  fgStocktakes = [],
  companyProfile = {},
  currentUser = {},
  canPerformStocktake = true,
  canApproveStocktake = false,
  canExport = true,
  isAr = true,
}) {
  const { toast, showAlert } = useNotification();
  const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
  const todayCairo = getCairoTodayDateKey();
  const [selectedDate, setSelectedDate] = useState(() => {
    const params = getScopedHashParams(['fg_balances']);
    const urlDate = params.get('stocktakeDate') || (typeof window !== 'undefined' ? window.__appFocusFgBalances?.stocktakeDate : '');
    if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) return urlDate;
    return getLatestWorkingDay(todayCairo);
  });
  const [isMobileMode, setIsMobileMode] = useState(() => {
    const params = getScopedHashParams(['fg_balances']);
    const urlMob = params.get('mobileStocktake') || (typeof window !== 'undefined' ? window.__appFocusFgBalances?.mobileStocktake : '');
    if (urlMob === '1' || urlMob === 'true') return true;
    return typeof window !== 'undefined' && window.innerWidth < 768;
  });

  // Uncounted lines stay strictly '' — virtual placeholders display Expected
  const initialDeep = useMemo(() => getScopedHashParams(['fg_balances']), []);
  const [draftInputs, setDraftInputs] = useState({});
  const dirtyLineKeysRef = useRef(new Set());
  const lastLoadedDateRef = useRef(selectedDate);
  const [sessionNotes, setSessionNotes] = useState('');
  const [isFiltersOpen, setIsFiltersOpen] = useState(() => initialDeep.get('filters') === '1');
  const [searchTerm, setSearchTerm] = useState('');
  const [lineFilter, setLineFilter] = useState(() => initialDeep.get('line') || 'all');
  const [statusFilter, setStatusFilter] = useState(() => {
    const raw = initialDeep.get('status') || '';
    return ['all', 'discrepant', 'uncounted'].includes(raw) ? raw : 'all';
  }); // 'all' | 'discrepant' | 'uncounted'

  useEffect(() => {
    const applyFocus = (detail) => {
      if (!detail) return;
      if (detail.stocktakeDate && /^\d{4}-\d{2}-\d{2}$/.test(detail.stocktakeDate)) {
        setSelectedDate(detail.stocktakeDate);
      }
      if (detail.mobileStocktake === '1' || detail.mobileStocktake === 'true') {
        setIsMobileMode(true);
      }
    };
    const onFocusEvent = (e) => applyFocus(e?.detail);
    const onHash = () => {
      if (!window.location.hash.startsWith('#fg_balances')) return;
      const params = getScopedHashParams(['fg_balances']);
      const urlDate = params.get('stocktakeDate');
      if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) setSelectedDate(urlDate);
      const urlMob = params.get('mobileStocktake');
      if (urlMob !== null) setIsMobileMode(urlMob === '1' || urlMob === 'true');
      setLineFilter(params.get('line') || 'all');
      const rawStatus = params.get('status') || '';
      setStatusFilter(['all', 'discrepant', 'uncounted'].includes(rawStatus) ? rawStatus : 'all');
      setIsFiltersOpen(params.get('filters') === '1');
      const urlModal = params.get('modal') || '';
      setApproveConfirmOpen(urlModal === 'approve');
      setReopenConfirmOpen(urlModal === 'reopen');
      setFallbackPrintOpen(urlModal === 'print');
    };
    window.addEventListener('app_focus_fg_balances', onFocusEvent);
    window.addEventListener('hashchange', onHash);
    if (typeof window !== 'undefined' && window.__appFocusFgBalances) {
      applyFocus(window.__appFocusFgBalances);
      window.__appFocusFgBalances = null;
    }
    return () => {
      window.removeEventListener('app_focus_fg_balances', onFocusEvent);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const [isSaving, setIsSaving] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(() => initialDeep.get('modal') === 'approve');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [reopenConfirmOpen, setReopenConfirmOpen] = useState(() => initialDeep.get('modal') === 'reopen');
  const [reopenReason, setReopenReason] = useState('');
  const [isReopening, setIsReopening] = useState(false);
  const [isTogglingLock, setIsTogglingLock] = useState(false);
  const [fallbackPrintOpen, setFallbackPrintOpen] = useState(() => initialDeep.get('modal') === 'print');

  useEffect(() => {
    syncTabHashParams(['fg_balances'], 'production', (params) => {
      params.set('subTab', 'stocktake');
      params.set('stocktakeDate', selectedDate);
      if (isMobileMode) {
        params.set('mobileStocktake', '1');
      } else {
        params.delete('mobileStocktake');
      }
      if (lineFilter && lineFilter !== 'all') params.set('line', lineFilter);
      else params.delete('line');
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      else params.delete('status');
      if (isFiltersOpen) params.set('filters', '1');
      else params.delete('filters');
      if (approveConfirmOpen) params.set('modal', 'approve');
      else if (reopenConfirmOpen) params.set('modal', 'reopen');
      else if (fallbackPrintOpen) params.set('modal', 'print');
      else if (['approve', 'reopen', 'print'].includes(params.get('modal') || '')) params.delete('modal');
    });
  }, [selectedDate, isMobileMode, lineFilter, statusFilter, isFiltersOpen, approveConfirmOpen, reopenConfirmOpen, fallbackPrintOpen]);

  const stocktakeQrUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams({
      module: 'production',
      subTab: 'stocktake',
      stocktakeDate: selectedDate,
      mobileStocktake: '1',
    });
    return `${window.location.origin}${window.location.pathname}#fg_balances?${params.toString()}`;
  }, [selectedDate]);

  const [activePopover, setActivePopover] = useState(null);
  const popoverRef = useRef(null);

  useEffect(() => {
    if (!activePopover) return undefined;
    const onDocDown = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        setActivePopover(null);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setActivePopover(null);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePopover]);

  const stocktakeId = `FG-ST-${selectedDate.replace(/-/g, '')}`;
  const savedDoc = useMemo(
    () => (fgStocktakes || []).find((s) => s.id === stocktakeId || s.stocktakeDate === selectedDate) || null,
    [fgStocktakes, stocktakeId, selectedDate]
  );

  // Previous-date lock detection: locked if ANY later working date has a saved stocktake
  const laterSavedDoc = useMemo(() => {
    const later = (fgStocktakes || [])
      .filter((s) => s && String(s.stocktakeDate || '') > selectedDate)
      .sort((a, b) => String(a.stocktakeDate).localeCompare(String(b.stocktakeDate)));
    return later[0] || null;
  }, [fgStocktakes, selectedDate]);

  const isLockedByLaterDate = Boolean(laterSavedDoc) && !savedDoc?.adminUnlockedForEdit;
  const isApproved = savedDoc?.status === 'approved';
  const canEditCounts = !isApproved && canPerformStocktake && (!isLockedByLaterDate || isGeneralAdmin);

  const productsByCode = useMemo(() => {
    const m = {};
    (finishedProducts || []).forEach((p) => {
      const code = String(p.code || p.id || '').trim();
      if (code) m[code] = p;
    });
    return m;
  }, [finishedProducts]);

  const stocktakesByDate = useMemo(() => {
    const m = {};
    (fgStocktakes || []).forEach((s) => {
      if (s?.stocktakeDate) m[s.stocktakeDate] = s;
    });
    return m;
  }, [fgStocktakes]);

  const recentWorkingDays = useMemo(() => getRecentWorkingDays(todayCairo, 10), [todayCairo]);
  const isSelectedWorkingDay = isEgyptWorkingDay(selectedDate);

  const templateLines = useMemo(() => {
    return buildDailyStocktakeTemplateLines({
      finishedProducts,
      stagedPallets,
      stockTransfers,
      faultyReturns,
      salesOrders,
      truckDispatches,
      fgStocktakes,
      stocktakeDate: selectedDate,
    });
  }, [
    finishedProducts,
    stagedPallets,
    stockTransfers,
    faultyReturns,
    salesOrders,
    truckDispatches,
    fgStocktakes,
    selectedDate,
  ]);

  const templateByKey = useMemo(() => {
    const m = {};
    templateLines.forEach((l) => {
      m[l.lineKey] = l;
    });
    return m;
  }, [templateLines]);

  useEffect(() => {
    const dateChanged = lastLoadedDateRef.current !== selectedDate;
    if (dateChanged) {
      dirtyLineKeysRef.current.clear();
      lastLoadedDateRef.current = selectedDate;
    }

    const nextFromServer = {};
    const savedByKey = {};
    (savedDoc?.lines || []).forEach((l) => {
      const k = l.lineKey || `${l.skuCode}::${l.optionSuffix || 'A'}`;
      savedByKey[k] = l;
    });

    const sourceList = isApproved && savedDoc?.lines?.length > 0 ? savedDoc.lines : templateLines;
    sourceList.forEach((line) => {
      const k = line.lineKey || `${line.skuCode}::${line.optionSuffix || 'A'}`;
      const existingLine = savedByKey[k];
      if (existingLine && existingLine.isCounted !== false && !isBlankVal(existingLine.actualSmallQty)) {
        nextFromServer[k] = {
          cartons: existingLine.actualCartons ?? 0,
          looseUnits: existingLine.actualLooseUnits ?? 0,
          notes: existingLine.notes || '',
          countBreakdown: existingLine.countBreakdown || null,
        };
      } else {
        nextFromServer[k] = {
          cartons: '',
          looseUnits: '',
          notes: existingLine?.notes || '',
          countBreakdown: existingLine?.countBreakdown || null,
        };
      }
    });

    if (dateChanged || isApproved) {
      setDraftInputs(nextFromServer);
      setSessionNotes(savedDoc?.notes || '');
      setApproveConfirmOpen(false);
      setApprovalNotes('');
      setReopenConfirmOpen(false);
      setReopenReason('');
      setActivePopover(null);
    } else {
      // Merge-safe update: keep unsaved dirty line edits intact while accepting remote Firestore saves
      setDraftInputs((prev) => {
        const merged = { ...nextFromServer };
        dirtyLineKeysRef.current.forEach((dirtyKey) => {
          if (prev[dirtyKey]) merged[dirtyKey] = prev[dirtyKey];
        });
        return merged;
      });
    }
  }, [selectedDate, savedDoc?.id, savedDoc?.updatedAt, isApproved]);

  const computedRows = useMemo(() => {
    const baseList = isApproved && savedDoc?.lines?.length > 0 ? savedDoc.lines : templateLines;
    return baseList.map((base) => {
      const k = base.lineKey || `${base.skuCode}::${base.optionSuffix || 'A'}`;
      const ratio = Math.max(1, Number(base.packagingRatio) || 1);
      const prodObj = productsByCode[base.skuCode] || null;
      const liveBase = templateByKey[k] || base;
      const expSplit = splitSmallQtyToCartonsAndLoose(base.expectedSmallQty, ratio);

      const optionArtworkName = base.hasMultiOptions
        ? resolveDisplayPackingOptionLabel({
            product: prodObj,
            suffix: base.optionSuffix,
            code: base.optionCode,
            rawNameAr: base.optionNameAr,
            rawNameEn: base.optionNameEn,
            isAr,
            fallbackMultiCount: 2,
          })
        : '';

      if (isApproved) {
        return {
          ...base,
          lineKey: k,
          expectedCartons: base.expectedCartons ?? expSplit.cartons,
          expectedLooseUnits: base.expectedLooseUnits ?? expSplit.looseUnits,
          isCounted: base.isCounted !== false && !isBlankVal(base.actualSmallQty),
          optionArtworkName,
          dayBreakdown: base.dayBreakdown || liveBase.dayBreakdown || null,
        };
      }

      const draft = draftInputs[k] || { cartons: '', looseUnits: '', notes: '' };
      const hasCartons = !isBlankVal(draft.cartons);
      const hasLoose = !isBlankVal(draft.looseUnits);
      const isCounted = hasCartons || hasLoose;

      const cartonsNum = hasCartons ? Math.max(0, Number(draft.cartons) || 0) : null;
      const looseNum = hasLoose ? Math.max(0, Number(draft.looseUnits) || 0) : isCounted ? 0 : null;
      const actualSmallQty = isCounted
        ? roundQty((cartonsNum || 0) * ratio + (looseNum || 0))
        : null;
      const actualLargeQty = isCounted ? roundQty((actualSmallQty || 0) / ratio) : null;

      const expectedSmallQty = roundQty(base.expectedSmallQty || 0);
      const expectedLargeQty = roundQty(base.expectedLargeQty ?? expectedSmallQty / ratio);
      const varianceSmall = isCounted ? roundQty((actualSmallQty || 0) - expectedSmallQty) : null;
      const varianceLarge = isCounted ? roundQty((varianceSmall || 0) / ratio) : null;
      const isDiscrepant = isCounted && Math.abs(varianceSmall || 0) > 0.001;
      const avgCostPerSmall = Number(base.avgCostPerSmall || 0);
      const varianceValue = isCounted ? Math.round((varianceSmall || 0) * avgCostPerSmall * 100) / 100 : 0;

      return {
        ...base,
        lineKey: k,
        expectedSmallQty,
        expectedLargeQty,
        expectedCartons: expSplit.cartons,
        expectedLooseUnits: expSplit.looseUnits,
        isCounted,
        actualCartons: cartonsNum !== null ? roundQty(cartonsNum) : null,
        actualLooseUnits: looseNum !== null ? roundQty(looseNum) : null,
        actualSmallQty,
        actualLargeQty,
        varianceSmall,
        varianceLarge,
        isDiscrepant,
        varianceValue,
        notes: draft.notes || '',
        countBreakdown: draft.countBreakdown || null,
        optionArtworkName,
        dayBreakdown: liveBase.dayBreakdown || null,
      };
    });
  }, [isApproved, savedDoc, templateLines, templateByKey, productsByCode, draftInputs, isAr]);

  const stats = useMemo(() => {
    let countedCount = 0;
    let uncountedCount = 0;
    let discrepancyCount = 0;
    let surplusValue = 0;
    let shortageValue = 0;
    computedRows.forEach((r) => {
      if (!r.isCounted) {
        uncountedCount += 1;
        return;
      }
      countedCount += 1;
      if (r.isDiscrepant) {
        discrepancyCount += 1;
        if ((r.varianceSmall || 0) > 0) {
          surplusValue += Math.max(0, Number(r.varianceValue) || 0);
        } else {
          shortageValue += Math.abs(Math.min(0, Number(r.varianceValue) || 0));
        }
      }
    });
    return {
      totalLines: computedRows.length,
      countedCount,
      uncountedCount,
      discrepancyCount,
      surplusValue: Math.round(surplusValue * 100) / 100,
      shortageValue: Math.round(shortageValue * 100) / 100,
    };
  }, [computedRows]);

  const categoryMap = useMemo(() => {
    const m = {};
    (categories || []).forEach((c) => {
      m[c.key || c.id] = c;
    });
    return m;
  }, [categories]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return computedRows.filter((r) => {
      if (lineFilter !== 'all' && r.productionLine !== lineFilter) return false;
      if (statusFilter === 'discrepant' && !r.isDiscrepant) return false;
      if (statusFilter === 'uncounted' && r.isCounted) return false;
      if (q) {
        const hay = `${r.skuCode} ${r.skuNameAr} ${r.skuNameEn} ${r.optionArtworkName} ${r.optionCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [computedRows, lineFilter, statusFilter, searchTerm]);

  const updateLineDraft = (lineKey, field, val) => {
    if (!canEditCounts) return;
    dirtyLineKeysRef.current.add(lineKey);
    setDraftInputs((prev) => ({
      ...prev,
      [lineKey]: {
        ...(prev[lineKey] || { cartons: '', looseUnits: '', notes: '', countBreakdown: null }),
        [field]: field === 'notes' ? val : val === '' ? '' : Math.max(0, Number(val) || 0),
        ...(field === 'cartons' ? { countBreakdown: null } : {}),
      },
    }));
  };

  const applyLineMultiplierCount = (lineKey, { total, breakdown }) => {
    if (!canEditCounts) return;
    dirtyLineKeysRef.current.add(lineKey);
    setDraftInputs((prev) => ({
      ...prev,
      [lineKey]: {
        ...(prev[lineKey] || { cartons: '', looseUnits: '', notes: '', countBreakdown: null }),
        cartons: breakdown ? total : '',
        countBreakdown: breakdown || null,
      },
    }));
  };

  const stepLineDraft = (row, field, delta) => {
    if (!canEditCounts) return;
    dirtyLineKeysRef.current.add(row.lineKey);
    setDraftInputs((prev) => {
      const cur = prev[row.lineKey] || { cartons: '', looseUnits: '', notes: '' };
      const currentRaw = cur[field];
      const baseVal = isBlankVal(currentRaw)
        ? 0
        : Math.max(0, Number(currentRaw) || 0);
      const nextVal = Math.max(0, baseVal + delta);
      return {
        ...prev,
        [row.lineKey]: {
          ...cur,
          [field]: nextVal,
        },
      };
    });
  };

  const handleAutofillRow = (row) => {
    if (!canEditCounts) return;
    dirtyLineKeysRef.current.add(row.lineKey);
    setDraftInputs((prev) => ({
      ...prev,
      [row.lineKey]: {
        ...(prev[row.lineKey] || { notes: '' }),
        cartons: row.expectedCartons ?? 0,
        looseUnits: row.expectedLooseUnits ?? 0,
      },
    }));
  };

  const handleFillRemainingExpected = () => {
    if (!canEditCounts) return;
    setDraftInputs((prev) => {
      const next = { ...prev };
      computedRows.forEach((r) => {
        const cur = next[r.lineKey] || { cartons: '', looseUnits: '', notes: '' };
        if (isBlankVal(cur.cartons) && isBlankVal(cur.looseUnits)) {
          dirtyLineKeysRef.current.add(r.lineKey);
          next[r.lineKey] = {
            ...cur,
            cartons: r.expectedCartons ?? 0,
            looseUnits: r.expectedLooseUnits ?? 0,
          };
        }
      });
      return next;
    });
  };

  const handleClearAllActuals = () => {
    if (!canEditCounts) return;
    dirtyLineKeysRef.current.clear();
    const next = {};
    computedRows.forEach((r) => {
      next[r.lineKey] = {
        cartons: '',
        looseUnits: '',
        notes: draftInputs[r.lineKey]?.notes || '',
        countBreakdown: null,
      };
    });
    setDraftInputs(next);
  };

  const handleSaveStocktake = async () => {
    if (!canEditCounts || computedRows.length === 0) return;
    setIsSaving(true);
    try {
      const fn = httpsCallable(functions, 'inventorySaveFgDailyStocktake');
      const res = await fn({
        stocktakeDate: selectedDate,
        notes: sessionNotes,
        lines: computedRows.map(({ dayBreakdown, optionArtworkName, ...cleanLine }) => cleanLine),
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      dirtyLineKeysRef.current.clear();
      const st = res?.data?.stocktake;
      toast.success(
        st?.discrepancyCount > 0
          ? isAr
            ? `تم حفظ الجرد كمسودة (${st.id}) لوجود ${st.discrepancyCount} فرق بانتظار اعتماد الإدارة العامة.`
            : `Saved as Draft (${st.id}) with ${st.discrepancyCount} flagged discrepancies pending General Admin approval.`
          : st?.uncountedCount > 0
          ? isAr
            ? `تم حفظ مسودة الجرد (${st.id}) — متبقي ${st.uncountedCount} صنف بدون عد.`
            : `Saved draft ${st.id} — ${st.uncountedCount} item(s) pending count.`
          : isAr
          ? `تم حفظ الجرد (${st?.id}) — جميع الأرصدة متطابقة تماماً ✓`
          : `Saved ${st?.id} — all items matched expected closure ✓`
      );
    } catch (err) {
      console.error('Save FG stocktake failed:', err);
      showAlert(isAr ? 'خطأ في الحفظ' : 'Save Error', err.message || 'Failed to save stocktake.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleApproveStocktake = async () => {
    if (!isGeneralAdmin && !canApproveStocktake) return;
    if (stats.uncountedCount > 0) {
      showAlert(
        isAr ? 'الجرد غير مكتمل' : 'Incomplete Count',
        isAr
          ? `يوجد (${stats.uncountedCount}) صنف لم يتم إدخال جرده الفعلي بعد.`
          : `${stats.uncountedCount} row(s) are still uncounted.`
      );
      return;
    }
    setIsApproving(true);
    try {
      const cleanLines = computedRows.map(({ dayBreakdown, optionArtworkName, ...cleanLine }) => cleanLine);
      if (!savedDoc) {
        const saveFn = httpsCallable(functions, 'inventorySaveFgDailyStocktake');
        await saveFn({
          stocktakeDate: selectedDate,
          notes: sessionNotes,
          lines: cleanLines,
          currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
        });
      }
      const approveFn = httpsCallable(functions, 'inventoryApproveFgDailyStocktake');
      await approveFn({
        stocktakeId,
        approvalNotes,
        lines: cleanLines,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      setApproveConfirmOpen(false);
      toast.success(
        isAr
          ? `تم اعتماد الإدارة العامة للجرد (${stocktakeId}) وتسوية الفروقات بنجاح ✓`
          : `Stocktake ${stocktakeId} approved by General Admin ✓`
      );
    } catch (err) {
      console.error('Approve FG stocktake failed:', err);
      showAlert(isAr ? 'فشل الاعتماد' : 'Approval Failed', err.message || 'Failed to approve stocktake.');
    } finally {
      setIsApproving(false);
    }
  };

  const handleReopenStocktake = async () => {
    if (!reopenReason.trim()) {
      showAlert(
        isAr ? 'السبب مطلوب' : 'Reason Required',
        isAr ? 'يرجى إدخال سبب إعادة فتح الجرد المعتمد.' : 'Please enter a reason.'
      );
      return;
    }
    setIsReopening(true);
    try {
      const fn = httpsCallable(functions, 'inventoryReopenFgDailyStocktake');
      await fn({
        stocktakeId,
        reason: reopenReason.trim(),
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      setReopenConfirmOpen(false);
      toast.success(isAr ? `تمت إعادة فتح الجرد ${stocktakeId}.` : `Reopened ${stocktakeId}.`);
    } catch (err) {
      showAlert(isAr ? 'فشل إعادة الفتح' : 'Reopen Failed', err.message || 'Failed to reopen.');
    } finally {
      setIsReopening(false);
    }
  };

  const handleToggleDateLock = async (unlockVal) => {
    if (!isGeneralAdmin) return;
    setIsTogglingLock(true);
    try {
      const fn = httpsCallable(functions, 'inventoryToggleFgStocktakeUnlock');
      await fn({
        stocktakeDate: selectedDate,
        unlock: unlockVal,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      toast.success(
        unlockVal
          ? isAr ? `تم فتح تاريخ ${selectedDate} للتعديل بواسطة الموظفين.` : `Unlocked ${selectedDate} for staff edits.`
          : isAr ? `تم إعادة قفل تاريخ ${selectedDate}.` : `Re-locked ${selectedDate}.`
      );
    } catch (err) {
      showAlert(isAr ? 'تعذر تحديث القفل' : 'Lock Error', err.message || 'Failed to update date lock.');
    } finally {
      setIsTogglingLock(false);
    }
  };

  // Distinctive Draft vs Saved/Approved Simple PDF Export
  const buildSimplePdfDocumentHtml = () => {
    const dir = isAr ? 'rtl' : 'ltr';
    const companyName = isAr
      ? companyProfile.tradeNameAr || companyProfile.legalName || 'مصنع الطاووس'
      : companyProfile.tradeNameEn || companyProfile.legalName || 'Al-Tawoos ERP';

    const hasPendingIssues =
      !savedDoc ||
      savedDoc.status === 'draft' ||
      savedDoc.status === 'discrepancy_pending' ||
      stats.uncountedCount > 0 ||
      (stats.discrepancyCount > 0 && !isApproved);

    const statusLabel = isApproved
      ? isAr ? 'معتمد من الإدارة العامة ✓' : 'General Admin Approved ✓'
      : hasPendingIssues
      ? isAr
        ? `مسودة جرد (${stats.discrepancyCount > 0 ? `${stats.discrepancyCount} فرق` : `${stats.uncountedCount} بدون عد`})`
        : `DRAFT STOCKTAKE (${stats.discrepancyCount > 0 ? `${stats.discrepancyCount} Discrepancies` : `${stats.uncountedCount} Pending`})`
      : isAr ? 'محضر جرد محفوظ ومتطابق ✓' : 'Saved & Matched Stocktake ✓';

    const savedAtStr = savedDoc?.savedAt || savedDoc?.updatedAt
      ? formatDateTimeStamp(savedDoc.savedAt || savedDoc.updatedAt, isAr)
      : isAr ? 'غير محفوظ بعد' : 'Not Saved';
    const approvedAtStr = savedDoc?.approvedAt ? formatDateTimeStamp(savedDoc.approvedAt, isAr) : '';

    const rowsHtml = computedRows
      .map((row, idx) => {
        const prodTitle = isAr ? row.skuNameAr : row.skuNameEn || row.skuNameAr;
        const optTitle = row.hasMultiOptions ? row.optionArtworkName : '';
        const expDisplay = formatClosureSmart(
          row.expectedSmallQty,
          row.packagingRatio,
          row.largeUnitName,
          row.smallUnit,
          isAr
        );
        const actDisplay = row.isCounted
          ? formatClosureSmart(
              row.actualSmallQty,
              row.packagingRatio,
              row.largeUnitName,
              row.smallUnit,
              isAr
            )
          : null;

        let diffMark = '';
        if (row.isCounted) {
          if (row.isDiscrepant) {
            const diffSmart = formatClosureSmart(
              Math.abs(row.varianceSmall || 0),
              row.packagingRatio,
              row.largeUnitName,
              row.smallUnit,
              isAr
            );
            const sign = (row.varianceSmall || 0) > 0 ? '+' : '-';
            diffMark = `<span class="diff-badge ${(row.varianceSmall || 0) > 0 ? 'surplus' : 'shortage'}">${sign}${escapeHtml(diffSmart.text)}</span>`;
          } else {
            diffMark = `<span class="diff-ok">✓</span>`;
          }
        }

        const breakdownLine = formatBreakdownWithNotes(row.countBreakdown, { isAr });
        return `
          <tr class="${row.isDiscrepant ? 'row-discrepant' : ''}">
            <td class="num">${idx + 1}</td>
            <td>
              <span class="item-title">${escapeHtml(prodTitle)}</span>
              ${optTitle ? `<div class="item-opt">${escapeHtml(optTitle)}</div>` : ''}
            </td>
            <td class="closure">
              <div class="qty-main">${escapeHtml(expDisplay.text)}</div>
            </td>
            <td class="closure">
              ${
                actDisplay
                  ? `<div class="qty-main">${escapeHtml(actDisplay.text)} ${diffMark}</div>${breakdownLine ? `<div style="font-size:9px;color:#0369a1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-top:2px;">${escapeHtml(breakdownLine)}</div>` : ''}`
                  : `<div class="qty-empty">—</div>`
              }
            </td>
          </tr>
        `;
      })
      .join('');

    return `<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>FG-Stocktake-${escapeHtml(selectedDate)}${hasPendingIssues ? '-DRAFT' : ''}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { position: relative; font-family: 'Cairo', system-ui, -apple-system, 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 16px; background: #fff; font-size: 11px; }
  .watermark {
    position: fixed;
    top: 42%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-size: 72px;
    font-weight: 900;
    color: rgba(217, 119, 6, 0.12);
    border: 6px dashed rgba(217, 119, 6, 0.16);
    padding: 14px 36px;
    border-radius: 18px;
    pointer-events: none;
    z-index: 100;
    letter-spacing: 3px;
    white-space: nowrap;
  }
  .toolbar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px; position: relative; z-index: 200; }
  .btn-print { background: #047857; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-weight: 700; cursor: pointer; font-size: 12px; }
  .draft-banner {
    background: #fef3c7;
    border: 2px dashed #d97706;
    color: #92400e;
    padding: 8px 12px;
    border-radius: 8px;
    font-weight: 800;
    text-align: center;
    margin-bottom: 10px;
    font-size: 11.5px;
  }
  .official-banner {
    background: #ecfdf5;
    border: 2px solid #059669;
    color: #065f46;
    padding: 7px 12px;
    border-radius: 8px;
    font-weight: 800;
    text-align: center;
    margin-bottom: 10px;
    font-size: 11.5px;
  }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
  .company { font-size: 16px; font-weight: 800; }
  .doc-title { font-size: 13px; font-weight: 700; color: #065f46; margin-top: 2px; }
  .meta { text-align: end; font-size: 10px; line-height: 1.55; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; position: relative; z-index: 10; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: middle; }
  th { background: #f1f5f9; font-weight: 800; text-align: start; font-size: 11px; }
  th.num, td.num { width: 32px; text-align: center; }
  th.closure, td.closure { width: 27%; text-align: center; }
  .item-title { font-weight: 800; font-size: 11.5px; }
  .item-opt { font-size: 10.5px; color: #334155; margin-top: 2px; font-weight: 600; }
  .qty-main { font-weight: 800; font-size: 11.5px; }
  .qty-empty { color: #94a3b8; font-weight: 700; }
  .row-discrepant { background: #fffbeb; }
  .diff-badge { display: inline-block; padding: 1px 5px; border-radius: 4px; font-weight: 800; margin-inline-start: 4px; font-size: 9.5px; }
  .diff-badge.shortage { background: #ffe4e6; color: #be123c; }
  .diff-badge.surplus { background: #e0f2fe; color: #0369a1; }
  .diff-ok { color: #059669; font-weight: 800; margin-inline-start: 4px; }
  .signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 18px; page-break-inside: avoid; }
  .sig-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; text-align: center; background: #f8fafc; }
  .sig-label { color: #475569; font-weight: 700; margin-bottom: 18px; display: block; }
  .sig-line { color: #94a3b8; }
  @media print { .toolbar { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  ${hasPendingIssues ? `<div class="watermark">${isAr ? 'مسودة • DRAFT' : 'DRAFT'}</div>` : ''}
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">${isAr ? 'حفظ كـ PDF / طباعة' : 'Save as PDF / Print'}</button>
  </div>
  ${
    hasPendingIssues
      ? `<div class="draft-banner">${isAr ? 'مسودة جرد يومي — غير معتمدة نهائياً (تحتوي على أصناف بدون عد أو فروقات بانتظار اعتماد الإدارة العامة)' : 'DRAFT STOCKTAKE PRINTOUT — NOT FINALIZED / PENDING COUNT OR GENERAL ADMIN APPROVAL'}</div>`
      : `<div class="official-banner">${isAr ? 'محضر جرد يومي رسمي ومعتمد' : 'OFFICIAL FINALIZED DAILY STOCKTAKE RECORD'}</div>`
  }
  <div class="header">
    <div>
      <div class="company">${escapeHtml(companyName)}</div>
      <div class="doc-title">${isAr ? 'تقرير الجرد اليومي لمخزون المنتج التام' : 'Daily Finished Goods Stocktake Sheet'}</div>
    </div>
    <div class="meta">
      <div><strong>${isAr ? 'تاريخ الجرد:' : 'Date:'}</strong> <span class="mono">${escapeHtml(selectedDate)}</span></div>
      <div><strong>${isAr ? 'الحالة:' : 'Status:'}</strong> ${escapeHtml(statusLabel)}</div>
      <div><strong>${isAr ? 'توقيت الحفظ:' : 'Saved At:'}</strong> <span class="mono">${escapeHtml(savedAtStr)}</span> (${escapeHtml(savedDoc?.updatedBy || currentUser?.nameAr || currentUser?.name || '—')})</div>
      ${approvedAtStr ? `<div><strong>${isAr ? 'توقيت الاعتماد:' : 'Approved At:'}</strong> <span class="mono">${escapeHtml(approvedAtStr)}</span> (${escapeHtml(savedDoc.approvedBy)})</div>` : ''}
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th class="num">#</th>
        <th>${isAr ? 'الصنف / التصميم' : 'Product / Packaging Artwork'}</th>
        <th class="closure">${isAr ? 'الإقفال المتوقع' : 'Expected Closure'}</th>
        <th class="closure">${isAr ? 'الإقفال الفعلي (الجرد)' : 'Actual (Stocktake) Closure'}</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="signatures">
    <div class="sig-box"><span class="sig-label">${isAr ? 'أمين مخزن المنتج التام' : 'FG Warehouse Custodian'}</span><span class="sig-line">............................</span></div>
    <div class="sig-box"><span class="sig-label">${isAr ? 'المراجعة المحاسبية' : 'Accounting Review'}</span><span class="sig-line">............................</span></div>
    <div class="sig-box"><span class="sig-label">${isAr ? 'اعتماد الإدارة العامة' : 'General Admin Approval'}</span><span class="sig-line">............................</span></div>
  </div>
</body>
</html>`;
  };

  const handleExportSimplePdf = () => {
    if (!canExport) return;
    const html = buildSimplePdfDocumentHtml();
    const win = window.open('', '_blank', 'width=960,height=800');
    if (!win) {
      setFallbackPrintOpen(true);
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => {
      try {
        win.print();
      } catch (_) {}
    }, 180);
  };

  const activePopoverRow = useMemo(
    () => (activePopover ? computedRows.find((r) => r.lineKey === activePopover.lineKey) || null : null),
    [activePopover, computedRows]
  );

  const popoverCoords = useMemo(() => {
    if (!activePopover?.anchorRect) return { top: 80, left: 24 };
    const r = activePopover.anchorRect;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = Math.min(430, vw - 24);
    const left = Math.max(12, Math.min(vw - width - 12, r.left + r.width / 2 - width / 2));
    const spaceBelow = vh - r.bottom;
    const top = spaceBelow >= 280 ? r.bottom + 6 : Math.max(12, r.top - 300);
    return { top, left, width };
  }, [activePopover]);

  const isDiscrepancyDraft = Boolean(
    savedDoc &&
      (savedDoc.status === 'draft' || savedDoc.status === 'discrepancy_pending') &&
      (savedDoc.hasDiscrepancy || Number(savedDoc.discrepancyCount) > 0)
  );

  return (
    <div className="space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* SECTION 1: Working-Day Date Selector & Audit Status Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 border-b border-slate-200">
          {/* Date Picker + Working-Day Indicator */}
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-800">
              <Calendar className="h-4 w-4 text-teal-700" />
              <span>{isAr ? 'يوم العمل (تاريخ الجرد):' : 'Working Day:'}</span>
            </span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl font-mono text-xs font-black text-slate-900 bg-white focus:border-teal-600 outline-none shadow-2xs"
            />
            {!isSelectedWorkingDay && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[11px] font-bold">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                <span>{isAr ? 'عطلة أسبوعية — تشغيل إضافي' : 'Weekend Overtime'}</span>
              </span>
            )}
          </div>

          {/* Status Badge & Save / Approval Timestamps */}
          <div className="flex flex-wrap items-center gap-2">
            {isApproved ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-black">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                <span>{isAr ? 'معتمد من الإدارة العامة' : 'General Admin Approved'}</span>
              </span>
            ) : stats.discrepancyCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-300 text-xs font-black">
                <FileWarning className="h-4 w-4 text-amber-600" />
                <span>
                  {isAr
                    ? `مسودة بها (${stats.discrepancyCount}) فرق — بانتظار اعتماد الإدارة العامة`
                    : `Draft (${stats.discrepancyCount} Discrepancy) — Needs General Admin`}
                </span>
              </span>
            ) : stats.uncountedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold">
                <Clock className="h-4 w-4 text-slate-500" />
                <span>
                  {savedDoc
                    ? isAr
                      ? `مسودة محفوظة • متبقي ${stats.uncountedCount}`
                      : `Draft Saved • ${stats.uncountedCount} Pending`
                    : isAr
                      ? `جرد جديد • ${stats.uncountedCount} بانتظار العد`
                      : `New Count • ${stats.uncountedCount} Pending`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-black">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  {savedDoc ? (isAr ? 'محفوظ ومتطابق بالكامل ✓' : 'Saved & Matched ✓') : isAr ? 'جاهز للحفظ (متطابق)' : 'Ready to Save (Matched)'}
                </span>
              </span>
            )}

            {(savedDoc?.savedAt || savedDoc?.updatedAt) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
                <Clock className="h-3 w-3 text-slate-400" />
                <span>{isAr ? 'حفظ:' : 'Saved:'}</span>
                <span className="font-mono text-slate-800">
                  {formatDateTimeStamp(savedDoc.savedAt || savedDoc.updatedAt, isAr)}
                </span>
              </span>
            )}

            {savedDoc?.approvedAt && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-800">
                <ShieldCheck className="h-3 w-3 text-indigo-600" />
                <span>{isAr ? 'اعتماد:' : 'Approved:'}</span>
                <span className="font-mono">{formatDateTimeStamp(savedDoc.approvedAt, isAr)}</span>
              </span>
            )}
          </div>
        </div>

        {/* Sequential Lock Alert Banner when a Later Date Is Saved */}
        {isLockedByLaterDate && !isApproved && (
          <div className="px-4 py-2.5 bg-amber-50/90 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-bold">
              <Lock className="h-4 w-4 text-amber-700 shrink-0" />
              <span>
                {isGeneralAdmin
                  ? isAr
                    ? `هذا التاريخ مقفل للموظفين لوجود جرد لاحق (${laterSavedDoc.stocktakeDate}). بصفتك الإدارة العامة يمكنك التعديل مباشرة أو فتحه للموظفين.`
                    : `Locked for staff because ${laterSavedDoc.stocktakeDate} is saved. As General Admin you can edit directly or unlock it.`
                  : isAr
                    ? `لا يمكن تعديل هذا التاريخ لوجود جرد لاحق محفوظ (${laterSavedDoc.stocktakeDate}) — يلزم موافقة الإدارة العامة لفتح التعديل.`
                    : `Editing locked because stocktake for ${laterSavedDoc.stocktakeDate} is already saved. General Admin approval required to unlock.`}
              </span>
            </div>
            {isGeneralAdmin && (
              <button
                type="button"
                disabled={isTogglingLock}
                onClick={() => handleToggleDateLock(true)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black transition cursor-pointer"
              >
                <Unlock className="h-3.5 w-3.5" />
                <span>{isAr ? 'فتح التعديل للموظفين' : 'Unlock for Staff'}</span>
              </button>
            )}
          </div>
        )}

        {savedDoc?.adminUnlockedForEdit && Boolean(laterSavedDoc) && !isApproved && (
          <div className="px-4 py-2 bg-sky-50 border-b border-sky-200 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-sky-900">
            <span className="inline-flex items-center gap-1.5">
              <Unlock className="h-3.5 w-3.5 text-sky-600" />
              <span>
                {isAr
                  ? `تم فتح تعديل هذا التاريخ استثنائياً بواسطة الإدارة العامة (${savedDoc.unlockedBy || 'Admin'})`
                  : `Unlocked exceptionally by General Admin (${savedDoc.unlockedBy || 'Admin'})`}
              </span>
            </span>
            {isGeneralAdmin && (
              <button
                type="button"
                disabled={isTogglingLock}
                onClick={() => handleToggleDateLock(false)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white border border-sky-300 text-sky-800 hover:bg-sky-100 cursor-pointer"
              >
                <Lock className="h-3 w-3" />
                <span>{isAr ? 'إعادة القفل' : 'Re-lock'}</span>
              </button>
            )}
          </div>
        )}

        {/* Recent 10 Working Days Selector */}
        <div className="px-4 py-2.5 flex flex-wrap items-center gap-1.5 bg-white">
          <span className="text-[11px] font-bold text-slate-500 me-1">
            {isAr ? 'آخر 10 أيام عمل:' : 'Recent Working Days:'}
          </span>
          {recentWorkingDays.map((d) => {
            const docForDay = stocktakesByDate[d];
            const isActiveDay = d === selectedDate;
            const st = docForDay?.status;
            const hasDisc = docForDay?.hasDiscrepancy || Number(docForDay?.discrepancyCount) > 0;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDate(d)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer ${
                  isActiveDay
                    ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                    : st === 'approved'
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                    : st === 'matched'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : st && hasDisc
                    ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                    : st === 'draft'
                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{d.slice(5)}</span>
                {st === 'approved' && <ShieldCheck className="h-3 w-3" />}
                {st === 'matched' && <Check className="h-3 w-3" />}
                {st && hasDisc && st !== 'approved' && <AlertTriangle className="h-3 w-3" />}
                {st === 'draft' && !hasDisc && <Clock className="h-3 w-3" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 2: Actions Ribbon, Mobile QR Deep-Link, Mode Switcher & Collapsible Filters */}
      {(() => {
        const stocktakeFilterCount = [
          searchTerm.trim() !== '',
          lineFilter !== 'all',
          statusFilter !== 'all',
        ].filter(Boolean).length;

        return (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100">
            {/* Zone 2A: Secondary Utility Helpers, Mobile QR Deep-Link & Primary Commitment Buttons */}
            <div className="px-3.5 py-3 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2.5">
              {/* Secondary Tools Group */}
              <div className="flex flex-wrap items-center gap-2">
                <FilterToggleButton
                  isOpen={isFiltersOpen}
                  onClick={() => setIsFiltersOpen((prev) => !prev)}
                  activeCount={stocktakeFilterCount}
                  isAr={isAr}
                />

                <MobileDeepLinkQrButton
                  targetUrl={stocktakeQrUrl}
                  isAr={isAr}
                  buttonLabelAr="QR جرد الموبايل"
                  buttonLabelEn="Phone Count QR"
                  titleAr={`امسح الكود لفتح جرد يوم ${selectedDate} على الموبايل`}
                  titleEn={`Scan to count ${selectedDate} stocktake on your phone`}
                  subtitleAr="يفتح شاشة الجرد الميداني للموبايل لهذا اليوم مباشرة، وأي حفظ من الهاتف يظهر على الديسكتوب فوراً."
                  subtitleEn="Opens the mobile card-counting mode for this working day and syncs saved counts live back to desktop."
                />

                <button
                  type="button"
                  onClick={() => setIsMobileMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    isMobileMode
                      ? 'bg-blue-50 text-blue-800 border-blue-300'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                  title={isMobileMode ? (isAr ? 'التبديل لعرض الجدول' : 'Switch to Desktop Table') : (isAr ? 'التبديل لوضع الموبايل' : 'Switch to Mobile Card View')}
                >
                  {isMobileMode ? <Monitor className="h-3.5 w-3.5 text-blue-600" /> : <Smartphone className="h-3.5 w-3.5 text-slate-500" />}
                  <span>{isMobileMode ? (isAr ? 'جدول الديسكتوب' : 'Desktop Table') : (isAr ? 'وضع الموبايل' : 'Mobile View')}</span>
                </button>

                {canEditCounts && (
                  <>
                    <button
                      type="button"
                      onClick={handleFillRemainingExpected}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 text-xs font-bold transition cursor-pointer"
                      title={isAr ? 'تعبئة الصفوف الفارغة فقط بالأرصدة المتوقعة' : 'Fill blank rows with Expected counts'}
                    >
                      <CopyCheck className="h-3.5 w-3.5 text-teal-600" />
                      <span className="hidden sm:inline">{isAr ? 'تعبئة المتبقي بالمتوقع' : 'Fill Remaining'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAllActuals}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-xs font-bold transition cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{isAr ? 'تفريغ الكل' : 'Clear All'}</span>
                    </button>
                  </>
                )}

                {canExport && (
                  <button
                    type="button"
                    onClick={handleExportSimplePdf}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-extrabold transition cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5 text-slate-600" />
                    <span className="hidden sm:inline">
                      {!savedDoc || isDiscrepancyDraft || stats.discrepancyCount > 0 || stats.uncountedCount > 0
                        ? isAr ? 'تصدير PDF (مسودة)' : 'Export PDF (Draft)'
                        : isAr ? 'تصدير PDF مبسط' : 'Export Simple PDF'}
                    </span>
                  </button>
                )}
              </div>

              {/* Primary Actions Group */}
              <div className="flex flex-wrap items-center gap-2">
                {canEditCounts && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleSaveStocktake}
                    className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-black shadow-sm transition cursor-pointer disabled:opacity-50 ${
                      stats.discrepancyCount > 0 || stats.uncountedCount > 0
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {isSaving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="h-4 w-4" />}
                    <span>
                      {stats.discrepancyCount > 0 || stats.uncountedCount > 0
                        ? isAr ? 'حفظ كمسودة (بها فروقات/متبقي)' : 'Save as Draft'
                        : savedDoc
                        ? isAr ? 'حفظ التعديلات' : 'Save Changes'
                        : isAr ? 'حفظ الجرد المتطابق' : 'Save Stocktake'}
                    </span>
                  </button>
                )}

                {!isApproved && isGeneralAdmin && (
                  <button
                    type="button"
                    disabled={stats.uncountedCount > 0}
                    onClick={() => setApproveConfirmOpen(true)}
                    title={stats.uncountedCount > 0 ? (isAr ? 'أكمل عد كل الأصناف أولاً' : 'Complete all counts first') : ''}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-sm transition cursor-pointer disabled:opacity-45"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>{isAr ? 'اعتماد الإدارة العامة وتسوية الفروقات' : 'General Admin Approve & Adjust'}</span>
                  </button>
                )}

                {isApproved && isGeneralAdmin && (
                  <button
                    type="button"
                    onClick={() => setReopenConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-black transition cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isAr ? 'إعادة فتح الجرد' : 'Reopen'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Zone 2B: Collapsible Filters Strip (Search + Production Line + Status Pills) */}
            {isFiltersOpen && (
              <div className="p-3.5 flex flex-wrap items-center gap-2.5 bg-white animate-in fade-in duration-150">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="h-4 w-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={isAr ? 'بحث باسم المنتج أو التصميم...' : 'Search product or artwork name...'}
                    className="w-full ps-9 pe-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:border-blue-600 outline-none"
                  />
                </div>

                <select
                  value={lineFilter}
                  onChange={(e) => setLineFilter(e.target.value)}
                  className="min-w-[180px] px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white text-slate-800"
                >
                  <option value="all">{isAr ? 'كل خطوط الإنتاج' : 'All Production Lines'}</option>
                  {categories.map((cat) => (
                    <option key={cat.key || cat.id} value={cat.key || cat.id}>
                      {isAr ? cat.nameAr : cat.nameEn || cat.nameAr}
                    </option>
                  ))}
                </select>

                <div className="inline-flex flex-wrap items-center rounded-xl bg-slate-100 p-1 gap-1 text-xs font-extrabold">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      statusFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? `الكل (${stats.totalLines})` : `All (${stats.totalLines})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter((s) => (s === 'discrepant' ? 'all' : 'discrepant'))}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      statusFilter === 'discrepant'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-rose-700 hover:bg-rose-50'
                    }`}
                  >
                    {isAr ? `الفروقات (${stats.discrepancyCount})` : `Discrepancies (${stats.discrepancyCount})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter((s) => (s === 'uncounted' ? 'all' : 'uncounted'))}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      statusFilter === 'uncounted'
                        ? 'bg-slate-800 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-200/70'
                    }`}
                  >
                    {isAr ? `بدون عد (${stats.uncountedCount})` : `Pending (${stats.uncountedCount})`}
                  </button>
                </div>

                {stocktakeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setLineFilter('all');
                      setStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isAr ? 'مسح' : 'Reset'}</span>
                  </button>
                )}
              </div>
            )}

            {/* Zone 2C: Session Notes */}
            <div className="px-3.5 py-2.5 flex flex-wrap items-center gap-3 text-xs bg-white">
              <span className="font-bold text-slate-600 shrink-0">
                {isAr ? 'ملاحظات عامة لمحضر الجرد:' : 'Session Remarks:'}
              </span>
              <input
                type="text"
                disabled={!canEditCounts}
                value={sessionNotes}
                onChange={(e) => setSessionNotes(e.target.value)}
                placeholder={isAr ? 'أدخل أي ملاحظات عامة حول الجرد اليومي...' : 'Enter optional daily stocktake remarks...'}
                className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs font-medium disabled:opacity-60"
              />
              {savedDoc?.jeId && (
                <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono text-[11px] font-bold">
                  GL: {savedDoc.jeId}
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {/* Main Content: On-Ground Mobile Card Mode vs Desktop Comparison Table */}
      {isMobileMode ? (
        <div className="space-y-3 pb-24">
          {filteredRows.length === 0 ? (
            <HairlineEmptyState
              compact
              isAr={isAr}
              title={isAr ? 'لا توجد أصناف مطابقة للعرض.' : 'No matching items to display.'}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredRows.map((row, idx) => {
                const prodTitle = isAr ? row.skuNameAr : row.skuNameEn || row.skuNameAr;
                const optTitle = row.hasMultiOptions ? row.optionArtworkName : '';
                const cat = categoryMap[row.productionLine];
                const expSmart = formatClosureSmart(
                  row.expectedSmallQty,
                  row.packagingRatio,
                  row.largeUnitName,
                  row.smallUnit,
                  isAr
                );
                const dayMovCount = row.dayBreakdown?.movements?.length || 0;

                return (
                  <div
                    key={row.lineKey}
                    className={`rounded-2xl border p-4 shadow-2xs space-y-3 transition ${
                      row.isDiscrepant
                        ? (row.varianceSmall || 0) < 0
                          ? 'bg-rose-50/40 border-rose-300'
                          : 'bg-sky-50/40 border-sky-300'
                        : !row.isCounted
                          ? 'bg-white border-slate-200'
                          : 'bg-emerald-50/30 border-emerald-300'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-mono font-bold text-slate-400">#{idx + 1}</span>
                          <span className="font-black text-sm text-slate-900 leading-snug">{prodTitle}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {optTitle && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                              {optTitle}
                            </span>
                          )}
                          {cat && (
                            <span className="text-slate-500 font-semibold">
                              {isAr ? cat.nameAr : cat.nameEn}
                            </span>
                          )}
                        </div>
                      </div>

                      {!row.isCounted ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold shrink-0">
                          <Clock className="h-3 w-3" />
                          <span>{isAr ? 'بانتظار العد' : 'Pending'}</span>
                        </span>
                      ) : !row.isDiscrepant ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-black shrink-0">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{isAr ? 'متطابق ✓' : 'Matched ✓'}</span>
                        </span>
                      ) : (
                        (() => {
                          const varSmart = formatClosureSmart(
                            Math.abs(row.varianceSmall || 0),
                            row.packagingRatio,
                            row.largeUnitName,
                            row.smallUnit,
                            isAr
                          );
                          const sign = (row.varianceSmall || 0) > 0 ? '+' : '-';
                          return (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-black font-mono shrink-0 ${
                                (row.varianceSmall || 0) < 0
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : 'bg-sky-100 text-sky-800 border-sky-300'
                              }`}
                            >
                              <AlertTriangle className="h-3 w-3" />
                              <span>{sign}{varSmart.text}</span>
                            </span>
                          );
                        })()
                      )}
                    </div>

                    {/* Expected Closure + Quick Match Tap */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setActivePopover((prev) =>
                            prev?.lineKey === row.lineKey ? null : { lineKey: row.lineKey, anchorRect: rect }
                          );
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        <span className="text-slate-500">{isAr ? 'المتوقع:' : 'Expected:'}</span>
                        <span className="font-mono font-black text-slate-900">{expSmart.text}</span>
                        {dayMovCount > 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-mono font-black">
                            <ArrowLeftRight className="h-2.5 w-2.5" />
                            {dayMovCount}
                          </span>
                        ) : (
                          <Info className="h-3.5 w-3.5 text-slate-400" />
                        )}
                      </button>

                      {canEditCounts && (
                        <button
                          type="button"
                          onClick={() => handleAutofillRow(row)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-2xs transition cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{isAr ? 'مطابق للمتوقع' : 'Matches Expected'}</span>
                        </button>
                      )}
                    </div>

                    {/* Big Touch Numeric Steppers */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <span className="text-[11px] font-bold text-slate-600 block">
                          {row.largeUnitName}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!canEditCounts}
                            onClick={() => stepLineDraft(row, 'cartons', -1)}
                            className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
                            aria-label="Decrease Cartons"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            min="0"
                            step="1"
                            disabled={!canEditCounts}
                            placeholder={String(row.expectedCartons ?? 0)}
                            value={isApproved ? row.actualCartons ?? '' : draftInputs[row.lineKey]?.cartons ?? ''}
                            onChange={(e) => updateLineDraft(row.lineKey, 'cartons', e.target.value)}
                            className="flex-1 min-w-0 h-11 px-2 border border-slate-300 rounded-xl text-center font-mono text-base font-black text-slate-900 placeholder:text-slate-300 bg-white focus:border-blue-600 outline-none disabled:bg-slate-100"
                          />
                          <button
                            type="button"
                            disabled={!canEditCounts}
                            onClick={() => stepLineDraft(row, 'cartons', 1)}
                            className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
                            aria-label="Increase Cartons"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                          <MultiplierCountInput
                            compact
                            isAr={isAr}
                            disabled={!canEditCounts}
                            value={isApproved ? row.actualCartons ?? '' : draftInputs[row.lineKey]?.cartons ?? ''}
                            breakdown={isApproved ? row.countBreakdown || null : draftInputs[row.lineKey]?.countBreakdown || null}
                            onChange={(res) => applyLineMultiplierCount(row.lineKey, res)}
                            groupLabelAr="باليت / مجموعة"
                            groupLabelEn="Pallets / Groups"
                            unitLabelAr={row.largeUnitName}
                            unitLabelEn={row.largeUnitName}
                            looseLabelAr="فرط إضافي"
                            looseLabelEn="Loose"
                            resultUnitLabelAr={row.largeUnitName}
                            resultUnitLabelEn={row.largeUnitName}
                            itemSubtitle={`${row.skuCode} — ${isAr ? row.skuNameAr : row.skuNameEn}`}
                            defaultUnitsPerGroup={productsByCode[row.skuCode]?.cartonsPerPallet || ''}
                            triggerClassName={`w-11 h-11 rounded-xl border flex items-center justify-center cursor-pointer shrink-0 transition ${
                              (isApproved ? row.countBreakdown : draftInputs[row.lineKey]?.countBreakdown)
                                ? 'bg-brand-50 border-brand-300 text-brand-700 hover:bg-brand-100'
                                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-600'
                            } disabled:opacity-40 disabled:cursor-not-allowed`}
                          />
                        </div>
                        {(isApproved ? row.countBreakdown : draftInputs[row.lineKey]?.countBreakdown) && (
                          <div className="mt-1">
                            <CountBreakdownAuditBadge
                              isAr={isAr}
                              countBreakdown={isApproved ? row.countBreakdown : draftInputs[row.lineKey]?.countBreakdown}
                              itemCode={row.optionCode || row.skuCode}
                              itemTitle={isAr ? row.skuNameAr : row.skuNameEn}
                              unitLabel={row.largeUnitName}
                              sourceLabelAr="تفاصيل عد الجرد اليومي للمنتج التام"
                              sourceLabelEn="FG Daily Stocktake Breakdown"
                              meta={{
                                date: selectedDate,
                                docRef: savedDoc?.id || `FGST-${selectedDate}`,
                                countedBy: savedDoc?.approvedBy || savedDoc?.updatedBy || '',
                                qty: isApproved ? Number(row.actualCartons || 0) : Number(draftInputs[row.lineKey]?.cartons || 0),
                                unit: row.largeUnitName,
                                notes: (isApproved ? row.notes : draftInputs[row.lineKey]?.notes) || '',
                              }}
                            />
                          </div>
                        )}
                      </div>

                      {row.packagingRatio > 1 && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold text-slate-600 block">
                            {row.smallUnit} ({isAr ? 'فرط' : 'Loose'})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canEditCounts}
                              onClick={() => stepLineDraft(row, 'looseUnits', -1)}
                              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
                              aria-label="Decrease Loose Units"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              type="number"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              min="0"
                              step="1"
                              disabled={!canEditCounts}
                              placeholder={String(row.expectedLooseUnits ?? 0)}
                              value={isApproved ? row.actualLooseUnits ?? '' : draftInputs[row.lineKey]?.looseUnits ?? ''}
                              onChange={(e) => updateLineDraft(row.lineKey, 'looseUnits', e.target.value)}
                              className="flex-1 min-w-0 h-11 px-2 border border-slate-300 rounded-xl text-center font-mono text-base font-black text-slate-900 placeholder:text-slate-300 bg-white focus:border-blue-600 outline-none disabled:bg-slate-100"
                            />
                            <button
                              type="button"
                              disabled={!canEditCounts}
                              onClick={() => stepLineDraft(row, 'looseUnits', 1)}
                              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
                              aria-label="Increase Loose Units"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Line Note */}
                    <input
                      type="text"
                      disabled={!canEditCounts}
                      value={isApproved ? row.notes || '' : draftInputs[row.lineKey]?.notes ?? ''}
                      onChange={(e) => updateLineDraft(row.lineKey, 'notes', e.target.value)}
                      placeholder={
                        row.isDiscrepant
                          ? isAr ? 'سبب الفرق (اختياري)...' : 'Variance reason...'
                          : isAr ? 'ملاحظة الصنف...' : 'Item note...'
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:border-blue-500 outline-none disabled:bg-slate-100"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Sticky Mobile Save Progress Bar */}
          {canEditCounts && (
            <div className="sticky bottom-3 z-30 mx-auto max-w-2xl bg-slate-900/95 backdrop-blur-md text-white rounded-2xl border border-slate-700 shadow-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs space-y-0.5">
                <div className="font-black">
                  {isAr
                    ? `تم عد ${stats.countedCount} من ${stats.totalLines} صنف`
                    : `Counted ${stats.countedCount} / ${stats.totalLines} items`}
                </div>
                <div className="text-[11px] text-slate-300 font-semibold">
                  {stats.discrepancyCount > 0
                    ? isAr ? `${stats.discrepancyCount} فرق مرصود` : `${stats.discrepancyCount} discrepancies`
                    : stats.uncountedCount > 0
                      ? isAr ? `متبقي ${stats.uncountedCount} بدون عد` : `${stats.uncountedCount} remaining`
                      : isAr ? 'كل الأصناف متطابقة ✓' : 'All matched ✓'}
                </div>
              </div>

              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveStocktake}
                className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-black shadow-md transition cursor-pointer disabled:opacity-50 ${
                  stats.discrepancyCount > 0 || stats.uncountedCount > 0
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : 'bg-brand-600 hover:bg-blue-500'
                }`}
              >
                {isSaving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="h-4 w-4" />}
                <span>{isAr ? 'حفظ التقدم والمزامنة' : 'Save Progress'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
      /* Main Comparison Table */
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-900 text-white text-[11px] font-extrabold">
                <th className="py-3 px-3 text-center w-10">#</th>
                <th className="py-3 px-3 text-start">{isAr ? 'الصنف / التصميم' : 'Product / Packaging Artwork'}</th>
                <th className="py-3 px-3 text-center bg-slate-800">{isAr ? 'الإقفال المتوقع (اضغط للتفاصيل)' : 'Expected Closure (Click Details)'}</th>
                <th className="py-3 px-3 text-center bg-teal-950/70">{isAr ? 'الإقفال الفعلي (كراتين + فرط)' : 'Actual Stocktake Closure'}</th>
                <th className="py-3 px-3 text-center">{isAr ? 'الفارق والحالة' : 'Variance & Flag'}</th>
                <th className="py-3 px-3 text-start w-52">{isAr ? 'ملاحظات السطر' : 'Line Note'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد أصناف مطابقة للعرض.' : 'No matching items to display.'}
                    />
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const prodTitle = isAr ? row.skuNameAr : row.skuNameEn || row.skuNameAr;
                  const optTitle = row.hasMultiOptions ? row.optionArtworkName : '';
                  const cat = categoryMap[row.productionLine];
                  const expSmart = formatClosureSmart(
                    row.expectedSmallQty,
                    row.packagingRatio,
                    row.largeUnitName,
                    row.smallUnit,
                    isAr
                  );
                  const actSmart = row.isCounted
                    ? formatClosureSmart(
                        row.actualSmallQty,
                        row.packagingRatio,
                        row.largeUnitName,
                        row.smallUnit,
                        isAr
                      )
                    : null;
                  const dayMovCount = row.dayBreakdown?.movements?.length || 0;
                  const isPopoverOpen = activePopover?.lineKey === row.lineKey;

                  return (
                    <tr
                      key={row.lineKey}
                      className={
                        row.isDiscrepant
                          ? (row.varianceSmall || 0) < 0
                            ? 'bg-rose-50/45'
                            : 'bg-sky-50/45'
                          : !row.isCounted
                          ? 'bg-slate-50/30 hover:bg-slate-50/80'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 px-3 text-center font-mono text-slate-400 font-bold">{idx + 1}</td>

                      {/* Product / Artwork Name + Day Movement Icon Indicator */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-slate-900">{prodTitle}</span>
                          {dayMovCount > 0 && (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 shrink-0"
                              title={isAr ? `شهد ${dayMovCount} حركة خلال هذا اليوم` : `${dayMovCount} movement(s) on this day`}
                            >
                              <ArrowLeftRight className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
                          {optTitle && (
                            <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                              {optTitle}
                            </span>
                          )}
                          {cat && (
                            <span className="text-slate-500 font-semibold">
                              {isAr ? cat.nameAr : cat.nameEn}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Expected Closure — Clickable to reveal Day Movements Tooltip */}
                      <td className="py-2.5 px-3 text-center bg-slate-50/70">
                        <button
                          type="button"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setActivePopover((prev) =>
                              prev?.lineKey === row.lineKey ? null : { lineKey: row.lineKey, anchorRect: rect }
                            );
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border transition cursor-pointer ${
                            isPopoverOpen
                              ? 'bg-indigo-100 border-indigo-400 text-indigo-950 ring-2 ring-indigo-300/50'
                              : dayMovCount > 0
                              ? 'bg-indigo-50/50 border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50 text-slate-900'
                              : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-slate-900'
                          }`}
                          title={isAr ? 'اضغط لعرض تفاصيل حركات اليوم' : 'Click to view day movement details'}
                        >
                          <span className="font-mono font-black">{expSmart.text}</span>
                          {dayMovCount > 0 ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-mono font-black">
                              <ArrowLeftRight className="h-2.5 w-2.5" />
                              {dayMovCount}
                            </span>
                          ) : (
                            <Info className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      </td>

                      {/* Actual Closure Inputs — Mobile Numeric Keypad & Compact Small Unit Input */}
                      <td className="py-2.5 px-3 text-center bg-teal-50/25">
                        <div className="flex items-center justify-center gap-1.5">
                          <div className="flex flex-col items-center">
                            <input
                              type="number"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              min="0"
                              step="1"
                              disabled={!canEditCounts}
                              placeholder={String(row.expectedCartons ?? 0)}
                              value={isApproved ? row.actualCartons ?? '' : draftInputs[row.lineKey]?.cartons ?? ''}
                              onChange={(e) => updateLineDraft(row.lineKey, 'cartons', e.target.value)}
                              className="w-22 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono font-black text-slate-900 placeholder:text-slate-300 placeholder:font-semibold bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
                            />
                            <span className="text-[10px] text-slate-500 font-bold mt-0.5">{row.largeUnitName}</span>
                          </div>

                          {row.packagingRatio > 1 && (
                            <>
                              <span className="text-slate-400 font-bold mb-3">+</span>
                              <div className="flex flex-col items-center">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  min="0"
                                  step="1"
                                  disabled={!canEditCounts}
                                  placeholder={String(row.expectedLooseUnits ?? 0)}
                                  value={isApproved ? row.actualLooseUnits ?? '' : draftInputs[row.lineKey]?.looseUnits ?? ''}
                                  onChange={(e) => updateLineDraft(row.lineKey, 'looseUnits', e.target.value)}
                                  className="w-14 px-1.5 py-1 border border-slate-300 rounded-lg text-center font-mono text-[11px] font-bold text-slate-900 placeholder:text-slate-300 placeholder:font-semibold bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
                                />
                                <span className="text-[10px] text-slate-400 font-bold mt-0.5">{row.smallUnit}</span>
                              </div>
                            </>
                          )}

                          {canEditCounts && (
                            <button
                              type="button"
                              onClick={() => handleAutofillRow(row)}
                              title={isAr ? 'نسخ المتوقع إلى الفعلي' : 'Mirror Expected into Actual'}
                              aria-label={isAr ? 'نسخ المتوقع إلى الفعلي' : 'Mirror Expected into Actual'}
                              className="p-1.5 mb-3 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition cursor-pointer shrink-0"
                            >
                              <CopyCheck className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <div className="mb-3">
                            <MultiplierCountInput
                              compact
                              isAr={isAr}
                              disabled={!canEditCounts}
                              value={isApproved ? row.actualCartons ?? '' : draftInputs[row.lineKey]?.cartons ?? ''}
                              breakdown={isApproved ? row.countBreakdown || null : draftInputs[row.lineKey]?.countBreakdown || null}
                              onChange={(res) => applyLineMultiplierCount(row.lineKey, res)}
                              groupLabelAr="باليت / مجموعة"
                              groupLabelEn="Pallets / Groups"
                              unitLabelAr={row.largeUnitName}
                              unitLabelEn={row.largeUnitName}
                              looseLabelAr="فرط إضافي"
                              looseLabelEn="Loose"
                              resultUnitLabelAr={row.largeUnitName}
                              resultUnitLabelEn={row.largeUnitName}
                              itemSubtitle={`${row.skuCode} — ${isAr ? row.skuNameAr : row.skuNameEn}`}
                              defaultUnitsPerGroup={productsByCode[row.skuCode]?.cartonsPerPallet || ''}
                            />
                          </div>
                        </div>
                        {(isApproved ? row.countBreakdown : draftInputs[row.lineKey]?.countBreakdown) && (
                          <div className="mt-0.5">
                            <CountBreakdownAuditBadge
                              isAr={isAr}
                              countBreakdown={isApproved ? row.countBreakdown : draftInputs[row.lineKey]?.countBreakdown}
                              itemCode={row.optionCode || row.skuCode}
                              itemTitle={isAr ? row.skuNameAr : row.skuNameEn}
                              unitLabel={row.largeUnitName}
                              sourceLabelAr="تفاصيل عد الجرد اليومي للمنتج التام"
                              sourceLabelEn="FG Daily Stocktake Breakdown"
                              meta={{
                                date: selectedDate,
                                docRef: savedDoc?.id || `FGST-${selectedDate}`,
                                countedBy: savedDoc?.approvedBy || savedDoc?.updatedBy || '',
                                qty: isApproved ? Number(row.actualCartons || 0) : Number(draftInputs[row.lineKey]?.cartons || 0),
                                unit: row.largeUnitName,
                                notes: (isApproved ? row.notes : draftInputs[row.lineKey]?.notes) || '',
                              }}
                            />
                          </div>
                        )}
                        {actSmart && actSmart.hasRemainder && (
                          <div className="text-[10px] font-mono text-teal-800 font-bold mt-0.5">
                            = {Number(row.actualSmallQty || 0).toLocaleString()} {row.smallUnit}
                          </div>
                        )}
                      </td>

                      {/* Variance & Flag */}
                      <td className="py-2.5 px-3 text-center">
                        {!row.isCounted ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[11px] font-bold">
                            <Clock className="h-3 w-3" />
                            <span>{isAr ? 'بانتظار الجرد' : 'Pending Count'}</span>
                          </span>
                        ) : !row.isDiscrepant ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-black">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{isAr ? 'متطابق' : 'Matched'}</span>
                          </span>
                        ) : (
                          (() => {
                            const varSmart = formatClosureSmart(
                              Math.abs(row.varianceSmall || 0),
                              row.packagingRatio,
                              row.largeUnitName,
                              row.smallUnit,
                              isAr
                            );
                            const sign = (row.varianceSmall || 0) > 0 ? '+' : '-';
                            return (
                              <div className="space-y-0.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-black font-mono ${
                                    (row.varianceSmall || 0) < 0
                                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                                      : 'bg-sky-100 text-sky-800 border-sky-300'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>
                                    {sign}
                                    {varSmart.text}
                                  </span>
                                </span>
                                {varSmart.hasRemainder && (
                                  <div className="text-[10px] font-mono font-bold text-slate-600">
                                    ({sign}
                                    {Math.abs(row.varianceSmall || 0)} {row.smallUnit})
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        )}
                      </td>

                      {/* Notes */}
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          disabled={!canEditCounts}
                          value={isApproved ? row.notes || '' : draftInputs[row.lineKey]?.notes ?? ''}
                          onChange={(e) => updateLineDraft(row.lineKey, 'notes', e.target.value)}
                          placeholder={row.isDiscrepant ? (isAr ? 'سبب الفرق...' : 'Variance reason...') : ''}
                          className="w-full px-2.5 py-1 border border-slate-200 rounded-lg text-[11px] bg-white focus:border-teal-500 outline-none disabled:bg-slate-100"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Portal Day Movements Tooltip */}
      {activePopoverRow &&
        createPortal(
          <div
            ref={popoverRef}
            dir={isAr ? 'rtl' : 'ltr'}
            style={{
              position: 'fixed',
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
              width: `${popoverCoords.width}px`,
              zIndex: 9998,
            }}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
          >
            {(() => {
              const bd = activePopoverRow.dayBreakdown || {
                date: selectedDate,
                openingSmall: 0,
                openingLarge: 0,
                closingSmall: activePopoverRow.expectedSmallQty,
                closingLarge: activePopoverRow.expectedLargeQty,
                movements: [],
              };
              const prodTitle = isAr
                ? activePopoverRow.skuNameAr
                : activePopoverRow.skuNameEn || activePopoverRow.skuNameAr;
              const optTitle = activePopoverRow.hasMultiOptions ? activePopoverRow.optionArtworkName : '';
              const openSmart = formatClosureSmart(
                bd.openingSmall,
                activePopoverRow.packagingRatio,
                activePopoverRow.largeUnitName,
                activePopoverRow.smallUnit,
                isAr
              );
              const closeSmart = formatClosureSmart(
                activePopoverRow.expectedSmallQty,
                activePopoverRow.packagingRatio,
                activePopoverRow.largeUnitName,
                activePopoverRow.smallUnit,
                isAr
              );

              return (
                <>
                  <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-extrabold text-xs truncate">
                        {prodTitle}
                        {optTitle ? ` — ${optTitle}` : ''}
                      </div>
                      <div className="text-[10px] font-mono text-slate-300">
                        {isAr ? 'تفاصيل حركات يوم:' : 'Day Movements:'} {selectedDate}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePopover(null)}
                      className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="p-3 space-y-2 text-xs max-h-72 overflow-y-auto">
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="font-extrabold text-slate-700">
                        {isAr ? 'رصيد أول اليوم (الافتتاحي)' : 'Day Opening Balance'}
                      </span>
                      <span className="font-mono font-black text-slate-900">{openSmart.text}</span>
                    </div>

                    {bd.movements.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-slate-400 font-bold border border-dashed border-slate-200 rounded-xl">
                        {isAr
                          ? 'لا توجد حركات مسجلة في هذا اليوم — الرصيد ثابت من أول اليوم.'
                          : 'No movements recorded on this working day.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                        {bd.movements.map((mov) => {
                          const meta = MOVEMENT_BADGE_CONFIG[mov.type] || {
                            labelAr: mov.type,
                            labelEn: mov.type,
                            sign: mov.direction === 'IN' ? '+' : '-',
                            pillClass: 'bg-slate-100 text-slate-700 border-slate-200',
                            icon: Info,
                          };
                          const MovIcon = meta.icon;
                          const qtySmall = mov.direction === 'IN' ? mov.qtyInSmall : mov.qtyOutSmall;
                          const qtySmart = formatClosureSmart(
                            qtySmall,
                            activePopoverRow.packagingRatio,
                            activePopoverRow.largeUnitName,
                            activePopoverRow.smallUnit,
                            isAr
                          );
                          const clientLabel =
                            mov.clientName ||
                            (['SALES_DISPATCH', 'SALES_RETURN', 'TRIP_CLIENT_RETURN'].includes(mov.type)
                              ? mov.batchOrLot
                              : '');

                          return (
                            <div key={mov.id} className="px-3 py-2 bg-white flex items-start justify-between gap-2">
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-extrabold ${meta.pillClass}`}>
                                    <MovIcon className="h-3 w-3 shrink-0" />
                                    <span>{isAr ? meta.labelAr : meta.labelEn}</span>
                                  </span>
                                  {clientLabel && (
                                    <span className="text-[11px] font-black text-slate-900 truncate max-w-[180px]">
                                      {clientLabel}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {mov.refNumber ? <span className="font-mono font-bold me-1">{mov.refNumber}</span> : null}
                                  {!clientLabel && (isAr ? mov.noteAr : mov.noteEn)}
                                </div>
                              </div>
                              <span
                                className={`font-mono font-black text-xs shrink-0 ${
                                  meta.sign === '+' ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {meta.sign}
                                {qtySmart.text}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200">
                      <span className="font-black text-emerald-900">
                        {isAr ? '= الإقفال المتوقع لنهاية اليوم' : '= Expected Day Closure'}
                      </span>
                      <span className="font-mono font-black text-emerald-800">{closeSmart.text}</span>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>,
          document.body
        )}

      {/* Admin Approve Inconsistencies Confirmation Modal */}
      {approveConfirmOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-4 bg-indigo-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-300" />
                <h4 className="font-black text-sm">
                  {isAr ? `اعتماد الإدارة العامة وتسوية جرد ${selectedDate}` : `General Admin Approve (${selectedDate})`}
                </h4>
              </div>
              <button type="button" onClick={() => setApproveConfirmOpen(false)} className="text-white/70 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] text-slate-500 font-bold">{isAr ? 'بنود بها فروقات' : 'Flagged Items'}</div>
                  <div className="font-mono font-black text-base text-slate-900">{stats.discrepancyCount}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                  <div className="text-[10px] text-sky-700 font-bold">{isAr ? 'قيمة الفائض' : 'Surplus Value'}</div>
                  <div className="font-mono font-black text-sm text-sky-800">+{stats.surplusValue.toLocaleString()} EGP</div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] text-rose-700 font-bold">{isAr ? 'قيمة العجز' : 'Shortage Value'}</div>
                  <div className="font-mono font-black text-sm text-rose-800">-{stats.shortageValue.toLocaleString()} EGP</div>
                </div>
              </div>
              <p className="text-slate-600 leading-relaxed font-semibold">
                {isAr
                  ? 'سيتم اعتماد الأرصدة الفعلية وتعديل رصيد المنتج التام (FG SSOT) بدءاً من نهاية هذا اليوم، مع تسجيل وقت الاعتماد وقيد تسوية تلقائي على حساب (1020203).'
                  : 'Approving updates the FG SSOT ledger balance from end-of-day onward, logs approval timestamp, and posts a variance journal entry on 1020203.'}
              </p>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات الاعتماد (اختياري):' : 'Approval Notes (Optional):'}
                </label>
                <input
                  type="text"
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder={isAr ? 'ملاحظة الإدارة العامة على اعتماد التسوية...' : 'Optional approval memo...'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveConfirmOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isApproving}
                onClick={handleApproveStocktake}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {isApproving && <PeacockLoader size="xxs" inline variant="white" />}
                <span>{isAr ? 'تأكيد الاعتماد النهائي' : 'Confirm Final Approval'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reopen Approved Stocktake Modal */}
      {reopenConfirmOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-amber-600 text-white flex items-center justify-between">
              <h4 className="font-black text-sm">{isAr ? 'إعادة فتح محضر الجرد المعتمد' : 'Reopen Approved Stocktake'}</h4>
              <button type="button" onClick={() => setReopenConfirmOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-700 font-semibold">
                {isAr
                  ? 'سيتم عكس قيد التسوية المرتبط بهذا الجرد وإعادة فتحه للتعديل.'
                  : 'This reverses the posted variance journal entry and unlocks the stocktake for editing.'}
              </p>
              <input
                type="text"
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder={isAr ? 'سبب إعادة الفتح (إلزامي)...' : 'Mandatory reason...'}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenConfirmOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isReopening || !reopenReason.trim()}
                onClick={handleReopenStocktake}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {isReopening ? (isAr ? 'جاري التنفيذ...' : 'Reopening...') : (isAr ? 'تأكيد إعادة الفتح' : 'Confirm Reopen')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popup-Blocked Fallback Print View */}
      {fallbackPrintOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between">
              <span className="font-bold text-xs">{isAr ? 'معاينة التقرير المبسط' : 'Simple PDF Preview'}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById('fg-stocktake-pdf-iframe');
                    if (frame?.contentWindow) frame.contentWindow.print();
                    else window.print();
                  }}
                  className="px-3 py-1 bg-emerald-600 rounded-lg text-xs font-bold cursor-pointer"
                >
                  {isAr ? 'طباعة / PDF' : 'Print / PDF'}
                </button>
                <button type="button" onClick={() => setFallbackPrintOpen(false)} className="cursor-pointer">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe
              id="fg-stocktake-pdf-iframe"
              title="fg-stocktake-pdf-preview"
              srcDoc={buildSimplePdfDocumentHtml()}
              className="flex-1 w-full min-h-[70vh] border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
}
