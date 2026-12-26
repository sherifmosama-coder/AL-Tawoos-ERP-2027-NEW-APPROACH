import React from 'react';
import { Clock } from 'lucide-react';

export default function RecentTabsStrip({
  recentTabs = [],
  activeTab,
  onSelectTab,
  isAr = false,
}) {
  if (!Array.isArray(recentTabs) || recentTabs.length < 2) return null;

  return (
    <div
      className="no-print flex items-center gap-1.5 overflow-x-auto pb-2 mb-1"
      aria-label={isAr ? 'التبويبات الأخيرة' : 'Recent tabs'}
    >
      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 shrink-0 pe-1">
        <Clock className="w-3 h-3 shrink-0" />
        <span className="hidden sm:inline">{isAr ? 'الأخيرة' : 'Recent'}</span>
      </span>

      {recentTabs.map((item) => {
        const isActive = item.id === activeTab;
        const label = isAr ? item.labelAr || item.labelEn || item.id : item.labelEn || item.labelAr || item.id;
        const dotColor = item.color || '#014EA8';

        return (
          <button
            key={`${item.module}-${item.id}`}
            type="button"
            onClick={() => onSelectTab?.(item.module, item.id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition cursor-pointer border ${
              isActive
                ? 'bg-[#014EA8] border-[#014EA8] text-white shadow-xs'
                : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
            }`}
            title={`#${item.id}`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: isActive ? '#38BDF8' : dotColor }}
            />
            <span className="max-w-[140px] truncate">{label}</span>
            <span
              className={`hidden md:inline font-mono text-[9.5px] ${
                isActive ? 'text-white/75' : 'text-slate-400'
              }`}
            >
              #{item.id}
            </span>
          </button>
        );
      })}
    </div>
  );
}
