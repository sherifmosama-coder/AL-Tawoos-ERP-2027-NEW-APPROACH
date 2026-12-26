import React, { useState, useRef, useEffect } from 'react';
import { Copy, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

async function writeTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function CopyableCode({
  code,
  label = '',
  className = '',
  iconClassName = '',
  stopPropagation = true,
  prefix = '',
  title = '',
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const textValue = code == null ? '' : String(code).trim();
  if (!textValue) return null;

  const displayText = label || textValue;

  const handleCopy = async (e) => {
    if (stopPropagation) {
      e.preventDefault();
      e.stopPropagation();
    }
    const ok = await writeTextToClipboard(textValue);
    if (ok) {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    }
  };

  const tooltip = copied
    ? (isAr ? 'تم النسخ' : 'Copied')
    : (title || (isAr ? `نسخ: ${textValue}` : `Copy: ${textValue}`));

  return (
    <span
      className={`group/copy inline-flex items-center gap-1 font-mono text-[10px] font-normal leading-tight text-slate-400 hover:text-slate-600 transition-colors max-w-full align-middle ${className}`}
      title={tooltip}
    >
      {prefix ? <span className="shrink-0 opacity-80">{prefix}</span> : null}
      <span className="truncate select-all">{displayText}</span>
      <button
        type="button"
        onClick={handleCopy}
        title={copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ الكود' : 'Copy code')}
        aria-label={copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? `نسخ ${textValue}` : `Copy ${textValue}`)}
        className={`inline-flex items-center justify-center p-0.5 rounded hover:bg-slate-100 transition-colors shrink-0 cursor-pointer ${
          copied
            ? 'text-emerald-600'
            : 'text-slate-400 opacity-60 group-hover/copy:opacity-100 hover:text-slate-700'
        }`}
      >
        {copied ? (
          <Check className={`h-2.5 w-2.5 shrink-0 ${iconClassName}`} />
        ) : (
          <Copy className={`h-2.5 w-2.5 shrink-0 ${iconClassName}`} />
        )}
      </button>
    </span>
  );
}
