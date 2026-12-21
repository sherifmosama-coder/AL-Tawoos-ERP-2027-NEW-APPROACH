/**
 * Global Arabic-Indic & Persian numeral normalizer.
 * Converts:
 *   - Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) -> 0123456789
 *   - Extended Arabic-Indic / Persian digits (۰۱۲۳۴۵۶۷۸۹) -> 0123456789
 *   - Arabic decimal separator (٫ U+066B) -> .
 *   - Arabic thousands separator (٬ U+066C) -> '' (stripped)
 *
 * Opt-out on any element (or ancestor) with: data-keep-arabic-numerals="true"
 */

const ARABIC_NUMERAL_TEST_RE = /[\u0660-\u0669\u06F0-\u06F9\u066B\u066C]/;
const ARABIC_NUMERAL_REPLACE_RE = /[\u0660-\u0669\u06F0-\u06F9\u066B\u066C]/g;

const SKIPPED_INPUT_TYPES = new Set([
  'password',
  'file',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'color',
  'range',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
  'hidden',
]);

export function normalizeArabicNumerals(value) {
  if (typeof value !== 'string' || !ARABIC_NUMERAL_TEST_RE.test(value)) {
    return value;
  }
  return value.replace(ARABIC_NUMERAL_REPLACE_RE, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    if (code === 0x066b) return '.';
    if (code === 0x066c) return '';
    return ch;
  });
}

function isEligibleTextControl(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.disabled || el.readOnly) return false;
  if (typeof el.closest === 'function' && el.closest('[data-keep-arabic-numerals="true"]')) {
    return false;
  }
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    return !SKIPPED_INPUT_TYPES.has(type);
  }
  return false;
}

function supportsSelectionRange(el) {
  if (!el || el.tagName === 'TEXTAREA') return true;
  const type = String(el.type || 'text').toLowerCase();
  return type === 'text' || type === 'search' || type === 'url' || type === 'tel';
}

function setNativeValue(el, nextValue) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
}

let installed = false;

export function installGlobalArabicNumeralNormalizer() {
  if (installed || typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }
  installed = true;

  let isNormalizing = false;

  const dispatchNormalizedInput = (el) => {
    isNormalizing = true;
    try {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      isNormalizing = false;
    }
  };

  // Handle typing & IME inserts before browser rejects Arabic digits on <input type="number">
  const handleBeforeInput = (e) => {
    if (isNormalizing || e.isComposing) return;
    const el = e.target;
    if (!isEligibleTextControl(el)) return;
    if (typeof e.data !== 'string' || !ARABIC_NUMERAL_TEST_RE.test(e.data)) return;

    const normalized = normalizeArabicNumerals(e.data);
    if (normalized === e.data) return;

    e.preventDefault();

    const type = String(el.type || 'text').toLowerCase();
    if (supportsSelectionRange(el) && typeof el.setRangeText === 'function') {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const nextValue = el.value.slice(0, start) + normalized + el.value.slice(end);
      setNativeValue(el, nextValue);
      const nextCursor = start + normalized.length;
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // Ignore browsers disallowing selection updates
      }
      dispatchNormalizedInput(el);
      return;
    }

    // <input type="number"> and other non-selectable inputs: append/replace conservatively
    const current = String(el.value || '');
    const nextValue = type === 'number' ? current + normalized : current + normalized;
    setNativeValue(el, nextValue);
    dispatchNormalizedInput(el);
  };

  // Handle paste cleanly across text, search, tel, textarea, and number inputs
  const handlePaste = (e) => {
    if (isNormalizing) return;
    const el = e.target;
    if (!isEligibleTextControl(el)) return;
    const rawText = e.clipboardData?.getData('text/plain');
    if (typeof rawText !== 'string' || !ARABIC_NUMERAL_TEST_RE.test(rawText)) return;

    const normalized = normalizeArabicNumerals(rawText);
    if (normalized === rawText) return;

    e.preventDefault();

    if (supportsSelectionRange(el)) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const nextValue = el.value.slice(0, start) + normalized + el.value.slice(end);
      setNativeValue(el, nextValue);
      const nextCursor = start + normalized.length;
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // Ignore
      }
      dispatchNormalizedInput(el);
      return;
    }

    setNativeValue(el, normalized);
    dispatchNormalizedInput(el);
  };

  // Safety net for autofill, mobile keyboards, IME compositionend, or drag-drop text
  const handleInput = (e) => {
    if (isNormalizing) return;
    const el = e.target;
    if (!isEligibleTextControl(el)) return;
    const current = el.value;
    if (typeof current !== 'string' || !ARABIC_NUMERAL_TEST_RE.test(current)) return;

    const normalized = normalizeArabicNumerals(current);
    if (normalized === current) return;

    let nextCursor = null;
    if (supportsSelectionRange(el)) {
      try {
        const beforeCursor = current.slice(0, el.selectionStart ?? current.length);
        nextCursor = normalizeArabicNumerals(beforeCursor).length;
      } catch {
        nextCursor = null;
      }
    }

    setNativeValue(el, normalized);
    if (nextCursor !== null) {
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // Ignore
      }
    }
    dispatchNormalizedInput(el);
  };

  document.addEventListener('beforeinput', handleBeforeInput, true);
  document.addEventListener('paste', handlePaste, true);
  document.addEventListener('input', handleInput, true);

  return () => {
    document.removeEventListener('beforeinput', handleBeforeInput, true);
    document.removeEventListener('paste', handlePaste, true);
    document.removeEventListener('input', handleInput, true);
    installed = false;
  };
}
