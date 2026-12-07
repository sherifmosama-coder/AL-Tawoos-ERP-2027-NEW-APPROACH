import React, { useState, useEffect, useMemo } from 'react';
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
  Sparkles,
  History,
  X,
  Loader2,
  ClipboardCheck,
  Ban,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import {
  buildDailyStocktakeTemplateLines,
  splitSmallQtyToCartonsAndLoose,
  roundQty,
} from '../utils/fgStockEngine';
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

function formatClosureConcise(smallQty, ratio, largeUnitName, smallUnit, isAr) {
  const r = Math.max(1, Number(ratio) || 1);
  const small = roundQty(smallQty);
  const { cartons, looseUnits } = splitSmallQtyToCartonsAndLoose(small, r);
  if (r <= 1) {
    return `${cartons.toLocaleString()} ${largeUnitName || (isAr ? 'وحدة' : 'Unit')}`;
  }
  if (Math.abs(looseUnits) < 0.01) {
    return `${cartons.toLocaleString()} ${largeUnitName}`;
  }
  return `${cartons.toLocaleString()} ${largeUnitName} + ${looseUnits.toLocaleString()} ${smallUnit}`;
}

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

  // Editable draft counts keyed by lineKey -> { cartons, looseUnits, notes }
  const [draftInputs, setDraftInputs] = useState({});
  const [sessionNotes, setSessionNotes] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [lineFilter, setLineFilter] = useState('all');
  const [onlyDiscrepant, setOnlyDiscrepant] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [reopenConfirmOpen, setReopenConfirmOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [isReopening, setIsReopening] = useState(false);
  const [fallbackPrintOpen, setFallbackPrintOpen] = useState(false);

  const stocktakeId = `FG-ST-${selectedDate.replace(/-/g, '')}`;
  const savedDoc = useMemo(
    () => (fgStocktakes || []).find((s) => s.id === stocktakeId || s.stocktakeDate === selectedDate) || null,
    [fgStocktakes, stocktakeId, selectedDate]
  );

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

  // Build baseline expected closure lines for selectedDate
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

  // Synchronize draftInputs whenever selectedDate or savedDoc changes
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
      if (existingLine) {
        next[k] = {
          cartons: existingLine.actualCartons ?? 0,
          looseUnits: existingLine.actualLooseUnits ?? 0,
          notes: existingLine.notes || '',
        };
      } else {
        next[k] = {
          cartons: line.expectedCartons ?? 0,
          looseUnits: line.expectedLooseUnits ?? 0,
          notes: '',
        };
      }
    });

    setDraftInputs(next);
    setSessionNotes(savedDoc?.notes || '');
    setApproveConfirmOpen(false);
    setApprovalNotes('');
    setReopenConfirmOpen(false);
    setReopenReason('');
  }, [selectedDate, savedDoc?.id, savedDoc?.updatedAt, isApproved]);

  // Merge baseline expected + current draft actuals + live variances
  const computedRows = useMemo(() => {
    const baseList = isApproved && savedDoc?.lines?.length > 0 ? savedDoc.lines : templateLines;
    return baseList.map((base) => {
      const k = base.lineKey || `${base.skuCode}::${base.optionSuffix || 'A'}`;
      const ratio = Math.max(1, Number(base.packagingRatio) || 1);

      if (isApproved) {
        return { ...base, lineKey: k };
      }

      const draft = draftInputs[k] || {
        cartons: base.expectedCartons ?? 0,
        looseUnits: base.expectedLooseUnits ?? 0,
        notes: '',
      };
      const cartons = Number(draft.cartons) || 0;
      const looseUnits = ratio > 1 ? Number(draft.looseUnits) || 0 : 0;
      const actualSmallQty = roundQty(cartons * ratio + looseUnits);
      const actualLargeQty = roundQty(actualSmallQty / ratio);
      const expectedSmallQty = roundQty(base.expectedSmallQty || 0);
      const expectedLargeQty = roundQty(base.expectedLargeQty ?? expectedSmallQty / ratio);
      const varianceSmall = roundQty(actualSmallQty - expectedSmallQty);
      const varianceLarge = roundQty(varianceSmall / ratio);
      const isDiscrepant = Math.abs(varianceSmall) > 0.001;
      const avgCostPerSmall = Number(base.avgCostPerSmall || 0);
      const varianceValue = Math.round(varianceSmall * avgCostPerSmall * 100) / 100;

      return {
        ...base,
        lineKey: k,
        expectedSmallQty,
        expectedLargeQty,
        actualCartons: roundQty(cartons),
        actualLooseUnits: roundQty(looseUnits),
        actualSmallQty,
        actualLargeQty,
        varianceSmall,
        varianceLarge,
        isDiscrepant,
        varianceValue,
        notes: draft.notes || '',
      };
    });
  }, [isApproved, savedDoc, templateLines, draftInputs]);

  const stats = useMemo(() => {
    let discrepancyCount = 0;
    let surplusCount = 0;
    let shortageCount = 0;
    let surplusValue = 0;
    let shortageValue = 0;
    computedRows.forEach((r) => {
      if (r.isDiscrepant) {
        discrepancyCount += 1;
        if (r.varianceSmall > 0) {
          surplusCount += 1;
          surplusValue += Math.max(0, Number(r.varianceValue) || 0);
        } else {
          shortageCount += 1;
          shortageValue += Math.abs(Math.min(0, Number(r.varianceValue) || 0));
        }
      }
    });
    return {
      totalLines: computedRows.length,
      discrepancyCount,
      surplusCount,
      shortageCount,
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
      if (onlyDiscrepant && !r.isDiscrepant) return false;
      if (q) {
        const hay = `${r.skuCode} ${r.skuNameAr} ${r.skuNameEn} ${r.optionCode} ${r.optionNameAr} ${r.optionNameEn}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [computedRows, lineFilter, onlyDiscrepant, searchTerm]);

  const updateLineDraft = (lineKey, field, val) => {
    if (!canEditCounts) return;
    setDraftInputs((prev) => ({
      ...prev,
      [lineKey]: {
        ...(prev[lineKey] || { cartons: 0, looseUnits: 0, notes: '' }),
        [field]: field === 'notes' ? val : val === '' ? '' : Math.max(0, Number(val) || 0),
      },
    }));
  };

  const handleMatchAllExpected = () => {
    if (!canEditCounts) return;
    const next = {};
    computedRows.forEach((r) => {
      const expSplit = splitSmallQtyToCartonsAndLoose(r.expectedSmallQty, r.packagingRatio);
      next[r.lineKey] = {
        cartons: expSplit.cartons,
        looseUnits: expSplit.looseUnits,
        notes: draftInputs[r.lineKey]?.notes || '',
      };
    });
    setDraftInputs(next);
  };

  const handleClearAllActuals = () => {
    if (!canEditCounts) return;
    const next = {};
    computedRows.forEach((r) => {
      next[r.lineKey] = {
        cartons: 0,
        looseUnits: 0,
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
        lines: computedRows,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      const st = res?.data?.stocktake;
      toast.success(
        st?.discrepancyCount > 0
          ? isAr
            ? `تم حفظ الجرد (${st.id}) مع رصد ${st.discrepancyCount} بند به فروقات بانتظار اعتماد الأدمن.`
            : `Saved ${st.id} with ${st.discrepancyCount} flagged discrepancies pending admin approval.`
          : isAr
          ? `تم حفظ جرد (${st?.id}) — جميع الأرصدة متطابقة تماماً ✓`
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
    setIsApproving(true);
    try {
      // Save latest draft first if not yet created or adjusted locally
      if (!savedDoc) {
        const saveFn = httpsCallable(functions, 'inventorySaveFgDailyStocktake');
        await saveFn({
          stocktakeDate: selectedDate,
          notes: sessionNotes,
          lines: computedRows,
          currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
        });
      }
      const approveFn = httpsCallable(functions, 'inventoryApproveFgDailyStocktake');
      await approveFn({
        stocktakeId,
        approvalNotes,
        lines: computedRows,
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

  // Export Simple Clean A4 PDF via Print Window (with inline fallback modal)
  const buildSimplePdfDocumentHtml = () => {
    const dir = isAr ? 'rtl' : 'ltr';
    const companyName = isAr
      ? companyProfile.tradeNameAr || companyProfile.legalName || 'مصنع الطاووس'
      : companyProfile.tradeNameEn || companyProfile.legalName || 'Al-Tawoos ERP';
    const statusLabel = isApproved
      ? isAr ? 'معتمد من الإدارة' : 'Admin Approved'
      : savedDoc?.status === 'discrepancy_pending' || stats.discrepancyCount > 0
      ? isAr ? `بانتظار مراجعة الفروقات (${stats.discrepancyCount})` : `Discrepancies Flagged (${stats.discrepancyCount})`
      : isAr ? 'متطابق' : 'Matched';

    const rowsHtml = computedRows
      .map((row, idx) => {
        const prodTitle = isAr ? row.skuNameAr : row.skuNameEn || row.skuNameAr;
        const optTitle = row.hasMultiOptions
          ? isAr
            ? row.optionNameAr || row.optionCode
            : row.optionNameEn || row.optionCode
          : '';
        const expText = formatClosureConcise(
          row.expectedSmallQty,
          row.packagingRatio,
          row.largeUnitName,
          row.smallUnit,
          isAr
        );
        const actText = formatClosureConcise(
          row.actualSmallQty,
          row.packagingRatio,
          row.largeUnitName,
          row.smallUnit,
          isAr
        );
        const diffMark = row.isDiscrepant
          ? `<span class="diff-badge ${row.varianceSmall > 0 ? 'surplus' : 'shortage'}">${row.varianceSmall > 0 ? '+' : ''}${row.varianceLarge} ${escapeHtml(row.largeUnitName)}</span>`
          : `<span class="diff-ok">✓</span>`;

        return `
          <tr class="${row.isDiscrepant ? 'row-discrepant' : ''}">
            <td class="num">${idx + 1}</td>
            <td>
              <div class="item-title">${escapeHtml(prodTitle)}</div>
              ${optTitle ? `<div class="item-opt">${escapeHtml(optTitle)} <span class="mono">(${escapeHtml(row.optionCode)})</span></div>` : `<div class="item-code mono">${escapeHtml(row.skuCode)}</div>`}
            </td>
            <td class="closure expected">
              <div class="qty-main">${escapeHtml(expText)}</div>
              <div class="qty-sub mono">${Number(row.expectedSmallQty || 0).toLocaleString()} ${escapeHtml(row.smallUnit)}</div>
            </td>
            <td class="closure actual">
              <div class="qty-main">${escapeHtml(actText)}</div>
              <div class="qty-sub mono">${Number(row.actualSmallQty || 0).toLocaleString()} ${escapeHtml(row.smallUnit)} ${diffMark}</div>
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
  .item-code { font-size: 9.5px; color: #64748b; margin-top: 1px; }
  .qty-main { font-weight: 800; font-size: 11.5px; }
  .qty-sub { font-size: 9.5px; color: #475569; margin-top: 2px; }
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
      <div class="mono" style="margin-top:3px;color:#475569;">${escapeHtml(stocktakeId)}</div>
    </div>
    <div class="meta">
      <div><strong>${isAr ? 'التاريخ:' : 'Date:'}</strong> <span class="mono">${escapeHtml(selectedDate)}</span></div>
      <div><strong>${isAr ? 'الحالة:' : 'Status:'}</strong> ${escapeHtml(statusLabel)}</div>
      <div><strong>${isAr ? 'القائم بالجرد:' : 'Prepared By:'}</strong> ${escapeHtml(savedDoc?.updatedBy || currentUser?.nameAr || currentUser?.name || '—')}</div>
      ${savedDoc?.approvedBy ? `<div><strong>${isAr ? 'اعتماد الإدارة:' : 'Approved By:'}</strong> ${escapeHtml(savedDoc.approvedBy)}</div>` : ''}
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th class="num">#</th>
        <th>${isAr ? 'الصنف (أو خيار التعبئة)' : 'Product (or Packaging Option)'}</th>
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
                <span>{isAr ? 'يوم عطلة أسبوعية (جمعة/سبت) — مسموح في حالات التشغيل الإضافي' : 'Weekend (Fri/Sat) — Overtime Count Allowed'}</span>
              </span>
            )}
            <span className="font-mono text-[11px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg">
              {stocktakeId}
            </span>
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
                    ? `مرصود ${stats.discrepancyCount} فرق بانتظار المراجعة والاعتماد`
                    : `${stats.discrepancyCount} Discrepancy Flagged — Pending Admin`}
                </span>
              </span>
            ) : savedDoc ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-black">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>{isAr ? 'محفوظ ومتطابق بالكامل ✓' : 'Saved & Matched ✓'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold">
                <ClipboardCheck className="h-4 w-4 text-slate-500" />
                <span>{isAr ? 'جرد جديد (غير محفوظ بعد)' : 'New Draft (Not Saved)'}</span>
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
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{d.slice(5)}</span>
                {st === 'approved' && <ShieldCheck className="h-3 w-3" />}
                {st === 'discrepancy_pending' && <AlertTriangle className="h-3 w-3" />}
                {st === 'matched' && <Check className="h-3 w-3" />}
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
                placeholder={isAr ? 'بحث باسم المنتج، الكود، أو خيار التعبئة...' : 'Search product, SKU, or option...'}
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
              onClick={() => setOnlyDiscrepant((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                onlyDiscrepant
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
              }`}
            >
              {isAr ? `الفروقات فقط (${stats.discrepancyCount})` : `Discrepancies Only (${stats.discrepancyCount})`}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditCounts && (
              <>
                <button
                  type="button"
                  onClick={handleMatchAllExpected}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
                  title={isAr ? 'ضبط جميع الكميات الفعلية لتطابق المتوقع' : 'Reset all actual counts to expected'}
                >
                  {isAr ? 'مطابقة الكل للمتوقع' : 'Reset to Expected'}
                </button>
                <button
                  type="button"
                  onClick={handleClearAllActuals}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  {isAr ? 'تصفير الفعلي' : 'Zero Actuals'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveStocktake}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>{savedDoc ? (isAr ? 'تعديل وحفظ الجرد' : 'Update Stocktake') : (isAr ? 'حفظ الجرد اليومي' : 'Save Stocktake')}</span>
                </button>
              </>
            )}

            {!isApproved && canApproveStocktake && (
              <button
                type="button"
                onClick={() => setApproveConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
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
                <th className="py-3 px-3 text-start">{isAr ? 'الصنف / خيار التعبئة' : 'Product / Packaging Option'}</th>
                <th className="py-3 px-3 text-center bg-slate-800">{isAr ? 'الإقفال المتوقع' : 'Expected Closure'}</th>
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
                  const optTitle = row.hasMultiOptions
                    ? isAr
                      ? row.optionNameAr || row.optionCode
                      : row.optionNameEn || row.optionCode
                    : '';
                  const cat = categoryMap[row.productionLine];

                  return (
                    <tr
                      key={row.lineKey}
                      className={
                        row.isDiscrepant
                          ? row.varianceSmall < 0
                            ? 'bg-rose-50/45'
                            : 'bg-sky-50/45'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 px-3 text-center font-mono text-slate-400 font-bold">{idx + 1}</td>

                      {/* Product / Packaging Option */}
                      <td className="py-2.5 px-3">
                        <div className="font-extrabold text-slate-900">{prodTitle}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
                          {optTitle ? (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                              {optTitle} ({row.optionCode})
                            </span>
                          ) : (
                            <span className="font-mono text-slate-500">{row.skuCode}</span>
                          )}
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-mono font-bold">
                            1 × {row.packagingRatio} {row.smallUnit}
                          </span>
                          {cat && (
                            <span className="text-slate-400 font-semibold">
                              {isAr ? cat.nameAr : cat.nameEn}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Expected Closure */}
                      <td className="py-2.5 px-3 text-center bg-slate-50/70">
                        <div className="font-mono font-black text-slate-900">
                          {formatClosureConcise(row.expectedSmallQty, row.packagingRatio, row.largeUnitName, row.smallUnit, isAr)}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {Number(row.expectedSmallQty || 0).toLocaleString()} {row.smallUnit}
                        </div>
                      </td>

                      {/* Actual Closure Inputs (Cartons + Loose) */}
                      <td className="py-2.5 px-3 text-center bg-teal-50/25">
                        <div className="flex items-center justify-center gap-1.5">
                          <div className="flex flex-col items-center">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              disabled={!canEditCounts}
                              value={isApproved ? row.actualCartons : draftInputs[row.lineKey]?.cartons ?? ''}
                              onChange={(e) => updateLineDraft(row.lineKey, 'cartons', e.target.value)}
                              className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono font-black text-slate-900 bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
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
                                  value={isApproved ? row.actualLooseUnits : draftInputs[row.lineKey]?.looseUnits ?? ''}
                                  onChange={(e) => updateLineDraft(row.lineKey, 'looseUnits', e.target.value)}
                                  className="w-16 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono font-black text-slate-900 bg-white focus:border-teal-600 outline-none disabled:bg-slate-100"
                                />
                                <span className="text-[9px] text-slate-500 font-bold mt-0.5">{row.smallUnit}</span>
                              </div>
                            </>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-teal-800 font-bold mt-0.5">
                          = {Number(row.actualSmallQty || 0).toLocaleString()} {row.smallUnit}
                        </div>
                      </td>

                      {/* Variance & Flag */}
                      <td className="py-2.5 px-3 text-center">
                        {!row.isDiscrepant ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-black">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{isAr ? 'متطابق' : 'Matched'}</span>
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-black font-mono ${
                                row.varianceSmall < 0
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : 'bg-sky-100 text-sky-800 border-sky-300'
                              }`}
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>
                                {row.varianceLarge > 0 ? '+' : ''}
                                {row.varianceLarge} {row.largeUnitName}
                              </span>
                            </span>
                            <div className="text-[10px] font-mono font-bold text-slate-600">
                              ({row.varianceSmall > 0 ? '+' : ''}
                              {row.varianceSmall} {row.smallUnit})
                            </div>
                          </div>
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
