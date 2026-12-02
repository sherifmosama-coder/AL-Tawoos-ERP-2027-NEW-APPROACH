import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Tag,
  Search,
  Building2,
  Save,
  AlertCircle,
  Handshake,
  Lock
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import MultiSearchableSelect from './MultiSearchableSelect';
import { resolveBranchDisplayName } from '../salesOrders/salesOrderConstants';
import { isProductPrivateLabel, isProductAllowedForClient } from '../../utils/pricingEngine';
import {
  CONTRACT_BRAND_LINES,
  computeContractLifecycleStatus,
  findOverlappingInvoiceDiscountSchedule,
  generateNextContractCode,
  sanitizeFirestorePayload,
  normalizeDateStr
} from '../../utils/clientContractsEngine';

export default function InvoiceDiscountEditorModal({
  isOpen,
  onClose,
  onSave,
  editingSchedule = null,
  existingSchedules = [],
  contracts = [],
  clients = [],
  products = [],
  isAr = true,
  saving = false
}) {
  const currentYear = new Date().getFullYear();
  const todayStr = normalizeDateStr(new Date());

  const [form, setForm] = useState({
    code: '',
    contractId: '',
    applyToAllBranches: true,
    branchIds: [],
    status: 'active',
    productDiscounts: {},
    notes: ''
  });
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

  const contractsById = useMemo(() => {
    const map = {};
    (contracts || []).forEach((c) => {
      if (c && c.id) map[c.id] = c;
    });
    return map;
  }, [contracts]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setProductSearch('');
    setBulkPct('');
    if (editingSchedule) {
      setForm({
        code: editingSchedule.code || generateNextContractCode(existingSchedules, 'INVD', currentYear),
        contractId: editingSchedule.contractId || '',
        applyToAllBranches: editingSchedule.applyToAllBranches !== false,
        branchIds: Array.isArray(editingSchedule.branchIds) ? editingSchedule.branchIds : [],
        status: editingSchedule.status === 'draft' || editingSchedule.status === 'terminated' ? editingSchedule.status : 'active',
        productDiscounts: { ...(editingSchedule.productDiscounts || {}) },
        notes: editingSchedule.notes || ''
      });
    } else {
      setForm({
        code: generateNextContractCode(existingSchedules, 'INVD', currentYear),
        contractId: '',
        applyToAllBranches: true,
        branchIds: [],
        status: 'active',
        productDiscounts: {},
        notes: ''
      });
    }
  }, [isOpen, editingSchedule, existingSchedules, currentYear]);

  // Parent Contract options (non-draft, non-terminated; active contracts prioritized on top)
  const contractOptions = useMemo(() => {
    const eligible = (contracts || [])
      .filter((c) => {
        if (!c || (c.recordType && c.recordType !== 'contract')) return false;
        const st = String(c.status || '').toLowerCase();
        return st !== 'draft' && st !== 'terminated' && st !== 'cancelled';
      })
      .map((c) => ({
        ...c,
        lifecycleStatus: computeContractLifecycleStatus(c, todayStr)
      }))
      .sort((a, b) => {
        const aAct = a.lifecycleStatus === 'active' ? 1 : 0;
        const bAct = b.lifecycleStatus === 'active' ? 1 : 0;
        if (aAct !== bAct) return bAct - aAct;
        return String(b.startDate || '').localeCompare(String(a.startDate || ''));
      });

    return eligible.map((c) => {
      const cl = clientsById[c.clientId];
      const clientLabel = isAr
        ? (cl?.tradeNameAr || cl?.nameAr || c.clientName || c.clientId)
        : (cl?.tradeNameEn || cl?.tradeNameAr || c.clientNameEn || c.clientName || c.clientId);
      const brandDef = CONTRACT_BRAND_LINES.find((b) => b.id === (c.brandLine || 'tawoos'));
      const brandLabel = isAr ? brandDef?.labelAr : brandDef?.labelEn;
      return {
        value: c.id,
        label: `${c.contractNumber || c.id} • ${clientLabel} (${brandLabel})`,
        sublabel: `${c.startDate || '—'} → ${c.endDate || (isAr ? 'مفتوح' : 'Open')} [${c.lifecycleStatus}]`,
        badgeText: c.lifecycleStatus === 'active' ? (isAr ? 'ساري' : 'Active') : c.lifecycleStatus,
        searchStr: `${c.contractNumber || ''} ${c.id} ${clientLabel} ${brandLabel} ${c.startDate || ''}`.toLowerCase()
      };
    });
  }, [contracts, clientsById, todayStr, isAr]);

  const selectedContract = contractsById[form.contractId] || null;
  const inheritedClientId = selectedContract?.clientId || editingSchedule?.clientId || '';
  const inheritedClient = clientsById[inheritedClientId] || null;
  const inheritedClientName = inheritedClient
    ? (isAr ? (inheritedClient.tradeNameAr || inheritedClient.nameAr || inheritedClient.name) : (inheritedClient.tradeNameEn || inheritedClient.tradeNameAr))
    : (selectedContract?.clientName || editingSchedule?.clientName || '');
  const inheritedBrand = selectedContract?.brandLine || editingSchedule?.brandLine || 'both';
  const inheritedStart = normalizeDateStr(selectedContract?.startDate || editingSchedule?.startDate);
  const inheritedEnd = normalizeDateStr(selectedContract?.endDate || editingSchedule?.endDate);

  // Branch MultiSearchableSelect options
  const branchOptions = useMemo(() => {
    if (!inheritedClient || !Array.isArray(inheritedClient.branches)) return [];
    return inheritedClient.branches.map((br, idx) => {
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
  }, [inheritedClient, isAr]);

  // Live Non-Overlap Validation (max 1 schedule per Contract + Branch scope)
  const overlappingSchedule = useMemo(() => {
    if (!form.contractId) return null;
    if (form.status === 'draft' || form.status === 'terminated') return null;
    return findOverlappingInvoiceDiscountSchedule(
      {
        id: editingSchedule?.id || '__NEW__',
        contractId: form.contractId,
        applyToAllBranches: form.applyToAllBranches,
        branchIds: form.branchIds,
        status: form.status
      },
      existingSchedules
    );
  }, [form, editingSchedule, existingSchedules]);

  // Filter products by parent contract's brandLine & client
  const eligibleProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (products || []).filter((p) => {
      if (p.isActive === false) return false;
      const isPl = isProductPrivateLabel(p);
      if (inheritedBrand === 'tawoos' && isPl) return false;
      if (inheritedBrand === 'private_label' && !isPl) return false;
      if (inheritedClientId && !isProductAllowedForClient(p, inheritedClientId, inheritedClientName)) {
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
  }, [products, inheritedBrand, inheritedClientId, inheritedClientName, productSearch]);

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
    if (!form.contractId || !selectedContract) {
      setError(isAr ? 'يجب ربط جدول خصم الفواتير بعقد عميل أساسي.' : 'A parent Client Contract must be selected.');
      return;
    }
    if (overlappingSchedule) {
      setError(
        isAr
          ? `يوجد جدول خصم فواتير آخر (${overlappingSchedule.code}) لنفس العقد ونطاق الفروع.`
          : `Schedule "${overlappingSchedule.code}" already exists for this Contract & Branch scope.`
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

    const payload = sanitizeFirestorePayload({
      id: editingSchedule?.id || `${form.code.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
      recordType: 'invoice_discount',
      code: form.code.trim(),
      scheduleCode: form.code.trim(),
      contractId: selectedContract.id,
      contractNumber: selectedContract.contractNumber || selectedContract.id,
      clientId: inheritedClientId,
      clientCode: inheritedClient?.code || inheritedClientId,
      clientName: inheritedClient?.tradeNameAr || inheritedClient?.nameAr || inheritedClientName,
      clientNameEn: inheritedClient?.tradeNameEn || inheritedClient?.nameEn || inheritedClientName,
      brandLine: selectedContract.brandLine || 'tawoos',
      applyToAllBranches: Boolean(form.applyToAllBranches),
      branchIds: form.applyToAllBranches ? [] : form.branchIds,
      startDate: inheritedStart,
      endDate: inheritedEnd || null,
      status: form.status || 'active',
      productDiscounts: cleanDiscounts,
      notes: form.notes.trim()
    });

    onSave(payload);
  };

  if (!isOpen) return null;

  const activeSkuCount = Object.keys(form.productDiscounts || {}).length;
  const brandDef = CONTRACT_BRAND_LINES.find((b) => b.id === inheritedBrand) || CONTRACT_BRAND_LINES[0];

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50/80 via-white to-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {editingSchedule?.id
                  ? (isAr ? 'تعديل جدول خصم الفاتورة الثابت' : 'Edit Fixed Invoice Discount Schedule')
                  : (isAr ? 'إضافة جدول خصم فواتير ثابت' : 'New Fixed Invoice Discount Schedule')}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {isAr
                  ? 'مرتبط بعقد العميل ويرث تواريخ السريان ونطاق البراند تلقائياً'
                  : 'Linked directly to a parent Client Contract (inherits dates & brand scope)'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Parent Contract Link & Code */}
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
                  {isAr ? 'العقد المرتبط *' : 'Parent Client Contract *'}
                </label>
                <SearchableSelect
                  options={contractOptions}
                  value={form.contractId}
                  onChange={(cid) => setForm((p) => ({ ...p, contractId: cid, branchIds: [] }))}
                  placeholder={isAr ? '-- اختر العقد المرتبط --' : '-- Select Parent Contract --'}
                  isAr={isAr}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الحالة' : 'Status'}
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                >
                  <option value="active">{isAr ? 'مفعل (يتبع العقد)' : 'Active (Follows Contract)'}</option>
                  <option value="draft">{isAr ? 'مسودة (Draft)' : 'Draft'}</option>
                  <option value="terminated">{isAr ? 'ملغي (Terminated)' : 'Terminated'}</option>
                </select>
              </div>
            </div>

            {/* Inherited Read-Only Contract Banner */}
            {selectedContract && (
              <div className="p-3 rounded-xl bg-white border border-emerald-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1 font-black text-slate-800">
                    <Handshake className="w-4 h-4 text-amber-600" />
                    {inheritedClientName}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[11px]">
                    {isAr ? brandDef.labelAr : brandDef.labelEn}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600">
                    <Lock className="w-3 h-3 text-slate-400" />
                    {inheritedStart} → {inheritedEnd || (isAr ? 'مفتوح' : 'Open')}
                  </span>
                </div>
                <span className="text-[10px] font-bold text-emerald-700">
                  {isAr ? 'التواريخ موروثة ومقفلة على العقد' : 'Dates strictly locked to parent contract'}
                </span>
              </div>
            )}

            {overlappingSchedule && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? `يوجد جدول خصم آخر (${overlappingSchedule.code}) مفعل بالفعل لهذا العقد ونفس نطاق الفروع.`
                    : `Overlaps with existing schedule "${overlappingSchedule.code}" for this contract & branch scope.`}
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
                      {isAr ? 'لا توجد فروع مسجلة للعميل.' : 'No branches registered for this client.'}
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
                  min="0"
                  max="100"
                  step="0.1"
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
                        min="0"
                        max="100"
                        step="0.01"
                        value={val}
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
                  {isAr ? 'لا توجد أصناف مطابقة لنطاق هذا العقد.' : 'No matching products for this contract brand.'}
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
