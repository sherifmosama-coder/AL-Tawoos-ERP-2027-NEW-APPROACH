import React, { useState, useMemo, useEffect } from 'react';
import { Check, X, Maximize2, Sparkles, Loader2 } from 'lucide-react';
import {
  BANK_JOURNAL_TRANX_TYPES,
  BANK_TRANX_TYPE_MAP,
  BANK_TX_STATUSES,
  resolveTransactionRuleDefaults,
  getAccountDisplayName
} from '../../utils/bankEngine';
import SearchableSelect from '../SearchableSelect';

export function buildInitialDraft(seedTx = null, banksList = [], defaultBankId = '') {
  const today = new Date().toISOString().slice(0, 10);
  if (seedTx) {
    const isIn = (Number(seedTx.debit) || 0) > 0;
    const amt = isIn ? Number(seedTx.debit) : Number(seedTx.credit);
    return {
      id: seedTx.id || '',
      bankAccountId: seedTx.bankAccountId || defaultBankId || banksList[0]?.id || '',
      tranxType: seedTx.tranxType || 'cheque_in',
      direction: isIn ? 'in' : 'out',
      amount: amt > 0 ? String(amt) : '',
      postingDate: seedTx.postingDate || today,
      chequeDueDate: seedTx.chequeDueDate || '',
      expectedValueDate: seedTx.expectedValueDate || seedTx.postingDate || today,
      valueDate: seedTx.valueDate || '',
      status: seedTx.status || 'not_yet',
      feeAmount: String(seedTx.feeAmount ?? 0),
      feeRuleSource: seedTx.feeRuleSource || 'manual',
      feeManuallyEdited: true,
      expectedManuallyEdited: true,
      counterpartyBankCode: seedTx.counterpartyBankCode || '',
      toOwnAccountId: seedTx.toOwnAccountId || '',
      linkedSafeId: seedTx.linkedSafeId || '',
      chequeBookId: seedTx.chequeBookId || '',
      chequeSerial: seedTx.chequeSerial || '',
      refNumber: seedTx.refNumber || '',
      description: seedTx.description || '',
      counterAccountCode: seedTx.counterAccountCode || '',
      counterAccountNameAr: seedTx.counterAccountNameAr || '',
      partnerType: seedTx.partnerType || '',
      partnerId: seedTx.partnerId || '',
      partnerName: seedTx.partnerName || '',
      costCenterId: seedTx.costCenterId || '',
      useNotesTransit: Boolean(seedTx.useNotesTransit),
      isTaxOfficial: seedTx.isTaxOfficial !== false,
      attachments: Array.isArray(seedTx.attachments) ? seedTx.attachments : [],
    };
  }

  const firstBank = banksList.find((b) => b.id === defaultBankId) || banksList[0] || {};
  return {
    id: '',
    bankAccountId: firstBank.id || '',
    tranxType: 'cheque_in',
    direction: 'in',
    amount: '',
    postingDate: today,
    chequeDueDate: '',
    expectedValueDate: today,
    valueDate: '',
    status: 'not_yet',
    feeAmount: '0',
    feeRuleSource: 'bank_default',
    feeManuallyEdited: false,
    expectedManuallyEdited: false,
    counterpartyBankCode: '',
    toOwnAccountId: '',
    linkedSafeId: '',
    chequeBookId: '',
    chequeSerial: '',
    refNumber: '',
    description: '',
    counterAccountCode: '',
    counterAccountNameAr: '',
    partnerType: '',
    partnerId: '',
    partnerName: '',
    costCenterId: '',
    useNotesTransit: false,
    isTaxOfficial: true,
    attachments: [],
  };
}

export default function BankJournalInlineRow({
  mode = 'create', // 'create' | 'edit'
  initialSeed = null,
  defaultBankId = '',
  banksList = [],
  bankConfig = {},
  accountsList = [],
  isSaving = false,
  onSave = () => {},
  onCancel = () => {},
  onExpandFullModal = () => {},
  isAr = true,
}) {
  const [draft, setDraft] = useState(() => buildInitialDraft(initialSeed, banksList, defaultBankId));

  useEffect(() => {
    setDraft(buildInitialDraft(initialSeed, banksList, defaultBankId));
  }, [initialSeed?.id, defaultBankId]);

  const activeBank = useMemo(
    () => banksList.find((b) => b.id === draft.bankAccountId) || {},
    [banksList, draft.bankAccountId]
  );

  const typeMeta = BANK_TRANX_TYPE_MAP[draft.tranxType] || BANK_TRANX_TYPE_MAP.cheque_in;
  const counterpartyOptions = useMemo(() => {
    const raw = Array.isArray(bankConfig?.counterpartyBanks) ? bankConfig.counterpartyBanks : [];
    return raw.filter((c) => c.isActive !== false);
  }, [bankConfig?.counterpartyBanks]);

  const glOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'توجيه تلقائي (AUTO)' : 'Auto Route', sublabel: 'AUTO' },
      ...accountsList.map((a) => ({
        value: String(a.code || a.id),
        label: `${a.code || a.id} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
        sublabel: a.type || '',
      })),
    ];
  }, [accountsList, isAr]);

  const rulePreview = useMemo(() => {
    if (!activeBank?.id) return null;
    if (!['cheque_in', 'cheque_out', 'transfer_in', 'transfer_out', 'cash_deposit', 'cash_withdrawal'].includes(draft.tranxType)) {
      return null;
    }
    return resolveTransactionRuleDefaults({
      account: activeBank,
      bankConfig,
      tranxType: draft.tranxType,
      amount: Number(draft.amount) || 0,
      counterpartyBankCode: draft.counterpartyBankCode,
      postingDate: draft.postingDate,
      chequeDueDate: draft.chequeDueDate,
    });
  }, [activeBank, bankConfig, draft.tranxType, draft.amount, draft.counterpartyBankCode, draft.postingDate, draft.chequeDueDate]);

  useEffect(() => {
    if (!rulePreview) return;
    setDraft((prev) => {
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

  const handleTypeChange = (nextType) => {
    const meta = BANK_TRANX_TYPE_MAP[nextType];
    const nextDir = meta?.direction === 'out' ? 'out' : meta?.direction === 'in' ? 'in' : draft.direction;
    setDraft((prev) => ({
      ...prev,
      tranxType: nextType,
      direction: nextDir,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
      counterAccountCode: meta?.defaultCounterGl || prev.counterAccountCode,
    }));
  };

  const handleStatusChange = (nextStatus) => {
    setDraft((prev) => ({
      ...prev,
      status: nextStatus,
      valueDate:
        nextStatus === 'done'
          ? (prev.valueDate || prev.expectedValueDate || prev.postingDate || new Date().toISOString().slice(0, 10))
          : '',
    }));
  };

  const numAmount = Math.max(0, Number(draft.amount) || 0);
  const canSave = Boolean(draft.bankAccountId) && numAmount > 0 && !isSaving;

  const submitInline = () => {
    if (!canSave) return;
    const isInflow = draft.direction === 'in';
    const selectedGl = accountsList.find((a) => String(a.code || a.id) === String(draft.counterAccountCode));
    onSave({
      ...draft,
      tranxTypeLabelAr: typeMeta?.labelAr || '',
      tranxTypeLabelEn: typeMeta?.labelEn || '',
      debit: isInflow ? numAmount : 0,
      credit: isInflow ? 0 : numAmount,
      feeAmount: Math.max(0, Number(draft.feeAmount) || 0),
      counterAccountNameAr: selectedGl ? (selectedGl.nameAr || selectedGl.nameEn) : draft.counterAccountNameAr,
    });
  };

  return (
    <tr className="bg-blue-50/75 border-y-2 border-blue-400 shadow-xs">
      {/* Col 1: Mode & Ref */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[90px]">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-extrabold">
            <Sparkles className="h-2.5 w-2.5" />
            <span>{mode === 'create' ? (isAr ? 'سطر سريع' : 'Quick Row') : (draft.id || 'Edit')}</span>
          </span>
          <input
            type="text"
            value={draft.refNumber}
            onChange={(e) => setDraft((p) => ({ ...p, refNumber: e.target.value }))}
            placeholder={isAr ? 'مرجع / شيك #' : 'Ref / Cheque #'}
            className="w-full px-2 py-1 bg-white border border-blue-200 rounded-lg text-[11px] font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>
      </td>

      {/* Col 2: Account & Type */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[165px]">
          <select
            value={draft.bankAccountId}
            onChange={(e) => setDraft((p) => ({ ...p, bankAccountId: e.target.value, feeManuallyEdited: false, expectedManuallyEdited: false }))}
            className="w-full px-2 py-1 bg-white border border-blue-200 rounded-lg text-[11px] font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="">{isAr ? 'اختر الحساب البنكي...' : 'Select Account...'}</option>
            {banksList.filter((b) => b.isActive !== false).map((b) => (
              <option key={b.id} value={b.id}>
                {getAccountDisplayName(b, isAr)} ({b.currency || 'EGP'})
              </option>
            ))}
          </select>
          <select
            value={draft.tranxType}
            onChange={(e) => handleTypeChange(e.target.value)}
            className="w-full px-2 py-1 bg-white border border-blue-200 rounded-lg text-[11px] font-bold text-slate-700 focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            {BANK_JOURNAL_TRANX_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {isAr ? t.labelAr : t.labelEn}
              </option>
            ))}
          </select>
        </div>
      </td>

      {/* Col 3: 3-Date, Status & Counterparty / GL */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[240px]">
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              value={draft.postingDate}
              onChange={(e) => setDraft((p) => ({ ...p, postingDate: e.target.value, expectedManuallyEdited: false }))}
              title={isAr ? 'تاريخ التسجيل (Posting Date)' : 'Posting Date'}
              className="px-1.5 py-1 bg-white border border-blue-200 rounded-lg text-[10px] font-mono"
            />
            <select
              value={draft.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="px-1.5 py-1 bg-white border border-blue-200 rounded-lg text-[11px] font-bold text-slate-800"
            >
              {BANK_TX_STATUSES.map((st) => (
                <option key={st.id} value={st.id}>
                  {isAr ? st.shortAr : st.labelEn}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              value={draft.expectedValueDate}
              onChange={(e) => setDraft((p) => ({ ...p, expectedValueDate: e.target.value, expectedManuallyEdited: true }))}
              title={isAr ? 'تاريخ القيمة المتوقع' : 'Expected Value Date'}
              className="px-1.5 py-1 bg-amber-50/70 border border-amber-200 rounded-lg text-[10px] font-mono text-amber-900"
            />
            {draft.status === 'done' ? (
              <input
                type="date"
                value={draft.valueDate}
                onChange={(e) => setDraft((p) => ({ ...p, valueDate: e.target.value }))}
                title={isAr ? 'تاريخ القيمة الفعلي' : 'Actual Value Date'}
                className="px-1.5 py-1 bg-emerald-50 border border-emerald-300 rounded-lg text-[10px] font-mono font-bold text-emerald-900"
              />
            ) : (
              <select
                value={draft.counterpartyBankCode}
                onChange={(e) => setDraft((p) => ({ ...p, counterpartyBankCode: e.target.value, feeManuallyEdited: false, expectedManuallyEdited: false }))}
                className="px-1.5 py-1 bg-white border border-blue-200 rounded-lg text-[10px] font-bold text-slate-700"
              >
                <option value="">{isAr ? 'نفس البنك / بدون مقابل' : 'Same / No Counterparty'}</option>
                {counterpartyOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {isAr ? (c.nameAr || c.nameEn) : (c.nameEn || c.nameAr)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="text-[10px]">
            <SearchableSelect
              options={glOptions}
              value={draft.counterAccountCode}
              onChange={(val) => setDraft((p) => ({ ...p, counterAccountCode: val || '' }))}
              placeholder={isAr ? 'حساب الأستاذ المقابل (اختياري)...' : 'Counter GL Account...'}
              isAr={isAr}
            />
          </div>
        </div>
      </td>

      {/* Col 4: Memo */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[155px]">
          <input
            type="text"
            value={draft.description}
            onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSave) submitInline();
            }}
            placeholder={isAr ? 'البيان / الوصف...' : 'Description / memo...'}
            className="w-full px-2 py-1.5 bg-white border border-blue-200 rounded-lg text-[11px] focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          {(draft.tranxType === 'cheque_in' || draft.tranxType === 'cheque_out') && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-slate-500 shrink-0">
                {isAr ? 'استحقاق:' : 'Due:'}
              </span>
              <input
                type="date"
                value={draft.chequeDueDate}
                onChange={(e) => setDraft((p) => ({ ...p, chequeDueDate: e.target.value, expectedManuallyEdited: false }))}
                className="flex-1 px-1.5 py-0.5 bg-white border border-blue-200 rounded text-[10px] font-mono"
              />
            </div>
          )}
        </div>
      </td>

      {/* Col 5: Amount & Fee */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[125px]">
          <div className="flex items-center gap-1">
            {typeMeta?.direction === 'variable' ? (
              <button
                type="button"
                onClick={() => setDraft((p) => ({ ...p, direction: p.direction === 'in' ? 'out' : 'in' }))}
                className={`px-1.5 py-1 rounded-lg text-[10px] font-black border cursor-pointer ${
                  draft.direction === 'in'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-rose-100 text-rose-800 border-rose-300'
                }`}
              >
                {draft.direction === 'in' ? '+' : '-'}
              </button>
            ) : (
              <span
                className={`px-1.5 py-1 rounded-lg text-[10px] font-black border ${
                  draft.direction === 'in'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {draft.direction === 'in' ? (isAr ? 'وارد' : 'IN') : (isAr ? 'صادر' : 'OUT')}
              </span>
            )}
            <input
              type="number"
              step="0.01"
              min="0"
              value={draft.amount}
              onChange={(e) => setDraft((p) => ({ ...p, amount: e.target.value, feeManuallyEdited: false }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canSave) submitInline();
              }}
              placeholder="0.00"
              className="w-full px-2 py-1 bg-white border border-blue-200 rounded-lg text-xs font-mono font-black text-slate-900 text-end focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[10px] font-bold text-purple-700 shrink-0">
              {isAr ? 'عمولة:' : 'Fee:'}
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={draft.feeAmount}
              onChange={(e) => setDraft((p) => ({ ...p, feeAmount: e.target.value, feeManuallyEdited: true, feeRuleSource: 'manual' }))}
              className="w-full px-1.5 py-0.5 bg-purple-50/70 border border-purple-200 rounded text-[11px] font-mono font-bold text-purple-900 text-end"
            />
          </div>
        </div>
      </td>

      {/* Col 6: Save / Expand / Cancel */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="flex flex-col gap-1 min-w-[92px]">
          <button
            type="button"
            disabled={!canSave}
            onClick={submitInline}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shadow-2xs cursor-pointer disabled:opacity-40"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            <span>{isAr ? 'حفظ' : 'Save'}</span>
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onExpandFullModal(draft)}
              title={isAr ? 'فتح النموذج الكامل (المرفقات، الأطراف، الخزينة)' : 'Expand Full Modal'}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{isAr ? 'تفصيل' : 'Full'}</span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              title={isAr ? 'إلغاء' : 'Cancel'}
              className="p-1 rounded-lg bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </td>
    </tr>
  );
}
