import React, { useState, useMemo, useEffect } from 'react';
import {
  Check,
  X,
  Maximize2,
  Sparkles,
  Loader2,
  ArrowDownLeft,
  ArrowUpRight,
  Lock
} from 'lucide-react';
import {
  BANK_BASE_TRANX_CATEGORIES,
  BANK_BASE_CATEGORY_MAP,
  BANK_TRANX_TYPE_MAP,
  BANK_TX_STATUSES,
  inferBankGroup,
  resolveTranxTypeFromBaseAndDirection,
  splitTranxTypeToBaseAndDirection,
  sortBankAccountsCurrentNonCpsFirst,
  resolveTransactionRuleDefaults,
  getAccountDisplayName,
  isFutureDoneValueDate,
  resolveDefaultDoneValueDate
} from '../../utils/bankEngine';
import { getCairoTodayDateKey } from '../../utils/cairoTime';
import SearchableSelect from '../SearchableSelect';
import AdaptiveSelect from './AdaptiveSelect';

export function buildInitialDraft(seedTx = null, banksList = [], defaultBankId = '') {
  const today = new Date().toISOString().slice(0, 10);
  const sortedBanks = sortBankAccountsCurrentNonCpsFirst(
    (banksList || []).filter((b) => b.isActive !== false)
  );

  if (seedTx) {
    const resolvedType = seedTx.tranxType || 'cheque_in';
    const { baseType, direction } =
      seedTx.baseType && seedTx.direction
        ? { baseType: seedTx.baseType, direction: seedTx.direction }
        : splitTranxTypeToBaseAndDirection(resolvedType, seedTx.debit, seedTx.credit);
    const isIn = direction === 'in';
    const amt =
      seedTx.amount !== undefined && seedTx.amount !== ''
        ? Number(seedTx.amount)
        : isIn
        ? Number(seedTx.debit)
        : Number(seedTx.credit);
    const matchedBank = banksList.find((b) => b.id === (seedTx.bankAccountId || defaultBankId)) || sortedBanks[0] || {};
    const ownTargetBank = seedTx.toOwnAccountId
      ? banksList.find((b) => b.id === seedTx.toOwnAccountId)
      : null;

    return {
      id: seedTx.id || '',
      selectedBankGroup: seedTx.selectedBankGroup || inferBankGroup(matchedBank),
      bankAccountId: seedTx.bankAccountId || defaultBankId || sortedBanks[0]?.id || '',
      baseType,
      tranxType: resolveTranxTypeFromBaseAndDirection(baseType, direction),
      direction,
      amount: amt > 0 ? String(amt) : '',
      postingDate: seedTx.postingDate || today,
      documentDate: seedTx.documentDate || seedTx.chequeDueDate || '',
      chequeDueDate: seedTx.chequeDueDate || '',
      expectedValueDate: seedTx.expectedValueDate || seedTx.postingDate || today,
      valueDate: seedTx.valueDate || '',
      status: seedTx.status || 'draft',
      feeAmount: String(seedTx.feeAmount ?? 0),
      feeRuleSource: seedTx.feeRuleSource || 'manual',
      feeManuallyEdited: Boolean(seedTx.id || seedTx.feeManuallyEdited),
      expectedManuallyEdited: Boolean(seedTx.id || seedTx.expectedManuallyEdited),
      isOwnTransfer: Boolean(seedTx.isOwnTransfer || seedTx.toOwnAccountId),
      toOwnBankGroup: seedTx.toOwnBankGroup || (ownTargetBank ? inferBankGroup(ownTargetBank) : ''),
      toOwnAccountId: seedTx.toOwnAccountId || '',
      counterpartyBankCode: seedTx.counterpartyBankCode || '',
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

  const targetBank =
    defaultBankId && defaultBankId !== 'all'
      ? sortedBanks.find((b) => b.id === defaultBankId) || {}
      : {};
  return {
    id: '',
    selectedBankGroup: targetBank.id ? inferBankGroup(targetBank) : 'ALL',
    bankAccountId: targetBank.id || '',
    baseType: 'cheque',
    tranxType: 'cheque_in',
    direction: 'in',
    amount: '',
    postingDate: today,
    documentDate: '',
    chequeDueDate: '',
    expectedValueDate: today,
    valueDate: '',
    status: 'draft',
    feeAmount: '0',
    feeRuleSource: 'bank_default',
    feeManuallyEdited: false,
    expectedManuallyEdited: false,
    isOwnTransfer: false,
    toOwnBankGroup: '',
    toOwnAccountId: '',
    counterpartyBankCode: '',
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

  const sortedActiveBanks = useMemo(() => {
    return sortBankAccountsCurrentNonCpsFirst(
      (banksList || []).filter((b) => b.isActive !== false)
    );
  }, [banksList]);

  const activeBank = useMemo(
    () => sortedActiveBanks.find((b) => b.id === draft.bankAccountId) || {},
    [sortedActiveBanks, draft.bankAccountId]
  );

  const baseCat = BANK_BASE_CATEGORY_MAP[draft.baseType] || BANK_BASE_CATEGORY_MAP.cheque;
  const resolvedTranxType = resolveTranxTypeFromBaseAndDirection(draft.baseType, draft.direction);
  const typeMeta = BANK_TRANX_TYPE_MAP[resolvedTranxType] || BANK_TRANX_TYPE_MAP.cheque_in;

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
    if (!['cheque_in', 'cheque_out', 'transfer_in', 'transfer_out', 'cash_deposit', 'cash_withdrawal'].includes(resolvedTranxType)) {
      return null;
    }
    return resolveTransactionRuleDefaults({
      account: activeBank,
      bankConfig,
      tranxType: resolvedTranxType,
      amount: Number(draft.amount) || 0,
      counterpartyBankCode: draft.counterpartyBankCode,
      postingDate: draft.postingDate,
      chequeDueDate: draft.baseType === 'cheque' ? (draft.documentDate || draft.chequeDueDate) : '',
    });
  }, [
    activeBank,
    bankConfig,
    resolvedTranxType,
    draft.baseType,
    draft.amount,
    draft.counterpartyBankCode,
    draft.postingDate,
    draft.documentDate,
    draft.chequeDueDate,
  ]);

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

  const handleBaseTypeChange = (nextBase) => {
    const cat = BANK_BASE_CATEGORY_MAP[nextBase] || BANK_BASE_CATEGORY_MAP.cheque;
    const nextDir = cat.allowDirectionToggle ? draft.direction : cat.defaultDirection;
    const nextType = resolveTranxTypeFromBaseAndDirection(nextBase, nextDir);
    const nextMeta = BANK_TRANX_TYPE_MAP[nextType];
    setDraft((prev) => ({
      ...prev,
      baseType: nextBase,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
      counterAccountCode: nextMeta?.defaultCounterGl || prev.counterAccountCode,
    }));
  };

  const handleDirectionChange = (nextDir) => {
    if (!baseCat.allowDirectionToggle) return;
    const nextType = resolveTranxTypeFromBaseAndDirection(draft.baseType, nextDir);
    setDraft((prev) => ({
      ...prev,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
    }));
  };

  const cairoToday = getCairoTodayDateKey();
  const hasFutureDoneValueDate = isFutureDoneValueDate(draft.status, draft.valueDate, cairoToday);

  const handleStatusChange = (nextStatus) => {
    setDraft((prev) => ({
      ...prev,
      status: nextStatus,
      valueDate:
        nextStatus === 'done'
          ? resolveDefaultDoneValueDate(prev, cairoToday)
          : '',
    }));
  };

  const numAmount = Math.max(0, Number(draft.amount) || 0);
  const isPromotingFromDraft =
    mode === 'edit' &&
    initialSeed?.status === 'draft' &&
    ['not_yet', 'expected', 'done'].includes(draft.status);
  const needsRefForPromotion =
    isPromotingFromDraft &&
    !String(draft.refNumber || '').trim() &&
    !String(draft.chequeSerial || '').trim();
  const canSave =
    Boolean(draft.bankAccountId) &&
    numAmount > 0 &&
    !needsRefForPromotion &&
    !(draft.status === 'done' && (!draft.valueDate || hasFutureDoneValueDate)) &&
    !isSaving;

  const submitInline = () => {
    if (!canSave) return;
    const isInflow = draft.direction === 'in';
    const selectedGl = accountsList.find((a) => String(a.code || a.id) === String(draft.counterAccountCode));
    onSave({
      ...draft,
      tranxType: resolvedTranxType,
      tranxTypeLabelAr: typeMeta?.labelAr || '',
      tranxTypeLabelEn: typeMeta?.labelEn || '',
      chequeDueDate: draft.baseType === 'cheque' ? (draft.documentDate || draft.chequeDueDate) : '',
      debit: isInflow ? numAmount : 0,
      credit: isInflow ? 0 : numAmount,
      feeAmount: Math.max(0, Number(draft.feeAmount) || 0),
      counterAccountNameAr: selectedGl ? (selectedGl.nameAr || selectedGl.nameEn) : draft.counterAccountNameAr,
    });
  };

  return (
    <tr className="bg-slate-50/95 border-y-2 border-blue-500 shadow-xs">
      {/* Col 1: Mode & Reference */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[98px]">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-extrabold">
            <Sparkles className="h-2.5 w-2.5 text-emerald-400" />
            <span>{mode === 'create' ? (isAr ? 'إدخال سريع' : 'Quick Entry') : draft.id}</span>
          </span>
          <input
            type="text"
            value={draft.refNumber}
            onChange={(e) => setDraft((p) => ({ ...p, refNumber: e.target.value, chequeSerial: e.target.value }))}
            placeholder={isAr ? 'مرجع / شيك #' : 'Ref / Cheque #'}
            className={`w-full px-2 py-1 bg-white border rounded-lg text-[11px] font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none ${
              needsRefForPromotion ? 'border-rose-400 bg-rose-50/60' : 'border-slate-200'
            }`}
          />
          {needsRefForPromotion && (
            <span className="text-[9px] font-extrabold text-rose-600 block">
              {isAr ? 'المرجع/الشيك مطلوب لإخراج المسودة' : 'Ref/Cheque # required to finalize'}
            </span>
          )}
        </div>
      </td>

      {/* Col 2: Account (Current non-CPS first) + Type + Smart Direction Toggle */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[185px]">
          <AdaptiveSelect
            options={[
              { value: '', label: isAr ? 'اختر الحساب البنكي...' : 'Select Account...' },
              ...sortedActiveBanks.map((b) => ({
                value: b.id,
                label: `${getAccountDisplayName(b, isAr)}${b.isCps ? ' [CPS]' : ''}`,
                sublabel: `${inferBankGroup(b)} • ${b.currency || 'EGP'}`,
              })),
            ]}
            value={draft.bankAccountId}
            onChange={(val) => {
              const b = sortedActiveBanks.find((item) => item.id === val);
              setDraft((p) => ({
                ...p,
                bankAccountId: val,
                selectedBankGroup: b ? inferBankGroup(b) : p.selectedBankGroup,
                feeManuallyEdited: false,
                expectedManuallyEdited: false,
              }));
            }}
            placeholder={isAr ? 'اختر الحساب البنكي...' : 'Select Account...'}
            isAr={isAr}
            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />

          <div className="flex items-center gap-1">
            <select
              value={draft.baseType}
              onChange={(e) => handleBaseTypeChange(e.target.value)}
              className="flex-1 px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              {BANK_BASE_TRANX_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {isAr ? cat.labelAr : cat.labelEn}
                </option>
              ))}
            </select>

            {baseCat.allowDirectionToggle ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => handleDirectionChange('in')}
                  title={isAr ? 'وارد / إيداع (+)' : 'Incoming (+)'}
                  className={`px-2 py-1 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer transition ${
                    draft.direction === 'in'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <ArrowDownLeft className="h-3 w-3" />
                  <span>{isAr ? 'وارد' : 'IN'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDirectionChange('out')}
                  title={isAr ? 'صادر / خصم (-)' : 'Outgoing (-)'}
                  className={`px-2 py-1 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer transition ${
                    draft.direction === 'out'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <ArrowUpRight className="h-3 w-3" />
                  <span>{isAr ? 'صادر' : 'OUT'}</span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black shrink-0">
                <Lock className="h-2.5 w-2.5" />
                <span>{isAr ? 'صادر' : 'OUT'}</span>
              </span>
            )}
          </div>
        </div>
      </td>

      {/* Col 3: 3-Date + Document Date + Status + Counterparty / GL */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[270px]">
          <div className="grid grid-cols-3 gap-1">
            <div title={isAr ? 'تاريخ التسجيل والإدخال بالبنك (Posting Date)' : 'Initiation / Posting Date'}>
              <span className="text-[9px] font-bold text-slate-400 block">{isAr ? 'التسجيل' : 'Post'}</span>
              <input
                type="date"
                value={draft.postingDate}
                onChange={(e) => setDraft((p) => ({ ...p, postingDate: e.target.value, expectedManuallyEdited: false }))}
                className="w-full px-1 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono"
              />
            </div>
            <div title={isAr ? 'تاريخ القيمة المتوقع حسب قواعد البنك' : 'Expected Value Date (from bank rules)'}>
              <span className="text-[9px] font-bold text-amber-700 block">{isAr ? 'المتوقع' : 'Expected'}</span>
              <input
                type="date"
                value={draft.expectedValueDate}
                onChange={(e) => setDraft((p) => ({ ...p, expectedValueDate: e.target.value, expectedManuallyEdited: true }))}
                className="w-full px-1 py-0.5 bg-amber-50/80 border border-amber-200 rounded text-[10px] font-mono text-amber-900"
              />
            </div>
            <div title={isAr ? 'التاريخ المدون على المستند / الشيك' : 'Date written on the document / cheque'}>
              <span className="text-[9px] font-bold text-indigo-700 block">{isAr ? 'المستند' : 'Doc Date'}</span>
              <input
                type="date"
                value={draft.documentDate}
                onChange={(e) => setDraft((p) => ({ ...p, documentDate: e.target.value, expectedManuallyEdited: false }))}
                className="w-full px-1 py-0.5 bg-white border border-indigo-200 rounded text-[10px] font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={draft.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="px-1.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800"
            >
              {BANK_TX_STATUSES.map((st) => (
                <option
                  key={st.id}
                  value={st.id}
                  disabled={st.id === 'draft' && mode === 'edit' && Boolean(initialSeed?.status) && initialSeed.status !== 'draft'}
                >
                  {isAr ? st.shortAr : st.labelEn}
                </option>
              ))}
            </select>

            {draft.status === 'done' ? (
              <div className="space-y-0.5">
                <input
                  type="date"
                  max={cairoToday}
                  value={draft.valueDate}
                  onChange={(e) => setDraft((p) => ({ ...p, valueDate: e.target.value }))}
                  title={
                    hasFutureDoneValueDate
                      ? (isAr ? 'لا يمكن تحديد تاريخ قيمة مستقبلي لحركة منفذة' : 'Value Date cannot be in the future')
                      : (isAr ? 'تاريخ القيمة الفعلي (Value Date)' : 'Actual Value Date')
                  }
                  className={`w-full px-1.5 py-1 rounded-lg text-[10px] font-mono font-bold border ${
                    hasFutureDoneValueDate
                      ? 'bg-rose-50 border-rose-400 text-rose-800'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  }`}
                />
                {hasFutureDoneValueDate && (
                  <span className="text-[9px] font-extrabold text-rose-600 block">
                    {isAr ? 'التاريخ مستقبلي' : 'Future date!'}
                  </span>
                )}
              </div>
            ) : (
              <AdaptiveSelect
                options={[
                  { value: '', label: isAr ? 'البنك المقابل (اختياري)' : 'Counterparty Bank' },
                  ...counterpartyOptions.map((c) => ({
                    value: c.code,
                    label: isAr ? (c.nameAr || c.nameEn || c.code) : (c.nameEn || c.nameAr || c.code),
                    sublabel: c.code,
                  })),
                ]}
                value={draft.counterpartyBankCode}
                onChange={(val) => setDraft((p) => ({ ...p, counterpartyBankCode: val, feeManuallyEdited: false, expectedManuallyEdited: false }))}
                placeholder={isAr ? 'البنك المقابل...' : 'Counterparty...'}
                isAr={isAr}
                className="px-1.5 py-1 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-700"
              />
            )}
          </div>
        </div>
      </td>

      {/* Col 4: Memo & GL */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[165px]">
          <input
            type="text"
            value={draft.description}
            onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSave) submitInline();
            }}
            placeholder={isAr ? 'البيان / الوصف...' : 'Description / memo...'}
            className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          <div className="text-[10px]">
            <SearchableSelect
              options={glOptions}
              value={draft.counterAccountCode}
              onChange={(val) => setDraft((p) => ({ ...p, counterAccountCode: val || '' }))}
              placeholder={isAr ? 'الحساب المقابل (AUTO)' : 'Counter GL (AUTO)'}
              isAr={isAr}
            />
          </div>
        </div>
      </td>

      {/* Col 5: Amount & Fee */}
      <td className="px-2.5 py-2.5 align-top">
        <div className="space-y-1.5 min-w-[115px]">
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
            className={`w-full px-2 py-1 bg-white border rounded-lg text-xs font-mono font-black text-end focus:ring-2 focus:ring-blue-500 focus:outline-none ${
              draft.direction === 'in' ? 'border-emerald-300 text-emerald-800' : 'border-rose-300 text-rose-800'
            }`}
          />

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

      {/* Col 6: Save / Full Modal / Cancel */}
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
              onClick={() => onExpandFullModal({ ...draft, tranxType: resolvedTranxType })}
              title={isAr ? 'فتح النموذج الكامل (المرفقات، التحويل الداخلي، الأطراف)' : 'Expand Full Modal'}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{isAr ? 'كامل' : 'Full'}</span>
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
