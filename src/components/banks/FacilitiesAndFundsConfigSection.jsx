import React, { useState, useEffect, useMemo } from 'react';
import {
  Sparkles,
  Plus,
  Copy,
  Trash2,
  Percent,
  Save,
  Bot,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../firebase';
import {
  DEFAULT_FACILITY_PROGRAMS,
  FACILITY_PROGRAM_MAP,
  mergeFacilityProgramCatalog,
  getEffectiveAnnualRatePct,
  addMonthsIsoDate,
  diffMonthsBetweenIsoDates,
} from '../../utils/facilityProgramsEngine';

function buildEmptyProgram(facilityType = 'loan') {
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

export default function FacilitiesAndFundsConfigSection({
  customPrograms = [],
  onSaveProgramsCatalog = async () => {},
  canEditConfig = false,
  isGeneralAdmin = false,
  onToast = () => {},
  onError = () => {},
  isAr = true,
}) {
  const allPrograms = useMemo(
    () => mergeFacilityProgramCatalog(customPrograms),
    [customPrograms]
  );

  const [selectedId, setSelectedId] = useState(() => allPrograms[0]?.id || '');
  const [draft, setDraft] = useState(() => ({
    ...(allPrograms[0] || buildEmptyProgram('loan')),
  }));
  const [isSavingProgram, setIsSavingProgram] = useState(false);

  // Sync selection if catalog updates and current id was removed
  useEffect(() => {
    const matched = allPrograms.find((p) => p.id === selectedId);
    if (!matched && allPrograms[0]) {
      setSelectedId(allPrograms[0].id);
      setDraft({ ...allPrograms[0] });
    }
  }, [allPrograms, selectedId]);

  const handleSelectProgram = (prog) => {
    setSelectedId(prog.id);
    setDraft({
      ...prog,
      monthlyPaymentDay: Number(prog.monthlyPaymentDay ?? (prog.facilityType === 'overdraft' ? 28 : 1)),
    });
  };

  const handleNewFromScratch = () => {
    const blank = buildEmptyProgram('loan');
    setSelectedId(blank.id);
    setDraft(blank);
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
  };

  const handleSaveProgram = async () => {
    if (!canEditConfig) return;
    if (!String(draft.nameAr || '').trim() && !String(draft.nameEn || '').trim()) {
      onError(isAr ? 'يرجى إدخال اسم البرنامج' : 'Program name is required');
      return;
    }
    setIsSavingProgram(true);
    try {
      const tenor = Math.max(1, Number(draft.defaultTenorMonths || 12));
      const payDay = Math.max(1, Math.min(31, Math.floor(Number(draft.monthlyPaymentDay || 1))));
      const act = String(draft.activationDate || '').slice(0, 10);
      const computedEnd = act ? addMonthsIsoDate(act, tenor) : '';
      const end = String(draft.endDate || computedEnd || '').slice(0, 10);
      const normalized = {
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
      const existingCustom = (Array.isArray(customPrograms) ? customPrograms : []).filter(
        (p) => p?.id && p.id !== normalized.id
      );
      await onSaveProgramsCatalog([...existingCustom, normalized]);
      onToast(isAr ? 'تم حفظ برنامج التمويل في المكتبة ✓' : 'Facility program saved to library ✓');
    } catch (e) {
      onError(e?.message || 'Failed to save program');
    } finally {
      setIsSavingProgram(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (!canEditConfig || FACILITY_PROGRAM_MAP[draft.id]) return;
    setIsSavingProgram(true);
    try {
      const next = (Array.isArray(customPrograms) ? customPrograms : []).filter(
        (p) => p?.id !== draft.id
      );
      await onSaveProgramsCatalog(next);
      const fallback = DEFAULT_FACILITY_PROGRAMS[0];
      setSelectedId(fallback.id);
      setDraft({ ...fallback });
      onToast(isAr ? 'تم حذف البرنامج المخصص ✓' : 'Custom program deleted ✓');
    } catch (e) {
      onError(e?.message || 'Failed to delete program');
    } finally {
      setIsSavingProgram(false);
    }
  };

  // ─── Section 2: Free AI Provider Settings for Daily NAV ─────────────────────
  const [aiState, setAiState] = useState({
    loading: false,
    saving: false,
    configured: false,
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    baseUrl: '',
    apiKey: '',
  });

  useEffect(() => {
    if (!isGeneralAdmin) return;
    let active = true;
    setAiState((p) => ({ ...p, loading: true }));
    const fn = httpsCallable(functions, 'financeGetAiNavConfigStatus');
    fn()
      .then((res) => {
        if (!active) return;
        const d = res?.data || {};
        setAiState((p) => ({
          ...p,
          loading: false,
          configured: Boolean(d.configured),
          provider: d.provider || 'gemini',
          model: d.model || (d.provider === 'groq' ? 'openai/gpt-oss-120b' : 'gemini-2.5-flash'),
          baseUrl: d.baseUrl || '',
        }));
      })
      .catch(() => {
        if (active) setAiState((p) => ({ ...p, loading: false }));
      });
    return () => {
      active = false;
    };
  }, [isGeneralAdmin]);

  const handleSaveAiConfig = async (e) => {
    e.preventDefault();
    if (!isGeneralAdmin) return;
    setAiState((p) => ({ ...p, saving: true }));
    try {
      const fn = httpsCallable(functions, 'financeSaveAiNavConfig');
      await fn({
        provider: aiState.provider,
        model: aiState.model,
        baseUrl: aiState.baseUrl,
        apiKey: aiState.apiKey,
      });
      setAiState((p) => ({ ...p, saving: false, configured: true, apiKey: '' }));
      onToast(
        isAr
          ? 'تم حفظ إعدادات مزود الذكاء الاصطناعي لأسعار الصناديق بنجاح ✓'
          : 'AI NAV provider configuration saved securely ✓'
      );
    } catch (err) {
      setAiState((p) => ({ ...p, saving: false }));
      onError(err?.message || 'Failed to save AI provider settings');
    }
  };

  const effectiveRate = getEffectiveAnnualRatePct(draft);

  return (
    <div className="space-y-6">
      {/* SECTION 1: CBE & Commercial Facility Programs Inline Builder */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs">
        <div className="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-black flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                {isAr
                  ? '1. مكتبة وبناء برامج التمويل والتسهيلات (مبادرات المركزي CBE & التجاري)'
                  : '1. CBE & Commercial Facility Programs Library'}
              </span>
            </h4>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {isAr
                ? 'استخدم مبادرات البنك المركزي (5% / 11% / 15%) أو أنظمة الكوريدور التجارية، أو أنشئ وخصص قوالب الشركة الافتراضية.'
                : 'Manage CBE 5%/11%/15% initiatives and commercial facility templates used across Loans and Overdrafts.'}
            </p>
          </div>
          {canEditConfig && (
            <button
              type="button"
              onClick={handleNewFromScratch}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? 'برنامج جديد من الصفر' : 'New From Scratch'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Presets & Custom List */}
          <div className="lg:col-span-4 border-e border-slate-200 bg-slate-50/70 p-4 space-y-2 max-h-[540px] overflow-y-auto">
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
                        ? isAr ? 'جاري مدين' : 'Overdraft'
                        : isAr ? 'قرض' : 'Loan'}
                    </span>
                    <span className="font-mono text-xs font-black text-slate-900">{eff}%</span>
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 mt-1.5 leading-snug">
                    {isAr ? prog.nameAr : prog.nameEn}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1 flex items-center justify-between">
                    <span>{prog.code}</span>
                    <span>
                      {prog.isSystemPreset ? (isAr ? 'قالب نظام' : 'Preset') : (isAr ? 'مخصص' : 'Custom')}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Inline Editor */}
          <div className="lg:col-span-8 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-900 text-white text-xs font-mono font-black">
                  <Percent className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {isAr ? 'العائد السنوي الفعلي:' : 'Effective Annual Rate:'} {effectiveRate}%
                  </span>
                </span>
              </div>

              {canEditConfig && (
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
                      disabled={isSavingProgram}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{isAr ? 'حذف' : 'Delete'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'اسم البرنامج (عربي) *' : 'Program Name (Arabic) *'}
                </label>
                <input
                  type="text"
                  disabled={!canEditConfig}
                  value={draft.nameAr || ''}
                  onChange={(e) => setDraft((p) => ({ ...p, nameAr: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'اسم البرنامج (إنجليزي)' : 'Program Name (English)'}
                </label>
                <input
                  type="text"
                  disabled={!canEditConfig}
                  value={draft.nameEn || ''}
                  onChange={(e) => setDraft((p) => ({ ...p, nameEn: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'النوع' : 'Facility Type'}
                </label>
                <select
                  disabled={!canEditConfig}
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
                  disabled={!canEditConfig}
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
                    ? isAr ? 'سعر الكوريدور (%)' : 'Corridor Base (%)'
                    : isAr ? 'سعر الفائدة (%)' : 'Base Rate (%)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  disabled={!canEditConfig}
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
                  disabled={!canEditConfig}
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
                    disabled={!canEditConfig}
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
                    disabled={!canEditConfig}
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
                    disabled={!canEditConfig}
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

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-blue-50/50 border border-blue-200/70 rounded-2xl p-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">
                  {draft.facilityType === 'overdraft'
                    ? isAr ? 'تاريخ تفعيل التسهيل' : 'Activation Date'
                    : isAr ? 'تاريخ تفعيل القرض' : 'Loan Activation Date'}
                </label>
                <input
                  type="date"
                  disabled={!canEditConfig}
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
                  disabled={!canEditConfig}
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
                  disabled={!canEditConfig}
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
                  disabled={!canEditConfig}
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
                disabled={!canEditConfig}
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

            {canEditConfig && (
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSavingProgram}
                  onClick={handleSaveProgram}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{isSavingProgram ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ في المكتبة' : 'Save Template')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 2: Daily Auto-NAV AI Provider Settings (Inline) */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs">
        <div className="px-5 py-4 bg-indigo-950 text-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-black flex items-center gap-2">
              <Bot className="h-4 w-4 text-indigo-300 shrink-0" />
              <span>
                {isAr
                  ? '2. إعدادات جلب أسعار وثائق الصناديق تلقائياً (Daily Auto-NAV AI)'
                  : '2. Daily Auto-NAV Free AI Provider Settings (11:00 AM Cairo)'}
              </span>
            </h4>
            <p className="text-[11px] text-indigo-200/80 mt-0.5">
              {isAr
                ? 'يعمل يومياً الساعة 11 صباحاً بتوقيت القاهرة (الأحد–الخميس) لجلب أسعار أصول وثمار كمسودة للمراجعة والاعتماد. يُحفظ المفتاح سرياً على الخادم فقط.'
                : 'Runs daily at 11:00 AM Cairo (Sun–Thu) to fetch fund NAV candidates for explicit confirmation. Keys are stored server-only in system_secrets.'}
            </p>
          </div>
          {aiState.configured && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isAr ? 'مُفعل' : 'Configured'}</span>
            </span>
          )}
        </div>

        <div className="p-5">
          {!isGeneralAdmin ? (
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-600 flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-400 shrink-0" />
              <span>
                {isAr
                  ? 'تعديل مفاتيح واعدادات مزود الذكاء الاصطناعي متاح للمسؤول العام (General Admin) فقط.'
                  : 'Only General Admin can view or configure server AI NAV provider secrets.'}
              </span>
            </div>
          ) : (
            <form onSubmit={handleSaveAiConfig} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'المزود (Free AI API)' : 'AI Provider'}
                  </label>
                  <select
                    disabled={aiState.loading}
                    value={aiState.provider}
                    onChange={(e) => {
                      const p = e.target.value;
                      setAiState((prev) => ({
                        ...prev,
                        provider: p,
                        model:
                          p === 'gemini'
                            ? 'gemini-2.5-flash'
                            : p === 'groq'
                              ? 'openai/gpt-oss-120b'
                              : p === 'openrouter'
                                ? 'openrouter/free'
                                : prev.model,
                      }));
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="gemini">Google Gemini Free Tier (aistudio.google.com — Search Grounding)</option>
                    <option value="groq">Groq Free API (console.groq.com — openai/gpt-oss-120b Browser Search)</option>
                    <option value="openrouter">OpenRouter Free (:free / :online)</option>
                    <option value="custom_openai">Custom OpenAI-Compatible URL</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'اسم الموديل (Model ID)' : 'Model ID'}
                  </label>
                  <input
                    type="text"
                    disabled={aiState.loading}
                    value={aiState.model}
                    onChange={(e) => setAiState((p) => ({ ...p, model: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {aiState.configured
                      ? isAr
                        ? 'مفتاح API جديد (اتركه فارغاً للإبقاء على الحالي)'
                        : 'New API Key (optional)'
                      : 'API Key *'}
                  </label>
                  <input
                    type="password"
                    required={!aiState.configured}
                    disabled={aiState.loading}
                    placeholder="AIza... / gsk_... / sk-or-..."
                    value={aiState.apiKey}
                    onChange={(e) => setAiState((p) => ({ ...p, apiKey: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              {aiState.provider === 'custom_openai' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Base Chat Completions URL *
                  </label>
                  <input
                    type="url"
                    required
                    placeholder="https://api.mistral.ai/v1/chat/completions"
                    value={aiState.baseUrl}
                    onChange={(e) => setAiState((p) => ({ ...p, baseUrl: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={aiState.saving || aiState.loading}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>
                    {aiState.saving
                      ? isAr ? 'جاري الحفظ...' : 'Saving...'
                      : isAr ? 'حفظ إعدادات مزود AI' : 'Save AI Provider'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
