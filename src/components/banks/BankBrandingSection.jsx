import React, { useState } from 'react';
import { Upload, Trash2, RotateCcw, Plus, Check, Palette } from 'lucide-react';
import {
  BANK_BRAND_COLOR_PRESETS,
  BANK_INSTITUTION_OPTIONS,
  DEFAULT_BANK_BRANDS,
  resolveBankGroupBrand,
  compressBankLogoFile,
  normalizeBankCode,
} from '../../utils/bankEngine';
import BankGroupAvatar from './BankGroupAvatar';

export default function BankBrandingSection({
  availableBankGroups = [],
  bankConfig = {},
  onSaveBrandsMap,
  canEditConfig = false,
  onToast = () => {},
  onError = () => {},
  isAr = true,
}) {
  const [newGroupCode, setNewGroupCode] = useState('');
  const [isAddingGroup, setIsAddingGroup] = useState(false);
  const [savingCode, setSavingCode] = useState(null);
  const [drafts, setDrafts] = useState({});

  const getDraftBrand = (code) => {
    const resolved = resolveBankGroupBrand(code, bankConfig);
    return drafts[code] ? { ...resolved, ...drafts[code] } : resolved;
  };

  const patchDraft = (code, patch) => {
    setDrafts((prev) => ({
      ...prev,
      [code]: { ...(prev[code] || {}), ...patch },
    }));
  };

  const handleUploadLogo = async (code, file) => {
    if (!file || !canEditConfig) return;
    try {
      const dataUrl = await compressBankLogoFile(file, 160);
      patchDraft(code, { logoDataUrl: dataUrl });
    } catch (err) {
      onError(err?.message || (isAr ? 'تعذر قراءة ملف الشعار' : 'Failed to process logo image'));
    }
  };

  const handleSaveBrand = async (code) => {
    if (!canEditConfig) return;
    const brand = getDraftBrand(code);
    setSavingCode(code);
    try {
      const nextBrands = {
        ...(bankConfig?.bankBrands || {}),
        [code]: {
          nameAr: String(brand.nameAr || '').trim() || code,
          nameEn: String(brand.nameEn || '').trim() || code,
          primaryColor: brand.primaryColor,
          secondaryColor: brand.secondaryColor,
          textColor: brand.textColor,
          shortMark: brand.shortMark.slice(0, 6),
          logoDataUrl: brand.logoDataUrl || '',
        },
      };
      await onSaveBrandsMap(nextBrands);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
      onToast(isAr ? `تم حفظ شعار وألوان بنك ${code} ✓` : `Saved logo & color scheme for ${code} ✓`);
    } catch (err) {
      onError(err?.message || 'Failed saving bank branding');
    } finally {
      setSavingCode(null);
    }
  };

  const handleResetBrand = async (code) => {
    if (!canEditConfig) return;
    setSavingCode(code);
    try {
      const nextBrands = { ...(bankConfig?.bankBrands || {}) };
      delete nextBrands[code];
      await onSaveBrandsMap(nextBrands);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
      onToast(isAr ? `تمت استعادة الهوية الافتراضية لبنك ${code} ✓` : `Reset ${code} branding to defaults ✓`);
    } catch (err) {
      onError(err?.message || 'Failed resetting bank branding');
    } finally {
      setSavingCode(null);
    }
  };

  const handleAddNewGroupBrand = async (e) => {
    e.preventDefault();
    const clean = normalizeBankCode(newGroupCode);
    if (!clean || !canEditConfig) return;
    const fallbackBrand = resolveBankGroupBrand(clean, bankConfig);
    const preset = DEFAULT_BANK_BRANDS[clean] || {
      primaryColor: '#4338CA',
      secondaryColor: '#EEF2FF',
      textColor: '#3730A3',
      shortMark: clean.slice(0, 4),
      logoDataUrl: '',
    };
    const nextBrands = {
      ...(bankConfig?.bankBrands || {}),
      [clean]: bankConfig?.bankBrands?.[clean] || {
        ...preset,
        nameAr: fallbackBrand.nameAr || clean,
        nameEn: fallbackBrand.nameEn || clean,
      },
    };
    await onSaveBrandsMap(nextBrands);
    setNewGroupCode('');
    setIsAddingGroup(false);
    onToast(isAr ? `تمت إضافة مجموعة ${clean} ✓` : `Added bank group ${clean} ✓`);
  };

  const allCodes = Array.from(
    new Set([
      ...BANK_INSTITUTION_OPTIONS.filter((o) => o.code !== 'OTHER').map((o) => o.code),
      ...availableBankGroups,
      ...Object.keys(bankConfig?.bankBrands || {}),
    ])
  ).sort();

  return (
    <div className="space-y-4">
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <Palette className="h-4 w-4 text-indigo-600 shrink-0" />
            <span>{isAr ? 'أسماء وشعارات وألوان البنوك (عربي / إنجليزي)' : 'Bank Institution Names, Logos & Color Schemes (AR/EN)'}</span>
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isAr
              ? 'عدّل اسم البنك بالعربية والإنجليزية والرمز المختصر والشعار والألوان؛ ينعكس التعديل فوراً على كل البطاقات والقوائم في المالية والبيانات الأساسية.'
              : 'Edit each bank’s Arabic & English name, short badge, logo, and theme; updates reflect live across Finance and Master Data.'}
          </p>
        </div>

        {canEditConfig && (
          isAddingGroup ? (
            <form onSubmit={handleAddNewGroupBrand} className="flex items-center gap-1.5">
              <input
                type="text"
                required
                maxLength={20}
                value={newGroupCode}
                onChange={(e) => setNewGroupCode(e.target.value.toUpperCase())}
                placeholder={isAr ? 'كود البنك (FAB)' : 'Code (e.g. FAB)'}
                className="w-32 px-2.5 py-1.5 bg-white border border-indigo-300 rounded-xl text-xs font-mono font-bold uppercase"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                {isAr ? 'إضافة' : 'Add'}
              </button>
              <button
                type="button"
                onClick={() => { setIsAddingGroup(false); setNewGroupCode(''); }}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setIsAddingGroup(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? 'إضافة مجموعة بنك جديدة' : 'Add New Bank Group'}</span>
            </button>
          )
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {allCodes.map((code) => {
          const brand = getDraftBrand(code);
          const isDirty = Boolean(drafts[code]);

          return (
            <div
              key={code}
              style={{ borderTopColor: brand.primaryColor }}
              className="bg-white border border-slate-200 border-t-4 rounded-2xl p-4 space-y-3.5 shadow-2xs"
            >
              {/* Live Preview Header */}
              <div
                style={{ backgroundColor: brand.secondaryColor }}
                className="p-3 rounded-2xl border border-slate-200/70 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <BankGroupAvatar bankGroup={code} brandOverride={brand} size="lg" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        style={{
                          backgroundColor: '#ffffff',
                          borderColor: brand.primaryColor,
                          color: brand.textColor,
                        }}
                        className="font-mono font-black text-xs px-2 py-0.5 rounded-lg border"
                      >
                        {brand.shortMark || code}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        {code}
                      </span>
                    </div>
                    <div className="text-xs font-extrabold text-slate-900 mt-1 truncate">
                      {isAr ? brand.nameAr : brand.nameEn}
                    </div>
                  </div>
                </div>

                {brand.hasCustomBrand && !isDirty && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/90 text-emerald-700 border border-emerald-200 shrink-0">
                    {isAr ? 'مخصص' : 'Custom'}
                  </span>
                )}
              </div>

              {/* Editable Bank Names (Arabic / English) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {isAr ? 'اسم البنك (عربي):' : 'Bank Name (Arabic):'}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditConfig}
                    value={brand.nameAr || ''}
                    onChange={(e) => patchDraft(code, { nameAr: e.target.value })}
                    placeholder={code}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs text-slate-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {isAr ? 'اسم البنك (إنجليزي):' : 'Bank Name (English):'}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditConfig}
                    value={brand.nameEn || ''}
                    onChange={(e) => patchDraft(code, { nameEn: e.target.value })}
                    placeholder={code}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs text-slate-900 focus:bg-white"
                  />
                </div>
              </div>

              {/* Logo Upload & URL & Short Mark */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {isAr ? 'الرمز المختصر (Monogram):' : 'Short Mark:'}
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    disabled={!canEditConfig}
                    value={brand.shortMark}
                    onChange={(e) => patchDraft(code, { shortMark: e.target.value.toUpperCase() })}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-xs uppercase"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {isAr ? 'رفع شعار أو لصق رابط الشعار:' : 'Upload Logo or Paste Image URL:'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      disabled={!canEditConfig}
                      value={brand.logoDataUrl?.startsWith('data:') ? '' : (brand.logoDataUrl || '')}
                      onChange={(e) => patchDraft(code, { logoDataUrl: e.target.value.trim() })}
                      placeholder={brand.logoDataUrl?.startsWith('data:') ? (isAr ? 'تم رفع صورة الشعار ✓' : 'Uploaded logo image ✓') : 'https://...'}
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-mono"
                    />
                    {canEditConfig && (
                      <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-bold cursor-pointer shrink-0">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{isAr ? 'رفع' : 'Upload'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleUploadLogo(code, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                    {canEditConfig && brand.logoDataUrl && (
                      <button
                        type="button"
                        onClick={() => patchDraft(code, { logoDataUrl: '' })}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                        title={isAr ? 'إزالة الشعار' : 'Clear logo'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 1-Click Color Scheme Presets */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500 block">
                  {isAr ? 'أنظمة ألوان جاهزة:' : 'Color Scheme Presets:'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BANK_BRAND_COLOR_PRESETS.map((preset) => {
                    const isSelected =
                      brand.primaryColor.toUpperCase() === preset.primaryColor.toUpperCase() &&
                      brand.secondaryColor.toUpperCase() === preset.secondaryColor.toUpperCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={!canEditConfig}
                        onClick={() =>
                          patchDraft(code, {
                            primaryColor: preset.primaryColor,
                            secondaryColor: preset.secondaryColor,
                            textColor: preset.textColor,
                          })
                        }
                        title={isAr ? preset.labelAr : preset.labelEn}
                        style={{ backgroundColor: preset.primaryColor }}
                        className={`w-6 h-6 rounded-full flex items-center justify-center border-2 transition cursor-pointer ${
                          isSelected ? 'border-slate-900 scale-110 shadow-xs' : 'border-white shadow-2xs hover:scale-105'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3 text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fine-Grained Color Pickers */}
              <div className="grid grid-cols-3 gap-2 text-[10px]">
                <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="color"
                    disabled={!canEditConfig}
                    value={brand.primaryColor}
                    onChange={(e) => patchDraft(code, { primaryColor: e.target.value })}
                    className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-bold text-slate-700">{isAr ? 'اللون الأساسي' : 'Primary'}</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="color"
                    disabled={!canEditConfig}
                    value={brand.secondaryColor}
                    onChange={(e) => patchDraft(code, { secondaryColor: e.target.value })}
                    className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-bold text-slate-700">{isAr ? 'خلفية ناعمة' : 'Surface'}</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="color"
                    disabled={!canEditConfig}
                    value={brand.textColor}
                    onChange={(e) => patchDraft(code, { textColor: e.target.value })}
                    className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-bold text-slate-700">{isAr ? 'لون النص' : 'Text'}</span>
                </label>
              </div>

              {/* Card Actions */}
              {canEditConfig && (
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={savingCode === code || !brand.hasCustomBrand}
                    onClick={() => handleResetBrand(code)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{isAr ? 'الافتراضي' : 'Reset'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!isDirty || savingCode === code}
                    onClick={() => handleSaveBrand(code)}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{savingCode === code ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ الهوية' : 'Save Theme')}</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
