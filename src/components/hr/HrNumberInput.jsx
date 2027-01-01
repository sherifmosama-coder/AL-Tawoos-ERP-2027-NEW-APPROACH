import React, { useState } from 'react';

/**
 * HR Number Input — Never pre-fills `0`.
 * Renders an empty input with a virtual `placeholder` (default `'0'`) whenever the
 * underlying value is empty, null, undefined, or `0` (unless `allowZero` is true).
 * Preserves raw typing drafts while focused (e.g. `0.5`, `.5`, or backspacing to `''`)
 * so leading zeros never intercept user input.
 *
 * Props:
 * - `value`: number | string | null | undefined
 * - `onChange`: standard input onChange handler (receives synthetic-like event `{ target: { value } }`)
 * - `onValueChange`: optional convenience callback `(rawDisplayString) => void`
 * - `placeholder`: virtual placeholder (default `'0'`)
 * - `allowZero`: set `true` only if a literal `0` should remain visible unfocused
 */
export default function HrNumberInput({
  value,
  onChange,
  onValueChange,
  placeholder = '0',
  allowZero = false,
  onFocus,
  onBlur,
  ...rest
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');

  const formatUnfocused = (v) => {
    if (v === '' || v === null || v === undefined) return '';
    const str = String(v).trim();
    if (str === '') return '';
    const num = Number(str);
    if (!Number.isFinite(num)) return str;
    if (!allowZero && num === 0) return '';
    return str;
  };

  const displayValue = focused ? draft : formatUnfocused(value);

  const handleFocus = (e) => {
    setFocused(true);
    setDraft(formatUnfocused(value));
    if (onFocus) onFocus(e);
  };

  const handleChange = (e) => {
    const raw = e.target.value;
    setDraft(raw);
    if (onValueChange) onValueChange(raw);
    if (onChange) onChange(e);
  };

  const handleBlur = (e) => {
    setFocused(false);
    setDraft('');
    if (onBlur) onBlur(e);
  };

  return (
    <input
      {...rest}
      type="number"
      placeholder={placeholder}
      value={displayValue}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
}
