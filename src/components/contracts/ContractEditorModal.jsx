import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Handshake,
  Calendar,
  CreditCard,
  Building2,
  Percent,
  CheckCircle2,
  AlertCircle,
  Save,
  Sparkles,
  FileCheck2
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import {
  CONTRACT_BRAND_LINES,
  DUE_DATE_ANCHORS,
  DEDUCTION_TAX_MODES,
  CONTRACT_RULE_DEFINITIONS,
  generateNextContractCode,
  sanitizeFirestorePayload,
  normalizeDateStr
} from '../../utils/clientContractsEngine';

const buildEmptyRules = () => {
  const map = {};
  CONTRACT_RULE_DEFINITIONS.forEach((def) => {
    map[def.key] = {
      value: '',
      taxMode: 'pre_vat',
      customVatRate: 14,
      customWhtRate: 1,
      requiresEtaInvoice: false
    };
  });
  return map;
};

export default function ContractEditorModal({
  isOpen,
  onClose,
  onSave,
  editingContract = null,
  existingContracts = [],
  clients = [],
  isAr = true,
  saving = false
}) {
  const currentYear = new Date().getFullYear();

  const [form, setForm] = useState({
    contractNumber: '',
    clientId: '',
    clientName: '',
    brandLine: 'tawoos',
    startDate: `${currentYear}-01-01`,
    endDate: `${currentYear}-12-31`,
    status: 'active',
    deducts1PctWht: true,
    creditDays: 30,
    dueDateAnchor: 'invoice_date',
    payoutDayRule: '',
    centralSupplyBranchIds: [],
    rules: buildEmptyRules(),
    notes: ''
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    if (editingContract) {
      const mergedRules = buildEmptyRules();
      const srcRules = editingContract.rules || {};
      CONTRACT_RULE_DEFINITIONS.forEach((def) => {
        if (srcRules[def.key]) {
          mergedRules[def.key] = {
            value: srcRules[def.key].value !== undefined && srcRules[def.key].value !== null ? String(srcRules[def.key].value) : '',
            taxMode: srcRules[def.key].taxMode || 'pre_vat',
            customVatRate: Number(srcRules[def.key].customVatRate ?? 14),
            customWhtRate: Number(srcRules[def.key].customWhtRate ?? 1),
            requiresEtaInvoice: Boolean(srcRules[def.key].requiresEtaInvoice)
          };
        }
      });
      setForm({
        contractNumber: editingContract.contractNumber || generateNextContractCode(existingContracts, 'CNT', currentYear),
        clientId: editingContract.clientId || '',
        clientName: editingContract.clientName || '',
        brandLine: editingContract.brandLine || 'tawoos',
        startDate: normalizeDateStr(editingContract.startDate) || `${currentYear}-01-01`,
        endDate: normalizeDateStr(editingContract.endDate) || '',
        status: editingContract.status || 'active',
        deducts1PctWht: editingContract.deducts1PctWht !== false,
        creditDays: Number(editingContract.creditDays ?? 30),
        dueDateAnchor: editingContract.dueDateAnchor || 'invoice_date',
        payoutDayRule: editingContract.payoutDayRule || '',
        centralSupplyBranchIds: Array.isArray(editingContract.centralSupplyBranchIds)
          ? editingContract.centralSupplyBranchIds
          : [],
        rules: mergedRules,
        notes: editingContract.notes || ''
      });
    } else {
      setForm({
        contractNumber: generateNextContractCode(existingContracts, 'CNT', currentYear),
        clientId: '',
        clientName: '',
        brandLine: 'tawoos',
        startDate: `${currentYear}-01-01`,
        endDate: `${currentYear}-12-31`,
        status: 'active',
        deducts1PctWht: true,
        creditDays: 30,
        dueDateAnchor: 'invoice_date',
        payoutDayRule: '',
        centralSupplyBranchIds: [],
        rules: buildEmptyRules(),
        notes: ''
      });
    }
  }, [isOpen, editingContract, existingContracts, currentYear]);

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

  const handleClientSelect = (cid) => {
    const cl = (clients || []).find((c) => c.id === cid);
    const cname = cl ? (isAr ? (cl.tradeNameAr || cl.nameAr || cl.name || '') : (cl.tradeNameEn || cl.tradeNameAr || '')) : '';
    setForm((prev) => ({
      ...prev,
      clientId: cid,
      clientName: cname,
      centralSupplyBranchIds: []
    }));
  };

  const toggleCsBranch = (branchId) => {
    setForm((prev) => {
      const exists = prev.centralSupplyBranchIds.includes(branchId);
      return {
        ...prev,
        centralSupplyBranchIds: exists
          ? prev.centralSupplyBranchIds.filter((b) => b !== branchId)
          : [...prev.centralSupplyBranchIds, branchId]
      };
    });
  };

  const updateRuleField = (ruleKey, field, val) => {
    setForm((prev) => {
      const current = prev.rules[ruleKey] || {};
      const next = { ...current, [field]: val };
      if (field === 'taxMode') {
        next.requiresEtaInvoice = val !== 'pre_vat';
      }
      return {
        ...prev,
        rules: {
          ...prev.rules,
          [ruleKey]: next
        }
      };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.contractNumber.trim()) {
      setError(isAr ? 'يرجى إدخال رقم العقد.' : 'Contract number is required.');
      return;
    }
    if (!form.clientId) {
      setError(isAr ? 'يرجى اختيار العميل.' : 'Please select a client.');
      return;
    }
    if (!form.startDate) {
      setError(isAr ? 'يرجى تحديد تاريخ بدء العقد.' : 'Contract start date is required.');
      return;
    }
    if (form.endDate && form.endDate < form.startDate) {
      setError(isAr ? 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء.' : 'End date must be on or after start date.');
      return;
    }

    const cleanRules = {};
    CONTRACT_RULE_DEFINITIONS.forEach((def) => {
      const r = form.rules[def.key];
      const numVal = parseFloat(r?.value);
      if (Number.isFinite(numVal) && numVal > 0) {
        cleanRules[def.key] = {
          value: numVal,
          taxMode: r.taxMode || 'pre_vat',
          customVatRate: r.taxMode === 'custom' ? Number(r.customVatRate || 0) : 0,
          customWhtRate: r.taxMode === 'custom' ? Number(r.customWhtRate || 0) : 0,
          requiresEtaInvoice: Boolean(r.requiresEtaInvoice)
        };
      }
    });

    if (cleanRules['M%-CS'] && form.centralSupplyBranchIds.length === 0 && clientBranches.length > 0) {
      setError(
        isAr
          ? 'تم تفعيل خصم التوريد المركزي (M%-CS) — يرجى تحديد فرع واحد على الأقل ضمن فروع التوريد المركزي.'
          : 'Central Supply % rule (M%-CS) is set — please select at least one Central Supply branch.'
      );
      return;
    }

    const cl = (clients || []).find((c) => c.id === form.clientId);
    const resolvedName = cl?.tradeNameAr || cl?.nameAr || cl?.name || form.clientName || '';
    const resolvedNameEn = cl?.tradeNameEn || cl?.nameEn || resolvedName;

    const payload = sanitizeFirestorePayload({
      id: editingContract?.id || `${form.contractNumber.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
      recordType: 'contract',
      contractNumber: form.contractNumber.trim(),
      code: form.contractNumber.trim(),
      clientId: form.clientId,
      clientCode: cl?.code || form.clientId,
      clientName: resolvedName,
      clientNameEn: resolvedNameEn,
      brandLine: form.brandLine,
      startDate: form.startDate,
      endDate: form.endDate || null,
      status: form.status || 'active',
      deducts1PctWht: Boolean(form.deducts1PctWht),
      creditDays: Math.max(0, Math.floor(Number(form.creditDays) || 0)),
      dueDateAnchor: form.dueDateAnchor || 'invoice_date',
      payoutDayRule: form.payoutDayRule.trim(),
      centralSupplyBranchIds: form.centralSupplyBranchIds,
      rules: cleanRules,
      notes: form.notes.trim()
    });

    onSave(payload);
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-amber-50/80 via-white to-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center">
              <Handshake className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {editingContract?.id
                  ? (isAr ? 'تعديل عقد عميل' : 'Edit Client Contract')
                  : (isAr ? 'تحرير عقد عميل جديد' : 'New Client Contract')}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {isAr
                  ? 'تعريف شروط الائتمان، التحصيل، وقواعد الخصومات التعاقدية (الشهري / الربع سنوي / السنوي)'
                  : 'Configure credit terms, payout schedule, and recurring off-invoice deduction rules'}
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

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Identity & Period */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 border-b border-slate-200 pb-2">
              <Calendar className="w-4 h-4 text-amber-600" />
              <span>{isAr ? 'بيانات العقد الأساسية ونطاق البراند والفترة' : 'Contract Identity, Brand Line & Period'}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'رقم العقد *' : 'Contract Number *'}
                </label>
                <input
                  type="text"
                  value={form.contractNumber}
                  onChange={(e) => setForm((p) => ({ ...p, contractNumber: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  placeholder="CNT-2026-001"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'العميل الرئيسي *' : 'Parent Client *'}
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
                  {isAr ? 'نطاق المنتجات (Brand)' : 'Brand Line Scope'}
                </label>
                <select
                  value={form.brandLine}
                  onChange={(e) => setForm((p) => ({ ...p, brandLine: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                >
                  {CONTRACT_BRAND_LINES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {isAr ? b.labelAr : b.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ بدء العقد *' : 'Start Date *'}
                </label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ الانتهاء (اختياري للمفتوح)' : 'End Date (Optional)'}
                </label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'حالة العقد' : 'Contract Status'}
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                >
                  <option value="active">{isAr ? 'ساري (Active)' : 'Active'}</option>
                  <option value="draft">{isAr ? 'مسودة (Draft)' : 'Draft'}</option>
                  <option value="expired">{isAr ? 'منتهي (Expired)' : 'Expired'}</option>
                  <option value="terminated">{isAr ? 'ملغي / منهي (Terminated)' : 'Terminated'}</option>
                </select>
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-300 cursor-pointer w-full">
                  <input
                    type="checkbox"
                    checked={form.deducts1PctWht}
                    onChange={(e) => setForm((p) => ({ ...p, deducts1PctWht: e.target.checked }))}
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                  <span className="text-xs font-bold text-slate-700">
                    {isAr ? 'العميل يخصم 1% أ.ت.ص' : 'Deducts 1% WHT'}
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Section 2: Credit & Collection Terms */}
          <div className="p-4 rounded-2xl bg-sky-50/50 border border-sky-200/80 space-y-3">
            <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 border-b border-sky-200/70 pb-2">
              <CreditCard className="w-4 h-4 text-sky-600" />
              <span>{isAr ? 'شروط الائتمان وجدولة التحصيلات المستقبلية' : 'Credit Terms & Future Collection Forecast Rules'}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'فترة الائتمان (بالأيام)' : 'Credit Period (Days)'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.creditDays}
                  onChange={(e) => setForm((p) => ({ ...p, creditDays: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'يبدأ احتساب الاستحقاق من' : 'Due Date Anchor'}
                </label>
                <select
                  value={form.dueDateAnchor}
                  onChange={(e) => setForm((p) => ({ ...p, dueDateAnchor: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                >
                  {DUE_DATE_ANCHORS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {isAr ? a.labelAr : a.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'قاعدة يوم الصرف / التحويل' : 'Payout Day Rule / Notes'}
                </label>
                <input
                  type="text"
                  value={form.payoutDayRule}
                  onChange={(e) => setForm((p) => ({ ...p, payoutDayRule: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                  placeholder={isAr ? 'مثال: أول يوم خميس بعد يوم 21 / الثلاثاء' : 'e.g. Every Tuesday / 1st Thu after 21st'}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Central Supply Branches */}
          {clientBranches.length > 0 && (
            <div className="p-4 rounded-2xl bg-indigo-50/40 border border-indigo-200/80 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-indigo-600" />
                  <span>{isAr ? 'فروع التوريد المركزي (لحساب خصم M%-CS)' : 'Central Supply Branches (for M%-CS rule)'}</span>
                </h4>
                <span className="text-[11px] font-bold text-indigo-700">
                  {form.centralSupplyBranchIds.length} / {clientBranches.length} {isAr ? 'محدد' : 'selected'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {clientBranches.map((br, i) => {
                  const brId = br.id || `br_${i}`;
                  const checked = form.centralSupplyBranchIds.includes(brId);
                  const brName = isAr ? (br.nameAr || br.name || brId) : (br.nameEn || br.nameAr || br.name || brId);
                  return (
                    <button
                      key={brId}
                      type="button"
                      onClick={() => toggleCsBranch(brId)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        checked
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      <CheckCircle2 className={`w-3.5 h-3.5 ${checked ? 'opacity-100' : 'opacity-30'}`} />
                      <span>{brName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 4: Off-Invoice Deduction Rules (10 structured slots) */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <Percent className="w-4 h-4 text-emerald-600" />
                <span>{isAr ? 'قواعد خصومات العقد الدورية (خارج الفاتورة)' : 'Periodic Off-Invoice Deduction Rules'}</span>
              </h4>
              <span className="text-[11px] text-slate-500 font-medium">
                {isAr
                  ? 'أدخل قيمة الخصم (جنيه أو %) وحدد المعاملة الضريبية وفاتورة العميل على منظومة الضرائب'
                  : 'Enter fixed EGP or % rate, tax treatment, and whether the client issues an ETA tax invoice'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-2.5 text-start font-extrabold">{isAr ? 'البند / الكود' : 'Rule / Code'}</th>
                    <th className="py-2 px-2.5 text-center font-extrabold w-36">{isAr ? 'القيمة / النسبة' : 'Value / %'}</th>
                    <th className="py-2 px-2.5 text-start font-extrabold">{isAr ? 'المعاملة الضريبية' : 'Tax Treatment'}</th>
                    <th className="py-2 px-2.5 text-center font-extrabold">{isAr ? 'فاتورة ETA من العميل؟' : 'Client ETA Inv?'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {CONTRACT_RULE_DEFINITIONS.map((def) => {
                    const r = form.rules[def.key] || {};
                    const hasVal = Number(r.value) > 0;
                    return (
                      <tr key={def.key} className={hasVal ? 'bg-emerald-50/40' : 'hover:bg-slate-50/60'}>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-black bg-slate-100 text-slate-800 border border-slate-200">
                              {def.code}
                            </span>
                            <span className="font-bold text-slate-800">
                              {isAr ? def.labelAr : def.labelEn}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="relative">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={r.value ?? ''}
                              onChange={(e) => updateRuleField(def.key, 'value', e.target.value)}
                              placeholder="0"
                              className="w-full px-2.5 py-1.5 text-center font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                            />
                            <span className="absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                              {def.isPercent ? '%' : 'EGP'}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              value={r.taxMode || 'pre_vat'}
                              onChange={(e) => updateRuleField(def.key, 'taxMode', e.target.value)}
                              className="px-2.5 py-1.5 text-[11px] font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                            >
                              {DEDUCTION_TAX_MODES.map((tm) => (
                                <option key={tm.id} value={tm.id}>
                                  {isAr ? tm.labelAr : tm.labelEn}
                                </option>
                              ))}
                            </select>
                            {r.taxMode === 'custom' && (
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  value={r.customVatRate ?? 0}
                                  onChange={(e) => updateRuleField(def.key, 'customVatRate', e.target.value)}
                                  className="w-14 px-1.5 py-1 text-[11px] font-mono font-bold border border-slate-300 rounded-lg text-center"
                                  title="VAT %"
                                />
                                <span className="text-[10px] text-slate-500">%V</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  value={r.customWhtRate ?? 0}
                                  onChange={(e) => updateRuleField(def.key, 'customWhtRate', e.target.value)}
                                  className="w-14 px-1.5 py-1 text-[11px] font-mono font-bold border border-slate-300 rounded-lg text-center"
                                  title="WHT %"
                                />
                                <span className="text-[10px] text-slate-500">%W</span>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2.5 text-center">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(r.requiresEtaInvoice)}
                              onChange={(e) => updateRuleField(def.key, 'requiresEtaInvoice', e.target.checked)}
                              className="w-4 h-4 accent-emerald-600 rounded"
                            />
                            <FileCheck2 className={`w-3.5 h-3.5 ${r.requiresEtaInvoice ? 'text-emerald-600' : 'text-slate-300'}`} />
                          </label>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات إضافية على العقد' : 'Contract Notes'}
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
              placeholder={isAr ? 'شروط التسوية، الأهداف السنوية، أو أي تفاصيل إضافية...' : 'Rebate settlement terms, targets, or remarks...'}
            />
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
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
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-black shadow-xs transition cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ العقد' : 'Save Contract')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
