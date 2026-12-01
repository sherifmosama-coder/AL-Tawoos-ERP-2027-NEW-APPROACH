import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Tag,
  Search,
  Building2,
  Calendar,
  Percent,
  Save,
  AlertCircle,
  CheckCircle2,
  Sparkles
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import { isProductPrivateLabel, isProductAllowedForClient } from '../../utils/pricingEngine';
import {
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
  clients = [],
  products = [],
  isAr = true,
  saving = false
}) {
  const currentYear = new Date().getFullYear();
  const [form, setForm] = useState({
    code: '',
    clientId: '',
    clientName: '',
    applyToAllBranches: true,
    branchIds: [],
    startDate: `${currentYear}-01-01`,
    endDate: `${currentYear}-12-31`,
    status: 'active',
    productDiscounts: {},
    notes: ''
  });
  const [productSearch, setProductSearch] = useState('');
  const [bulkPct, setBulkPct] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setProductSearch('');
    setBulkPct('');
    if (editingSchedule) {
      setForm({
        code: editingSchedule.code || generateNextContractCode(existingSchedules, 'INVD', currentYear),
        clientId: editingSchedule.clientId || '',
        clientName: editingSchedule.clientName || '',
        applyToAllBranches: editingSchedule.applyToAllBranches !== false,
        branchIds: Array.isArray(editingSchedule.branchIds) ? editingSchedule.branchIds : [],
        startDate: normalizeDateStr(editingSchedule.startDate) || `${currentYear}-01-01`,
        endDate: normalizeDateStr(editingSchedule.endDate) || '',
        status: editingSchedule.status || 'active',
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
        status: 'active',
        productDiscounts: {},
        notes: ''
      });
    }
  }, [isOpen, editingSchedule, existingSchedules, currentYear]);

  const clientOptions = useMemo(() => {
    return (clients || []).map((c) => {
      const label = isAr ? (c.tradeNameAr || c.nameAr || c.name || c.id) : (c.tradeNameEn || c.nameEn || c.tradeNameAr || c.id);
      return {
        value: c.id,
        label,
        sublabel: c.code || c.id,
        searchStr: `${c.code || ''} ${c.id} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''} ${c.name || ''}`.toLowerCase()
      };
    });
  }, [clients, isAr]);

  const selectedClient = useMemo(
    () => (clients || []).find((c) => c.id === form.clientId) || null,
    [clients, form.clientId]
  );

  const clientBranches = useMemo(() => {
    if (!selectedClient || !Array.isArray(selectedClient.branches)) return [];
    return selectedClient.branches;
  }, [selectedClient]);

  const eligibleProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (products || []).filter((p) => {
      if (p.isActive === false) return false;
      if (form.clientId && !isProductAllowedForClient(p, form.clientId, form.clientName)) {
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
  }, [products, form.clientId, form.clientName, productSearch]);

  const handleClientSelect = (cid) => {
    const cl = (clients || []).find((c) => c.id === cid);
    const cname = cl ? (isAr ? (cl.tradeNameAr || cl.nameAr || cl.name || '') : (cl.tradeNameEn || cl.tradeNameAr || '')) : '';
    setForm((prev) => ({
      ...prev,
      clientId: cid,
      clientName: cname,
      branchIds: []
    }));
  };

  const toggleBranch = (branchId) => {
    setForm((prev) => {
      const exists = prev.branchIds.includes(branchId);
      return {
        ...prev,
        branchIds: exists ? prev.branchIds.filter((b) => b !== branchId) : [...prev.branchIds, branchId]
      };
    });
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

  const handleApplyBulk = (onlyTawoos = false) => {
    const num = parseFloat(bulkPct);
    if (!Number.isFinite(num) || num < 0 || num > 100) return;
    setForm((prev) => {
      const nextMap = { ...prev.productDiscounts };
      eligibleProducts.forEach((p) => {
        if (onlyTawoos && isProductPrivateLabel(p)) return;
        if (num > 0) {
          nextMap[p.id] = num;
        } else {
          delete nextMap[p.id];
        }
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
      setError(isAr ? 'يرجى اختيار العميل.' : 'Please select a client.');
      return;
    }
    if (!form.startDate) {
      setError(isAr ? 'يرجى تحديد تاريخ البدء.' : 'Start date is required.');
      return;
    }
    if (form.endDate && form.endDate < form.startDate) {
      setError(isAr ? 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء.' : 'End date must be on or after start date.');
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

    const cl = (clients || []).find((c) => c.id === form.clientId);
    const resolvedName = cl?.tradeNameAr || cl?.nameAr || cl?.name || form.clientName || '';
    const resolvedNameEn = cl?.tradeNameEn || cl?.nameEn || resolvedName;

    const payload = sanitizeFirestorePayload({
      id: editingSchedule?.id || `${form.code.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
      recordType: 'invoice_discount',
      code: form.code.trim(),
      scheduleCode: form.code.trim(),
      clientId: form.clientId,
      clientCode: cl?.code || form.clientId,
      clientName: resolvedName,
      clientNameEn: resolvedNameEn,
      applyToAllBranches: Boolean(form.applyToAllBranches),
      branchIds: form.applyToAllBranches ? [] : form.branchIds,
      startDate: form.startDate,
      endDate: form.endDate || null,
      status: form.status || 'active',
      productDiscounts: cleanDiscounts,
      notes: form.notes.trim()
    });

    onSave(payload);
  };

  if (!isOpen) return null;

  const activeSkuCount = Object.keys(form.productDiscounts || {}).length;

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
                  ? 'يُطبق تلقائياً على بنود أوامر البيع والفواتير الضريبية (شلال الخصم: ترويجي ← عقد ← يدوي)'
                  : 'Automatically applied on Sales Orders & Tax Invoices (Waterfall: Promo → Contract → Manual)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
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

          {/* Metadata Grid */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                {isAr ? 'الحالة' : 'Status'}
              </label>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
              >
                <option value="active">{isAr ? 'ساري (Active)' : 'Active'}</option>
                <option value="draft">{isAr ? 'مسودة (Draft)' : 'Draft'}</option>
                <option value="expired">{isAr ? 'منتهي (Expired)' : 'Expired'}</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'ساري من *' : 'Start Date *'}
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
                {isAr ? 'ساري حتى' : 'End Date'}
              </label>
              <input
                type="date"
                value={form.endDate}
                onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="sm:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-300 cursor-pointer w-full">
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
            </div>
          </div>

          {/* Specific Branches Picker */}
          {!form.applyToAllBranches && (
            <div className="p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-200 space-y-2">
              <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-indigo-600" />
                <span>{isAr ? 'حدد الفروع المشمولة بالخصم:' : 'Select eligible branches:'}</span>
              </div>
              {clientBranches.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {isAr ? 'لا توجد فروع مسجلة لهذا العميل.' : 'No branches registered for this client.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {clientBranches.map((br, i) => {
                    const brId = br.id || `br_${i}`;
                    const checked = form.branchIds.includes(brId);
                    const brName = isAr ? (br.nameAr || br.name || brId) : (br.nameEn || br.nameAr || br.name || brId);
                    return (
                      <button
                        key={brId}
                        type="button"
                        onClick={() => toggleBranch(brId)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          checked
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                        }`}
                      >
                        <CheckCircle2 className={`w-3.5 h-3.5 ${checked ? 'opacity-100' : 'opacity-30'}`} />
                        <span>{brName}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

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
                  onClick={() => handleApplyBulk(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition cursor-pointer"
                >
                  {isAr ? 'تطبيق على الطاووس' : 'Apply Tawoos'}
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyBulk(false)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-[11px] font-bold transition cursor-pointer"
                >
                  {isAr ? 'تطبيق على المعروض' : 'Apply Visible'}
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
                  {isAr ? 'لا توجد أصناف مطابقة.' : 'No matching products found.'}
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
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 transition cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black shadow-xs transition cursor-pointer"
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
