import React from 'react';
import {
  Clock,
  Timer,
  AlarmClock,
  UserX,
  UserMinus,
  CalendarCheck2,
  CalendarPlus,
  CalendarClock,
  PieChart,
  Star,
  Sparkles,
  AlertTriangle,
  Ban,
  Hourglass,
  Sun,
  Check,
} from 'lucide-react';
import {
  HR_ATTENDANCE_TYPES_MAP,
  resolveEventAppearance,
} from '../../utils/hrDrop2And3Helpers';

export const HR_EVENT_ICON_COMPONENTS = {
  Clock,
  Timer,
  AlarmClock,
  UserX,
  UserMinus,
  CalendarCheck2,
  CalendarPlus,
  CalendarClock,
  PieChart,
  Star,
  Sparkles,
  AlertTriangle,
  Ban,
  Hourglass,
  Sun,
};

export function HrEventIcon({
  iconKey,
  type,
  workPolicies,
  className = 'w-3.5 h-3.5',
}) {
  const resolved = type ? resolveEventAppearance(type, workPolicies) : null;
  const key = iconKey || resolved?.icon || 'Clock';
  const IconComp = HR_EVENT_ICON_COMPONENTS[key] || Clock;
  return <IconComp className={className} />;
}

export function HrEventBadge({
  type,
  workPolicies,
  isAr = false,
  size = 'sm',
  className = '',
}) {
  const meta = HR_ATTENDANCE_TYPES_MAP[type];
  if (!meta) return null;
  const { icon, theme } = resolveEventAppearance(type, workPolicies);
  const pad = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]';
  const iconCls = size === 'xs' ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-bold whitespace-nowrap ${pad} ${theme.badge} ${className}`}
    >
      <HrEventIcon iconKey={icon} className={`${iconCls} ${theme.text}`} />
      <span>{isAr ? meta.labelAr : meta.labelEn}</span>
    </span>
  );
}

/**
 * Professional toggle button with a colored circular checkbox reflecting selected state.
 */
export function HrEventToggleButton({
  type,
  workPolicies,
  isAr = false,
  active = false,
  disabled = false,
  title = '',
  size = 'md',
  onClick,
  className = '',
}) {
  const meta = HR_ATTENDANCE_TYPES_MAP[type];
  if (!meta) return null;
  const { icon, theme } = resolveEventAppearance(type, workPolicies);

  const isCompact = size === 'xs' || size === 'sm';
  const padCls =
    size === 'xs'
      ? 'px-2 py-1 text-[10px] gap-1.5 rounded-lg'
      : size === 'sm'
      ? 'px-2.5 py-1.5 text-[11px] gap-1.5 rounded-xl'
      : 'px-3 py-2 text-xs gap-2 rounded-xl';
  const circleCls = size === 'xs' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const checkCls = size === 'xs' ? 'w-2.5 h-2.5' : 'w-2.5 h-2.5';
  const iconCls = isCompact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0';

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center border font-bold transition-all cursor-pointer select-none disabled:opacity-40 disabled:cursor-not-allowed ${padCls} ${
        active
          ? `${theme.ring} ring-1 ring-inset shadow-xs`
          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50/80'
      } ${className}`}
    >
      <span
        className={`${circleCls} rounded-full shrink-0 inline-flex items-center justify-center transition-all ${
          active
            ? `${theme.dot} text-white`
            : 'bg-white border-2 border-slate-300'
        }`}
      >
        {active && <Check className={checkCls} strokeWidth={3} />}
      </span>
      <HrEventIcon
        iconKey={icon}
        className={`${iconCls} ${active ? theme.text : 'text-slate-500'}`}
      />
      <span className="truncate">{isAr ? meta.labelAr : meta.labelEn}</span>
    </button>
  );
}
