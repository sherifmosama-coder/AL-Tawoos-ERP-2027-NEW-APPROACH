import React from 'react';
import { Filter } from 'lucide-react';

/**
 * Unified icon-only Filter toggle button used across all Al Tawoos ERP modules.
 * Preserves a consistent <Filter /> icon, open/active styling, and floating active-count badge.
 */
export default function FilterToggleButton({
  isOpen = false,
  onClick,
  activeCount = 0,
  isAr = true,
  size = 'md', // 'sm' | 'md' | 'lg'
  title,
  className = '',
  badgeClassName = '',
}) {
  const numericBadge = Number(activeCount) || 0;
  const hasActive = numericBadge > 0;
  const resolvedTitle =
    title ||
    (isOpen
      ? isAr
        ? 'إخفاء شريط الفلاتر'
        : 'Hide Filter Bar'
      : isAr
        ? 'إظهار شريط الفلاتر'
        : 'Show Filter Bar');

  const sizeClasses =
    size === 'lg'
      ? 'w-12 min-h-[48px] rounded-2xl'
      : size === 'sm'
        ? 'w-8 h-8 rounded-lg'
        : 'w-9 h-9 rounded-xl';

  const iconClasses = size === 'lg' ? 'w-5 h-5' : size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  const toneClasses = isOpen
    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
    : hasActive
      ? 'bg-blue-50 text-blue-700 border-blue-300 hover:bg-blue-100 shadow-2xs'
      : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200 shadow-2xs';

  const iconToneClasses = isOpen
    ? 'text-blue-400'
    : hasActive
      ? 'text-blue-600'
      : 'text-slate-600';

  return (
    <button
      type="button"
      onClick={onClick}
      title={resolvedTitle}
      aria-label={resolvedTitle}
      aria-expanded={isOpen}
      data-filter-toggle="true"
      className={`relative inline-flex items-center justify-center border transition-all duration-150 ease-out active:scale-95 cursor-pointer shrink-0 ${sizeClasses} ${toneClasses} ${className}`}
    >
      <Filter className={`${iconClasses} ${iconToneClasses}`} />
      {hasActive && (
        <span
          className={`absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-600 text-white font-mono text-[10px] font-black flex items-center justify-center shadow-xs transition-transform duration-150 ${badgeClassName}`}
        >
          {numericBadge}
        </span>
      )}
    </button>
  );
}
