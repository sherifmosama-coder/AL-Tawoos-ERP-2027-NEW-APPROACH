import React, { useState, useMemo, useEffect } from 'react';
import { getNextSequentialId } from '../../utils/sequentialId';
import { createPortal } from 'react-dom';
import {
  X,
  Save,
  AlertCircle,
  Receipt,
  FileCheck2,
  Coins,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import {
  CONTRACT_BRAND_LINES,
  DEDUCTION_TAX_MODES,
  ETA_INVOICE_STATUSES,
  computeTaxedDeductionAmount,
  sanitizeFirestorePayload,
  sanitizeVoucherDocId,
  normalizeDateStr,
  round2
} from '../../utils/clientContractsEngine';

/**
 * 1. Manual / Ad-Hoc Deduction Modal (X- Codes: opening fees, PPV, adjustments/reversals)
 */
export function ManualDeductionModal({
  isOpen,
  onClose,
  onSave,
  editingDeduction = null,
  existingDeductions = [],
  clients = [],
  isAr = true,
  saving = false
}) {
  const todayStr = normalizeDateStr(new Date());
  const [form, setForm] = useState({
    voucherCode: '',
    clientId: '',
    clientName: '',
    brandLine: 'tawoos',
    description: '',
    usableAfterDate: todayStr,
    baseAmount: '',
    taxMode: 'pre_vat',
    customVatRate: '',
    customWhtRate: '',
    requiresEtaInvoice: false,
    notes: ''
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    if (editingDeduction) {
      setForm({
        voucherCode: editingDeduction.voucherCode || '',
        clientId: editingDeduction.clientId || '',
        clientName: editingDeduction.clientName || '',
        brandLine: editingDeduction.brandLine || 'tawoos',
        description: editingDeduction.description || '',
        usableAfterDate: normalizeDateStr(editingDeduction.usableAfterDate) || todayStr,
        baseAmount: editingDeduction.baseAmount !== undefined ? String(editingDeduction.baseAmount) : '',
        taxMode: editingDeduction.taxMode || 'pre_vat',
        customVatRate:
          editingDeduction.customVatRate !== undefined && editingDeduction.customVatRate !== null && Number(editingDeduction.customVatRate) !== 0
            ? String(editingDeduction.customVatRate)
            : '',
        customWhtRate:
          editingDeduction.customWhtRate !== undefined && editingDeduction.customWhtRate !== null && Number(editingDeduction.customWhtRate) !== 0
            ? String(editingDeduction.customWhtRate)
            : '',
        requiresEtaInvoice: Boolean(editingDeduction.etaInvoice?.required),
        notes: editingDeduction.notes || ''
      });
    } else {
      const manualDeds = (existingDeductions || []).filter((d) => d.sourceType === 'manual');
      setForm({
        voucherCode: getNextSequentialId(manualDeds, { prefix: 'X-MAN-', field: ['voucherCode', 'code', 'id'], pad: 3 }),
        clientId: '',
        clientName: '',
        brandLine: 'tawoos',
        description: '',
        usableAfterDate: todayStr,
        baseAmount: '',
        taxMode: 'pre_vat',
        customVatRate: '',
        customWhtRate: '',
        requiresEtaInvoice: false,
        notes: ''
      });
    }
  }, [isOpen, editingDeduction, existingDeductions, todayStr]);

  const clientOptions = useMemo(() => {
    return (clients || []).map((c) => ({
      value: c.id,
      label: isAr ? (c.tradeNameAr || c.nameAr || c.name || c.id) : (c.tradeNameEn || c.tradeNameAr || c.id),
      sublabel: c.code || c.id,
      searchStr: `${c.code || ''} ${c.id} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''}`.toLowerCase()
    }));
  }, [clients, isAr]);

  const handleClientSelect = (cid) => {
    const cl = (clients || []).find((c) => c.id === cid);
    const clientNum = cl?.code || cid.replace(/[^0-9]/g, '') || cid;
    setForm((prev) => {
      let nextCode = prev.voucherCode;
      if (!editingDeduction && /^X-MAN-\d+$/i.test(prev.voucherCode)) {
        const seq = (existingDeductions || []).filter((d) => d.sourceType === 'manual').length + 1;
        nextCode = `X-${clientNum}-${seq}`;
      }
      return {
        ...prev,
        clientId: cid,
        clientName: cl?.tradeNameAr || cl?.nameAr || cl?.name || '',
        voucherCode: nextCode
      };
    });
  };

  const taxPreview = useMemo(
    () =>
      computeTaxedDeductionAmount(
        parseFloat(form.baseAmount) || 0,
        form.taxMode,
        form.customVatRate,
        form.customWhtRate
      ),
    [form.baseAmount, form.taxMode, form.customVatRate, form.customWhtRate]
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.voucherCode.trim()) {
      setError(isAr ? 'يرجى إدخال كود الخصم اليدوي.' : 'Voucher code is required.');
      return;
    }
    if (!form.clientId) {
      setError(isAr ? 'يرجى اختيار العميل.' : 'Please select a client.');
      return;
    }
    const baseNum = parseFloat(form.baseAmount);
    if (!Number.isFinite(baseNum) || baseNum === 0) {
      setError(isAr ? 'يرجى إدخال قيمة غير صفرية (يمكن إدخال قيمة سالبة للتسويات العكسية).' : 'Enter a non-zero base amount (negative allowed for reversals).');
      return;
    }
    if (!form.description.trim()) {
      setError(isAr ? 'يرجى إدخال شرح / سبب الخصم.' : 'Description is required.');
      return;
    }

    const cl = (clients || []).find((c) => c.id === form.clientId);
    const existingEta = editingDeduction?.etaInvoice || {};
    const requiresEta = Boolean(form.requiresEtaInvoice);

    const payload = sanitizeFirestorePayload({
      id: editingDeduction?.id || sanitizeVoucherDocId(form.voucherCode.trim()),
      recordType: 'deduction',
      sourceType: 'manual',
      voucherCode: form.voucherCode.trim(),
      code: form.voucherCode.trim(),
      clientId: form.clientId,
      clientName: cl?.tradeNameAr || cl?.nameAr || cl?.name || form.clientName || '',
      brandLine: form.brandLine,
      ruleCode: 'X-MANUAL',
      description: form.description.trim(),
      usableAfterDate: form.usableAfterDate || todayStr,
      baseAmount: taxPreview.baseAmount,
      taxMode: form.taxMode,
      customVatRate: form.taxMode === 'custom' ? Number(form.customVatRate || 0) : 0,
      customWhtRate: form.taxMode === 'custom' ? Number(form.customWhtRate || 0) : 0,
      vatRate: taxPreview.vatRate,
      vatAmount: taxPreview.vatAmount,
      whtRate: taxPreview.whtRate,
      whtAmount: taxPreview.whtAmount,
      expectedAmount: taxPreview.expectedAmount,
      settlements: Array.isArray(editingDeduction?.settlements) ? editingDeduction.settlements : [],
      etaInvoice: {
        required: requiresEta,
        status: requiresEta
          ? (existingEta.status && existingEta.status !== 'not_applicable' ? existingEta.status : 'pending')
          : 'not_applicable',
        etaUuid: existingEta.etaUuid || '',
        etaInternalId: existingEta.etaInternalId || '',
        etaInvoiceDate: existingEta.etaInvoiceDate || '',
        etaIssuerTaxId: existingEta.etaIssuerTaxId || '',
        etaTotalAmount: existingEta.etaTotalAmount ?? null,
        notes: existingEta.notes || ''
      },
      notes: form.notes.trim()
    });

    onSave(payload);
  };

  if (!isOpen) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-violet-50/80 via-white to-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-violet-100 border border-violet-200 text-violet-700 flex items-center justify-center">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {editingDeduction
                  ? (isAr ? 'تعديل خصم / تسوية يدوية (X-)' : 'Edit Manual Deduction (X-)')
                  : (isAr ? 'إضافة خصم / رسوم / تسوية يدوية (X-)' : 'New Manual Deduction / Adjustment (X-)')}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {isAr ? 'رسوم فتح فرع، تسويات فروق أسعار، أو إشعارات خصم إضافية' : 'Opening fees, PPV variances, or ad-hoc settlement adjustments'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'كود الخصم اليدوي *' : 'Manual Voucher Code *'}
              </label>
              <input
                type="text"
                value={form.voucherCode}
                disabled={Boolean(editingDeduction)}
                onChange={(e) => setForm((p) => ({ ...p, voucherCode: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono font-bold bg-white disabled:bg-slate-100 border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
              />
            </div>

            <div>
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
                {isAr ? 'البراند' : 'Brand Line'}
              </label>
              <select
                value={form.brandLine}
                onChange={(e) => setForm((p) => ({ ...p, brandLine: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
              >
                {CONTRACT_BRAND_LINES.map((b) => (
                  <option key={b.id} value={b.id}>{isAr ? b.labelAr : b.labelEn}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ الاستحقاق (Usable After)' : 'Usable After Date'}
              </label>
              <input
                type="date"
                value={form.usableAfterDate}
                onChange={(e) => setForm((p) => ({ ...p, usableAfterDate: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'شرح الخصم / البيان *' : 'Description / Reason *'}
            </label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
              placeholder={isAr ? 'مثال: رسوم افتتاح فرع جديد / تسوية فرق خصم شهر نوفمبر' : 'e.g. Store opening fee / November rebate adjustment'}
            />
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'المبلغ الأساسي (قبل الضريبة) *' : 'Base Amount (Pre-VAT) *'}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  value={form.baseAmount}
                  onChange={(e) => setForm((p) => ({ ...p, baseAmount: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
                  placeholder="5000.00 or -489.57"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'المعاملة الضريبية' : 'Tax Treatment'}
                </label>
                <select
                  value={form.taxMode}
                  onChange={(e) => {
                    const m = e.target.value;
                    setForm((p) => ({ ...p, taxMode: m, requiresEtaInvoice: m !== 'pre_vat' }));
                  }}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-violet-500"
                >
                  {DEDUCTION_TAX_MODES.map((tm) => (
                    <option key={tm.id} value={tm.id}>{isAr ? tm.labelAr : tm.labelEn}</option>
                  ))}
                </select>
              </div>
            </div>

            {form.taxMode === 'custom' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">VAT %</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    value={form.customVatRate}
                    onChange={(e) => setForm((p) => ({ ...p, customVatRate: e.target.value }))}
                    placeholder="14"
                    className="w-full px-3 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">WHT %</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    value={form.customWhtRate}
                    onChange={(e) => setForm((p) => ({ ...p, customWhtRate: e.target.value }))}
                    placeholder="1"
                    className="w-full px-3 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className="text-slate-600">{isAr ? 'الأساسي:' : 'Base:'} <strong>{taxPreview.baseAmount.toLocaleString()}</strong></span>
                {taxPreview.vatAmount !== 0 && (
                  <span className="text-emerald-700">+VAT ({taxPreview.vatRate}%): <strong>{taxPreview.vatAmount.toLocaleString()}</strong></span>
                )}
                {taxPreview.whtAmount !== 0 && (
                  <span className="text-amber-700">-WHT ({taxPreview.whtRate}%): <strong>{taxPreview.whtAmount.toLocaleString()}</strong></span>
                )}
              </div>
              <div className="font-mono font-black text-violet-700 text-sm">
                {isAr ? 'الصافي المتوقع:' : 'Expected Net:'} {taxPreview.expectedAmount.toLocaleString()} EGP
              </div>
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.requiresEtaInvoice}
                onChange={(e) => setForm((p) => ({ ...p, requiresEtaInvoice: e.target.checked }))}
                className="w-4 h-4 accent-violet-600 rounded"
              />
              <span className="text-xs font-bold text-slate-700">
                {isAr ? 'يتطلب متابعة فاتورة العميل على منظومة الضرائب (ETA)' : 'Requires tracking Client Tax Invoice on ETA Portal'}
              </span>
            </label>
          </div>
        </form>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer">
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-black shadow-xs cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ البند' : 'Save Deduction')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * 2. Settlement / Collection Reconciliation Modal (records Applied vs Actual Deducted)
 */
export function DeductionSettlementModal({
  isOpen,
  onClose,
  onSave,
  voucher,
  isAr = true,
  saving = false
}) {
  const todayStr = normalizeDateStr(new Date());
  const [settlements, setSettlements] = useState([]);
  const [newEntry, setNewEntry] = useState({
    date: todayStr,
    collectionRef: '',
    invoiceRefs: '',
    appliedAmount: '',
    actualDeducted: '',
    notes: ''
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !voucher) return;
    setError('');
    setSettlements(Array.isArray(voucher.settlements) ? [...voucher.settlements] : []);
    const rem = round2(Number(voucher.remainingAmount ?? voucher.expectedAmount ?? 0));
    setNewEntry({
      date: todayStr,
      collectionRef: '',
      invoiceRefs: '',
      appliedAmount: '',
      actualDeducted: '',
      notes: ''
    });
  }, [isOpen, voucher, todayStr]);

  if (!isOpen || !voucher) return null;

  const totalApplied = round2(settlements.reduce((s, x) => s + (Number(x.appliedAmount) || 0), 0));
  const totalActual = round2(settlements.reduce((s, x) => s + (Number(x.actualDeducted) || 0), 0));
  const remaining = round2(Number(voucher.expectedAmount || 0) - totalApplied);
  const entryDiff = round2((parseFloat(newEntry.actualDeducted) || 0) - (parseFloat(newEntry.appliedAmount) || 0));

  const handleAddSettlement = () => {
    setError('');
    const appAmt = parseFloat(newEntry.appliedAmount);
    const actAmt = parseFloat(newEntry.actualDeducted);
    if (!Number.isFinite(appAmt) || appAmt === 0) {
      setError(isAr ? 'يرجى إدخال قيمة التسوية المطبقة.' : 'Applied amount is required.');
      return;
    }
    const entry = {
      id: `SET-${Date.now()}`,
      date: newEntry.date || todayStr,
      collectionRef: newEntry.collectionRef.trim(),
      invoiceRefs: newEntry.invoiceRefs.trim(),
      appliedAmount: round2(appAmt),
      actualDeducted: round2(Number.isFinite(actAmt) ? actAmt : appAmt),
      variance: round2((Number.isFinite(actAmt) ? actAmt : appAmt) - appAmt),
      notes: newEntry.notes.trim()
    };
    const nextList = [...settlements, entry];
    setSettlements(nextList);
    setNewEntry({
      date: todayStr,
      collectionRef: '',
      invoiceRefs: '',
      appliedAmount: '',
      actualDeducted: '',
      notes: ''
    });
  };

  const handleRemoveSettlement = (id) => {
    setSettlements((prev) => prev.filter((s) => s.id !== id));
  };

  const handlePersist = () => {
    const payload = sanitizeFirestorePayload({
      ...voucher,
      id: voucher.id || sanitizeVoucherDocId(voucher.voucherCode),
      recordType: 'deduction',
      settlements
    });
    delete payload.isPersisted;
    onSave(payload);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50/80 via-white to-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isAr ? 'تسوية ومطابقة خصم التحصيل' : 'Reconcile Deduction Settlement'}
              </h3>
              <p className="text-xs font-mono text-slate-500 font-bold">
                {voucher.voucherCode} — {voucher.clientName}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Summary strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{isAr ? 'المستحق التعاقدي' : 'Expected'}</div>
              <div className="text-base font-black font-mono text-slate-900">{Number(voucher.expectedAmount || 0).toLocaleString()} EGP</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] font-bold text-emerald-700">{isAr ? 'تم خصمه / تسويته (PAID)' : 'Applied (PAID)'}</div>
              <div className="text-base font-black font-mono text-emerald-800">{totalApplied.toLocaleString()} EGP</div>
              {Math.abs(totalActual - totalApplied) >= 0.01 && (
                <div className="text-[10px] font-bold text-rose-600 font-mono">
                  {isAr ? 'الفعلي:' : 'Actual:'} {totalActual.toLocaleString()}
                </div>
              )}
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-[11px] font-bold text-amber-700">{isAr ? 'المتبقي المفتوح' : 'Remaining'}</div>
              <div className="text-base font-black font-mono text-amber-900">{remaining.toLocaleString()} EGP</div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Add Settlement Form */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="text-xs font-black text-slate-800">{isAr ? 'إضافة حركة تسوية / تحصيل جديدة' : 'Record New Collection Deduction'}</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'تاريخ التحصيل' : 'Date'}</label>
                <input
                  type="date"
                  value={newEntry.date}
                  onChange={(e) => setNewEntry((p) => ({ ...p, date: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'مرجع التحصيل (CC-#)' : 'Collection Ref'}</label>
                <input
                  type="text"
                  value={newEntry.collectionRef}
                  onChange={(e) => setNewEntry((p) => ({ ...p, collectionRef: e.target.value }))}
                  placeholder="CC-008"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'أرقام الفواتير المربوطة' : 'Invoice Refs'}</label>
                <input
                  type="text"
                  value={newEntry.invoiceRefs}
                  onChange={(e) => setNewEntry((p) => ({ ...p, invoiceRefs: e.target.value }))}
                  placeholder="9882, 9889"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'المعتمد من البند (بقيمة)' : 'Expected Applied'}</label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  value={newEntry.appliedAmount}
                  onChange={(e) => setNewEntry((p) => ({ ...p, appliedAmount: e.target.value }))}
                  placeholder={remaining !== 0 ? String(remaining) : '0.00'}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'المخصوم فعلياً من العميل' : 'Actual Deducted'}</label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  value={newEntry.actualDeducted}
                  onChange={(e) => setNewEntry((p) => ({ ...p, actualDeducted: e.target.value }))}
                  placeholder={remaining !== 0 ? String(remaining) : '0.00'}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">{isAr ? 'ملاحظات' : 'Notes'}</label>
                <input
                  type="text"
                  value={newEntry.notes}
                  onChange={(e) => setNewEntry((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              {Math.abs(entryDiff) >= 0.01 ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {isAr ? `فرق مطابقة: ${entryDiff.toLocaleString()} ج.م` : `Variance: ${entryDiff.toLocaleString()} EGP`}
                </span>
              ) : (
                <span className="text-[11px] text-emerald-700 font-bold">
                  {isAr ? 'مطابق للقيمة المعتمدة' : 'Matches expected portion'}
                </span>
              )}
              <button
                type="button"
                onClick={handleAddSettlement}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إدراج التسوية' : 'Add Entry'}</span>
              </button>
            </div>
          </div>

          {/* Existing Settlements Table */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="py-2 px-3 text-start">{isAr ? 'المرجع / الفواتير' : 'Ref / Invoices'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'المعتمد' : 'Applied'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'المخصوم فعلياً' : 'Actual'}</th>
                  <th className="py-2 px-3 text-end">{isAr ? 'الفرق' : 'Diff'}</th>
                  <th className="py-2 px-3 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settlements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">
                      {isAr ? 'لا توجد تسويات مسجلة بعد.' : 'No settlements recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  settlements.map((s) => {
                    const diff = round2((Number(s.actualDeducted) || 0) - (Number(s.appliedAmount) || 0));
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono">{s.date}</td>
                        <td className="py-2 px-3">
                          <div className="font-mono font-bold text-slate-800">{s.collectionRef || '—'}</div>
                          {s.invoiceRefs && <div className="text-[10px] text-slate-500 font-mono">{s.invoiceRefs}</div>}
                        </td>
                        <td className="py-2 px-3 text-end font-mono font-bold">{Number(s.appliedAmount || 0).toLocaleString()}</td>
                        <td className="py-2 px-3 text-end font-mono font-bold">{Number(s.actualDeducted || 0).toLocaleString()}</td>
                        <td className={`py-2 px-3 text-end font-mono font-bold ${Math.abs(diff) >= 0.01 ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {diff.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <button type="button" onClick={() => handleRemoveSettlement(s.id)} className="text-rose-500 hover:text-rose-700 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer">
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handlePersist}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black shadow-xs cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ التسويات' : 'Save Settlements')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * 3. Client ETA Portal Tax Invoice Tracking Modal
 */
export function DeductionEtaInvoiceModal({
  isOpen,
  onClose,
  onSave,
  voucher,
  isAr = true,
  saving = false
}) {
  const [eta, setEta] = useState({
    required: true,
    status: 'pending',
    etaUuid: '',
    etaInternalId: '',
    etaInvoiceDate: '',
    etaIssuerTaxId: '',
    etaTotalAmount: '',
    notes: ''
  });

  useEffect(() => {
    if (!isOpen || !voucher) return;
    const src = voucher.etaInvoice || {};
    setEta({
      required: src.required !== false,
      status: src.status || 'pending',
      etaUuid: src.etaUuid || '',
      etaInternalId: src.etaInternalId || '',
      etaInvoiceDate: src.etaInvoiceDate || '',
      etaIssuerTaxId: src.etaIssuerTaxId || '',
      etaTotalAmount: src.etaTotalAmount !== null && src.etaTotalAmount !== undefined ? String(src.etaTotalAmount) : '',
      notes: src.notes || ''
    });
  }, [isOpen, voucher]);

  if (!isOpen || !voucher) return null;

  const etaAmtNum = parseFloat(eta.etaTotalAmount);
  const expected = Number(voucher.expectedAmount || 0);
  const hasAmountMismatch = Number.isFinite(etaAmtNum) && Math.abs(etaAmtNum - expected) >= 0.5;

  const handleSubmit = (e) => {
    e.preventDefault();
    const payload = sanitizeFirestorePayload({
      ...voucher,
      id: voucher.id || sanitizeVoucherDocId(voucher.voucherCode),
      recordType: 'deduction',
      etaInvoice: {
        required: eta.status !== 'not_applicable',
        status: eta.status,
        etaUuid: eta.etaUuid.trim(),
        etaInternalId: eta.etaInternalId.trim(),
        etaInvoiceDate: eta.etaInvoiceDate || '',
        etaIssuerTaxId: eta.etaIssuerTaxId.trim(),
        etaTotalAmount: Number.isFinite(etaAmtNum) ? round2(etaAmtNum) : null,
        notes: eta.notes.trim()
      }
    });
    delete payload.isPersisted;
    onSave(payload);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-sky-50/80 via-white to-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 border border-sky-200 text-sky-700 flex items-center justify-center">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isAr ? 'متابعة فاتورة العميل على منظومة الضرائب (ETA)' : 'Track Client ETA Portal Invoice'}
              </h3>
              <p className="text-xs font-mono font-bold text-slate-500">
                {voucher.voucherCode} — {expected.toLocaleString()} EGP
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'حالة الفاتورة على المنظومة' : 'ETA Invoice Status'}
            </label>
            <select
              value={eta.status}
              onChange={(e) => setEta((p) => ({ ...p, status: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
            >
              {ETA_INVOICE_STATUSES.map((st) => (
                <option key={st.id} value={st.id}>{isAr ? st.labelAr : st.labelEn}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'الرقم الداخلي لفاتورة العميل' : 'ETA Internal ID'}
              </label>
              <input
                type="text"
                value={eta.etaInternalId}
                onChange={(e) => setEta((p) => ({ ...p, etaInternalId: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                placeholder="INV-CLI-2026-014"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ الفاتورة بالمنظومة' : 'ETA Issue Date'}
              </label>
              <input
                type="date"
                value={eta.etaInvoiceDate}
                onChange={(e) => setEta((p) => ({ ...p, etaInvoiceDate: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'الرقم التعريفي بالمنظومة (ETA UUID)' : 'ETA UUID'}
            </label>
            <input
              type="text"
              value={eta.etaUuid}
              onChange={(e) => setEta((p) => ({ ...p, etaUuid: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
              placeholder="e.g. 8F3A..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'التسجيل الضريبي لمُصدر الفاتورة' : 'Issuer Tax Registration ID'}
              </label>
              <input
                type="text"
                value={eta.etaIssuerTaxId}
                onChange={(e) => setEta((p) => ({ ...p, etaIssuerTaxId: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                placeholder="100-200-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'إجمالي قيمة فاتورة المنظومة (EGP)' : 'ETA Total Amount (EGP)'}
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                value={eta.etaTotalAmount}
                onChange={(e) => setEta((p) => ({ ...p, etaTotalAmount: e.target.value }))}
                placeholder={expected !== 0 ? String(expected) : '0.00'}
                className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          {hasAmountMismatch ? (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {isAr
                  ? `تحذير: قيمة فاتورة المنظومة (${etaAmtNum.toLocaleString()}) تختلف عن المتوقع (${expected.toLocaleString()})`
                  : `Mismatch: ETA amount (${etaAmtNum.toLocaleString()}) differs from expected (${expected.toLocaleString()})`}
              </span>
            </div>
          ) : Number.isFinite(etaAmtNum) ? (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'قيمة فاتورة المنظومة مطابقة لقيمة البند' : 'ETA amount matches voucher expected amount'}</span>
            </div>
          ) : null}

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات المراجعة الضريبية' : 'Verification Notes'}
            </label>
            <textarea
              rows={2}
              value={eta.notes}
              onChange={(e) => setEta((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
            />
          </div>
        </form>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer">
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-black shadow-xs cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ بيانات ETA' : 'Save ETA Tracking')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
