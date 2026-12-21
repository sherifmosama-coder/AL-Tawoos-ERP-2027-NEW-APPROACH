import React, { useState } from 'react';
import { SlidersHorizontal, Plus, Trash2, ChevronDown } from 'lucide-react';
import {
  FEE_MODES,
  DAY_MODES,
  createEmptyRuleSpec,
  normalizeBankCode,
} from '../../utils/bankEngine';
import AdaptiveSelect from './AdaptiveSelect';

/**
 * Reusable single-rule controls block (Fee Mode + Fixed / % / Min / Max + Clearing Days).
 */
export function RuleSpecFields({
  rule = {},
  onChange,
  disabled = false,
  isAr = true,
  compact = false,
}) {
  const safe = createEmptyRuleSpec(rule);
  const needsPercent = safe.feeMode === 'percent' || safe.feeMode === 'fixed_plus_percent';
  const needsFixed = safe.feeMode === 'fixed' || safe.feeMode === 'fixed_plus_percent';

  const patch = (field, val) => onChange({ ...safe, [field]: val });

  return (
    <div className={`grid ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'} gap-2`}>
      <div className={compact ? 'col-span-2 sm:col-span-1' : 'col-span-2 lg:col-span-2'}>
        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
          {isAr ? 'نظام العمولة:' : 'Fee Formula:'}
        </label>
        <select
          disabled={disabled}
          value={safe.feeMode}
          onChange={(e) => patch('feeMode', e.target.value)}
          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800 disabled:opacity-60"
        >
          {FEE_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {isAr ? m.labelAr : m.labelEn}
            </option>
          ))}
        </select>
      </div>

      {needsFixed && (
        <div>
          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
            {isAr ? 'مبلغ ثابت (ج.م):' : 'Fixed (EGP):'}
          </label>
          <input
            type="number"
            placeholder="0"
            step="0.01"
            min="0"
            disabled={disabled}
            value={safe.fixedAmount}
            onChange={(e) => patch('fixedAmount', Number(e.target.value) || 0)}
            className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono font-bold text-slate-800"
          />
        </div>
      )}

      {needsPercent && (
        <>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
              {isAr ? 'النسبة (%):' : 'Rate (%):'}
            </label>
            <input
              type="number"
              placeholder="0"
              step="0.01"
              min="0"
              disabled={disabled}
              value={safe.percentRate}
              onChange={(e) => patch('percentRate', Number(e.target.value) || 0)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono font-bold text-slate-800"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
              {isAr ? 'الحد الأدنى:' : 'Min Fee:'}
            </label>
            <input
              type="number"
              placeholder="0"
              step="0.01"
              min="0"
              disabled={disabled}
              value={safe.minFee}
              onChange={(e) => patch('minFee', Number(e.target.value) || 0)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
              {isAr ? 'الحد الأقصى (0=بلا):' : 'Max Fee (0=none):'}
            </label>
            <input
              type="number"
              placeholder="0"
              step="0.01"
              min="0"
              disabled={disabled}
              value={safe.maxFee}
              onChange={(e) => patch('maxFee', Number(e.target.value) || 0)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono"
            />
          </div>
        </>
      )}

      <div>
        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
          {isAr ? 'أيام التسوية:' : 'Clearing Days:'}
        </label>
        <input
          type="number"
          placeholder="0"
          min="0"
          step="1"
          disabled={disabled}
          value={safe.clearingDays}
          onChange={(e) => patch('clearingDays', Math.max(0, parseInt(e.target.value || '0', 10)))}
          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-mono font-bold text-slate-800"
        />
      </div>

      <div>
        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
          {isAr ? 'نوع الأيام:' : 'Day Basis:'}
        </label>
        <select
          disabled={disabled}
          value={safe.dayMode}
          onChange={(e) => patch('dayMode', e.target.value)}
          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700"
        >
          {DAY_MODES.map((dm) => (
            <option key={dm.id} value={dm.id}>
              {isAr ? dm.labelAr : dm.labelEn}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/**
 * Full transaction-type rule card: Same Bank + Other Bank + Per Counterparty Bank overrides.
 */
export default function BankFeeRuleEditorRow({
  tranxMeta,
  ruleGroup = {},
  counterpartyBanks = [],
  ownBankCode = '',
  onUpdateRuleGroup,
  disabled = false,
  isAr = true,
}) {
  const [showOverrides, setShowOverrides] = useState(false);
  const [newCpCode, setNewCpCode] = useState('');

  const sameBank = createEmptyRuleSpec(ruleGroup.sameBank);
  const otherBank = createEmptyRuleSpec(ruleGroup.otherBank);
  const cpOverrides = ruleGroup.counterpartyOverrides || {};
  const overrideKeys = Object.keys(cpOverrides);

  const availableCounterparties = counterpartyBanks.filter(
    (cp) =>
      normalizeBankCode(cp.code) !== normalizeBankCode(ownBankCode) &&
      !cpOverrides[normalizeBankCode(cp.code)]
  );

  const handleAddOverride = () => {
    const code = normalizeBankCode(newCpCode);
    if (!code) return;
    onUpdateRuleGroup({
      ...ruleGroup,
      sameBank,
      otherBank,
      counterpartyOverrides: {
        ...cpOverrides,
        [code]: createEmptyRuleSpec(otherBank),
      },
    });
    setNewCpCode('');
  };

  const handleRemoveOverride = (code) => {
    const nextOverrides = { ...cpOverrides };
    delete nextOverrides[code];
    onUpdateRuleGroup({
      ...ruleGroup,
      sameBank,
      otherBank,
      counterpartyOverrides: nextOverrides,
    });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${
            tranxMeta.direction === 'in'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-rose-50 text-rose-700 border-rose-200'
          }`}>
            {tranxMeta.direction === 'in' ? (isAr ? 'وارد' : 'IN') : (isAr ? 'صادر' : 'OUT')}
          </span>
          <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
            {isAr ? tranxMeta.labelAr : tranxMeta.labelEn}
          </h4>
        </div>

        {tranxMeta.supportsCounterparty && (
          <button
            type="button"
            onClick={() => setShowOverrides((p) => !p)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
            <span>
              {isAr
                ? `استثناءات بنوك محددة (${overrideKeys.length})`
                : `Bank-Specific Overrides (${overrideKeys.length})`}
            </span>
            <ChevronDown className={`h-3 w-3 transition-transform ${showOverrides ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {/* Same-Bank Rule */}
      <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70 space-y-2">
        <span className="text-[11px] font-extrabold text-slate-700 block">
          {tranxMeta.supportsCounterparty
            ? (isAr ? 'نفس البنك (داخلي / نفس المؤسسة)' : 'Same Bank (Internal / Same Institution)')
            : (isAr ? 'القاعدة القياسية' : 'Standard Account Rule')}
        </span>
        <RuleSpecFields
          rule={sameBank}
          disabled={disabled}
          isAr={isAr}
          onChange={(nextSame) =>
            onUpdateRuleGroup({ ...ruleGroup, sameBank: nextSame, otherBank, counterpartyOverrides: cpOverrides })
          }
        />
      </div>

      {/* Other-Bank Rule */}
      {tranxMeta.supportsCounterparty && (
        <div className="p-3 rounded-xl bg-blue-50/40 border border-blue-200/60 space-y-2">
          <span className="text-[11px] font-extrabold text-blue-900 block">
            {isAr ? 'بنك آخر مختلف (القاعدة الافتراضية بين البنوك)' : 'Different Counterparty Bank (Default Inter-Bank Rule)'}
          </span>
          <RuleSpecFields
            rule={otherBank}
            disabled={disabled}
            isAr={isAr}
            onChange={(nextOther) =>
              onUpdateRuleGroup({ ...ruleGroup, sameBank, otherBank: nextOther, counterpartyOverrides: cpOverrides })
            }
          />
        </div>
      )}

      {/* Specific Counterparty Overrides */}
      {tranxMeta.supportsCounterparty && showOverrides && (
        <div className="p-3 rounded-xl bg-indigo-50/40 border border-indigo-200/70 space-y-3 animate-in fade-in duration-150">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold text-indigo-900">
              {isAr
                ? 'استثناءات مخصصة لعمولة أو مدة تسوية بنك معين (مثل شيك HSBC على QNB)'
                : 'Specific Counterparty Bank Overrides (e.g., HSBC cheque on QNB)'}
            </span>

            {!disabled && (
              <div className="flex items-center gap-1.5">
                <div className="min-w-[200px]">
                  <AdaptiveSelect
                    options={[
                      { value: '', label: isAr ? 'اختر بنك الطرف الآخر...' : 'Select counterparty bank...' },
                      ...availableCounterparties.map((cp) => ({
                        value: cp.code,
                        label: isAr ? (cp.nameAr || cp.nameEn || cp.code) : (cp.nameEn || cp.nameAr || cp.code),
                        sublabel: cp.code,
                      })),
                    ]}
                    value={newCpCode}
                    onChange={(val) => setNewCpCode(val)}
                    placeholder={isAr ? 'اختر بنك الطرف الآخر...' : 'Select counterparty bank...'}
                    isAr={isAr}
                    className="px-2.5 py-1 bg-white border border-indigo-200 rounded-lg text-[11px] font-bold text-slate-800"
                  />
                </div>
                <button
                  type="button"
                  disabled={!newCpCode}
                  onClick={handleAddOverride}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg text-[11px] font-bold transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isAr ? 'إضافة' : 'Add'}</span>
                </button>
              </div>
            )}
          </div>

          {overrideKeys.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              {isAr
                ? 'لا توجد استثناءات لبنوك محددة؛ يتم تطبيق قاعدة "بنك آخر مختلف".'
                : 'No bank-specific overrides set; the generic Different Bank rule applies.'}
            </p>
          ) : (
            <div className="space-y-2">
              {overrideKeys.map((code) => {
                const cpObj = counterpartyBanks.find((c) => normalizeBankCode(c.code) === code);
                const cpLabel = cpObj ? `${isAr ? cpObj.nameAr : cpObj.nameEn} (${code})` : code;
                return (
                  <div key={code} className="bg-white border border-indigo-200/80 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black text-indigo-900">{cpLabel}</span>
                      {!disabled && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOverride(code)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                          title={isAr ? 'حذف الاستثناء' : 'Remove override'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <RuleSpecFields
                      compact
                      rule={cpOverrides[code]}
                      disabled={disabled}
                      isAr={isAr}
                      onChange={(nextRule) =>
                        onUpdateRuleGroup({
                          ...ruleGroup,
                          sameBank,
                          otherBank,
                          counterpartyOverrides: {
                            ...cpOverrides,
                            [code]: nextRule,
                          },
                        })
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
