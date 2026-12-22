import React from 'react';

/**
 * Standard Al Tawoos ERP Folder-Style Tab Strip.
 * Active tab merges seamlessly into the white content panel below (`z-20`, `-mb-px`, bottom seam mask),
 * while inactive tabs sit behind on a subtly recessed back layer (`z-0`, `translate-y-[1px]`).
 *
 * - `size="md"`: Level-1 workspace subtabs (over `#f8fafc` module background)
 * - `size="sm"`: Level-2 view switchers / sub-subtabs (inside workspace cards)
 */
export default function FolderTabs({
  tabs = [],
  activeId = '',
  onChange = () => {},
  ariaLabel = '',
  size = 'md', // 'md' | 'sm'
  className = '',
}) {
  const isSmall = size === 'sm';
  const visibleTabs = (tabs || []).filter((t) => t && !t.hidden);

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex flex-wrap items-end gap-1.5 px-3 sm:px-4 pt-1 ${className}`}
    >
      {visibleTabs.map((tab) => {
        const isActive = tab.id === activeId;
        const Icon = tab.icon;

        const baseCls = isSmall
          ? 'flex items-center gap-1.5 rounded-t-xl text-xs font-extrabold transition cursor-pointer relative select-none'
          : 'flex items-center gap-2 rounded-t-2xl text-xs font-extrabold transition cursor-pointer relative select-none';

        const stateCls = isActive
          ? isSmall
            ? "bg-white text-blue-700 border border-b-0 border-slate-200 px-4 py-2 -mb-px z-20 shadow-[0_-2px_8px_rgba(15,23,42,0.04)] after:content-[''] after:absolute after:-bottom-[1px] after:inset-x-0 after:h-[2px] after:bg-white"
            : "bg-white text-blue-700 border border-b-0 border-slate-300/90 px-5 py-3 -mb-px z-20 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] after:content-[''] after:absolute after:-bottom-[1px] after:inset-x-0 after:h-[2px] after:bg-white"
          : isSmall
          ? 'bg-slate-100 hover:bg-slate-200/80 text-slate-500 hover:text-slate-700 border border-b-0 border-slate-200/90 px-3.5 py-1.5 translate-y-[1px] z-0'
          : 'bg-slate-300/65 hover:bg-slate-300/90 text-slate-600 hover:text-slate-900 border border-b-0 border-slate-400/40 px-4 py-2.5 translate-y-[1px] z-0';

        const countCls = isActive
          ? 'px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200'
          : isSmall
          ? 'px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-200/90 text-slate-600'
          : 'px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-300/60 text-slate-600';

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            title={tab.title}
            className={`${baseCls} ${stateCls}`}
          >
            {tab.dotClass && (
              <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${tab.dotClass}`} />
            )}
            {Icon && (
              <Icon
                className={`${isSmall ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 ${
                  isActive ? 'text-blue-600' : 'text-slate-400'
                }`}
              />
            )}
            <span className={tab.labelClassName || ''}>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null && (
              <span className={countCls}>{tab.count}</span>
            )}
            {tab.badge}
          </button>
        );
      })}
    </div>
  );
}
