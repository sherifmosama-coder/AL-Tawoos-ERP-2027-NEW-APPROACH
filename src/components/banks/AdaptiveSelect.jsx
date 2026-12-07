import React from 'react';
import SearchableSelect from '../SearchableSelect';

export const SEARCHABLE_DROPDOWN_THRESHOLD = 10;

/**
 * Automatically upgrades any select dropdown with more than 10 options
 * to <SearchableSelect />, while rendering a lightweight native <select>
 * for compact lists (<= 10 options).
 */
export default function AdaptiveSelect({
  options = [],
  value = '',
  onChange = () => {},
  placeholder = '',
  disabled = false,
  required = false,
  isAr = true,
  className = '',
  threshold = SEARCHABLE_DROPDOWN_THRESHOLD,
  alwaysSearchable = false,
}) {
  const normalized = (options || []).map((opt) =>
    typeof opt === 'string'
      ? { value: opt, label: opt }
      : {
          value: opt.value ?? '',
          label: opt.label ?? String(opt.value ?? ''),
          sublabel: opt.sublabel || '',
          badgeText: opt.badgeText || '',
          disabled: Boolean(opt.disabled),
        }
  );

  const useSearchable = alwaysSearchable || normalized.length > threshold;

  if (useSearchable) {
    return (
      <SearchableSelect
        options={normalized}
        value={value}
        onChange={(val) => onChange(val ?? '')}
        placeholder={placeholder || (isAr ? '-- اختر --' : '-- Select --')}
        disabled={disabled}
        required={required}
        isAr={isAr}
      />
    );
  }

  return (
    <select
      value={value}
      disabled={disabled}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ||
        'w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 disabled:opacity-50'
      }
    >
      {placeholder && !normalized.some((o) => String(o.value) === '') && (
        <option value="">{placeholder}</option>
      )}
      {normalized.map((opt) => (
        <option key={String(opt.value)} value={opt.value} disabled={opt.disabled}>
          {opt.label}
          {opt.sublabel ? ` (${opt.sublabel})` : ''}
        </option>
      ))}
    </select>
  );
}
