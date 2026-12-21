import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Tag,
  Search,
  Building2,
  Save,
  AlertCircle
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import MultiSearchableSelect from './MultiSearchableSelect';
import { resolveBranchDisplayName } from '../salesOrders/salesOrderConstants';
import { isProductPrivateLabel, isProductAllowedForClient } from '../../utils/pricingEngine';
import {
  computeContractLifecycleStatus,
  findOverlappingInvoiceDiscountSchedule,
  generateNextContractCode,
  shiftDateByDays,
  sanitizeFirestorePayload,
  normalizeDateStr
} from '../../utils/clientContractsEngine';

export default function InvoiceDiscountEditorModal({
  isOpen,
  onClose,
  onSave,
  editingSchedule = null,
  renewSourceSchedule = null,
  existingSchedules = [],
  clients = [],
  products = [],
  isAr = true,
  saving = false
}) {
  const currentYear = new Date().getFullYear();
  const todayStr = normalizeDateStr(new Date());

  const [form, setForm] = useState({
    code: '',
    clientId: '',
    clientName: '',
    applyToAllBranches: true,
    branchIds: [],
    startDate: `${currentYear}-01-01`,
    endDate: `${currentYear}-12-31`,
    statusOverride: 'auto',
    productDiscounts: {},
    notes: ''
  });
  const [autoClosePrevious, setAutoClosePrevious] = useState(true);
  const [productSearch, setProductSearch] = useState('');
  const [bulkPct, setBulkPct] = useState('');
  const [error, setError] = useState('');

  const clientsById = useMemo(() => {
    const map = {};
    (clients || []).forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [clients]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setProductSearch('');
    setBulkPct('');
    setAutoClosePrevious(Boolean(renewSourceSchedule));

    if (editingSchedule) {
      const rawStatus = String(editingSchedule.status || '').toLowerCase();
      const statusOverride =
        rawStatus === 'draft' || rawStatus === 'terminated' || rawStatus === 'cancelled'
          ? rawStatus === 'cancelled'
            ? 'terminated'
            : rawStatus
          : 'auto';

      setForm({
        code: editingSchedule.code || generateNextContractCode(existingSchedules, 'INVD', currentYear),
        clientId: editingSchedule.clientId || '',
        clientName: editingSchedule.clientName || '',
        applyToAllBranches: editingSchedule.applyToAllBranches !== false,
        branchIds: Array.isArray(editingSchedule.branchIds) ? editingSchedule.branchIds : [],
        startDate: normalizeDateStr(editingSchedule.startDate) || `${currentYear}-01-01`,
        endDate: normalizeDateStr(editingSchedule.endDate) || '',
        statusOverride,
        productDiscounts: { ...(editingSchedule.productDiscounts || {}) },
        notes: editingSchedule.notes || ''
      });
    } else {
      setForm({
        code: generateNextContractCode(existingSchedules, 'INVD', currentYear),
        clientId: '',
        clientName: '',
        applyToAllBranches: true,
        branchIds: [],
        startDate: `${currentYear}-01-01`,
        endDate: `${currentYear}-12-31`,
        statusOverride: 'auto',
        productDiscounts: {},
        notes: ''
      });
    }
  }, [isOpen, editingSchedule, renewSourceSchedule, existingSchedules, currentYear]);

  const clientOptions = useMemo(() => {
    return (clients || []).map((c) => {
      const label = isAr
        ? (c.tradeNameAr || c.nameAr || c.name || c.id)
        : (c.tradeNameEn || c.nameEn || c.tradeNameAr || c.id);
      return {
        value: c.id,
        label,
        sublabel: c.code || c.id,
        searchStr: `${c.code || ''} ${c.id} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''} ${c.name || ''}`.toLowerCase()
      };
    });
  }, [clients, isAr]);

  const selectedClient = clientsById[form.clientId] || null;
  const selectedClientName = selectedClient
    ? (isAr
        ? (selectedClient.tradeNameAr || selectedClient.nameAr || selectedClient.name || '')
        : (selectedClient.tradeNameEn || selectedClient.tradeNameAr || ''))
    : form.clientName || '';

  const branchOptions = useMemo(() => {
    if (!selectedClient || !Array.isArray(selectedClient.branches)) return [];
    return selectedClient.branches.map((br, idx) => {
      const brId = br.id || `br_${idx}`;
      const displayName =
        resolveBranchDisplayName(br, isAr) ||
        br.nameAr ||
        br.nameEn ||
        br.name ||
        (br.isMain ? (isAr ? 'الفرع الرئيسي' : 'Main Branch') : brId);
      const subParts = [br.region, br.address].filter(Boolean);
      return {
        value: brId,
        label: displayName,
        sublabel: subParts.join(' • '),
        searchStr: `${displayName} ${br.nameAr || ''} ${br.nameEn || ''} ${br.region || ''}`.toLowerCase()
      };
    });
  }, [selectedClient, isAr]);

  const derivedLifecycleStatus = useMemo(() => {
    return computeContractLifecycleStatus(
      {
        startDate: form.startDate,
        endDate: form.endDate || null,
        status: form.statusOverride === 'auto' ? 'active' : form.statusOverride
      },
      todayStr
    );
  }, [form.startDate, form.endDate, form.statusOverride, todayStr]);

  // Renewal auto-close detection
  const renewOverlapDetected = useMemo(() => {
    if (!renewSourceSchedule || !form.clientId || !form.startDate) return false;
    if (form.statusOverride === 'draft' || form.statusOverride === 'terminated') return false;
    const hit = findOverlappingInvoiceDiscountSchedule(
      {
        id: editingSchedule?.id || '__NEW__',
        clientId: form.clientId,
        applyToAllBranches: form.applyToAllBranches,
        branchIds: form.branchIds,
        startDate: form.startDate,
        endDate: form.endDate || null,
        status: 'active'
      },
      [renewSourceSchedule]
    );
    return Boolean(hit);
  }, [renewSourceSchedule, editingSchedule, form]);

  const proposedPrevEndDate = useMemo(() => {
    if (!form.startDate) return '';
    return shiftDateByDays(form.startDate, -1);
  }, [form.startDate]);

  const canAutoClosePrev = Boolean(
    renewOverlapDetected &&
      autoClosePrevious &&
      proposedPrevEndDate &&
      (!renewSourceSchedule?.startDate || proposedPrevEndDate >= normalizeDateStr(renewSourceSchedule.startDate))
  );

  // Live Strict Non-Overlap Validation (Client + Branch scope + Date period)
  const overlappingSchedule = useMemo(() => {
    if (!form.clientId || !form.startDate) return null;
    if (form.statusOverride === 'draft' || form.statusOverride === 'terminated') return null;
    const ignoreIds = canAutoClosePrev && renewSourceSchedule?.id ? [renewSourceSchedule.id] : [];
    return findOverlappingInvoiceDiscountSchedule(
      {
        id: editingSchedule?.id || '__NEW__',
        clientId: form.clientId,
        applyToAllBranches: form.applyToAllBranches,
        branchIds: form.branchIds,
        startDate: form.startDate,
        endDate: form.endDate || null,
        status: 'active'
      },
      existingSchedules,
      ignoreIds
    );
  }, [form, editingSchedule, existingSchedules, canAutoClosePrev, renewSourceSchedule]);

  // Brand-agnostic product list (filtered only by active flag, client exclusivity, and search)
  const eligibleProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (products || []).filter((p) => {
      if (p.isActive === false) return false;
      if (form.clientId && !isProductAllowedForClient(p, form.clientId, selectedClientName)) {
        return false;
      }
      if (!q) return true;
      return (
        (p.nameAr || '').toLowerCase().includes(q) ||
        (p.nameEn || '').toLowerCase().includes(q) ||
        (p.code || '').toLowerCase().includes(q) ||
        (p.id || '').toLowerCase().includes(q)
      );
    });
  }, [products, form.clientId, selectedClientName, productSearch]);

  const handleClientSelect = (cid) => {
    const cl = clientsById[cid] || null;
    const cname = cl
      ? (isAr ? (cl.tradeNameAr || cl.nameAr || cl.name || '') : (cl.tradeNameEn || cl.tradeNameAr || ''))
      : '';
    setForm((prev) => ({
      ...prev,
      clientId: cid,
      clientName: cname,
      branchIds: []
    }));
  };

  const handleProductPctChange = (prodId, rawVal) => {
    setForm((prev) => {
      const nextMap = { ...prev.productDiscounts };
      if (rawVal === '' || rawVal === null) {
        delete nextMap[prodId];
      } else {
        const num = parseFloat(rawVal);
        if (Number.isFinite(num) && num > 0) {
          nextMap[prodId] = Math.min(100, num);
        } else {
          delete nextMap[prodId];
        }
      }
      return { ...prev, productDiscounts: nextMap };
    });
  };

  const handleApplyBulk = () => {
    const num = parseFloat(bulkPct);
    if (!Number.isFinite(num) || num < 0 || num > 100) return;
    setForm((prev) => {
      const nextMap = { ...prev.productDiscounts };
      eligibleProducts.forEach((p) => {
        if (num > 0) nextMap[p.id] = num;
        else delete nextMap[p.id];
      });
      return { ...prev, productDiscounts: nextMap };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.code.trim()) {
      setError(isAr ? 'يرجى إدخال كود جدول الخصم.' : 'Schedule code is required.');
      return;
    }
    if (!form.clientId) {
      setError(isAr ? 'يرجى اختيار العميل.' : 'Client is required.');
      return;
    }
    if (!form.startDate) {
      setError(isAr ? 'يرجى تحديد تاريخ بدء السريان.' : 'Start date is required.');
      return;
    }
    if (form.endDate && form.endDate < form.startDate) {
      setError(isAr ? 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء.' : 'End date must be on or after start date.');
      return;
    }
    if (overlappingSchedule) {
      setError(
        isAr
          ? `تعارض فترات: يتداخل هذا الجدول مع الجدول "${overlappingSchedule.code}" (${overlappingSchedule.startDate || '—'} → ${overlappingSchedule.endDate || 'مفتوح'}) لنفس العميل ونطاق الفروع.`
          : `Period Overlap: Collides with schedule "${overlappingSchedule.code}" (${overlappingSchedule.startDate || '—'} → ${overlappingSchedule.endDate || 'Open'}) for this Client & Branch scope.`
      );
      return;
    }
    if (!form.applyToAllBranches && form.branchIds.length === 0) {
      setError(isAr ? 'يرجى تحديد فرع واحد على الأقل أو تفعيل الخصم لكل الفروع.' : 'Select at least one branch or enable Apply to All Branches.');
      return;
    }

    const cleanDiscounts = {};
    Object.entries(form.productDiscounts || {}).forEach(([pid, val]) => {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        cleanDiscounts[pid] = Math.min(100, n);
      }
    });

    if (Object.keys(cleanDiscounts).length === 0) {
      setError(isAr ? 'يرجى إدخال نسبة خصم لمنتج واحد على الأقل.' : 'Please enter a discount percentage for at least one product.');
      return;
    }

    const schedulePayload = sanitizeFirestorePayload({
      id: editingSchedule?.id || `${form.code.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
      recordType: 'invoice_discount',
      code: form.code.trim(),
      scheduleCode: form.code.trim(),
      contractId: null,
      contractNumber: null,
      brandLine: null,
      clientId: form.clientId,
      clientCode: selectedClient?.code || form.clientId,
      clientName: selectedClient?.tradeNameAr || selectedClient?.nameAr || selectedClientName,
      clientNameEn: selectedClient?.tradeNameEn || selectedClient?.nameEn || selectedClientName,
      applyToAllBranches: Boolean(form.applyToAllBranches),
      branchIds: form.applyToAllBranches ? [] : form.branchIds,
      startDate: form.startDate,
      endDate: form.endDate || null,
      status: derivedLifecycleStatus,
      productDiscounts: cleanDiscounts,
      notes: form.notes.trim()
    });

    const closePreviousSchedule =
      canAutoClosePrev && renewSourceSchedule?.id
        ? { id: renewSourceSchedule.id, endDate: proposedPrevEndDate }
        : null;

    onSave({ schedulePayload, closePreviousSchedule });
  };

  if (!isOpen) return null;

  const activeSkuCount = Object.keys(form.productDiscounts || {}).length;
  const statusBadgeStyles = {
    active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    scheduled: 'bg-sky-50 text-sky-700 border-sky-200',
    expired: 'bg-amber-50 text-amber-800 border-amber-200',
    draft: 'bg-slate-100 text-slate-600 border-slate-200',
    terminated: 'bg-rose-50 text-rose-700 border-rose-200'
  };

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50/80 via-white to-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-black text-slate-900">
                  {editingSchedule?.id
                    ? (isAr ? 'تعديل جدول خصم الفواتير التلقائي' : 'Edit Fixed Invoice Discount Schedule')
                    : renewSourceSchedule
                      ? (isAr ? 'تجديد جدول خصم فواتير' : 'Renew Fixed Invoice Discount Schedule')
                      : (isAr ? 'إضافة جدول خصم فواتير تلقائي' : 'New Fixed Invoice Discount Schedule')}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${statusBadgeStyles[derivedLifecycleStatus] || statusBadgeStyles.draft}`}>
                  {derivedLifecycleStatus.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium">
                {isAr
                  ? 'خصومات % تلقائية على الفاتورة لكل صنف لعميل / فروع محددة بفترة زمنية صارمة (بدون ارتباط بعقد أو براند)'
                  : 'Automatic per-product % discounts for client/branches within strict non-overlapping dates (independent of brand or contract)'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Client, Dates & Lifecycle */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'كود الجدول *' : 'Schedule Code *'}
                </label>
                <input
                  type="text"
                  value={form.code}
                  onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                  placeholder="INVD-2026-001"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'العميل *' : 'Client *'}
                </label>
                <SearchableSelect
                  options={clientOptions}
                  value={form.clientId}
                  onChange={handleClientSelect}
                  placeholder={isAr ? '-- اختر العميل --' : '-- Select Client --'}
                  isAr={isAr}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'وضع الحالة' : 'Lifecycle Mode'}
                </label>
                <select
                  value={form.statusOverride}
                  onChange={(e) => setForm((p) => ({ ...p, statusOverride: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                >
                  <option value="auto">{isAr ? 'تلقائي حسب التاريخ (Auto)' : 'Auto-Derived from Dates'}</option>
                  <option value="draft">{isAr ? 'مسودة (Draft)' : 'Draft'}</option>
                  <option value="terminated">{isAr ? 'ملغي / منهي (Terminated)' : 'Terminated'}</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ بدء السريان *' : 'Start Date *'}
                </label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ الانتهاء (اتركه فارغاً للمفتوح)' : 'End Date (Blank = Open)'}
                </label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {renewOverlapDetected && renewSourceSchedule && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
                <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoClosePrevious}
                    onChange={(e) => setAutoClosePrevious(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                  <span>
                    {isAr
                      ? `إغلاق الجدول السابق (${renewSourceSchedule.code}) تلقائياً بتاريخ ${proposedPrevEndDate}`
                      : `Auto-close previous schedule (${renewSourceSchedule.code}) on ${proposedPrevEndDate}`}
                  </span>
                </label>
              </div>
            )}

            {overlappingSchedule && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? `تعارض فترات: يتداخل هذا الجدول مع "${overlappingSchedule.code}" (${overlappingSchedule.startDate || '—'} → ${overlappingSchedule.endDate || 'مفتوح'}). يُسمح بجدول واحد فقط بدون تداخل لنفس العميل ونطاق الفروع.`
                    : `Period Overlap: Collides with "${overlappingSchedule.code}" (${overlappingSchedule.startDate || '—'} → ${overlappingSchedule.endDate || 'Open'}) for this Client & Branch scope.`}
                </span>
              </div>
            )}

            {/* Branch Scope */}
            <div className="space-y-2 pt-1">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.applyToAllBranches}
                  onChange={(e) => setForm((p) => ({ ...p, applyToAllBranches: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-600 rounded"
                />
                <span className="text-xs font-bold text-slate-700">
                  {isAr ? 'يطبق على جميع فروع العميل (خصم لكل الفروع)' : 'Apply to all client branches'}
                </span>
              </label>

              {!form.applyToAllBranches && (
                <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-2">
                  <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    <span>{isAr ? 'حدد الفروع المشمولة بهذا الجدول:' : 'Select eligible branches:'}</span>
                  </div>
                  {branchOptions.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {form.clientId
                        ? (isAr ? 'لا توجد فروع مسجلة للعميل.' : 'No branches registered for this client.')
                        : (isAr ? 'اختر العميل أولاً لعرض الفروع.' : 'Select a client first to view branches.')}
                    </p>
                  ) : (
                    <MultiSearchableSelect
                      options={branchOptions}
                      values={form.branchIds}
                      onChange={(vals) => setForm((p) => ({ ...p, branchIds: vals }))}
                      placeholder={isAr ? 'اختر الفروع...' : 'Select branches...'}
                      isAr={isAr}
                      accentColor="indigo"
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Product Matrix */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden bg-white">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={isAr ? 'بحث في الأصناف بالاسم أو الكود...' : 'Search products by name or code...'}
                  className="w-full ps-9 pe-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="0.5"
                  value={bulkPct}
                  onChange={(e) => setBulkPct(e.target.value)}
                  placeholder="%"
                  className="w-20 px-2.5 py-1.5 text-xs font-mono font-bold text-center bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleApplyBulk}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition cursor-pointer"
                >
                  {isAr ? 'تطبيق على المعروض' : 'Apply to Visible'}
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {eligibleProducts.map((p) => {
                const isPl = isProductPrivateLabel(p);
                const val = form.productDiscounts?.[p.id] ?? '';
                const hasDisc = Number(val) > 0;
                return (
                  <div
                    key={p.id}
                    className={`px-3.5 py-2 flex items-center justify-between gap-3 ${
                      hasDisc ? 'bg-emerald-50/40' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-slate-400 shrink-0">
                        {p.code || p.id}
                      </span>
                      <span className="text-xs font-bold text-slate-800 truncate">
                        {isAr ? p.nameAr : (p.nameEn || p.nameAr)}
                      </span>
                      {isPl && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                          PL
                        </span>
                      )}
                    </div>
                    <div className="relative w-28 shrink-0">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        max="100"
                        step="0.5"
                        value={val === 0 || val === '0' ? '' : val}
                        onChange={(e) => handleProductPctChange(p.id, e.target.value)}
                        placeholder="0.00"
                        className="w-full px-2.5 py-1.5 text-center font-mono text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                      />
                      <span className="absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                        %
                      </span>
                    </div>
                  </div>
                );
              })}
              {eligibleProducts.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-400">
                  {isAr ? 'لا توجد أصناف مطابقة للبحث أو العميل.' : 'No matching products.'}
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات' : 'Notes'}
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
              placeholder={isAr ? 'ملاحظات إضافية...' : 'Optional notes...'}
            />
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2.5">
          <span className="text-xs font-bold text-emerald-700">
            {isAr ? `عدد الأصناف بخصم: ${activeSkuCount}` : `${activeSkuCount} discounted SKUs`}
          </span>
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer">
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={saving || Boolean(overlappingSchedule)}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black shadow-xs cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ جدول الخصم' : 'Save Schedule')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
