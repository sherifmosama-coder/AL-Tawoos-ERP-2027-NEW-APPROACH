import React, { useState, useMemo, useEffect } from 'react';
import SplitUploadQrButton from './SplitUploadQrButton';
import { useTranslation } from 'react-i18next';
import {
  X,
  ArrowRightLeft,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Wand2,
  Paperclip,
  Trash2,
  Upload,
  Building2,
  ShieldCheck
} from 'lucide-react';
import {
  EGP_DENOMINATIONS,
  SAFE_THEMES,
  calculateBanknoteTotal,
  validateBanknoteMatch,
  checkSufficientBanknotes,
  initiateInterSafeTransfer,
  transferSafeToBank
} from '../utils/cashLedgerEngine.js';
import {
  isVirtualSafe,
  computeVirtualSafeFee,
  evaluateLimitWarnings,
  round2,
} from '../utils/virtualSafeHelpers.js';
import { getCairoTodayDateKey } from '../utils/cairoTime.js';
import { fileToDataUrl } from '../firebase.js';
import SearchableSelect from './SearchableSelect.jsx';

export default function InterSafeTransferModal({
  sourceSafe,
  allSafes = [],
  corporateBanks = [],
  limitUsage = {},
  currentUser,
  isOpen,
  onClose,
  onSuccess
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const sourceIsVirtual = isVirtualSafe(sourceSafe);

  const activeCorporateBanks = useMemo(() => {
    return (corporateBanks || []).filter((b) => b && b.isActive !== false && !b.isDeleted);
  }, [corporateBanks]);

  const [destinationKind, setDestinationKind] = useState(() =>
    sourceSafe?.defaultTargetBankId ? 'bank' : 'safe'
  ); // 'safe' | 'bank'
  const [targetSafeId, setTargetSafeId] = useState('');
  const [targetBankId, setTargetBankId] = useState(() => sourceSafe?.defaultTargetBankId || '');
  const [bankTxStatus, setBankTxStatus] = useState('done'); // 'done' | 'not_yet'
  const [amount, setAmount] = useState('');
  const [feeInput, setFeeInput] = useState('');
  const [feeManuallyEdited, setFeeManuallyEdited] = useState(false);
  const [transferRef, setTransferRef] = useState('');
  const [counterpartyHandle, setCounterpartyHandle] = useState('');
  const [description, setDescription] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Banknotes breakdown state
  const [denominations, setDenominations] = useState(() => {
    const init = {};
    EGP_DENOMINATIONS.forEach((d) => (init[d] = 0));
    return init;
  });

  // Filter available target safes (excluding source safe and must be active)
  const availableTargetSafes = useMemo(() => {
    return allSafes.filter((s) => s.id !== sourceSafe?.id && s.isActive !== false);
  }, [allSafes, sourceSafe]);

  const targetSafeOptions = useMemo(() => {
    return availableTargetSafes.map((s) => ({
      value: s.id,
      label: `${isAr ? s.nameAr : (s.nameEn || s.nameAr)} (${s.id})`,
      sublabel: `[${(Number(s.balances?.EGP?.currentBalance) || 0).toLocaleString()} ${isAr ? 'ج' : 'EGP'}]`,
      badgeText: isAr ? 'خزينة' : 'Vault'
    }));
  }, [availableTargetSafes, isAr]);

  // Set default target safe if available
  useEffect(() => {
    if (availableTargetSafes.length > 0 && !targetSafeId) {
      setTargetSafeId(availableTargetSafes[0].id);
    }
  }, [availableTargetSafes, targetSafeId]);

  const targetSafe = useMemo(() => {
    return allSafes.find((s) => s.id === targetSafeId) || null;
  }, [allSafes, targetSafeId]);

  const targetIsVirtual = isVirtualSafe(targetSafe);

  const bankOptions = useMemo(() => {
    return activeCorporateBanks.map((b) => ({
      value: b.id,
      label: `${isAr ? (b.bankNameAr || b.accountLabel || b.id) : (b.bankNameEn || b.accountLabel || b.id)}`,
      sublabel: `${b.accountNumber || b.id} (${b.currency || 'EGP'})`,
      badgeText: isAr ? 'بنك' : 'Bank',
    }));
  }, [activeCorporateBanks, isAr]);

  useEffect(() => {
    if (destinationKind === 'bank' && !targetBankId && activeCorporateBanks.length > 0) {
      setTargetBankId(sourceSafe?.defaultTargetBankId || activeCorporateBanks[0].id);
    }
  }, [destinationKind, targetBankId, activeCorporateBanks, sourceSafe?.defaultTargetBankId]);

  // Source safe balances & note inventory
  const sourceWallet = sourceSafe?.balances?.EGP || { currentBalance: 0, denominations: {} };
  const sourceBalance = Number(sourceWallet.currentBalance) || 0;
  const sourceDenoms = sourceWallet.denominations || {};

  const targetWallet = targetSafe?.balances?.EGP || { currentBalance: 0, denominations: {} };
  const targetBalance = Number(targetWallet.currentBalance) || 0;
  const targetDenoms = targetWallet.denominations || {};

  // Banknote calculations
  const numAmount = round2(Number(amount) || 0);
  const countedTotal = useMemo(() => calculateBanknoteTotal(denominations), [denominations]);
  const banknoteDiff = countedTotal - numAmount;
  const isBanknoteBalanced = sourceIsVirtual ? true : validateBanknoteMatch(numAmount, denominations);

  // Fee auto-calculation (Virtual -> Physical uses withdrawal rule; otherwise outgoing rule)
  const activeFeeRule = useMemo(() => {
    if (!sourceIsVirtual) return null;
    if (destinationKind === 'safe' && targetSafe && !targetIsVirtual) {
      return sourceSafe?.feeRules?.withdrawal || sourceSafe?.feeRules?.outgoing || null;
    }
    return sourceSafe?.feeRules?.outgoing || null;
  }, [sourceIsVirtual, destinationKind, targetSafe, targetIsVirtual, sourceSafe?.feeRules]);

  const suggestedFee = useMemo(
    () => (sourceIsVirtual ? computeVirtualSafeFee(activeFeeRule, numAmount) : 0),
    [sourceIsVirtual, activeFeeRule, numAmount]
  );

  useEffect(() => {
    if (!sourceIsVirtual || feeManuallyEdited) return;
    setFeeInput(suggestedFee > 0 ? String(suggestedFee) : '');
  }, [suggestedFee, sourceIsVirtual, feeManuallyEdited]);

  const numFee = sourceIsVirtual ? round2(Math.max(0, Number(feeInput) || 0)) : 0;
  const totalDeduction = round2(numAmount + numFee);

  const limitWarnings = useMemo(() => {
    if (!sourceIsVirtual || numAmount <= 0) return [];
    return evaluateLimitWarnings({
      amount: numAmount,
      limits: sourceSafe?.transactionLimits,
      usage: limitUsage,
      isAr,
    });
  }, [sourceIsVirtual, numAmount, sourceSafe?.transactionLimits, limitUsage, isAr]);

  // Sufficiency checks: Source safe must have positive notes, Target safe must have negative change notes
  const sourceSufficiency = useMemo(() => {
    if (sourceIsVirtual) return { isSufficient: true, shortages: [] };
    return checkSufficientBanknotes(sourceDenoms, denominations, true);
  }, [sourceIsVirtual, sourceDenoms, denominations]);

  const targetSufficiency = useMemo(() => {
    if (sourceIsVirtual || destinationKind === 'bank' || targetIsVirtual) {
      return { isSufficient: true, shortages: [] };
    }
    const shortages = [];
    for (const denom of EGP_DENOMINATIONS) {
      const count = Number(denominations[denom]) || 0;
      if (count < 0) {
        const needed = -count;
        const available = Number(targetDenoms[denom]) || 0;
        if (needed > available) {
          shortages.push({ denom, requested: needed, available, shortage: needed - available });
        }
      }
    }
    return {
      isSufficient: shortages.length === 0,
      shortages
    };
  }, [sourceIsVirtual, destinationKind, targetIsVirtual, targetDenoms, denominations]);

  const isOverallSufficient = sourceSufficiency.isSufficient && targetSufficiency.isSufficient;

  // Auto-Fill banknote algorithm
  const handleAutoFillBanknotes = () => {
    if (numAmount <= 0) {
      setErrorMsg(isAr ? 'يرجى إدخال مبلغ التحويل أولاً' : 'Please enter the transfer amount first');
      return;
    }

    let remaining = numAmount;
    const proposed = {};
    EGP_DENOMINATIONS.forEach((d) => (proposed[d] = 0));

    for (const denom of EGP_DENOMINATIONS) {
      if (remaining <= 0) break;
      const available = Number(sourceDenoms[denom]) || 0;
      if (available > 0 && denom <= remaining) {
        const countNeeded = Math.floor(remaining / denom);
        const countToTake = Math.min(countNeeded, available);
        proposed[denom] = countToTake;
        remaining -= countToTake * denom;
        remaining = Math.round(remaining * 100) / 100;
      }
    }

    setDenominations(proposed);
    setErrorMsg('');
  };

  const handleDenominationChange = (denom, val) => {
    if (val === '' || val === undefined) {
      setDenominations((prev) => ({ ...prev, [denom]: 0 }));
      setErrorMsg('');
      return;
    }
    if (val === '-' || val === '-0') {
      setDenominations((prev) => ({ ...prev, [denom]: '-' }));
      return;
    }
    const clean = String(val).replace(/[^0-9-]/g, '');
    const count = parseInt(clean, 10);
    setDenominations((prev) => ({ ...prev, [denom]: isNaN(count) ? 0 : count }));
    setErrorMsg('');
  };

  const handleToggleSign = (denom) => {
    setDenominations((prev) => {
      const current = Number(prev[denom]) || 0;
      if (current === 0) return { ...prev, [denom]: -1 };
      return { ...prev, [denom]: -current };
    });
    setErrorMsg('');
  };

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setIsUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const fileData = await fileToDataUrl(file);
        if (fileData) uploaded.push(fileData);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setErrorMsg(err.message || (isAr ? 'فشل تحميل الملف' : 'File upload failed'));
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleRemoveAttachment = (idx) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (destinationKind === 'safe' && !targetSafeId) {
      setErrorMsg(isAr ? 'يرجى اختيار الخزينة المستلمة' : 'Please select target safe');
      return;
    }
    if (destinationKind === 'bank' && !targetBankId) {
      setErrorMsg(isAr ? 'يرجى اختيار الحساب البنكي المستلم' : 'Please select destination bank account');
      return;
    }
    if (numAmount <= 0) {
      setErrorMsg(isAr ? 'يرجى إدخال مبلغ تحويل صحيح أكبر من الصفر' : 'Please enter a valid transfer amount');
      return;
    }
    if (totalDeduction > sourceBalance) {
      setErrorMsg(
        isAr
          ? `رصيد الخزينة المصدر (${sourceBalance.toLocaleString()} ج.م) لا يكفي لإجمالي الخصم (${totalDeduction.toLocaleString()} ج.م)`
          : `Source safe balance (${sourceBalance.toLocaleString()} EGP) is insufficient for (${totalDeduction.toLocaleString()} EGP)`
      );
      return;
    }
    if (!sourceIsVirtual && !isBanknoteBalanced) {
      setErrorMsg(
        isAr
          ? `تفقيط الفئات الورقية (${countedTotal.toLocaleString()} ج.م) لا يتطابق مع إجمالي التحويل (${numAmount.toLocaleString()} ج.م)`
          : `Banknotes total (${countedTotal.toLocaleString()} EGP) does not match transfer amount`
      );
      return;
    }
    if (!sourceSufficiency.isSufficient) {
      const detailStr = sourceSufficiency.shortages
        .map((s) => `فئة ${s.denom} ج (المطلوب: ${s.requested}، المتوفر بالخزينة: ${s.available})`)
        .join('، ');
      setErrorMsg(
        isAr
          ? `الفئات الورقية المتوفرة بالخزينة المصدر لا تكفي: ${detailStr}`
          : `Insufficient notes in source safe: ${detailStr}`
      );
      return;
    }
    if (!targetSufficiency.isSufficient) {
      const detailStr = targetSufficiency.shortages
        .map((s) => `فئة ${s.denom} ج (المطلوب كفكة من المستلم: ${s.requested}، المتوفر لديه: ${s.available})`)
        .join('، ');
      setErrorMsg(
        isAr
          ? `فئات الفكة المطلوب استردادها غير متوفرة بالخزينة المستلمة: ${detailStr}`
          : `Insufficient change notes in target safe: ${detailStr}`
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const sourceName = isAr ? sourceSafe.nameAr : (sourceSafe.nameEn || sourceSafe.nameAr);
      const cleanDenominations = sourceIsVirtual
        ? {}
        : Object.fromEntries(Object.entries(denominations).map(([k, v]) => [k, Number(v) || 0]));

      if (destinationKind === 'bank') {
        const selectedBank = activeCorporateBanks.find((b) => b.id === targetBankId);
        const bankName = selectedBank ? (isAr ? (selectedBank.bankNameAr || selectedBank.accountLabel) : (selectedBank.bankNameEn || selectedBank.accountLabel)) : targetBankId;
        const defaultDesc = isAr
          ? `تحويل من ${sourceName} إلى ${bankName}`
          : `Transfer from ${sourceName} to ${bankName}`;

        await transferSafeToBank({
          sourceSafeId: sourceSafe.id,
          targetBankAccountId: targetBankId,
          amount: numAmount,
          feeAmount: numFee,
          transferRef,
          counterpartyHandle,
          bankTxStatus,
          date: getCairoTodayDateKey(),
          description: description.trim() || defaultDesc,
          attachments,
          denominations: cleanDenominations,
          currency: 'EGP',
          sourceIsVirtual,
          currentUser
        });
      } else {
        const targetName = isAr ? targetSafe?.nameAr : (targetSafe?.nameEn || targetSafe?.nameAr);
        const defaultDesc = isAr
          ? `تحويل سيولة نقدية من ${sourceName} إلى ${targetName}`
          : `Cash liquidity transfer from ${sourceName} to ${targetName}`;

        await initiateInterSafeTransfer({
          sourceSafeId: sourceSafe.id,
          targetSafeId,
          amount: numAmount,
          currency: 'EGP',
          denominations: cleanDenominations,
          description: description.trim() || defaultDesc,
          attachments,
          sourceIsVirtual,
          feeAmount: numFee,
          transferRef,
          counterpartyHandle,
          date: getCairoTodayDateKey(),
          currentUser
        });
      }

      if (onSuccess) onSuccess();
      onClose();
    } catch (err) {
      setErrorMsg(err.message || (isAr ? 'حدث خطأ أثناء تنفيذ التحويل' : 'Transfer execution error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const sourceTheme = SAFE_THEMES[sourceSafe?.color] || SAFE_THEMES.blue;
  const targetTheme = SAFE_THEMES[targetSafe?.color] || SAFE_THEMES.emerald;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div
        className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden my-auto ${
          isAr ? 'text-right' : 'text-left'
        }`}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-slate-900 px-6 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white/10 rounded-xl">
              <ArrowRightLeft className="h-5 w-5 text-blue-200" />
            </div>
            <div>
              <h3
                className="text-base font-extrabold"
                title={isAr
                  ? 'يتم خصم النقدية من الخزينة المصدر فوراً وإرسال إشعار للمسؤول عن الخزينة المستلمة لتأكيد الاستلام'
                  : 'Funds are deducted from source vault immediately and sent to receiver custodian for receipt confirmation'}
              >
                {isAr ? 'تحويل نقدية بين الخزائن' : 'Inter-Safe Transfer'}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white p-1.5 hover:bg-white/10 rounded-xl transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden text-xs">
          <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
            {errorMsg && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl flex items-center gap-2.5 font-bold animate-shake">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

          {/* Destination Kind Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-2xl border border-slate-200">
            <button
              type="button"
              onClick={() => setDestinationKind('safe')}
              className={`py-2 px-3 rounded-xl font-extrabold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 ${
                destinationKind === 'safe'
                  ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200/70'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>{isAr ? 'إلى خزينة أخرى' : 'Another Safe'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDestinationKind('bank')}
              className={`py-2 px-3 rounded-xl font-extrabold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 ${
                destinationKind === 'bank'
                  ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200/70'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>{isAr ? 'إلى حساب بنكي' : 'Corporate Bank'}</span>
            </button>
          </div>

          {/* Safe Transfer Flow Visualizer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            {/* Source Safe (From) */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                {isAr ? 'الخزينة المحول منها (المصدر)' : 'Source Vault (Debit)'}
              </span>
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-sm text-slate-900">
                  {isAr ? sourceSafe?.nameAr : (sourceSafe?.nameEn || sourceSafe?.nameAr)}
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 bg-slate-200 text-slate-700 rounded-lg">
                  {sourceSafe?.id}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 flex items-center justify-between pt-1 border-t border-slate-200">
                <span>{isAr ? 'الرصيد المتاح:' : 'Available Balance:'}</span>
                <span className="font-mono font-bold text-blue-700">
                  {sourceBalance.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                </span>
              </div>
            </div>

            {/* Target Safe OR Corporate Bank (To) */}
            {destinationKind === 'bank' ? (
              <div className="p-4 bg-emerald-50/50 border border-emerald-200 rounded-2xl space-y-2">
                <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider block">
                  {isAr ? 'الحساب البنكي المستلم (إيداع)' : 'Destination Bank Account'}
                </span>
                {activeCorporateBanks.length === 0 ? (
                  <div className="text-rose-600 font-bold py-1">
                    {isAr ? 'لا توجد حسابات بنكية نشطة' : 'No active bank accounts'}
                  </div>
                ) : (
                  <SearchableSelect
                    options={bankOptions}
                    value={targetBankId}
                    onChange={(val) => setTargetBankId(val)}
                    isAr={isAr}
                    placeholder={isAr ? '-- اختر الحساب البنكي --' : '-- Select Bank Account --'}
                  />
                )}
                <div className="flex items-center gap-2 pt-1 border-t border-emerald-100 text-[11px]">
                  <span className="text-slate-600 font-bold">{isAr ? 'حالة الإيداع:' : 'Deposit Status:'}</span>
                  <button
                    type="button"
                    onClick={() => setBankTxStatus('done')}
                    className={`px-2 py-0.5 rounded-lg font-bold cursor-pointer border ${
                      bankTxStatus === 'done'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {isAr ? 'فوري / منفذ' : 'Cleared (Done)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBankTxStatus('not_yet')}
                    className={`px-2 py-0.5 rounded-lg font-bold cursor-pointer border ${
                      bankTxStatus === 'not_yet'
                        ? 'bg-amber-500 text-white border-amber-500'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {isAr ? 'معلق / قيد التحصيل' : 'In-Transit'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-indigo-50/50 border border-indigo-200 rounded-2xl space-y-1.5">
                <span className="text-[11px] font-bold text-indigo-700 uppercase tracking-wider block">
                  {isAr ? 'الخزينة المحول إليها (المستلم)' : 'Destination Vault (Credit)'}
                </span>
                {availableTargetSafes.length === 0 ? (
                  <div className="text-rose-600 font-bold py-1">
                    {isAr ? 'لا توجد خزينة أخرى متاحة للتحويل إليها' : 'No other vaults available'}
                  </div>
                ) : (
                  <SearchableSelect
                    options={targetSafeOptions}
                    value={targetSafeId}
                    onChange={(val) => setTargetSafeId(val)}
                    isAr={isAr}
                    placeholder={isAr ? '-- اختر الخزينة المستلمة --' : '-- Select Destination Vault --'}
                  />
                )}
                {targetSafe && (
                  <div className="text-[11px] text-slate-600 flex items-center justify-between pt-1 border-t border-indigo-100">
                    <span>{isAr ? 'الرصيد الحالي:' : 'Current Balance:'}</span>
                    <span className="font-mono font-bold text-indigo-700">
                      {targetBalance.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Transfer Amount */}
          <div className="bg-white p-4 border border-slate-200 rounded-2xl space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-extrabold text-slate-800">
                {isAr ? 'مبلغ التحويل (EGP):' : 'Transfer Amount (EGP):'}
              </label>
              {!sourceIsVirtual && (
                <button
                  type="button"
                  onClick={handleAutoFillBanknotes}
                  className="inline-flex items-center gap-1.5 px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold text-xs transition cursor-pointer"
                >
                  <Wand2 className="h-3.5 w-3.5 text-indigo-600" />
                  <span>{isAr ? 'توزيع تلقائي للفئات' : 'Auto-Fill Banknotes'}</span>
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className={`w-full py-2.5 bg-slate-50 border border-slate-300 rounded-2xl text-base font-mono font-black text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none transition ${
                  isAr ? 'pl-20 pr-4' : 'pr-16 pl-4'
                }`}
              />
              <span className={`absolute top-1/2 -translate-y-1/2 ${isAr ? 'left-3.5' : 'right-3.5'} text-xs font-bold text-slate-400 pointer-events-none select-none`}>
                {isAr ? 'جنيه مصري' : 'EGP'}
              </span>
            </div>

            {/* Virtual Safe Fee, RRN & Counterparty Handle */}
            {sourceIsVirtual && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {isAr ? 'عمولة التحويل (ج.م - تتحملها الشركة):' : 'Transfer Fee (EGP - company borne):'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={feeInput}
                    onChange={(e) => {
                      setFeeManuallyEdited(true);
                      setFeeInput(e.target.value);
                    }}
                    placeholder="0.00"
                    className="w-full px-2.5 py-1.5 bg-amber-50/60 border border-amber-300 rounded-xl font-mono font-bold text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {isAr ? 'رقم المرجع / RRN (اختياري):' : 'Transfer Ref / RRN (optional):'}
                  </label>
                  <input
                    type="text"
                    value={transferRef}
                    onChange={(e) => setTransferRef(e.target.value)}
                    placeholder="RRN / Ref #"
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    {isAr ? 'هاتف / IPA المستلم (اختياري):' : 'Counterparty Phone / IPA:'}
                  </label>
                  <input
                    type="text"
                    value={counterpartyHandle}
                    onChange={(e) => setCounterpartyHandle(e.target.value)}
                    placeholder="01X... / name@instapay"
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs"
                  />
                </div>
                {numFee > 0 && (
                  <div className="sm:col-span-3 text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 flex items-center justify-between">
                    <span>{isAr ? 'إجمالي الخصم من المحفظة (الأصل + عمولة .2):' : 'Total deduction (Principal + .2 Fee):'}</span>
                    <span className="font-mono">{totalDeduction.toLocaleString()} EGP</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Soft Limit Warning Banner (never hard-blocks) */}
          {limitWarnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl space-y-1 text-[11px] font-bold">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>{isAr ? 'تنبيه حدود المعاملات (يمكنك المتابعة):' : 'Limit warning (soft — you may proceed):'}</span>
              </div>
              {limitWarnings.map((w, idx) => (
                <div key={idx} className="ps-5 font-medium">{w}</div>
              ))}
            </div>
          )}

          {/* Banknotes Breakdown Grid (Physical Source only) */}
          {!sourceIsVirtual && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Coins className="h-4 w-4 text-blue-600" />
                <span className="font-extrabold text-slate-800">
                  {isAr ? 'تفقيط الفئات الورقية المحولة' : 'Banknotes Count Breakdown'}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono">
                <span className="text-[11px] text-slate-500">{isAr ? 'المحدد:' : 'Counted:'}</span>
                <span className={`font-black ${isBanknoteBalanced ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {countedTotal.toLocaleString()} {isAr ? 'ج' : 'EGP'}
                </span>
                {isBanknoteBalanced && numAmount > 0 && (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EGP_DENOMINATIONS.map((denom) => {
                const rawCount = denominations[denom];
                const numCount = Number(rawCount) || 0;
                const isNegative = typeof rawCount === 'string' && rawCount.startsWith('-') ? true : numCount < 0;
                const availSource = Number(sourceDenoms[denom]) || 0;
                const availTarget = Number(targetDenoms[denom]) || 0;
                const isShort = isNegative ? Math.abs(numCount) > availTarget : numCount > availSource;

                return (
                  <div
                    key={denom}
                    className={`p-2.5 rounded-xl border flex flex-col justify-between transition relative ${
                      isShort
                        ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-400'
                        : isNegative
                        ? 'bg-amber-50/80 border-amber-300 ring-1 ring-amber-400/50'
                        : numCount > 0
                        ? 'bg-blue-50/80 border-blue-300'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-extrabold text-slate-800">{denom} {isAr ? 'ج' : 'EGP'}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleSign(denom)}
                          title={isAr ? 'تبديل الإشارة (+ محول أو - فكة مرتدة)' : 'Toggle sign (+ transferred or - change return)'}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black transition cursor-pointer ${
                            isNegative ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                          }`}
                        >
                          {isNegative ? '-' : '+'}
                        </button>
                      </div>
                    </div>

                    <div className="relative my-1">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={rawCount === 0 ? '' : rawCount}
                        placeholder="0"
                        onChange={(e) => handleDenominationChange(denom, e.target.value)}
                        className={`w-full px-2 py-1 text-center font-mono font-black text-xs border rounded-lg focus:outline-none transition ${
                          isNegative
                            ? 'border-amber-300 bg-amber-50 text-amber-900 focus:ring-1 focus:ring-amber-500'
                            : 'border-slate-300 bg-white text-slate-900 focus:ring-1 focus:ring-blue-500'
                        }`}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[10px] mt-0.5">
                      <span className="text-slate-400 font-mono">
                        {isNegative
                          ? `${isAr ? 'فكة بالمستلم:' : 'Target chg:'} ${availTarget}`
                          : `${isAr ? 'متاح:' : 'Avail:'} ${availSource}`}
                      </span>
                      <span className={`font-mono font-bold ${isNegative ? 'text-amber-800' : 'text-slate-600'}`}>
                        {(numCount * denom).toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )}

          {/* Description & Memo */}
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isAr ? 'بيان / سبب التحويل (اختياري):' : 'Transfer Memo / Reason (Optional):'}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isAr ? 'مثال: تغذية خزينة المبيعات للسيولة النقدية' : 'e.g., Replenishing sales vault for cash operations'}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          {/* Attachments */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-bold text-slate-700 flex items-center gap-1.5">
                <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                <span>{isAr ? 'مستندات داعمة / إذن تحويل داخلي:' : 'Supporting Documents / Transfer Slip:'}</span>
              </label>
              <SplitUploadQrButton
                isAr={isAr}
                size="sm"
                multiple
                accept="image/*,application/pdf"
                label={isAr ? 'رفع مستند' : 'Upload File'}
                sessionLabel={isAr ? 'مرفقات التحويل بين الخزن' : 'Inter-Safe Transfer Slip'}
                currentUser={currentUser}
                onFilesSelect={(files) => handleFileChange({ target: { files, value: '' } })}
                className="min-w-[140px]"
              />
            </div>

            {attachments.length > 0 && (
              <div className="space-y-1.5">
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px]"
                  >
                    <span className="truncate max-w-[300px] font-medium text-slate-700">
                      {att.name || `مستند ${idx + 1}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(idx)}
                      className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 p-4 sm:px-6 bg-slate-50 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-bold transition cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={isSubmitting || isUploading || !isBanknoteBalanced || !isOverallSufficient || numAmount <= 0}
            className="px-5 py-2.5 bg-brand-600 hover:bg-blue-500 text-white rounded-xl font-extrabold shadow-md hover:shadow-blue-600/30 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isSubmitting ? (
              <span>{isAr ? 'جاري ترحيل التحويل...' : 'Dispatching Transfer...'}</span>
            ) : (
              <>
                <ArrowRightLeft className="h-4 w-4" />
                <span>
                  {destinationKind === 'bank'
                    ? (isAr ? 'تنفيذ التحويل وإيداعه بالبنك' : 'Transfer & Deposit to Bank')
                    : (isAr ? 'خصم وترحيل التحويل إلى الخزينة المستلمة' : 'Dispatch Transfer to Target Safe')}
                </span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  </div>
);
}
