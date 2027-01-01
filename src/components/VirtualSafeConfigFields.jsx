import React from 'react';
import { Upload, Trash2, Smartphone, Zap, Building2, ShieldAlert, Percent } from 'lucide-react';
import { compressBankLogoFile } from '../utils/bankEngine.js';
import {
  SAFE_TYPES,
  EWALLET_PROVIDERS,
  VIRTUAL_FEE_MODES,
  getProviderPlaceholderSet,
  getLimitPlaceholderSet,
  createEmptyVirtualFeeRule,
} from '../utils/virtualSafeHelpers.js';
import SafeAvatar from './SafeAvatar.jsx';

const FEE_RULE_SECTIONS = [
  {
    key: 'outgoing',
    labelAr: 'تحويل / صرف صادر',
    labelEn: 'Outgoing Transfer / Payment',
  },
  {
    key: 'withdrawal',
    labelAr: 'سحب نقدي (ATM / فرع / خزينة)',
    labelEn: 'Cash Withdrawal (ATM / Branch / Vault)',
  },
  {
    key: 'incoming',
    labelAr: 'تحصيل / استلام وارد',
    labelEn: 'Incoming Collection / Receipt',
  },
];

/**
 * Reusable configuration fields shared by SafesMaster and DynamicSafeSettingsModal.
 * - Safe logo upload/URL is available on ALL safes (physical or virtual).
 * - Virtual-only sections appear when safeType is 'e_wallet' or 'instapay'.
 * - Standard Egypt provider fee rates & CBE limits are shown strictly as placeholders/hints.
 */
export default function VirtualSafeConfigFields({
  value = {},
  onChange,
  corporateBanks = [],
  isAr = true,
  onError = () => {},
}) {
  const safeType = value.safeType || 'physical';
  const isVirtual = safeType === 'e_wallet' || safeType === 'instapay';
  const feePlaceholders = getProviderPlaceholderSet(safeType);
  const limitPlaceholders = getLimitPlaceholderSet(safeType);

  const patch = (next) => onChange({ ...value, ...next });

  const handleUploadLogo = async (file) => {
    if (!file) return;
    try {
      const dataUrl = await compressBankLogoFile(file, 160);
      patch({ logoDataUrl: dataUrl });
    } catch (err) {
      onError(err?.message || (isAr ? 'تعذر قراءة ملف الشعار' : 'Failed to process logo image'));
    }
  };

  const patchFeeRule = (ruleKey, field, fieldVal) => {
    const prevRules = value.feeRules || {};
    const prevRule = createEmptyVirtualFeeRule(prevRules[ruleKey]);
    patch({
      feeRules: {
        ...prevRules,
        [ruleKey]: { ...prevRule, [field]: fieldVal },
      },
    });
  };

  const patchLimit = (field, fieldVal) => {
    const prevLimits = value.transactionLimits || {};
    patch({
      transactionLimits: {
        ...prevLimits,
        [field]: fieldVal,
      },
    });
  };

  const activeBanks = (corporateBanks || []).filter((b) => b && b.isActive !== false && !b.isDeleted);

  return (
    <div className="space-y-4 text-xs">
      {/* 1. Safe Logo Upload (Available for ALL safes: physical & virtual) */}
      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
        <label className="block font-bold text-slate-700">
          {isAr ? 'شعار / أيقونة الخزينة (اختياري):' : 'Safe Logo / Icon (optional):'}
        </label>
        <div className="flex flex-wrap items-center gap-2.5">
          <SafeAvatar safe={{ ...value, safeType }} size="lg" />
          <div className="flex-1 min-w-[200px] flex items-center gap-1.5">
            <input
              type="text"
              value={String(value.logoDataUrl || '').startsWith('data:') ? '' : (value.logoDataUrl || '')}
              onChange={(e) => patch({ logoDataUrl: e.target.value.trim() })}
              placeholder={
                String(value.logoDataUrl || '').startsWith('data:')
                  ? (isAr ? 'تم رفع صورة الشعار ✓' : 'Logo image uploaded ✓')
                  : (isAr ? 'رابط الصورة https://... أو اضغط رفع' : 'Paste image URL or click Upload')
              }
              className="flex-1 min-w-0 px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-[11px] font-mono"
            />
            <label className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-[11px] font-bold cursor-pointer shrink-0">
              <Upload className="h-3.5 w-3.5" />
              <span>{isAr ? 'رفع صورة' : 'Upload'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadLogo(file);
                  e.target.value = '';
                }}
              />
            </label>
            {value.logoDataUrl && (
              <button
                type="button"
                onClick={() => patch({ logoDataUrl: '' })}
                className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                title={isAr ? 'إزالة الشعار' : 'Remove logo'}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Safe Type Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block font-bold text-slate-700 mb-1">
            {isAr ? 'نوع الخزينة:' : 'Safe Type:'}
          </label>
          <select
            value={safeType}
            onChange={(e) => {
              const nextType = e.target.value;
              patch({
                safeType: nextType,
                isVirtual: nextType === 'e_wallet' || nextType === 'instapay',
                walletProvider: nextType === 'e_wallet' ? (value.walletProvider || 'orange_cash') : '',
              });
            }}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-800"
          >
            {SAFE_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {isAr ? t.labelAr : t.labelEn}
              </option>
            ))}
          </select>
        </div>

        {/* Provider Dropdown (for E-Wallet only) */}
        {safeType === 'e_wallet' && (
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isAr ? 'مزود المحفظة الإلكترونية:' : 'E-Wallet Provider:'}
            </label>
            <select
              value={value.walletProvider || 'orange_cash'}
              onChange={(e) => patch({ walletProvider: e.target.value })}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-800"
            >
              {EWALLET_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {isAr ? p.labelAr : p.labelEn}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* InstaPay badge hint */}
        {safeType === 'instapay' && (
          <div className="flex items-end">
            <div className="w-full px-3 py-2 rounded-xl bg-purple-50 border border-purple-200 text-purple-800 font-bold flex items-center gap-2">
              <Zap className="h-4 w-4 shrink-0 text-purple-600" />
              <span>{isAr ? 'بدون جرد بنكنوت — يدعم التحويل المباشر للبنوك' : 'No banknotes — direct bank sweep enabled'}</span>
            </div>
          </div>
        )}
      </div>

      {/* Virtual-Specific Settings */}
      {isVirtual && (
        <div className="space-y-4 p-3.5 rounded-2xl bg-indigo-50/40 border border-indigo-200/80">
          <div className="flex items-center gap-2 text-indigo-900 font-extrabold">
            {safeType === 'instapay' ? <Zap className="h-4 w-4 text-purple-600" /> : <Smartphone className="h-4 w-4 text-amber-600" />}
            <span>
              {isAr ? 'إعدادات الحساب الافتراضي / الإلكتروني' : 'Virtual Account Configuration'}
            </span>
          </div>

          {safeType === 'e_wallet' && value.walletProvider === 'other' && (
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isAr ? 'اسم مزود المحفظة (مخصص):' : 'Custom Provider Name:'}
              </label>
              <input
                type="text"
                value={value.walletProviderCustomName || ''}
                onChange={(e) => patch({ walletProviderCustomName: e.target.value })}
                placeholder={isAr ? 'مثال: محفظة البنك الأهلي' : 'e.g. NBE Phone Cash'}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {safeType === 'instapay'
                  ? (isAr ? 'عنوان إنستاباي (IPA) / رقم الهاتف:' : 'InstaPay Handle (IPA) / Phone:')
                  : (isAr ? 'رقم الهاتف المسجل بالمحفظة:' : 'Wallet Mobile Number:')}
              </label>
              <input
                type="text"
                value={value.accountIdentifier || ''}
                onChange={(e) => patch({ accountIdentifier: e.target.value })}
                placeholder={safeType === 'instapay' ? 'name@instapay' : '012XXXXXXXX'}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Building2 className="h-3.5 w-3.5 text-slate-500" />
                <span>{isAr ? 'الحساب البنكي الافتراضي للتحويل (اختياري):' : 'Default Sweep Bank Account (optional):'}</span>
              </label>
              <select
                value={value.defaultTargetBankId || ''}
                onChange={(e) => patch({ defaultTargetBankId: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-800"
              >
                <option value="">{isAr ? 'بدون تحديد مسبق' : 'None selected'}</option>
                {activeBanks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {isAr ? (b.bankNameAr || b.accountLabel || b.id) : (b.bankNameEn || b.accountLabel || b.id)} ({b.currency || 'EGP'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Transaction Fee Rules (Placeholders ONLY — never pre-filled!) */}
          <div className="space-y-2.5 pt-2 border-t border-indigo-200/70">
            <div className="flex items-center justify-between flex-wrap gap-1">
              <span className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <Percent className="h-3.5 w-3.5 text-indigo-600" />
                <span>{isAr ? 'قواعد العمولات لكل عملية (اختياري):' : 'Transaction Fee Rules (optional):'}</span>
              </span>
              <span className="text-[10px] text-slate-500">
                {isAr ? 'الأرقام الظاهرة بالرمادي استرشادية فقط وليست محفوظة' : 'Gray placeholder values are reference hints only'}
              </span>
            </div>

            {FEE_RULE_SECTIONS.map((sec) => {
              const rule = createEmptyVirtualFeeRule(value.feeRules?.[sec.key]);
              const ph = feePlaceholders[sec.key] || {};
              const needsFixed = rule.feeMode === 'fixed' || rule.feeMode === 'fixed_plus_percent';
              const needsPercent = rule.feeMode === 'percent' || rule.feeMode === 'fixed_plus_percent';

              return (
                <div key={sec.key} className="p-2.5 bg-white rounded-xl border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 text-[11px]">
                      {isAr ? sec.labelAr : sec.labelEn}
                    </span>
                    {ph.hintAr && (
                      <span className="text-[10px] text-slate-400">
                        {isAr ? ph.hintAr : ph.hintEn}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div className="col-span-2 sm:col-span-1">
                      <select
                        value={rule.feeMode}
                        onChange={(e) => patchFeeRule(sec.key, 'feeMode', e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800"
                      >
                        {VIRTUAL_FEE_MODES.map((m) => (
                          <option key={m.id} value={m.id}>
                            {isAr ? m.labelAr : m.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>

                    {needsFixed && (
                      <div>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={rule.fixedAmount}
                          onChange={(e) => patchFeeRule(sec.key, 'fixedAmount', e.target.value)}
                          placeholder={`${isAr ? 'ثابت' : 'Fixed'}: ${ph.fixedAmount ?? '0'}`}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
                        />
                      </div>
                    )}

                    {needsPercent && (
                      <>
                        <div>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={rule.percentRate}
                            onChange={(e) => patchFeeRule(sec.key, 'percentRate', e.target.value)}
                            placeholder={`%: ${ph.percentRate ?? '0'}`}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
                          />
                        </div>
                        <div>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={rule.minFee}
                            onChange={(e) => patchFeeRule(sec.key, 'minFee', e.target.value)}
                            placeholder={`${isAr ? 'أدنى' : 'Min'}: ${ph.minFee ?? '0'}`}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
                          />
                        </div>
                        <div>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={rule.maxFee}
                            onChange={(e) => patchFeeRule(sec.key, 'maxFee', e.target.value)}
                            placeholder={`${isAr ? 'أقصى' : 'Max'}: ${ph.maxFee ?? '0'}`}
                            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Regulatory Daily / Monthly / Per-Tx Limits (Soft Warnings, Placeholders ONLY) */}
          <div className="space-y-2 pt-2 border-t border-indigo-200/70">
            <div className="flex items-center gap-1.5 font-extrabold text-slate-800">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
              <span>{isAr ? 'حدود المعاملات (تنبيه فقط بدون إيقاف):' : 'Transaction Limits (soft warning only):'}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الحد الأقصى للمعاملة (ج.م):' : 'Per-Transaction Limit (EGP):'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={value.transactionLimits?.perTransaction ?? ''}
                  onChange={(e) => patchLimit('perTransaction', e.target.value)}
                  placeholder={limitPlaceholders.perTransaction}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الحد اليومي (ج.م):' : 'Daily Limit (EGP):'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={value.transactionLimits?.daily ?? ''}
                  onChange={(e) => patchLimit('daily', e.target.value)}
                  placeholder={limitPlaceholders.daily}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الحد الشهري (ج.م):' : 'Monthly Limit (EGP):'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={value.transactionLimits?.monthly ?? ''}
                  onChange={(e) => patchLimit('monthly', e.target.value)}
                  placeholder={limitPlaceholders.monthly}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold text-xs"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
