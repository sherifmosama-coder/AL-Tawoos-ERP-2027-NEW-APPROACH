import React from 'react';
import { TAWOOS_EMBLEM_PATH_D } from './TabPageHeaderBanner';

/**
 * Branded Hairline Empty State (#10):
 * Crisp outlined Al-Tawoos peacock emblem + concise message + optional primary/secondary actions.
 */
export default function HairlineEmptyState({
  title = '',
  subtitle = '',
  actionLabel = '',
  onAction = null,
  secondaryLabel = '',
  onSecondary = null,
  compact = false,
  isAr = false,
  className = '',
}) {
  const resolvedTitle = title || (isAr ? 'لا توجد سجلات مطابقة' : 'No matching records found');
  const resolvedSubtitle =
    subtitle ||
    (isAr
      ? 'جرّب تعديل خيارات البحث أو الفلاتر أو أضف سجلاً جديداً.'
      : 'Try adjusting your search or active filters, or create a new record.');

  return (
    <div
      className={`rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 ${
        compact ? 'py-6 px-4' : 'py-10 px-6'
      } flex flex-col items-center justify-center text-center gap-2.5 ${className}`}
    >
      <svg
        viewBox="-6 116 524 280"
        fill="none"
        stroke="#014EA8"
        strokeOpacity="0.52"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`${compact ? 'w-20' : 'w-28'} h-auto pointer-events-none select-none`}
        aria-hidden="true"
      >
        <path d={TAWOOS_EMBLEM_PATH_D} />
      </svg>

      <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-black text-slate-800`}>
        {resolvedTitle}
      </h3>

      {resolvedSubtitle && (
        <p className="text-xs text-slate-500 font-medium max-w-sm leading-relaxed">
          {resolvedSubtitle}
        </p>
      )}

      {(onAction || onSecondary) && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {onAction && actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="px-3.5 py-1.5 rounded-xl bg-[#014EA8] hover:bg-[#013f8a] text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
          {onSecondary && secondaryLabel && (
            <button
              type="button"
              onClick={onSecondary}
              className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
            >
              {secondaryLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
