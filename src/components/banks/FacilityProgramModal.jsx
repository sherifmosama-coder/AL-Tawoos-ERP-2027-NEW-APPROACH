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
    gracePeriodMonths: 0,
    graceInterestMode: 'interestOnly',
    upfrontAdminFeePct: 0.5,
    annualAdminFeePct: 0,
    fixedAdminFeeAmount: 0,
    cgcInsuranceFeePct: 0,
    stampDutyQuarterlyPct: facilityType === 'overdraft' ? 0.05 : 0,
    highestDebitCommissionPct: facilityType === 'overdraft' ? 0.05 : 0,
    unusedCommitmentFeePct: 0,
    earlySettlementFeePct: facilityType === 'loan' ? 1 : 0,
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
    setSelectedId(initialProg.id);
    setDraft({ ...initialProg });
  }, [isOpen, targetAccount, allPrograms]);

  const handleSelectProgram = (prog) => {
    setSelectedId(prog.id);
    setDraft({ ...prog });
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

  const handleSaveProgramOnly = async () => {
    if (!String(draft.nameAr || '').trim() && !String(draft.nameEn || '').trim()) {
      setErrMsg(isAr ? 'يرجى إدخال اسم البرنامج' : 'Program name is required');
      return;
    }
    setIsSaving(true);
    setErrMsg('');
    try {
      const normalized = {
        ...draft,
        baseRate: Number(draft.baseRate || 0),
        marginRate: Number(draft.marginRate || 0),
        defaultTenorMonths: Math.max(1, Number(draft.defaultTenorMonths || 12)),
        gracePeriodMonths: Math.max(0, Number(draft.gracePeriodMonths || 0)),
        upfrontAdminFeePct: Math.max(0, Number(draft.upfrontAdminFeePct || 0)),
        annualAdminFeePct: Math.max(0, Number(draft.annualAdminFeePct || 0)),
        fixedAdminFeeAmount: Math.max(0, Number(draft.fixedAdminFeeAmount || 0)),
        cgcInsuranceFeePct: Math.max(0, Number(draft.cgcInsuranceFeePct || 0)),
        stampDutyQuarterlyPct: Math.max(0, Number(draft.stampDutyQuarterlyPct || 0)),
        highestDebitCommissionPct: Math.max(0, Number(draft.highestDebitCommissionPct || 0)),
        unusedCommitmentFeePct: Math.max(0, Number(draft.unusedCommitmentFeePct || 0)),
        earlySettlementFeePct: Math.max(0, Number(draft.earlySettlementFeePct || 0)),
        isSystemPreset: Boolean(FACILITY_PROGRAM_MAP[draft.id]),
        updatedAt: new Date().toISOString(),
      };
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
      const normalized = {
        ...draft,
        baseRate: Number(draft.baseRate || 0),
        marginRate: Number(draft.marginRate || 0),
        defaultTenorMonths: Math.max(1, Number(draft.defaultTenorMonths || 12)),
        gracePeriodMonths: Math.max(0, Number(draft.gracePeriodMonths || 0)),
        upfrontAdminFeePct: Math.max(0, Number(draft.upfrontAdminFeePct || 0)),
        annualAdminFeePct: Math.max(0, Number(draft.annualAdminFeePct || 0)),
        fixedAdminFeeAmount: Math.max(0, Number(draft.fixedAdminFeeAmount || 0)),
        cgcInsuranceFeePct: Math.max(0, Number(draft.cgcInsuranceFeePct || 0)),
        stampDutyQuarterlyPct: Math.max(0, Number(draft.stampDutyQuarterlyPct || 0)),
        highestDebitCommissionPct: Math.max(0, Number(draft.highestDebitCommissionPct || 0)),
        unusedCommitmentFeePct: Math.max(0, Number(draft.unusedCommitmentFeePct || 0)),
        earlySettlementFeePct: Math.max(0, Number(draft.earlySettlementFeePct || 0)),
        isSystemPreset: Boolean(FACILITY_PROGRAM_MAP[draft.id]),
        updatedAt: new Date().toISOString(),
      };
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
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
                  value={draft.baseRate ?? 0}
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
                  value={draft.marginRate ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, marginRate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'طريقة الحساب' : 'Interest Basis'}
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
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'المدة الافتراضية (شهور)' : 'Default Tenor (Months)'}
                </label>
                <input
                  type="number"
                  min="1"
                  value={draft.defaultTenorMonths ?? 36}
                  onChange={(e) => setDraft((p) => ({ ...p, defaultTenorMonths: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'فترة السماح (شهور)' : 'Grace Period (Months)'}
                </label>
                <input
                  type="number"
                  min="0"
                  value={draft.gracePeriodMonths ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, gracePeriodMonths: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'فائدة فترة السماح' : 'Grace Interest'}
                </label>
                <select
                  value={draft.graceInterestMode || 'interestOnly'}
                  onChange={(e) => setDraft((p) => ({ ...p, graceInterestMode: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-bold"
                >
                  <option value="interestOnly">{isAr ? 'سداد الفائدة فقط' : 'Interest Only'}</option>
                  <option value="deferred">{isAr ? 'ترحيل للأقساط' : 'Deferred'}</option>
                  <option value="none">{isAr ? 'إعفاء كامل' : 'None'}</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'مصاريف إدارية مقدماً (%)' : 'Upfront Admin Fee (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.upfrontAdminFeePct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, upfrontAdminFeePct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'مصاريف متابعة سنوية (%)' : 'Annual Admin Fee (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.annualAdminFeePct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, annualAdminFeePct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'عمولة أعلى رصيد مدين (%)' : 'Peak Debit Comm. (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.highestDebitCommissionPct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, highestDebitCommissionPct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الدمغة النسبية الربع سنوية (%)' : 'Quarterly Stamp Duty (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.stampDutyQuarterlyPct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, stampDutyQuarterlyPct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'رسوم تأمين / CGC (%)' : 'Insurance / CGC (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.cgcInsuranceFeePct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, cgcInsuranceFeePct: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'عمولة السداد المعجل (%)' : 'Early Settlement (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={draft.earlySettlementFeePct ?? 0}
                  onChange={(e) => setDraft((p) => ({ ...p, earlySettlementFeePct: e.target.value }))}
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
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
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
