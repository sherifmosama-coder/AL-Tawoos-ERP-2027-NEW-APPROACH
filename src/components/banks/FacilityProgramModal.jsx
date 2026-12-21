import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Plus,
  Copy,
  Check,
  Sparkles,
  Trash2,
  Percent,
  Landmark,
  Save,
} from 'lucide-react';
import {
  DEFAULT_FACILITY_PROGRAMS,
  FACILITY_PROGRAM_MAP,
  mergeFacilityProgramCatalog,
  getEffectiveAnnualRatePct,
  addMonthsIsoDate,
  diffMonthsBetweenIsoDates,
} from '../../utils/facilityProgramsEngine';

function buildEmptyCustomProgram(facilityType = 'loan') {
  return {
    id: `CUSTOM_${Date.now()}`,
    code: `CUST-${Math.floor(100 + Math.random() * 900)}`,
    facilityType,
    programCategory: 'custom',
    isSystemPreset: false,
    nameAr: facilityType === 'overdraft' ? 'برنامج تسهيل مخصص جديد' : 'برنامج تمويل مخصص جديد',
    nameEn: facilityType === 'overdraft' ? 'New Custom Overdraft Program' : 'New Custom Loan Program',
    rateType: 'fixed',
    interestMethod: 'declining',
    amortizationMode: 'equal_installment',
    baseRate: 12,
    marginRate: 0,
    cadence: 'monthly',
    defaultTenorMonths: facilityType === 'overdraft' ? 12 : 36,
    activationDate: '',
    endDate: '',
    monthlyPaymentDay: facilityType === 'overdraft' ? 28 : 1,
    notesAr: '',
    notesEn: '',
  };
}

export default function FacilityProgramModal({
  isOpen = false,
  targetAccount = null, // optional corporate_banks row to bind immediately
  customPrograms = [],
  onSaveCatalog = async () => {},
  onAssignToAccount = async () => {},
  onClose = () => {},
  isAr = true,
}) {
  const dialogRef = useRef(null);
  const allPrograms = useMemo(
    () => mergeFacilityProgramCatalog(customPrograms),
    [customPrograms]
  );

  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState(() => buildEmptyCustomProgram('loan'));
  const [isSaving, setIsSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  // Sync dialog open/close with native showModal() + light-dismiss fallback
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return undefined;
    if (isOpen && !dlg.open) {
      dlg.showModal();
    } else if (!isOpen && dlg.open) {
      dlg.close();
    }
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return undefined;
    const handleClose = () => {
      dlg.returnValue = '';
      if (isOpen) onClose();
    };
    dlg.addEventListener('close', handleClose);

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e) => { pressedOutside = isOutside(e); };
      const onUp = (e) => { if (pressedOutside && isOutside(e)) dlg.close(); };
      dlg.addEventListener('pointerdown', onDown);
      dlg.addEventListener('pointerup', onUp);
      return () => {
        dlg.removeEventListener('close', handleClose);
        dlg.removeEventListener('pointerdown', onDown);
        dlg.removeEventListener('pointerup', onUp);
      };
    }
    return () => dlg.removeEventListener('close', handleClose);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setErrMsg('');
    const targetNature = targetAccount?.accountType === 'overdraft' ? 'overdraft' : 'loan';
    const initialProg =
      (targetAccount?.programConfig && targetAccount.programConfig.id
        ? targetAccount.programConfig
        : null) ||
      allPrograms.find((p) => p.id === targetAccount?.programId) ||
      allPrograms.find((p) => p.facilityType === targetNature) ||
      allPrograms[0] ||
      buildEmptyCustomProgram(targetNature);
    const seedAct =
      initialProg.activationDate ||
      targetAccount?.loanStartDate ||
      targetAccount?.openingBalanceDate ||
      '';
    const seedTenor = Math.max(1, Number(initialProg.defaultTenorMonths || (targetNature === 'overdraft' ? 12 : 36)));
    const seedEnd =
      initialProg.endDate ||
      targetAccount?.maturityDate ||
      targetAccount?.expiryDate ||
      (seedAct ? addMonthsIsoDate(seedAct, seedTenor) : '');
    const seedPayDay =
      Number(
        initialProg.monthlyPaymentDay ??
          targetAccount?.monthlyPaymentDay ??
          (targetNature === 'overdraft' ? 28 : 1)
      ) || 1;
    setSelectedId(initialProg.id);
    setDraft({
      ...initialProg,
      activationDate: seedAct,
      endDate: seedEnd,
      defaultTenorMonths: seedTenor,
      monthlyPaymentDay: seedPayDay,
    });
  }, [isOpen, targetAccount, allPrograms]);

  const handleSelectProgram = (prog) => {
    setSelectedId(prog.id);
    const act =
      prog.activationDate ||
      draft.activationDate ||
      targetAccount?.loanStartDate ||
      targetAccount?.openingBalanceDate ||
      '';
    const tenor = Math.max(1, Number(prog.defaultTenorMonths || 12));
    const end = prog.endDate || (act ? addMonthsIsoDate(act, tenor) : '');
    setDraft({
      ...prog,
      activationDate: act,
      endDate: end,
      monthlyPaymentDay: Number(prog.monthlyPaymentDay ?? (prog.facilityType === 'overdraft' ? 28 : 1)),
    });
    setErrMsg('');
  };

  const handleCloneAsCustom = () => {
    const cloned = {
      ...draft,
      id: `CUSTOM_${Date.now()}`,
      code: `${draft.code || 'PRG'}-CUST`,
      programCategory: 'custom',
      isSystemPreset: false,
      nameAr: `${draft.nameAr || 'برنامج'} (نسخة مخصصة)`,
      nameEn: `${draft.nameEn || 'Program'} (Custom)`,
    };
    setSelectedId(cloned.id);
    setDraft(cloned);
    setErrMsg('');
  };

  const handleNewFromScratch = () => {
    const nature = targetAccount?.accountType === 'overdraft' ? 'overdraft' : 'loan';
    const blank = buildEmptyCustomProgram(nature);
    setSelectedId(blank.id);
    setDraft(blank);
    setErrMsg('');
  };

  const buildUpdatedCustomList = (progToSave) => {
    const existingCustom = (Array.isArray(customPrograms) ? customPrograms : []).filter(
      (p) => p?.id && p.id !== progToSave.id
    );
    return [...existingCustom, progToSave];
  };

  const normalizeDraftForSave = () => {
    const tenor = Math.max(1, Number(draft.defaultTenorMonths || 12));
    const payDay = Math.max(1, Math.min(31, Math.floor(Number(draft.monthlyPaymentDay || 1))));
    const act = String(draft.activationDate || '').slice(0, 10);
    const computedEnd = act ? addMonthsIsoDate(act, tenor) : '';
    const end = String(draft.endDate || computedEnd || '').slice(0, 10);
    return {
      ...draft,
      baseRate: Number(draft.baseRate || 0),
      marginRate: Number(draft.marginRate || 0),
      defaultTenorMonths: tenor,
      activationDate: act,
      endDate: end,
      monthlyPaymentDay: payDay,
      isSystemPreset: Boolean(FACILITY_PROGRAM_MAP[draft.id]),
      updatedAt: new Date().toISOString(),
    };
  };

  const handleSaveProgramOnly = async () => {
    if (!String(draft.nameAr || '').trim() && !String(draft.nameEn || '').trim()) {
      setErrMsg(isAr ? 'يرجى إدخال اسم البرنامج' : 'Program name is required');
      return;
    }
    setIsSaving(true);
    setErrMsg('');
    try {
      const normalized = normalizeDraftForSave();
      await onSaveCatalog(buildUpdatedCustomList(normalized), normalized);
      if (!targetAccount) {
        onClose();
      }
    } catch (e) {
      setErrMsg(e?.message || 'Failed to save program');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAndAssign = async () => {
    if (!targetAccount) return handleSaveProgramOnly();
    setIsSaving(true);
    setErrMsg('');
    try {
      const normalized = normalizeDraftForSave();
      await onSaveCatalog(buildUpdatedCustomList(normalized), normalized);
      await onAssignToAccount(targetAccount.id, normalized);
      onClose();
    } catch (e) {
      setErrMsg(e?.message || 'Failed to assign program');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (FACILITY_PROGRAM_MAP[draft.id]) return;
    setIsSaving(true);
    try {
      const next = (Array.isArray(customPrograms) ? customPrograms : []).filter(
        (p) => p?.id !== draft.id
      );
      await onSaveCatalog(next, null);
      const fallback = DEFAULT_FACILITY_PROGRAMS[0];
      setSelectedId(fallback.id);
      setDraft({ ...fallback });
    } catch (e) {
      setErrMsg(e?.message || 'Failed to delete program');
    } finally {
      setIsSaving(false);
    }
  };

  const effectiveRate = getEffectiveAnnualRatePct(draft);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="facility-program-modal-title"
      className="m-auto w-[96vw] max-w-5xl max-h-[90vh] rounded-3xl p-0 bg-white text-slate-900 shadow-2xl border border-slate-200 overflow-hidden overscroll-contain backdrop:bg-slate-900/60 backdrop:backdrop-blur-xs"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 bg-slate-900 text-white shrink-0">
          <div className="min-w-0">
            <h1 id="facility-program-modal-title" className="text-base font-black flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400 shrink-0" />
              <span className="truncate">
                {targetAccount
                  ? isAr
                    ? `تهيئة وربط برنامج تمويل: ${targetAccount.bankNameAr || targetAccount.accountLabel}`
                    : `Configure & Assign Program: ${targetAccount.accountLabel || targetAccount.bankNameEn}`
                  : isAr
                    ? 'مكتبة وبناء برامج التمويل (مبادرات المركزي والبنوك التجارية)'
                    : 'Facility Programs Library & Custom Builder (CBE & Commercial)'}
              </span>
            </h1>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {isAr
                ? 'استخدم مبادرات البنك المركزي (5% / 11% / 15%) أو أنظمة الكوريدور التجارية، أو عدّل أي برنامج واحفظه كقالب مخصص.'
                : 'Select a CBE 5%/11%/15% or Commercial Corridor preset, fine-tune fees/dates/rates, and save reusable templates.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-hidden">
          {/* Sidebar list of presets + custom programs */}
          <div className="lg:col-span-4 border-e border-slate-200 bg-slate-50 p-4 overflow-y-auto space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase text-slate-500">
                {isAr ? 'البرامج المتاحة' : 'Available Programs'} ({allPrograms.length})
              </span>
              <button
                type="button"
                onClick={handleNewFromScratch}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isAr ? 'من الصفر' : 'From Scratch'}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              {allPrograms.map((prog) => {
                const active = prog.id === selectedId;
                const eff = getEffectiveAnnualRatePct(prog);
                return (
                  <button
                    key={prog.id}
                    type="button"
                    onClick={() => handleSelectProgram(prog)}
                    className={`w-full text-start p-3 rounded-2xl border transition cursor-pointer ${
                      active
                        ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                          prog.programCategory === 'cbe_initiative'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : prog.isSystemPreset
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-violet-50 text-violet-700 border-violet-200'
                        }`}
                      >
                        {prog.facilityType === 'overdraft'
                          ? isAr
                            ? 'جاري مدين'
                            : 'Overdraft'
                          : isAr
                            ? 'قرض'
                            : 'Loan'}
                      </span>
                      <span className="font-mono text-xs font-black text-slate-900">
                        {eff}%
                      </span>
                    </div>
                    <div className="text-xs font-extrabold text-slate-900 mt-1.5 leading-snug">
                      {isAr ? prog.nameAr : prog.nameEn}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono mt-1 flex items-center justify-between">
                      <span>{prog.code}</span>
                      <span>
                        {prog.isSystemPreset
                          ? isAr
                            ? 'قالب نظام'
                            : 'Preset'
                          : isAr
                            ? 'مخصص'
                            : 'Custom'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editor panel */}
          <div className="lg:col-span-8 p-5 overflow-y-auto space-y-4">
            {errMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {errMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-900 text-white text-xs font-mono font-black">
                  <Percent className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {isAr ? 'العائد السنوي الفعلي:' : 'Effective Annual Rate:'} {effectiveRate}%
                  </span>
                </span>
                <span className="text-[11px] font-bold text-slate-500">
                  {draft.interestMethod === 'flat'
                    ? isAr
                      ? 'فائدة مقطوعة (Flat)'
                      : 'Flat Rate'
                    : isAr
                      ? 'فائدة متناقصة (Declining)'
                      : 'Declining Balance'}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCloneAsCustom}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{isAr ? 'نسخ كبرنامج مخصص' : 'Clone as Custom'}</span>
                </button>
                {!FACILITY_PROGRAM_MAP[draft.id] && (
                  <button
                    type="button"
                    onClick={handleDeleteCustom}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{isAr ? 'حذف' : 'Delete'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'اسم البرنامج (عربي) *' : 'Program Name (Arabic) *'}
                </label>
                <input
                  type="text"
                  autofocus
                  value={draft.nameAr || ''}
                  onChange={(e) => setDraft((p) => ({ ...p, nameAr: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'اسم البرنامج (إنجليزي)' : 'Program Name (English)'}
                </label>
                <input
                  type="text"
                  value={draft.nameEn || ''}
                  onChange={(e) => setDraft((p) => ({ ...p, nameEn: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'النوع' : 'Facility Type'}
                </label>
                <select
                  value={draft.facilityType || 'loan'}
                  onChange={(e) => setDraft((p) => ({ ...p, facilityType: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                >
                  <option value="loan">{isAr ? 'قرض (Loan)' : 'Term Loan'}</option>
                  <option value="overdraft">{isAr ? 'جاري مدين (Overdraft)' : 'Overdraft'}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'هيكل التسعير' : 'Rate Structure'}
                </label>
                <select
                  value={draft.rateType || 'fixed'}
                  onChange={(e) => setDraft((p) => ({ ...p, rateType: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                >
                  <option value="fixed">{isAr ? 'عائد ثابت (Fixed)' : 'Fixed Rate'}</option>
                  <option value="corridor_plus_margin">{isAr ? 'كوريدور + هامش' : 'Corridor + Margin'}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {draft.rateType === 'corridor_plus_margin'
                    ? isAr
                      ? 'سعر الكوريدور (%)'
                      : 'Corridor Base (%)'
                    : isAr
                      ? 'سعر الفائدة (%)'
                      : 'Base Rate (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.baseRate ? draft.baseRate : ''}
                  placeholder="0"
                  onChange={(e) => setDraft((p) => ({ ...p, baseRate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'هامش البنك (%)' : 'Bank Margin (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.marginRate ? draft.marginRate : ''}
                  placeholder="0"
                  onChange={(e) => setDraft((p) => ({ ...p, marginRate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
            </div>

            {draft.facilityType === 'overdraft' ? (
              <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs font-bold text-amber-950">
                {isAr
                  ? 'تسهيل جاري مدين متجدد: لا توجد أقساط مجدولة — تُحتسب الفائدة يومياً على الرصيد المسحوب وتُخصم شهرياً.'
                  : 'Revolving Overdraft: No fixed installments — interest accrues daily on drawn balance and debits monthly.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'طريقة حساب الفائدة' : 'Interest Basis'}
                  </label>
                  <select
                    value={draft.interestMethod || 'declining'}
                    onChange={(e) => setDraft((p) => ({ ...p, interestMethod: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="declining">{isAr ? 'متناقصة (Declining)' : 'Declining'}</option>
                    <option value="flat">{isAr ? 'مقطوعة (Flat)' : 'Flat'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'هيكل القسط' : 'Amortization'}
                  </label>
                  <select
                    value={draft.amortizationMode || 'equal_installment'}
                    onChange={(e) => setDraft((p) => ({ ...p, amortizationMode: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="equal_installment">{isAr ? 'أقساط متساوية (EMI)' : 'Equal Installment'}</option>
                    <option value="equal_principal">{isAr ? 'أصل ثابت + فائدة متناقصة' : 'Equal Principal'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'دورية السداد' : 'Cadence'}
                  </label>
                  <select
                    value={draft.cadence || 'monthly'}
                    onChange={(e) => setDraft((p) => ({ ...p, cadence: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="monthly">{isAr ? 'شهري' : 'Monthly'}</option>
                    <option value="quarterly">{isAr ? 'ربع سنوي' : 'Quarterly'}</option>
                    <option value="semi_annual">{isAr ? 'نصف سنوي' : 'Semi-Annual'}</option>
                  </select>
                </div>
              </div>
            )}

            {/* Activation Date, Auto-Calculated Ending Date, Tenor & Preferred Monthly Payment Day */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-blue-50/50 border border-blue-200/70 rounded-2xl p-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">
                  {draft.facilityType === 'overdraft'
                    ? isAr ? 'تاريخ تفعيل التسهيل' : 'Activation Date'
                    : isAr ? 'تاريخ تفعيل القرض' : 'Loan Activation Date'}
                </label>
                <input
                  type="date"
                  value={draft.activationDate || ''}
                  onChange={(e) => {
                    const nextAct = e.target.value;
                    const tenor = Math.max(1, Number(draft.defaultTenorMonths || 12));
                    setDraft((p) => ({
                      ...p,
                      activationDate: nextAct,
                      endDate: nextAct ? addMonthsIsoDate(nextAct, tenor) : p.endDate,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">
                  {isAr ? 'المدة (بالشهور)' : 'Tenor (Months)'}
                </label>
                <input
                  type="number"
                  placeholder="0"
                  min="1"
                  value={draft.defaultTenorMonths ?? 12}
                  onChange={(e) => {
                    const nextTenor = Math.max(1, Number(e.target.value || 1));
                    setDraft((p) => ({
                      ...p,
                      defaultTenorMonths: e.target.value,
                      endDate: p.activationDate
                        ? addMonthsIsoDate(p.activationDate, nextTenor)
                        : p.endDate,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">
                  {draft.facilityType === 'overdraft'
                    ? isAr ? 'تاريخ انتهاء/تجديد التسهيل' : 'Facility Ending Date'
                    : isAr ? 'تاريخ انتهاء القرض' : 'Loan Ending Date'}
                </label>
                <input
                  type="date"
                  value={draft.endDate || ''}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    const syncedTenor =
                      draft.activationDate && nextEnd
                        ? Math.max(1, diffMonthsBetweenIsoDates(draft.activationDate, nextEnd))
                        : draft.defaultTenorMonths;
                    setDraft((p) => ({
                      ...p,
                      endDate: nextEnd,
                      defaultTenorMonths: syncedTenor,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">
                  {draft.facilityType === 'overdraft'
                    ? isAr ? 'يوم خصم الفائدة شهرياً (1-31)' : 'Monthly Interest Debit Day'
                    : isAr ? 'يوم السداد الشهري المفضل (1-31)' : 'Preferred Payment Day (1-31)'}
                </label>
                <input
                  type="number"
                  placeholder="0"
                  min="1"
                  max="31"
                  value={draft.monthlyPaymentDay ?? (draft.facilityType === 'overdraft' ? 28 : 1)}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, monthlyPaymentDay: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'ملاحظات وشروط البرنامج' : 'Program Notes & Conditions'}
              </label>
              <textarea
                rows={2}
                value={isAr ? draft.notesAr || '' : draft.notesEn || ''}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    [isAr ? 'notesAr' : 'notesEn']: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 bg-slate-50 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSaveProgramOnly}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isAr ? 'حفظ في المكتبة' : 'Save Template'}</span>
            </button>
            {targetAccount && (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveAndAssign}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                <Landmark className="h-3.5 w-3.5" />
                <Check className="h-3.5 w-3.5" />
                <span>{isAr ? 'حفظ وتطبيق على الحساب' : 'Save & Apply to Account'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
