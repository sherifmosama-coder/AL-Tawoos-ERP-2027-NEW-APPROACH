import React from 'react';

function FolderTabScoop({ side, size, borderColor }) {
  const dim = size === 'sm' ? 10 : 12;
  const vb = `0 0 ${dim} ${dim + 1}`;
  const fillPath = `M 0 0 Q 0 ${dim} ${dim} ${dim} L ${dim} ${dim + 1} L 0 ${dim + 1} Z`;
  const strokePath = `M 0.5 0 Q 0.5 ${dim - 0.5} ${dim} ${dim - 0.5}`;

  const posCls =
    side === 'start'
      ? size === 'sm'
        ? '-start-[10px] -scale-x-100 rtl:scale-x-100'
        : '-start-[12px] -scale-x-100 rtl:scale-x-100'
      : size === 'sm'
      ? '-end-[10px] rtl:-scale-x-100'
      : '-end-[12px] rtl:-scale-x-100';

  return (
    <svg
      aria-hidden="true"
      width={dim}
      height={dim + 1}
      viewBox={vb}
      className={`pointer-events-none select-none absolute bottom-0 z-20 ${posCls}`}
    >
      <path d={fillPath} fill="#ffffff" />
      <path d={strokePath} fill="none" stroke={borderColor} strokeWidth="1" />
    </svg>
  );
}

/**
 * Standard Al Tawoos ERP Folder-Style Tab Strip.
 * - First tab sits flush with the container's outer start edge (`ps-0`) so when active,
 *   its outer wall drops straight into the panel side border.
 * - Active tab uses smooth concave bottom fillets (`FolderTabScoop`) instead of sharp 90° angles
 *   where its vertical walls meet the panel's top border line.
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
  const firstTabActive = visibleTabs.length > 0 && visibleTabs[0].id === activeId;
  const activeBorderHex = isSmall ? '#e2e8f0' : 'rgba(203, 213, 225, 0.9)';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-first-active={firstTabActive ? 'true' : undefined}
      className={`flex flex-wrap items-end gap-2 ps-0 pe-3 sm:pe-4 pt-1 ${className}`}
    >
      {visibleTabs.map((tab, idx) => {
        const isActive = tab.id === activeId;
        const isFirst = idx === 0;
        const Icon = tab.icon;

        const baseCls = isSmall
          ? 'flex items-center gap-1.5 rounded-t-xl text-xs font-extrabold transition-all duration-150 ease-out cursor-pointer relative select-none'
          : 'flex items-center gap-2 rounded-t-2xl text-xs font-extrabold transition-all duration-150 ease-out cursor-pointer relative select-none';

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
            {/* Smooth concave bottom flares where active vertical walls meet panel border */}
            {isActive && !isFirst && (
              <FolderTabScoop
                side="start"
                size={size}
                borderColor={activeBorderHex}
              />
            )}
            {isActive && (
              <FolderTabScoop
                side="end"
                size={size}
                borderColor={activeBorderHex}
              />
            )}

            {tab.avatarUrl ? (
              <img
                src={tab.avatarUrl}
                alt=""
                className={`${isSmall ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded-sm object-contain bg-white border border-slate-200/70 shrink-0`}
              />
            ) : (
              tab.dotClass && (
                <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${tab.dotClass}`} />
              )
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
