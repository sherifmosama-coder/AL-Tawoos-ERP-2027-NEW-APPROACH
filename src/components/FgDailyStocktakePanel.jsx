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
  Loader2,
  ClipboardCheck,
  Clock,
  Info,
  ArrowUpRight,
  ArrowDownLeft,
  Factory,
  Truck,
  Flame,
} from 'lucide-react';
import {
  buildDailyStocktakeTemplateLines,
  splitSmallQtyToCartonsAndLoose,
  roundQty,
} from '../utils/fgStockEngine';
import { resolveDisplayPackingOptionLabel } from '../utils/packingOptionUtils';
import { getCairoTodayDateKey } from '../utils/cairoTime';
import { useNotification } from '../context/NotificationContext';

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
  return dow !== 5 && dow !== 6; // Sun(0)..Thu(4)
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
  const todayCairo = getCairoTodayDateKey();
  const [selectedDate, setSelectedDate] = useState(() => getLatestWorkingDay(todayCairo));

  // Editable draft counts keyed by lineKey -> { cartons: '' | number, looseUnits: '' | number, notes: string }
  // Always initialized empty for uncounted lines (never prefilled!) — expected shown via placeholders.
  const [draftInputs, setDraftInputs] = useState({});
  const [sessionNotes, setSessionNotes] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [lineFilter, setLineFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'discrepant' | 'uncounted'

  const [isSaving, setIsSaving] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [reopenConfirmOpen, setReopenConfirmOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [isReopening, setIsReopening] = useState(false);
  const [fallbackPrintOpen, setFallbackPrintOpen] = useState(false);

  // Day Movements Popover state anchored on clicked Expected Closure
  const [activePopover, setActivePopover] = useState(null); // { lineKey, anchorRect }
  const popoverRef = useRef(null);

  useEffect(() => {
    if (!activePopover) return undefined;
    const onDocDown = (e) => {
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
  const isApproved = savedDoc?.status === 'approved';
  const canEditCounts = !isApproved && canPerformStocktake;

  // Build baseline expected closure lines + full day movements for selectedDate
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

  // Synchronize draftInputs whenever selectedDate or savedDoc changes — NEVER prefill uncounted rows!
  useEffect(() => {
    const next = {};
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
        next[k] = {
          cartons: existingLine.actualCartons ?? 0,
          looseUnits: existingLine.actualLooseUnits ?? 0,
          notes: existingLine.notes || '',
        };
      } else {
        next[k] = {
          cartons: '',
          looseUnits: '',
          notes: existingLine?.notes || '',
        };
      }
    });

    setDraftInputs(next);
    setSessionNotes(savedDoc?.notes || '');
    setApproveConfirmOpen(false);
    setApprovalNotes('');
    setReopenConfirmOpen(false);
    setReopenReason('');
    setActivePopover(null);
  }, [selectedDate, savedDoc?.id, savedDoc?.updatedAt, isApproved]);

  // Merge baseline expected + current draft actuals + live variances + artwork display name
  const computedRows = useMemo(() => {
    const baseList = isApproved && savedDoc?.lines?.length > 0 ? savedDoc.lines : templateLines;
    return baseList.map((base) => {
      const k = base.lineKey || `${base.skuCode}::${base.optionSuffix || 'A'}`;
      const ratio = Math.max(1, Number(base.packagingRatio) || 1);
      const prodObj = productsByCode[base.skuCode] || null;
      const liveBase = templateByKey[k] || base;
      const expSplit = splitSmallQtyToCartonsAndLoose(base.expectedSmallQty, ratio);

      // Resolve artwork option name strictly when product has > 1 option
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
    setDraftInputs((prev) => ({
      ...prev,
      [lineKey]: {
        ...(prev[lineKey] || { cartons: '', looseUnits: '', notes: '' }),
        [field]: field === 'notes' ? val : val === '' ? '' : Math.max(0, Number(val) || 0),
      },
    }));
  };

  // Single-row icon-only autofill: mirrors expected cartons + loose into actual
  const handleAutofillRow = (row) => {
    if (!canEditCounts) return;
    setDraftInputs((prev) => ({
      ...prev,
      [row.lineKey]: {
        ...(prev[row.lineKey] || { notes: '' }),
        cartons: row.expectedCartons ?? 0,
        looseUnits: row.expectedLooseUnits ?? 0,
      },
    }));
  };

  // Fill ONLY blank/uncounted rows with Expected (preserves manually typed counts)
  const handleFillRemainingExpected = () => {
    if (!canEditCounts) return;
    setDraftInputs((prev) => {
      const next = { ...prev };
      computedRows.forEach((r) => {
        const cur = next[r.lineKey] || { cartons: '', looseUnits: '', notes: '' };
        if (isBlankVal(cur.cartons) && isBlankVal(cur.looseUnits)) {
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
    const next = {};
    computedRows.forEach((r) => {
      next[r.lineKey] = {
        cartons: '',
        looseUnits: '',
        notes: draftInputs[r.lineKey]?.notes || '',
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
      const st = res?.data?.stocktake;
      toast.success(
        st?.discrepancyCount > 0
          ? isAr
            ? `تم حفظ الجرد (${st.id}) — رُصد ${st.discrepancyCount} فرق بانتظار اعتماد الأدمن.`
            : `Saved ${st.id} — ${st.discrepancyCount} discrepant items flagged pending admin.`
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
    if (!canApproveStocktake) return;
    if (stats.uncountedCount > 0) {
      showAlert(
        isAr ? 'الجرد غير مكتمل' : 'Incomplete Count',
        isAr
          ? `يوجد (${stats.uncountedCount}) صنف لم يتم إدخال جرده الفعلي بعد. يرجى إدخال أو تعبئة كل الصفوف أولاً.`
          : `${stats.uncountedCount} row(s) are still uncounted. Complete or autofill all rows before approving.`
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
          ? `تم اعتماد الجرد (${stocktakeId}) وتسوية الفروقات محاسبياً ومخزنياً بنجاح ✓`
          : `Stocktake ${stocktakeId} approved and FG balance/GL variance posted ✓`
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
        isAr ? 'يرجى إدخال سبب إعادة فتح الجرد المعتمد.' : 'Please enter a reason to reopen this approved stocktake.'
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
      showAlert(isAr ? 'فشل إعادة الفتح' : 'Reopen Failed', err.message || 'Failed to reopen stocktake.');
    } finally {
      setIsReopening(false);
    }
  };

  // Export Simple Clean A4 PDF (Names only, artwork option if > 1, Expected vs Actual side by side)
  const buildSimplePdfDocumentHtml = () => {
    const dir = isAr ? 'rtl' : 'ltr';
    const companyName = isAr
      ? companyProfile.tradeNameAr || companyProfile.legalName || 'مصنع الطاووس'
      : companyProfile.tradeNameEn || companyProfile.legalName || 'Al-Tawoos ERP';
    const statusLabel = isApproved
      ? isAr ? 'معتمد من الإدارة' : 'Admin Approved'
      : stats.discrepancyCount > 0
      ? isAr ? `مرصود ${stats.discrepancyCount} فرق` : `${stats.discrepancyCount} Discrepancy`
      : stats.uncountedCount > 0
      ? isAr ? `مسودة (${stats.uncountedCount} متبقي)` : `Draft (${stats.uncountedCount} Pending)`
      : isAr ? 'متطابق ✓' : 'Matched ✓';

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
                  ? `<div class="qty-main">${escapeHtml(actDisplay.text)} ${diffMark}</div>`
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
<title>FG-Stocktake-${escapeHtml(selectedDate)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 16px; background: #fff; font-size: 11px; }
  .toolbar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px; }
  .btn-print { background: #047857; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-weight: 700; cursor: pointer; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
  .company { font-size: 16px; font-weight: 800; }
  .doc-title { font-size: 13px; font-weight: 700; color: #065f46; margin-top: 2px; }
  .meta { text-align: end; font-size: 10.5px; line-height: 1.5; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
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
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">${isAr ? 'حفظ كـ PDF / طباعة' : 'Save as PDF / Print'}</button>
  </div>
  <div class="header">
    <div>
      <div class="company">${escapeHtml(companyName)}</div>
      <div class="doc-title">${isAr ? 'تقرير الجرد اليومي لمخزون المنتج التام' : 'Daily Finished Goods Stocktake Sheet'}</div>
    </div>
    <div class="meta">
      <div><strong>${isAr ? 'تاريخ الجرد:' : 'Date:'}</strong> <span class="mono">${escapeHtml(selectedDate)}</span></div>
      <div><strong>${isAr ? 'الحالة:' : 'Status:'}</strong> ${escapeHtml(statusLabel)}</div>
      <div><strong>${isAr ? 'القائم بالجرد:' : 'Prepared By:'}</strong> ${escapeHtml(savedDoc?.updatedBy || currentUser?.nameAr || currentUser?.name || '—')}</div>
      ${savedDoc?.approvedBy ? `<div><strong>${isAr ? 'اعتماد الإدارة:' : 'Approved By:'}</strong> ${escapeHtml(savedDoc.approvedBy)}</div>` : ''}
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
    <div class="sig-box"><span class="sig-label">${isAr ? 'اعتماد الإدارة' : 'Admin Approval'}</span><span class="sig-line">............................</span></div>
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

  return (
    <div className="space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Working Days Calendar Strip & Status Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-800">
              <Calendar className="h-4 w-4 text-teal-700" />
              <span>{isAr ? 'يوم العمل (تاريخ الجرد):' : 'Working Day Date:'}</span>
            </span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl font-mono text-xs font-black text-slate-900 bg-slate-50 focus:bg-white focus:border-teal-600 outline-none"
            />
            {!isSelectedWorkingDay && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[11px] font-bold">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                <span>
                  {isAr ? 'يوم عطلة أسبوعية (جمعة/سبت) — مسموح في حالات التشغيل الإضافي' : 'Weekend (Fri/Sat) — Overtime Count Allowed'}
                </span>
              </span>
            )}
          </div>

          {/* Current Document Lifecycle Status */}
          <div className="flex flex-wrap items-center gap-2">
            {isApproved ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-black">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                <span>
                  {isAr ? 'معتمد من الأدمن' : 'Admin Approved'} ({savedDoc?.approvedBy})
                </span>
              </span>
            ) : stats.discrepancyCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 text-xs font-black">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <span>
                  {isAr
                    ? `مرصود ${stats.discrepancyCount} فرق${stats.uncountedCount > 0 ? ` • ${stats.uncountedCount} بدون عد` : ' بانتظار اعتماد الأدمن'}`
                    : `${stats.discrepancyCount} Discrepancy${stats.uncountedCount > 0 ? ` • ${stats.uncountedCount} pending` : ' — Pending Admin'}`}
                </span>
              </span>
            ) : stats.uncountedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold">
                <Clock className="h-4 w-4 text-slate-500" />
                <span>
                  {savedDoc
                    ? isAr
                      ? `مسودة محفوظة • متبقي ${stats.uncountedCount} صنف بدون عد`
                      : `Draft Saved • ${stats.uncountedCount} uncounted`
                    : isAr
                      ? `جرد جديد • ${stats.uncountedCount} صنف بانتظار العد`
                      : `New Count • ${stats.uncountedCount} pending`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-black">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  {savedDoc ? (isAr ? 'محفوظ ومتطابق بالكامل ✓' : 'Saved & Matched ✓') : isAr ? 'جاهز للحفظ (متطابق بالكامل)' : 'Ready to Save (Matched)'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Recent 10 Working Days Quick Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <span className="text-[11px] font-bold text-slate-500 me-1">
            {isAr ? 'آخر 10 أيام عمل:' : 'Recent Working Days:'}
          </span>
          {recentWorkingDays.map((d) => {
            const docForDay = stocktakesByDate[d];
            const isActiveDay = d === selectedDate;
            const st = docForDay?.status;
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
                    : st === 'discrepancy_pending'
                    ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                    : st === 'matched'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : st === 'draft'
                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{d.slice(5)}</span>
                {st === 'approved' && <ShieldCheck className="h-3 w-3" />}
                {st === 'discrepancy_pending' && <AlertTriangle className="h-3 w-3" />}
                {st === 'matched' && <Check className="h-3 w-3" />}
                {st === 'draft' && <Clock className="h-3 w-3" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Action & Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="h-4 w-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث باسم المنتج أو التصميم...' : 'Search product or artwork name...'}
                className="w-full ps-9 pe-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:border-teal-600 outline-none"
              />
            </div>

            <select
              value={lineFilter}
              onChange={(e) => setLineFilter(e.target.value)}
              className="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'كل خطوط الإنتاج' : 'All Production Lines'}</option>
              {categories.map((cat) => (
                <option key={cat.key || cat.id} value={cat.key || cat.id}>
                  {isAr ? cat.nameAr : cat.nameEn || cat.nameAr}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'discrepant' ? 'all' : 'discrepant'))}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                statusFilter === 'discrepant'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
              }`}
            >
              {isAr ? `الفروقات فقط (${stats.discrepancyCount})` : `Discrepancies (${stats.discrepancyCount})`}
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'uncounted' ? 'all' : 'uncounted'))}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                statusFilter === 'uncounted'
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
              }`}
            >
              {isAr ? `بدون عد (${stats.uncountedCount})` : `Pending (${stats.uncountedCount})`}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditCounts && (
              <>
                <button
                  type="button"
                  onClick={handleFillRemainingExpected}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold transition cursor-pointer"
                  title={isAr ? 'تعبئة الصفوف الفارغة فقط بالأرصدة المتوقعة' : 'Fill blank uncounted rows with Expected counts'}
                >
                  <CopyCheck className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تعبئة المتبقي بالمتوقع' : 'Fill Remaining'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearAllActuals}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  {isAr ? 'تفريغ الكل' : 'Clear All'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveStocktake}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>{savedDoc ? (isAr ? 'حفظ التعديلات' : 'Save Changes') : (isAr ? 'حفظ الجرد اليومي' : 'Save Stocktake')}</span>
                </button>
              </>
            )}

            {!isApproved && canApproveStocktake && (
              <button
                type="button"
                disabled={stats.uncountedCount > 0}
                onClick={() => setApproveConfirmOpen(true)}
                title={stats.uncountedCount > 0 ? (isAr ? 'أكمل عد كل الأصناف أولاً' : 'Complete all counts first') : ''}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-45"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{isAr ? 'اعتماد الأدمن وتسوية الفروقات' : 'Admin Approve & Adjust'}</span>
              </button>
            )}

            {isApproved && currentUser?.isGeneralAdmin && (
              <button
                type="button"
                onClick={() => setReopenConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-black transition cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isAr ? 'إعادة فتح الجرد' : 'Reopen'}</span>
              </button>
            )}

            {canExport && (
              <button
                type="button"
                onClick={handleExportSimplePdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black shadow-xs transition cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{isAr ? 'تصدير PDF مبسط' : 'Export Simple PDF'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Session Notes Input */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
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

      {/* Main Comparison Table */}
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
                  <td colSpan={6} className="py-12 text-center text-slate-400 font-bold">
                    {isAr ? 'لا توجد أصناف مطابقة للعرض.' : 'No matching items to display.'}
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

                      {/* Product / Packaging Artwork Name ONLY (Zero SKU / Option Codes) */}
                      <td className="py-2.5 px-3">
                        <div className="font-extrabold text-slate-900">{prodTitle}</div>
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

                      {/* Expected Closure — Clickable to reveal Clean Day Movements Tooltip */}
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
                              : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-slate-900'
                          }`}
                          title={isAr ? 'اضغط لعرض تفاصيل حركات اليوم' : 'Click to view day movement details'}
                        >
                          <span className="font-mono font-black">{expSmart.text}</span>
                          {dayMovCount > 0 ? (
                            <span className="px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-800 text-[9px] font-mono font-black">
                              {dayMovCount}
                            </span>
                          ) : (
                            <Info className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      </td>

                      {/* Actual Closure Inputs (Empty with Virtual Placeholders + Row Icon-Only Autofill) */}
                      <td className="py-2.5 px-3 text-center bg-teal-50/25">
                        <div className="flex items-center justify-center gap-1.5">
                          <div className="flex flex-col items-center">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              disabled={!canEditCounts}
                              placeholder={String(row.expectedCartons ?? 0)}
                              value={isApproved ? row.actualCartons ?? '' : draftInputs[row.lineKey]?.cartons ?? ''}
                              onChange={(e) => updateLineDraft(row.lineKey, 'cartons', e.target.value)}
                              className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono font-black text-slate-900 placeholder:text-slate-300 placeholder:font-semibold bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
                            />
                            <span className="text-[9px] text-slate-500 font-bold mt-0.5">{row.largeUnitName}</span>
                          </div>

                          {row.packagingRatio > 1 && (
                            <>
                              <span className="text-slate-400 font-bold mb-3">+</span>
                              <div className="flex flex-col items-center">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  disabled={!canEditCounts}
                                  placeholder={String(row.expectedLooseUnits ?? 0)}
                                  value={isApproved ? row.actualLooseUnits ?? '' : draftInputs[row.lineKey]?.looseUnits ?? ''}
                                  onChange={(e) => updateLineDraft(row.lineKey, 'looseUnits', e.target.value)}
                                  className="w-16 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono font-black text-slate-900 placeholder:text-slate-300 placeholder:font-semibold bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
                                />
                                <span className="text-[9px] text-slate-500 font-bold mt-0.5">{row.smallUnit}</span>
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
                        </div>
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

      {/* Portal Clean Day Movements Tooltip on Expected Closure Click */}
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
                  {/* Popover Header */}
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

                  {/* Body: Opening -> Movements -> Closing */}
                  <div className="p-3 space-y-2 text-xs max-h-72 overflow-y-auto">
                    {/* Opening Balance */}
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="font-extrabold text-slate-700">
                        {isAr ? 'رصيد أول اليوم (الافتتاحي)' : 'Day Opening Balance'}
                      </span>
                      <span className="font-mono font-black text-slate-900">{openSmart.text}</span>
                    </div>

                    {/* Chronological Day Movements */}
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

                    {/* Expected Closure Footer */}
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-4 bg-indigo-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-300" />
                <h4 className="font-black text-sm">
                  {isAr ? `اعتماد وتسوية جرد ${selectedDate}` : `Approve & Adjust FG Stocktake (${selectedDate})`}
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
                  ? 'سيتم اعتماد الأرصدة الفعلية المدخلة وتعديل رصيد المنتج التام (FG SSOT) بدءاً من نهاية هذا اليوم، مع إنشاء قيد تسوية تلقائي على حساب مخزون الإنتاج التام (1020203) عند وجود أثر مالي.'
                  : 'Approving updates the FG SSOT ledger balance from end-of-day onward and posts a balanced variance journal entry on 1020203 Finished Goods Inventory when valuation impact is non-zero.'}
              </p>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات الاعتماد (اختياري):' : 'Approval Notes (Optional):'}
                </label>
                <input
                  type="text"
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder={isAr ? 'ملاحظة الإدارة على اعتماد التسوية...' : 'Optional approval memo...'}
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
                {isApproving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isAr ? 'تأكيد الاعتماد النهائي' : 'Confirm Final Approval'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reopen Approved Stocktake Modal */}
      {reopenConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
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
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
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
