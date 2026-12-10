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
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Calendar,
  BookOpen,
  Info,
  Lock,
  FileText
} from 'lucide-react';
import {
  BANK_BASE_TRANX_CATEGORIES,
  BANK_BASE_CATEGORY_MAP,
  BANK_TRANX_TYPE_MAP,
  BANK_NATURE_MAP,
  BANK_TX_STATUSES,
  inferBankGroup,
  resolveBankGroupBrand,
  resolveTranxTypeFromBaseAndDirection,
  sortBankAccountsCurrentNonCpsFirst,
  resolveTransactionRuleDefaults,
  getAccountDisplayName,
  getAccountBookBalance
} from '../../utils/bankEngine';
import { buildInitialDraft } from './BankJournalInlineRow';
import { fileToDataUrl } from '../../firebase';
import BankGroupAvatar from './BankGroupAvatar';
import SearchableSelect from '../SearchableSelect';
import AdaptiveSelect from './AdaptiveSelect';

function DateInfoLabel({ label, tooltip }) {
  return (
    <div className="flex items-center justify-between gap-1 mb-1">
      <span className="text-[10px] font-extrabold text-slate-700">{label}</span>
      <span className="group relative inline-flex items-center cursor-help">
        <Info className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-600 transition" />
        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full mb-1.5 start-1/2 -translate-x-1/2 w-56 p-2 rounded-xl bg-slate-900 text-white text-[10px] font-medium leading-relaxed shadow-xl z-50">
          {tooltip}
        </span>
      </span>
    </div>
  );
}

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

  const activeSortedBanks = useMemo(() => {
    return sortBankAccountsCurrentNonCpsFirst(
      (banksList || []).filter((b) => b.isActive !== false)
    );
  }, [banksList]);

  const bankGroups = useMemo(() => {
    return Array.from(new Set(activeSortedBanks.map((b) => inferBankGroup(b)))).sort();
  }, [activeSortedBanks]);

  const groupFilteredAccounts = useMemo(() => {
    if (!form.selectedBankGroup || form.selectedBankGroup === 'ALL') {
      return activeSortedBanks;
    }
    const list = activeSortedBanks.filter((b) => inferBankGroup(b) === form.selectedBankGroup);
    return sortBankAccountsCurrentNonCpsFirst(list);
  }, [activeSortedBanks, form.selectedBankGroup]);

  const activeBank = useMemo(
    () => activeSortedBanks.find((b) => b.id === form.bankAccountId) || {},
    [activeSortedBanks, form.bankAccountId]
  );

  const baseCat = BANK_BASE_CATEGORY_MAP[form.baseType] || BANK_BASE_CATEGORY_MAP.cheque;
  const resolvedTranxType = resolveTranxTypeFromBaseAndDirection(form.baseType, form.direction);
  const typeMeta = BANK_TRANX_TYPE_MAP[resolvedTranxType] || BANK_TRANX_TYPE_MAP.cheque_in;

  const ownTargetAccounts = useMemo(() => {
    const others = activeSortedBanks.filter((b) => b.id !== form.bankAccountId);
    if (!form.toOwnBankGroup) return others;
    return sortBankAccountsCurrentNonCpsFirst(
      others.filter((b) => inferBankGroup(b) === form.toOwnBankGroup)
    );
  }, [activeSortedBanks, form.bankAccountId, form.toOwnBankGroup]);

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
    if (!['cheque_in', 'cheque_out', 'transfer_in', 'transfer_out', 'cash_deposit', 'cash_withdrawal'].includes(resolvedTranxType)) {
      return null;
    }
    return resolveTransactionRuleDefaults({
      account: activeBank,
      bankConfig,
      tranxType: resolvedTranxType,
      amount: Number(form.amount) || 0,
      counterpartyBankCode: form.isOwnTransfer ? form.toOwnBankGroup : form.counterpartyBankCode,
      postingDate: form.postingDate,
      chequeDueDate: form.baseType === 'cheque' ? (form.documentDate || form.chequeDueDate) : '',
    });
  }, [
    activeBank,
    bankConfig,
    resolvedTranxType,
    form.baseType,
    form.amount,
    form.isOwnTransfer,
    form.toOwnBankGroup,
    form.counterpartyBankCode,
    form.postingDate,
    form.documentDate,
    form.chequeDueDate,
  ]);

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

  const handleSelectBankGroup = (nextGroup) => {
    const matching =
      nextGroup === 'ALL'
        ? activeSortedBanks
        : sortBankAccountsCurrentNonCpsFirst(
            activeSortedBanks.filter((b) => inferBankGroup(b) === nextGroup)
          );
    const currentStillValid = matching.some((b) => b.id === form.bankAccountId);
    setForm((p) => ({
      ...p,
      selectedBankGroup: nextGroup,
      bankAccountId: currentStillValid ? p.bankAccountId : '',
      chequeBookId: currentStillValid ? p.chequeBookId : '',
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
    }));
  };

  const handleBaseTypeChange = (nextBase) => {
    const cat = BANK_BASE_CATEGORY_MAP[nextBase] || BANK_BASE_CATEGORY_MAP.cheque;
    const nextDir = cat.allowDirectionToggle ? form.direction : cat.defaultDirection;
    const nextType = resolveTranxTypeFromBaseAndDirection(nextBase, nextDir);
    const nextMeta = BANK_TRANX_TYPE_MAP[nextType];
    setForm((p) => ({
      ...p,
      baseType: nextBase,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
      linkedSafeId: nextBase === 'cash' ? p.linkedSafeId : '',
      isOwnTransfer: ['fees', 'installment', 'hold'].includes(nextBase) ? false : p.isOwnTransfer,
      toOwnAccountId: ['fees', 'installment', 'hold'].includes(nextBase) ? '' : p.toOwnAccountId,
      counterAccountCode: nextMeta?.defaultCounterGl || p.counterAccountCode,
    }));
  };

  const handleDirectionChange = (nextDir) => {
    if (!baseCat.allowDirectionToggle) return;
    const nextType = resolveTranxTypeFromBaseAndDirection(form.baseType, nextDir);
    setForm((p) => ({
      ...p,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
    }));
  };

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
    if (form.isOwnTransfer && !form.toOwnAccountId) return;

    const isInflow = form.direction === 'in';
    const selectedGl = accountsList.find((a) => String(a.code || a.id) === String(form.counterAccountCode));
    const selectedPartner = partnerOptions.find((p) => p.value === form.partnerId);

    onSave({
      ...form,
      tranxType: resolvedTranxType,
      tranxTypeLabelAr: typeMeta?.labelAr || '',
      tranxTypeLabelEn: typeMeta?.labelEn || '',
      chequeDueDate: form.baseType === 'cheque' ? (form.documentDate || form.chequeDueDate) : '',
      toOwnAccountId: form.isOwnTransfer ? form.toOwnAccountId : '',
      counterpartyBankCode: form.isOwnTransfer ? '' : form.counterpartyBankCode,
      debit: isInflow ? numAmount : 0,
      credit: isInflow ? 0 : numAmount,
      feeAmount: Math.max(0, Number(form.feeAmount) || 0),
      counterAccountNameAr: selectedGl ? (selectedGl.nameAr || selectedGl.nameEn) : form.counterAccountNameAr,
      partnerName: selectedPartner ? selectedPartner.label : form.partnerName,
    });
  };

  const isCheque = form.baseType === 'cheque';
  const isCashType = form.baseType === 'cash';
  const supportsOwnTransfer = ['cheque', 'transfer', 'cash'].includes(form.baseType);
  const formatMoney = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[93vh] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-500/20 border border-blue-400/30 text-blue-300">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base">
                {mode === 'edit'
                  ? (isAr ? `تعديل الحركة البنكية (${form.id})` : `Edit Bank Transaction (${form.id})`)
                  : (isAr ? 'تسجيل قيد وحركة بنكية' : 'Record Corporate Bank Transaction')}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isAr
                  ? '١) البنك والحساب والنوع والاتجاه  •  ٢) بيانات المستند والتواريخ والمبلغ  •  ٣) المرفقات والملاحظات والتوجيه'
                  : '1) Bank, Account, Type & Direction  •  2) Document, Dates & Amount  •  3) Attachments, Notes & Accounting'}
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
          <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50/50">
            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 1: BANK GROUP -> ACCOUNT -> TYPE -> SMART DIRECTION     */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-6 w-6 rounded-full bg-slate-900 text-white text-[11px] font-black flex items-center justify-center">
                    1
                  </span>
                  <h4 className="font-black text-xs sm:text-sm text-slate-900">
                    {isAr ? 'البنك والحساب ونوع واتجاه الحركة' : 'Bank, Account, Transaction Type & Direction'}
                  </h4>
                </div>
                {activeBank?.id && (
                  <span className="text-[11px] font-mono font-bold text-slate-500">
                    {isAr ? 'الرصيد:' : 'Bal:'}{' '}
                    <span className="text-slate-900 font-black">
                      {formatMoney(getAccountBookBalance(activeBank))} {activeBank.currency || 'EGP'}
                    </span>
                  </span>
                )}
              </div>

              {/* 1A: Branded Bank Name / Group Selector */}
              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                  {isAr ? 'المؤسسة المصرفية (البنك):' : '1. Bank Institution (Group):'} *
                </label>
                {bankGroups.length <= 8 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {bankGroups.map((g) => {
                      const brand = resolveBankGroupBrand(g, bankConfig);
                      const isSelected = form.selectedBankGroup === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => handleSelectBankGroup(g)}
                          style={
                            isSelected
                              ? {
                                  backgroundColor: brand.secondaryColor,
                                  borderColor: brand.primaryColor,
                                  color: brand.textColor,
                                }
                              : undefined
                          }
                          className={`inline-flex items-center gap-2 ps-1.5 pe-3 py-1.5 rounded-2xl border text-xs font-extrabold transition cursor-pointer ${
                            isSelected
                              ? 'shadow-xs ring-2 ring-offset-1 ring-slate-900/15'
                              : 'bg-slate-50 hover:bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <BankGroupAvatar bankGroup={g} brandOverride={brand} size="xs" />
                          <span>{isAr ? brand.nameAr : brand.nameEn}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleSelectBankGroup('ALL')}
                      className={`px-3 py-1.5 rounded-2xl border text-[11px] font-bold transition cursor-pointer ${
                        form.selectedBankGroup === 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {isAr ? 'الكل' : 'All'}
                    </button>
                  </div>
                ) : (
                  <AdaptiveSelect
                    options={[
                      { value: 'ALL', label: isAr ? 'كل البنوك' : 'All Banks' },
                      ...bankGroups.map((g) => {
                        const br = resolveBankGroupBrand(g, bankConfig);
                        return { value: g, label: isAr ? br.nameAr : br.nameEn };
                      }),
                    ]}
                    value={form.selectedBankGroup}
                    onChange={handleSelectBankGroup}
                    placeholder={isAr ? 'اختر البنك...' : 'Select bank...'}
                    isAr={isAr}
                  />
                )}
              </div>

              {/* 1B: Account Selector (Current non-CPS on top) */}
              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                  {isAr ? 'الحساب البنكي (الحسابات الجارية العادية أولاً):' : '2. Bank Account (Current non-CPS prioritized on top):'} *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto pe-1">
                  {groupFilteredAccounts.map((acc) => {
                    const isPicked = form.bankAccountId === acc.id;
                    const natMeta = BANK_NATURE_MAP[acc.accountType || 'current'] || BANK_NATURE_MAP.current;
                    const grp = inferBankGroup(acc);
                    const brand = resolveBankGroupBrand(grp, bankConfig);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            bankAccountId: acc.id,
                            selectedBankGroup: p.selectedBankGroup === 'ALL' ? 'ALL' : grp,
                            chequeBookId: '',
                            feeManuallyEdited: false,
                            expectedManuallyEdited: false,
                          }))
                        }
                        className={`text-start p-2.5 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                          isPicked
                            ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20 shadow-2xs'
                            : 'bg-slate-50/70 hover:bg-white border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              style={{ backgroundColor: brand.primaryColor }}
                              className="h-2 w-2 rounded-full shrink-0"
                            />
                            <span className="font-extrabold text-[11px] text-slate-900 truncate">
                              {getAccountDisplayName(acc, isAr)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${natMeta.badgeClass}`}>
                              {isAr ? natMeta.labelAr : natMeta.labelEn}
                            </span>
                            {acc.isCps && (
                              <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                CPS
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-slate-600 shrink-0">
                          {acc.currency || 'EGP'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 1C: Type of Transaction Alone + Smart Direction Toggle */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
                <div className="md:col-span-7">
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                    {isAr ? 'نوع الحركة البنكية:' : '3. Transaction Type:'} *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {BANK_BASE_TRANX_CATEGORIES.map((cat) => {
                      const active = form.baseType === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleBaseTypeChange(cat.id)}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-slate-50 hover:bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {isAr ? cat.labelAr : cat.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="md:col-span-5">
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                    {isAr ? 'اتجاه التدفق النقدي:' : '4. Direction:'}
                  </label>
                  {baseCat.allowDirectionToggle ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleDirectionChange('in')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-black transition cursor-pointer ${
                          form.direction === 'in'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        <ArrowDownLeft className="h-4 w-4" />
                        <span>{isAr ? 'وارد (+)' : 'Incoming (+)'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirectionChange('out')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-black transition cursor-pointer ${
                          form.direction === 'out'
                            ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50'
                        }`}
                      >
                        <ArrowUpRight className="h-4 w-4" />
                        <span>{isAr ? 'صادر (-)' : 'Outgoing (-)'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-black">
                      <Lock className="h-3.5 w-3.5" />
                      <span>{isAr ? 'صادر تلقائياً (-)' : 'Fixed Outflow (-)'}</span>
                    </div>
                  )}
                  <span className="text-[10px] font-bold text-slate-500 block mt-1">
                    {isAr ? typeMeta.labelAr : typeMeta.labelEn}
                  </span>
                </div>
              </div>
            </section>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 2: DOCUMENT DATA, AMOUNT, 3 DATES + DOC DATE & OWN ACCT */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-6 w-6 rounded-full bg-blue-600 text-white text-[11px] font-black flex items-center justify-center">
                    2
                  </span>
                  <h4 className="font-black text-xs sm:text-sm text-slate-900">
                    {isAr ? 'بيانات المستند والمبلغ والتواريخ' : 'Document Details, Amount & Date Schedule'}
                  </h4>
                </div>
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

              {/* 2A: Amount, Fee, Ref # & Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isAr ? `المبلغ (${activeBank?.currency || 'EGP'}):` : `Amount (${activeBank?.currency || 'EGP'}):`} *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value, feeManuallyEdited: false }))}
                    placeholder="0.00"
                    className={`w-full px-3 py-2 bg-slate-50 border rounded-xl font-mono font-black text-sm text-end focus:bg-white focus:ring-2 focus:ring-blue-500 ${
                      form.direction === 'in' ? 'border-emerald-300 text-emerald-800' : 'border-rose-300 text-rose-800'
                    }`}
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1 text-[11px] font-extrabold text-purple-800 mb-1">
                    <Coins className="h-3.5 w-3.5" />
                    <span>{isAr ? 'العمولة البنكية (.2):' : 'Bank Fee (.2):'}</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.feeAmount}
                    onChange={(e) => setForm((p) => ({ ...p, feeAmount: e.target.value, feeManuallyEdited: true, feeRuleSource: 'manual' }))}
                    className="w-full px-3 py-2 bg-purple-50/60 border border-purple-200 rounded-xl font-mono font-black text-sm text-purple-900 text-end focus:bg-white focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isCheque
                      ? (isAr ? 'رقم الشيك:' : 'Cheque Number:')
                      : (isAr ? 'رقم المرجع / الإشعار:' : 'Document / Transfer Ref #:')}
                  </label>
                  <input
                    type="text"
                    value={form.refNumber}
                    onChange={(e) => setForm((p) => ({ ...p, refNumber: e.target.value, chequeSerial: e.target.value }))}
                    placeholder={isCheque ? 'e.g., 68096944' : 'Ref #'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isAr ? 'حالة التنفيذ:' : 'Clearing Status:'}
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
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900"
                  >
                    {BANK_TX_STATUSES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {isAr ? st.labelAr : st.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 2B: Dates with Hover Tooltips */}
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <DateInfoLabel
                      label={isAr ? '١. تاريخ التسجيل (Posting)' : '1. Initiation / Posting Date'}
                      tooltip={
                        isAr
                          ? 'تاريخ تسجيل وإدخال الحركة أو تقديمها للبنك.'
                          : 'Date the transaction was initiated or submitted to the bank.'
                      }
                    />
                    <input
                      type="date"
                      required
                      value={form.postingDate}
                      onChange={(e) => setForm((p) => ({ ...p, postingDate: e.target.value, expectedManuallyEdited: false }))}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-[11px]"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٢. المتوقع (Expected Value)' : '2. Expected Value Date'}
                      tooltip={
                        isAr
                          ? 'تاريخ القيمة المتوقع محسوباً تلقائياً وفق قواعد البنك وأيام العمل (الأحد–الخميس).'
                          : 'Estimated clearing date calculated from bank fee/clearing rules and Egypt Sun–Thu working days.'
                      }
                    />
                    <input
                      type="date"
                      value={form.expectedValueDate}
                      onChange={(e) => setForm((p) => ({ ...p, expectedValueDate: e.target.value, expectedManuallyEdited: true }))}
                      className="w-full px-2.5 py-1.5 bg-amber-50/70 border border-amber-200 rounded-xl font-mono text-[11px] font-bold text-amber-900"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٣. التاريخ على المستند (Doc Date)' : '3. Date on Document'}
                      tooltip={
                        isAr
                          ? 'التاريخ المدون على الشيك أو إيصال التحويل أو الإيداع (ويُستخدم كأساس لحساب الاستحقاق للشيكات المؤجلة).'
                          : 'Date printed on the cheque, transfer slip, or deposit receipt (anchors clearing calculation for post-dated cheques).'
                      }
                    />
                    <input
                      type="date"
                      value={form.documentDate}
                      onChange={(e) => setForm((p) => ({ ...p, documentDate: e.target.value, expectedManuallyEdited: false }))}
                      className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-[11px] font-bold text-indigo-900"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٤. تاريخ القيمة الفعلي (Value)' : '4. Actual Value Date'}
                      tooltip={
                        isAr
                          ? 'التاريخ الفعلي لتأكيد وتنفيذ الحركة على كشف حساب البنك (يُفعل عند اختيار Done).'
                          : 'Actual date funds settled on the bank statement (active when Status is Done).'
                      }
                    />
                    <input
                      type="date"
                      disabled={form.status !== 'done'}
                      value={form.valueDate}
                      onChange={(e) => setForm((p) => ({ ...p, valueDate: e.target.value }))}
                      className="w-full px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl font-mono text-[11px] font-bold text-emerald-900 disabled:opacity-45"
                    />
                  </div>
                </div>
              </div>

              {/* 2C: Cheque Book Picker / Own-Account Transfer vs External Counterparty / Cash Safe */}
              {isCheque && accountChequeBooks.length > 0 && (
                <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-2xl grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-bold text-blue-900 mb-1">
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>{isAr ? 'دفتر الشيكات (اختياري):' : 'Cheque Book (Optional):'}</span>
                    </label>
                    <AdaptiveSelect
                      options={[
                        { value: '', label: isAr ? 'إدخال يدوي بدون ربط دفتر' : 'Manual serial' },
                        ...accountChequeBooks.map((bk) => ({
                          value: bk.id,
                          label: `${bk.fromSerial} → ${bk.toSerial}`,
                          sublabel: bk.id,
                        })),
                      ]}
                      value={form.chequeBookId}
                      onChange={(val) => setForm((p) => ({ ...p, chequeBookId: val }))}
                      placeholder={isAr ? 'اختر دفتر الشيكات...' : 'Select cheque book...'}
                      isAr={isAr}
                      className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-bold"
                    />
                  </div>
                  {availableChequeSerials.length > 0 && (
                    <div>
                      <label className="block text-[11px] font-bold text-blue-900 mb-1">
                        {isAr ? 'رقم ورقة الشيك المتاحة:' : 'Available Leaf Serial:'}
                      </label>
                      <AdaptiveSelect
                        options={[
                          { value: '', label: isAr ? 'اختر السيريال...' : 'Select serial...' },
                          ...availableChequeSerials.map((item) => ({
                            value: item.serial,
                            label: item.serial,
                            badgeText: item.used ? (isAr ? 'مستخدم' : 'Used') : '',
                            isLinked: item.used,
                            disabled: item.used,
                          })),
                        ]}
                        value={form.chequeSerial}
                        onChange={(val) => setForm((p) => ({ ...p, chequeSerial: val, refNumber: val || p.refNumber }))}
                        placeholder={isAr ? 'ابحث برقم الشيك...' : 'Search cheque serial...'}
                        isAr={isAr}
                        className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-mono font-bold"
                      />
                    </div>
                  )}
                </div>
              )}

              {supportsOwnTransfer && (
                <div className="p-3 bg-cyan-50/40 border border-cyan-200/80 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-cyan-950">
                      <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-700" />
                      <span>{isAr ? 'طرف الحركة المقابل:' : 'Transaction Counterparty / Destination:'}</span>
                    </span>
                    <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, isOwnTransfer: false, toOwnAccountId: '', toOwnBankGroup: '' }))}
                        className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                          !form.isOwnTransfer ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {isAr ? 'طرف خارجي / بنك آخر' : 'External Party / Bank'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const firstOther = activeSortedBanks.find((b) => b.id !== form.bankAccountId);
                          setForm((p) => ({
                            ...p,
                            isOwnTransfer: true,
                            linkedSafeId: '',
                            toOwnBankGroup: p.toOwnBankGroup || (firstOther ? inferBankGroup(firstOther) : ''),
                            toOwnAccountId: p.toOwnAccountId || firstOther?.id || '',
                          }));
                        }}
                        className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                          form.isOwnTransfer ? 'bg-cyan-700 text-white' : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {isAr ? 'تحويل بين حساباتنا (.3)' : 'Internal Own-Account (.3)'}
                      </button>
                    </div>
                  </div>

                  {form.isOwnTransfer ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-cyan-900 mb-1">
                          {isAr ? 'بنك حسابنا المقابل:' : 'Target / Source Own Bank:'} *
                        </label>
                        <AdaptiveSelect
                          required
                          options={[
                            { value: '', label: isAr ? 'كل بنوك الشركة' : 'All Company Banks' },
                            ...bankGroups.map((g) => ({ value: g, label: g })),
                          ]}
                          value={form.toOwnBankGroup}
                          onChange={(nextGrp) => {
                            const candidates = sortBankAccountsCurrentNonCpsFirst(
                              activeSortedBanks.filter((b) => b.id !== form.bankAccountId && (!nextGrp || inferBankGroup(b) === nextGrp))
                            );
                            setForm((p) => ({
                              ...p,
                              toOwnBankGroup: nextGrp,
                              toOwnAccountId: candidates[0]?.id || '',
                            }));
                          }}
                          placeholder={isAr ? 'اختر البنك...' : 'Select bank...'}
                          isAr={isAr}
                          className="w-full px-3 py-2 bg-white border border-cyan-300 rounded-xl font-bold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-cyan-900 mb-1">
                          {isAr ? 'حسابنا المقابل (يولد سطر .3 تلقائياً):' : 'Own Account (auto-spawns .3 mirror):'} *
                        </label>
                        <AdaptiveSelect
                          required
                          options={[
                            { value: '', label: isAr ? 'اختر الحساب...' : 'Select own account...' },
                            ...ownTargetAccounts.map((b) => ({
                              value: b.id,
                              label: `${getAccountDisplayName(b, isAr)}${b.isCps ? ' [CPS]' : ''}`,
                              sublabel: `${inferBankGroup(b)} • ${b.currency || 'EGP'}`,
                            })),
                          ]}
                          value={form.toOwnAccountId}
                          onChange={(val) => setForm((p) => ({ ...p, toOwnAccountId: val }))}
                          placeholder={isAr ? 'اختر الحساب...' : 'Select own account...'}
                          isAr={isAr}
                          className="w-full px-3 py-2 bg-white border border-cyan-300 rounded-xl font-bold text-slate-900"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'البنك المقابل (لتطبيق قواعد العمولات والمقاصة):' : 'Counterparty Bank (for Fee & Clearing Rules):'}
                        </label>
                        <AdaptiveSelect
                          options={[
                            { value: '', label: isAr ? 'نفس البنك / غير محدد' : 'Same Bank / None' },
                            ...counterpartyOptions.map((c) => ({
                              value: c.code,
                              label: isAr ? (c.nameAr || c.nameEn || c.code) : (c.nameEn || c.nameAr || c.code),
                              sublabel: c.code,
                            })),
                          ]}
                          value={form.counterpartyBankCode}
                          onChange={(val) => setForm((p) => ({ ...p, counterpartyBankCode: val, feeManuallyEdited: false, expectedManuallyEdited: false }))}
                          placeholder={isAr ? 'ابحث عن البنك المقابل...' : 'Search counterparty bank...'}
                          isAr={isAr}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                        />
                      </div>

                      {isCashType && (
                        <div>
                          <label className="block text-[10px] font-bold text-emerald-800 mb-1">
                            {isAr ? 'ربط بخزينة نقدية (اختياري):' : 'Link Cash Safe (Optional):'}
                          </label>
                          <AdaptiveSelect
                            options={[
                              { value: '', label: isAr ? 'بدون ربط خزينة' : 'No Safe Link' },
                              ...cashSafesList.filter((s) => !s.isDeleted).map((s) => ({
                                value: s.id,
                                label: isAr ? (s.nameAr || s.id) : (s.nameEn || s.nameAr || s.id),
                                sublabel: s.id,
                              })),
                            ]}
                            value={form.linkedSafeId}
                            onChange={(val) => setForm((p) => ({ ...p, linkedSafeId: val }))}
                            placeholder={isAr ? 'اختر الخزينة...' : 'Select safe...'}
                            isAr={isAr}
                            className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-xl font-bold text-slate-800"
                          />
                        </div>
                      )}

                      {isCheque && (
                        <label className="flex items-center gap-2.5 bg-white border border-indigo-200 rounded-xl px-3 py-2 cursor-pointer self-end">
                          <input
                            type="checkbox"
                            checked={form.useNotesTransit}
                            onChange={(e) => setForm((p) => ({ ...p, useNotesTransit: e.target.checked }))}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <div className="text-[11px]">
                            <span className="font-extrabold text-indigo-900 block">
                              {isAr ? 'توسيط أوراق القبض / الدفع قبل التحصيل' : 'Notes Receivable/Payable Transit'}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {form.direction === 'in' ? '1020302' : '2020103'} → 1020102
                            </span>
                          </div>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 3: ATTACHMENTS, NOTES & OTHER ACCOUNTING FIELDS         */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                <span className="h-6 w-6 rounded-full bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center">
                  3
                </span>
                <h4 className="font-black text-xs sm:text-sm text-slate-900">
                  {isAr ? 'المرفقات والملاحظات والحقول المحاسبية' : 'Attachments, Notes & Accounting Details'}
                </h4>
              </div>

              {/* Notes + Attachments */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-7">
                  <label className="flex items-center gap-1 text-[11px] font-extrabold text-slate-700 mb-1">
                    <FileText className="h-3.5 w-3.5 text-slate-400" />
                    <span>{isAr ? 'الملاحظات والبيان التفصيلي:' : 'Notes & Description:'}</span>
                  </label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder={isAr ? 'اكتب تفاصيل الحركة، المستفيد، أو أرقام الفواتير...' : 'Enter transaction memo, payee details, or invoice references...'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="md:col-span-5 flex flex-col justify-between space-y-2">
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-extrabold text-slate-700 mb-1">
                      <Paperclip className="h-3.5 w-3.5 text-blue-600" />
                      <span>{isAr ? 'المستندات والمرفقات (صور / PDF):' : 'Supporting Attachments (Image / PDF):'}</span>
                    </label>
                    <label className="flex flex-col items-center justify-center px-3 py-3 rounded-xl border-2 border-dashed border-blue-200 bg-blue-50/40 hover:bg-blue-50 text-blue-800 font-bold text-xs cursor-pointer transition text-center">
                      <Paperclip className="h-4 w-4 mb-1 text-blue-600" />
                      <span>{isUploading ? (isAr ? 'جاري التحميل...' : 'Uploading...') : (isAr ? 'اضغط لإرفاق صورة الشيك أو الإشعار' : 'Click to attach cheque / bank slip')}</span>
                      <input
                        type="file"
                        multiple
                        accept="image/*,.pdf"
                        onChange={handleUploadFiles}
                        disabled={isUploading}
                        className="hidden"
                      />
                    </label>
                    {uploadError && <p className="text-[11px] font-bold text-rose-600 mt-1">{uploadError}</p>}
                  </div>

                  {form.attachments?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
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
                            <span className="max-w-[120px] truncate">{att.name || `File ${idx + 1}`}</span>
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
              </div>

              {/* Other Fields: GL, Cost Center, Partner, Tax Official */}
              {!form.isOwnTransfer && !form.linkedSafeId && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isAr ? 'نوع الطرف (العميل / المورد):' : 'Partner Type:'}
                    </label>
                    <select
                      value={form.partnerType}
                      onChange={(e) => setForm((p) => ({ ...p, partnerType: e.target.value, partnerId: '', partnerName: '' }))}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold"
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
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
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
              </div>
            </section>
          </div>

          {/* Modal Footer */}
          <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <span className="text-[11px] font-bold text-slate-500 hidden sm:inline">
              {activeBank?.id ? `${inferBankGroup(activeBank)} • ${getAccountDisplayName(activeBank, isAr)}` : ''}
            </span>
            <div className="flex items-center gap-2 ms-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={
                  isSaving ||
                  isUploading ||
                  !form.bankAccountId ||
                  !(Number(form.amount) > 0) ||
                  (form.isOwnTransfer && !form.toOwnAccountId)
                }
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{mode === 'edit' ? (isAr ? 'حفظ التعديلات' : 'Save Changes') : (isAr ? 'ترحيل الحركة' : 'Post Transaction')}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
