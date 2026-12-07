import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Landmark,
  Save,
  Loader2,
  Paperclip,
  Trash2,
  Eye,
  RotateCcw,
  ShieldCheck,
  ArrowLeftRight,
  Coins,
  Calendar,
  BookOpen
} from 'lucide-react';
import {
  BANK_JOURNAL_TRANX_TYPES,
  BANK_TRANX_TYPE_MAP,
  BANK_TX_STATUSES,
  resolveTransactionRuleDefaults,
  getAccountDisplayName
} from '../../utils/bankEngine';
import { buildInitialDraft } from './BankJournalInlineRow';
import { fileToDataUrl } from '../../firebase';
import SearchableSelect from '../SearchableSelect';

export default function BankTransactionModal({
  isOpen = false,
  mode = 'create', // 'create' | 'edit'
  initialSeed = null,
  defaultBankId = '',
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  accountsList = [],
  clientsList = [],
  suppliersList = [],
  cashSafesList = [],
  costCentersList = [],
  isSaving = false,
  onSave = () => {},
  onClose = () => {},
  onPreviewAttachment = () => {},
  isAr = true,
}) {
  const [form, setForm] = useState(() => buildInitialDraft(initialSeed, banksList, defaultBankId));
  const [uploadError, setUploadError] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm(buildInitialDraft(initialSeed, banksList, defaultBankId));
      setUploadError('');
    }
  }, [isOpen, initialSeed, defaultBankId, banksList]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const activeBank = useMemo(
    () => banksList.find((b) => b.id === form.bankAccountId) || {},
    [banksList, form.bankAccountId]
  );

  const typeMeta = BANK_TRANX_TYPE_MAP[form.tranxType] || BANK_TRANX_TYPE_MAP.cheque_in;

  const counterpartyOptions = useMemo(() => {
    const raw = Array.isArray(bankConfig?.counterpartyBanks) ? bankConfig.counterpartyBanks : [];
    return raw.filter((c) => c.isActive !== false);
  }, [bankConfig?.counterpartyBanks]);

  const accountChequeBooks = useMemo(() => {
    return (bankConfig?.chequeBookRanges || []).filter(
      (b) => b.isActive !== false && b.accountId === form.bankAccountId
    );
  }, [bankConfig?.chequeBookRanges, form.bankAccountId]);

  const availableChequeSerials = useMemo(() => {
    if (!form.chequeBookId) return [];
    const book = accountChequeBooks.find((b) => b.id === form.chequeBookId);
    if (!book) return [];
    const from = Number(book.fromSerial) || 0;
    const to = Number(book.toSerial) || 0;
    if (!from || to < from || to - from > 500) return [];
    const usedSet = new Set(
      (bankTransactions || [])
        .filter((t) => !t.isDeleted && t.status !== 'cancelled' && t.id !== form.id && t.chequeSerial)
        .map((t) => String(t.chequeSerial).trim())
    );
    const list = [];
    for (let s = from; s <= to; s += 1) {
      const str = String(s);
      list.push({ serial: str, used: usedSet.has(str) });
    }
    return list;
  }, [form.chequeBookId, form.id, accountChequeBooks, bankTransactions]);

  const rulePreview = useMemo(() => {
    if (!activeBank?.id) return null;
    if (!['cheque_in', 'cheque_out', 'transfer_in', 'transfer_out', 'cash_deposit', 'cash_withdrawal'].includes(form.tranxType)) {
      return null;
    }
    return resolveTransactionRuleDefaults({
      account: activeBank,
      bankConfig,
      tranxType: form.tranxType,
      amount: Number(form.amount) || 0,
      counterpartyBankCode: form.counterpartyBankCode,
      postingDate: form.postingDate,
      chequeDueDate: form.chequeDueDate,
    });
  }, [activeBank, bankConfig, form.tranxType, form.amount, form.counterpartyBankCode, form.postingDate, form.chequeDueDate]);

  useEffect(() => {
    if (!rulePreview) return;
    setForm((prev) => {
      const next = { ...prev };
      let changed = false;
      if (!prev.feeManuallyEdited && String(rulePreview.feeAmount) !== String(prev.feeAmount)) {
        next.feeAmount = String(rulePreview.feeAmount);
        next.feeRuleSource = rulePreview.ruleSource;
        changed = true;
      }
      if (!prev.expectedManuallyEdited && rulePreview.expectedValueDate && rulePreview.expectedValueDate !== prev.expectedValueDate) {
        next.expectedValueDate = rulePreview.expectedValueDate;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [rulePreview]);

  const glOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'توجيه تلقائي حسب نوع الحركة والطرف (AUTO)' : 'Auto Route by Type & Partner', sublabel: 'AUTO' },
      ...accountsList.map((a) => ({
        value: String(a.code || a.id),
        label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
        sublabel: a.type || '',
      })),
    ];
  }, [accountsList, isAr]);

  const partnerOptions = useMemo(() => {
    if (form.partnerType === 'client') {
      return clientsList
        .filter((c) => !c.isDeleted)
        .map((c) => ({
          value: c.id,
          label: isAr ? (c.tradeNameAr || c.nameAr || c.name || c.id) : (c.tradeNameEn || c.tradeNameAr || c.name || c.id),
          sublabel: c.id,
        }));
    }
    if (form.partnerType === 'supplier') {
      return suppliersList
        .filter((s) => !s.isDeleted)
        .map((s) => ({
          value: s.id,
          label: isAr ? (s.name || s.nameAr || s.id) : (s.nameEn || s.name || s.id),
          sublabel: s.id,
        }));
    }
    return [];
  }, [form.partnerType, clientsList, suppliersList, isAr]);

  const costCenterOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'بدون مركز تكلفة' : 'None', sublabel: '' },
      ...costCentersList.map((cc) => ({
        value: cc.id,
        label: isAr ? (cc.nameAr || cc.name || cc.id) : (cc.nameEn || cc.nameAr || cc.id),
        sublabel: cc.id,
      })),
    ];
  }, [costCentersList, isAr]);

  if (!isOpen) return null;

  const handleUploadFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setIsUploading(true);
    setUploadError('');
    try {
      const converted = [];
      for (const f of files) {
        const res = await fileToDataUrl(f);
        if (res) converted.push(res);
      }
      setForm((prev) => ({
        ...prev,
        attachments: [...(prev.attachments || []), ...converted],
      }));
    } catch (err) {
      setUploadError(err.message || 'Attachment upload failed');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const numAmount = Math.max(0, Number(form.amount) || 0);
    if (!form.bankAccountId || numAmount <= 0 || isSaving) return;

    const isInflow = form.direction === 'in';
    const selectedGl = accountsList.find((a) => String(a.code || a.id) === String(form.counterAccountCode));
    const selectedPartner = partnerOptions.find((p) => p.value === form.partnerId);

    onSave({
      ...form,
      tranxTypeLabelAr: typeMeta?.labelAr || '',
      tranxTypeLabelEn: typeMeta?.labelEn || '',
      debit: isInflow ? numAmount : 0,
      credit: isInflow ? 0 : numAmount,
      feeAmount: Math.max(0, Number(form.feeAmount) || 0),
      counterAccountNameAr: selectedGl ? (selectedGl.nameAr || selectedGl.nameEn) : form.counterAccountNameAr,
      partnerName: selectedPartner ? selectedPartner.label : form.partnerName,
    });
  };

  const isCheque = form.tranxType === 'cheque_in' || form.tranxType === 'cheque_out';
  const isCashType = form.tranxType === 'cash_deposit' || form.tranxType === 'cash_withdrawal';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-600 text-white">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base">
                {mode === 'edit'
                  ? (isAr ? `تعديل الحركة البنكية (${form.id})` : `Edit Bank Transaction (${form.id})`)
                  : (isAr ? 'تسجيل حركة بنكية جديدة' : 'New Bank Transaction')}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isAr
                  ? 'يدعم دورة التواريخ الثلاثة، توليد العمولات (.2)، التحويلات بين حساباتنا (.3)، والربط مع الخزائن والأستاذ العام.'
                  : '3-date lifecycle, auto .2 fees, .3 own-account mirror, Cash Safe sync & General Ledger posting.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden text-xs">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Section 1: Core Account, Type, Amount & Direction */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'الحساب البنكي:' : 'Bank Account:'} *
                </label>
                <select
                  required
                  value={form.bankAccountId}
                  onChange={(e) => setForm((p) => ({ ...p, bankAccountId: e.target.value, chequeBookId: '', feeManuallyEdited: false, expectedManuallyEdited: false }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900"
                >
                  <option value="">{isAr ? 'اختر الحساب...' : 'Select account...'}</option>
                  {banksList.filter((b) => b.isActive !== false).map((b) => (
                    <option key={b.id} value={b.id}>
                      {getAccountDisplayName(b, isAr)} ({b.currency || 'EGP'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'نوع الحركة:' : 'Transaction Type:'} *
                </label>
                <select
                  value={form.tranxType}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    const meta = BANK_TRANX_TYPE_MAP[nextType];
                    setForm((p) => ({
                      ...p,
                      tranxType: nextType,
                      direction: meta?.direction === 'out' ? 'out' : meta?.direction === 'in' ? 'in' : p.direction,
                      feeManuallyEdited: false,
                      expectedManuallyEdited: false,
                      linkedSafeId: nextType === 'cash_deposit' || nextType === 'cash_withdrawal' ? p.linkedSafeId : '',
                      counterAccountCode: meta?.defaultCounterGl || p.counterAccountCode,
                    }));
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900"
                >
                  {BANK_JOURNAL_TRANX_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {isAr ? t.labelAr : t.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'المبلغ والاتجاه:' : 'Amount & Direction:'} *
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={typeMeta?.direction !== 'variable'}
                    onClick={() => setForm((p) => ({ ...p, direction: p.direction === 'in' ? 'out' : 'in' }))}
                    className={`px-2.5 py-2 rounded-xl font-black border shrink-0 ${
                      form.direction === 'in'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border-rose-200'
                    }`}
                  >
                    {form.direction === 'in' ? (isAr ? 'وارد +' : 'IN +') : (isAr ? 'صادر -' : 'OUT -')}
                  </button>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value, feeManuallyEdited: false }))}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-sm text-slate-900 text-end"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: 3-Date Lifecycle & Bank Fee */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-800">
                  <Calendar className="h-4 w-4 text-blue-600" />
                  <span>{isAr ? 'دورة التواريخ الثلاثة والحالة والعمولة' : '3-Date Clearing Lifecycle, Status & Bank Fee'}</span>
                </span>
                {rulePreview && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        feeAmount: String(rulePreview.feeAmount),
                        feeRuleSource: rulePreview.ruleSource,
                        expectedValueDate: rulePreview.expectedValueDate,
                        feeManuallyEdited: false,
                        expectedManuallyEdited: false,
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>
                      {isAr
                        ? `إعادة الحساب من قاعدة البنك (${rulePreview.ruleSource})`
                        : `Reset from Rule (${rulePreview.ruleSource})`}
                    </span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {isAr ? '١. تاريخ التسجيل:' : '1. Posting Date:'}
                  </label>
                  <input
                    type="date"
                    required
                    value={form.postingDate}
                    onChange={(e) => setForm((p) => ({ ...p, postingDate: e.target.value, expectedManuallyEdited: false }))}
                    className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-[11px]"
                  />
                </div>

                {isCheque && (
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-700 mb-1">
                      {isAr ? 'استحقاق الشيك:' : 'Cheque Due:'}
                    </label>
                    <input
                      type="date"
                      value={form.chequeDueDate}
                      onChange={(e) => setForm((p) => ({ ...p, chequeDueDate: e.target.value, expectedManuallyEdited: false }))}
                      className="w-full px-2 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-[11px]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold text-amber-700 mb-1">
                    {isAr ? '٢. المتوقع (Expected):' : '2. Expected Date:'}
                  </label>
                  <input
                    type="date"
                    value={form.expectedValueDate}
                    onChange={(e) => setForm((p) => ({ ...p, expectedValueDate: e.target.value, expectedManuallyEdited: true }))}
                    className="w-full px-2 py-1.5 bg-amber-50/70 border border-amber-200 rounded-xl font-mono text-[11px] font-bold text-amber-900"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {isAr ? 'الحالة:' : 'Status:'}
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value;
                      setForm((p) => ({
                        ...p,
                        status: nextStatus,
                        valueDate:
                          nextStatus === 'done'
                            ? (p.valueDate || p.expectedValueDate || p.postingDate || new Date().toISOString().slice(0, 10))
                            : '',
                      }));
                    }}
                    className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-xl font-bold text-[11px]"
                  >
                    {BANK_TX_STATUSES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {isAr ? st.labelAr : st.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-emerald-700 mb-1">
                    {isAr ? '٣. الفعلي (Value Date):' : '3. Value Date:'}
                  </label>
                  <input
                    type="date"
                    disabled={form.status !== 'done'}
                    value={form.valueDate}
                    onChange={(e) => setForm((p) => ({ ...p, valueDate: e.target.value }))}
                    className="w-full px-2 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl font-mono text-[11px] font-bold text-emerald-900 disabled:opacity-40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="flex items-center gap-2 bg-white border border-purple-200 rounded-xl px-3 py-2">
                  <Coins className="h-4 w-4 text-purple-600 shrink-0" />
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold text-purple-800">
                      {isAr ? 'العمولة البنكية (تولد سطر .2 تلقائياً):' : 'Bank Fee (auto-spawns .2 Bank Charges row):'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.feeAmount}
                      onChange={(e) => setForm((p) => ({ ...p, feeAmount: e.target.value, feeManuallyEdited: true, feeRuleSource: 'manual' }))}
                      className="w-full mt-0.5 font-mono font-black text-xs text-purple-900 focus:outline-none"
                    />
                  </div>
                </div>

                {isCheque && (
                  <label className="flex items-center gap-2.5 bg-white border border-indigo-200 rounded-xl px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.useNotesTransit}
                      onChange={(e) => setForm((p) => ({ ...p, useNotesTransit: e.target.checked }))}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <div className="text-[11px]">
                      <span className="font-extrabold text-indigo-900 block">
                        {isAr ? 'توسيط أوراق القبض / الدفع قبل التحصيل' : 'Post Notes Receivable/Payable Transit'}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {form.tranxType === 'cheque_in' ? '1020302' : '2020103'} → 1020102
                      </span>
                    </div>
                  </label>
                )}
              </div>
            </div>

            {/* Section 3: Counterparty, Cheque Book Serial, Own-Account Mirror & Cash Safe Link */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'البنك المقابل (Counterparty):' : 'Counterparty Bank:'}
                </label>
                <select
                  value={form.counterpartyBankCode}
                  onChange={(e) => setForm((p) => ({ ...p, counterpartyBankCode: e.target.value, feeManuallyEdited: false, expectedManuallyEdited: false }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                >
                  <option value="">{isAr ? 'نفس البنك / غير محدد' : 'Same Bank / None'}</option>
                  {counterpartyOptions.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {isAr ? (c.nameAr || c.nameEn) : (c.nameEn || c.nameAr)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'رقم المرجع / الشيك:' : 'Reference / Cheque Number:'}
                </label>
                <input
                  type="text"
                  value={form.refNumber}
                  onChange={(e) => setForm((p) => ({ ...p, refNumber: e.target.value, chequeSerial: e.target.value }))}
                  placeholder={isAr ? 'رقم الشيك أو مرجع التحويل' : 'Cheque serial or transfer reference'}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-slate-900"
                />
              </div>
            </div>

            {isCheque && accountChequeBooks.length > 0 && (
              <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-2xl grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-bold text-blue-900 mb-1">
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{isAr ? 'دفتر الشيكات (اختياري):' : 'Cheque Book (Optional):'}</span>
                  </label>
                  <select
                    value={form.chequeBookId}
                    onChange={(e) => setForm((p) => ({ ...p, chequeBookId: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-bold"
                  >
                    <option value="">{isAr ? 'إدخال يدوي بدون ربط دفتر' : 'Manual serial'}</option>
                    {accountChequeBooks.map((bk) => (
                      <option key={bk.id} value={bk.id}>
                        {bk.fromSerial} → {bk.toSerial}
                      </option>
                    ))}
                  </select>
                </div>
                {availableChequeSerials.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-bold text-blue-900 mb-1">
                      {isAr ? 'اختر رقم ورقة الشيك المتاحة:' : 'Pick Available Leaf Serial:'}
                    </label>
                    <select
                      value={form.chequeSerial}
                      onChange={(e) => setForm((p) => ({ ...p, chequeSerial: e.target.value, refNumber: e.target.value }))}
                      className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-mono font-bold"
                    >
                      <option value="">{isAr ? 'اختر السيريال...' : 'Select serial...'}</option>
                      {availableChequeSerials.map((item) => (
                        <option key={item.serial} value={item.serial} disabled={item.used}>
                          {item.serial} {item.used ? (isAr ? '(مستخدم)' : '(Used)') : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="flex items-center gap-1 text-[11px] font-bold text-cyan-800 mb-1">
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تحويل إلى / من حسابنا الخاص (يولد سطر .3):' : 'To / From Own Account (auto-spawns .3 mirror):'}</span>
                </label>
                <select
                  value={form.toOwnAccountId}
                  onChange={(e) => setForm((p) => ({ ...p, toOwnAccountId: e.target.value, linkedSafeId: e.target.value ? '' : p.linkedSafeId }))}
                  className="w-full px-3 py-2 bg-cyan-50/50 border border-cyan-200 rounded-xl font-bold text-slate-800"
                >
                  <option value="">{isAr ? 'حركة خارجية (ليست بين حساباتنا)' : 'External (Not Own-Account Transfer)'}</option>
                  {banksList
                    .filter((b) => b.isActive !== false && b.id !== form.bankAccountId)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {getAccountDisplayName(b, isAr)} ({b.currency || 'EGP'})
                      </option>
                    ))}
                </select>
              </div>

              {isCashType && !form.toOwnAccountId && (
                <div>
                  <label className="block text-[11px] font-bold text-emerald-800 mb-1">
                    {isAr ? 'ربط بخزينة نقدية (اختياري بدون تكرار قيد):' : 'Link Cash Safe (Optional, No GL Double-Post):'}
                  </label>
                  <select
                    value={form.linkedSafeId}
                    onChange={(e) => setForm((p) => ({ ...p, linkedSafeId: e.target.value }))}
                    className="w-full px-3 py-2 bg-emerald-50/50 border border-emerald-200 rounded-xl font-bold text-slate-800"
                  >
                    <option value="">{isAr ? 'بدون ربط خزينة (حركة بنكية مستقلة)' : 'No Safe Link (Standalone Bank Entry)'}</option>
                    {cashSafesList.filter((s) => !s.isDeleted).map((s) => (
                      <option key={s.id} value={s.id}>
                        {isAr ? (s.nameAr || s.id) : (s.nameEn || s.nameAr || s.id)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Section 4: GL Counter-Account, Cost Center & Partner */}
            {!form.toOwnAccountId && !form.linkedSafeId && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'حساب الأستاذ العام المقابل:' : 'Counter GL Account:'}
                    </label>
                    <SearchableSelect
                      options={glOptions}
                      value={form.counterAccountCode}
                      onChange={(val) => setForm((p) => ({ ...p, counterAccountCode: val || '' }))}
                      placeholder={isAr ? 'اختر الحساب المحاسبي...' : 'Select GL account...'}
                      isAr={isAr}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'مركز التكلفة (اختياري):' : 'Cost Center (Optional):'}
                    </label>
                    <SearchableSelect
                      options={costCenterOptions}
                      value={form.costCenterId}
                      onChange={(val) => setForm((p) => ({ ...p, costCenterId: val || '' }))}
                      placeholder={isAr ? 'اختر مركز التكلفة...' : 'Select cost center...'}
                      isAr={isAr}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'نوع الطرف (العميل / المورد):' : 'Partner Type:'}
                    </label>
                    <select
                      value={form.partnerType}
                      onChange={(e) => setForm((p) => ({ ...p, partnerType: e.target.value, partnerId: '', partnerName: '' }))}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold"
                    >
                      <option value="">{isAr ? 'بدون طرف' : 'None'}</option>
                      <option value="client">{isAr ? 'عميل (Client)' : 'Client'}</option>
                      <option value="supplier">{isAr ? 'مورد (Supplier)' : 'Supplier'}</option>
                    </select>
                  </div>

                  {form.partnerType && (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        {form.partnerType === 'client' ? (isAr ? 'اختر العميل:' : 'Select Client:') : (isAr ? 'اختر المورد:' : 'Select Supplier:')}
                      </label>
                      <SearchableSelect
                        options={partnerOptions}
                        value={form.partnerId}
                        onChange={(val) => {
                          const found = partnerOptions.find((o) => o.value === val);
                          setForm((p) => ({ ...p, partnerId: val || '', partnerName: found?.label || '' }));
                        }}
                        placeholder={isAr ? 'ابحث بالاسم أو الكود...' : 'Search partner...'}
                        isAr={isAr}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Section 5: Description, Tax Official & Attachments */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {isAr ? 'البيان والوصف:' : 'Description / Memo:'}
              </label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                placeholder={isAr ? 'اكتب تفاصيل الحركة، اسم المستفيد، رقم الفاتورة...' : 'Transaction description, payee, invoice reference...'}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl">
                <input
                  type="checkbox"
                  checked={form.isTaxOfficial}
                  onChange={(e) => setForm((p) => ({ ...p, isTaxOfficial: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span className="text-[11px] font-bold text-slate-800">
                  {isAr ? 'مدرج بالدفاتر الضريبية الرسمية (Official)' : 'Official Tax Ledger (Default)'}
                </span>
              </label>

              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-bold text-xs cursor-pointer">
                <Paperclip className="h-3.5 w-3.5" />
                <span>{isUploading ? (isAr ? 'جاري الرفع...' : 'Uploading...') : (isAr ? 'إرفاق صورة / PDF' : 'Attach File / PDF')}</span>
                <input
                  type="file"
                  multiple
                  accept="image/*,.pdf"
                  onChange={handleUploadFiles}
                  disabled={isUploading}
                  className="hidden"
                />
              </label>
            </div>

            {uploadError && (
              <p className="text-[11px] font-bold text-rose-600">{uploadError}</p>
            )}

            {form.attachments?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {form.attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-200 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewAttachment(att)}
                      className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline cursor-pointer"
                    >
                      <Eye className="h-3 w-3" />
                      <span>{att.name || `File ${idx + 1}`}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          attachments: p.attachments.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-rose-500 hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving || isUploading || !form.bankAccountId || !(Number(form.amount) > 0)}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs shadow-xs cursor-pointer disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{mode === 'edit' ? (isAr ? 'حفظ التعديلات' : 'Save Changes') : (isAr ? 'ترحيل الحركة' : 'Post Transaction')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
