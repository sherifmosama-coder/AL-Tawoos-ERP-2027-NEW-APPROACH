import React from 'react';
import { ExternalLink } from 'lucide-react';

/**
 * Dual-target document chip:
 *  - Clicking the chip body opens the generated document directly in-place.
 *  - Clicking the small trailing route icon navigates to the dedicated module tab.
 */
export default function SplitDocChip({
  icon: Icon = null,
  label = '',
  onOpenDoc = null,
  onNavigateTab = null,
  openDocTitle = '',
  navigateTitle = '',
  className = 'bg-slate-50 text-slate-800 border-slate-300',
  bodyHoverClass = 'hover:bg-black/5',
  routeHoverClass = 'hover:bg-black/10',
  badgeTrailing = null,
}) {
  return (
    <div
      className={`inline-flex items-stretch rounded border font-mono text-[9.5px] font-black overflow-hidden transition ${className}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenDoc?.(e);
        }}
        title={openDocTitle}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 cursor-pointer transition ${bodyHoverClass}`}
      >
        {Icon && <Icon className="w-2.5 h-2.5 shrink-0" />}
        <span>{label}</span>
        {badgeTrailing}
      </button>

      {typeof onNavigateTab === 'function' && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigateTab?.(e);
          }}
          title={navigateTitle}
          className={`inline-flex items-center justify-center px-1 border-s border-current/25 cursor-pointer transition ${routeHoverClass}`}
        >
          <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-85" />
        </button>
      )}
    </div>
  );
}
