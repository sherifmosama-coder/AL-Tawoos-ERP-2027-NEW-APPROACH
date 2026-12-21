import React, { useMemo } from 'react';

/**
 * Zone palette definitions shared across light and dark surfaces.
 */
const ZONE_STYLES = {
  under: {
    barClass: 'bg-slate-400',
    pillLight: 'bg-slate-700 text-white border-slate-800',
    pillDark: 'bg-slate-600 text-slate-100 border-slate-500',
    caretLight: 'border-t-slate-700',
    caretDark: 'border-t-slate-600',
    textLight: 'text-slate-600',
    textDark: 'text-slate-300',
    labelAr: 'دون الحد الأدنى',
    labelEn: 'Below Min',
  },
  normal: {
    barClass: 'bg-sky-500',
    pillLight: 'bg-sky-600 text-white border-sky-700',
    pillDark: 'bg-sky-500 text-white border-sky-400',
    caretLight: 'border-t-sky-600',
    caretDark: 'border-t-sky-500',
    textLight: 'text-sky-700',
    textDark: 'text-sky-300',
    labelAr: 'نطاق مقبول',
    labelEn: 'Normal Load',
  },
  optimal: {
    barClass: 'bg-emerald-500',
    pillLight: 'bg-emerald-600 text-white border-emerald-700',
    pillDark: 'bg-emerald-500 text-white border-emerald-400',
    caretLight: 'border-t-emerald-600',
    caretDark: 'border-t-emerald-500',
    textLight: 'text-emerald-700',
    textDark: 'text-emerald-400',
    labelAr: 'الحمولة المثالية',
    labelEn: 'Optimal Zone',
  },
  heavy: {
    barClass: 'bg-amber-500',
    pillLight: 'bg-amber-600 text-white border-amber-700',
    pillDark: 'bg-amber-500 text-slate-950 border-amber-400',
    caretLight: 'border-t-amber-600',
    caretDark: 'border-t-amber-500',
    textLight: 'text-amber-700',
    textDark: 'text-amber-400',
    labelAr: 'قريب من الحد الأقصى',
    labelEn: 'Near Max',
  },
  over: {
    barClass: 'bg-rose-500',
    pillLight: 'bg-rose-600 text-white border-rose-700',
    pillDark: 'bg-rose-500 text-white border-rose-400',
    caretLight: 'border-t-rose-600',
    caretDark: 'border-t-rose-500',
    textLight: 'text-rose-600',
    textDark: 'text-rose-400',
    labelAr: 'حمولة زائدة',
    labelEn: 'Overweight',
  },
};

/**
 * Computes zoned segments, status, ceiling, and pin percentages from vehicle limits and actual load.
 */
export function computeLoadGaugeModel({
  loadKg = 0,
  minCapKg = 0,
  optCapKg = 0,
  maxCapKg = 0,
} = {}) {
  const safeLoad = Math.max(0, Number(loadKg) || 0);
  const safeMax = Math.max(0, Number(maxCapKg) || 0);
  const safeOpt = Math.max(0, Number(optCapKg) || 0);
  const safeMin = Math.max(0, Number(minCapKg) || 0);

  if (safeMax <= 0) {
    return {
      configured: false,
      loadKg: safeLoad,
      maxCapKg: 0,
      ceilingKg: safeLoad,
      rawMaxPct: 0,
      pinTrackPct: safeLoad > 0 ? 100 : 0,
      isOverweight: false,
      status: safeLoad > 0 ? 'normal' : 'under',
      maxMarkerPct: 100,
      optMarkerPct: null,
      segments: [],
    };
  }

  const isOverweight = safeLoad > safeMax;
  const ceilingKg = Math.max(safeMax, safeLoad);
  const rawMaxPct = Math.round((safeLoad / safeMax) * 100);
  const pinTrackPct = Math.min(100, Math.max(0, (safeLoad / ceilingKg) * 100));

  // Ensure a tiny overload margin (e.g. 3.93 / 3.90T) remains visibly red on the bar.
  const rawMaxMarkerPct = (safeMax / ceilingKg) * 100;
  const maxMarkerPct = isOverweight ? Math.min(96.5, rawMaxMarkerPct) : 100;

  let rawSegments = [];
  let optMarkerPct = null;

  if (safeOpt > 0) {
    const optLow = Math.min(safeMax, safeOpt * 0.9);
    const optHigh = Math.min(safeMax, Math.max(optLow, safeOpt * 1.1));
    const minEnd = Math.min(safeMax, safeMin, optLow);

    if (minEnd > 0) rawSegments.push({ key: 'under', fromKg: 0, toKg: minEnd });
    if (optLow > minEnd) rawSegments.push({ key: 'normal', fromKg: minEnd, toKg: optLow });
    if (optHigh > optLow) rawSegments.push({ key: 'optimal', fromKg: optLow, toKg: optHigh });
    if (safeMax > optHigh) rawSegments.push({ key: 'heavy', fromKg: optHigh, toKg: safeMax });
    if (safeOpt <= safeMax) {
      optMarkerPct = (safeOpt / ceilingKg) * 100;
    }
  } else {
    const minEnd = Math.min(safeMax, safeMin);
    const heavyStart = Math.max(minEnd, safeMax * 0.85);
    if (minEnd > 0) rawSegments.push({ key: 'under', fromKg: 0, toKg: minEnd });
    if (heavyStart > minEnd) rawSegments.push({ key: 'optimal', fromKg: minEnd, toKg: heavyStart });
    if (safeMax > heavyStart) rawSegments.push({ key: 'heavy', fromKg: heavyStart, toKg: safeMax });
  }

  // Scale non-overload segments cleanly within [0, maxMarkerPct] and overload within [maxMarkerPct, 100].
  const scaleWithinMax = safeMax > 0 ? maxMarkerPct / safeMax : 0;
  const segments = rawSegments.map((seg) => ({
    key: seg.key,
    widthPct: Math.max(0, (seg.toKg - seg.fromKg) * scaleWithinMax),
    barClass: ZONE_STYLES[seg.key].barClass,
  }));

  if (isOverweight && maxMarkerPct < 100) {
    segments.push({
      key: 'over',
      widthPct: Math.max(0, 100 - maxMarkerPct),
      barClass: ZONE_STYLES.over.barClass,
    });
  }

  let status = 'normal';
  if (isOverweight) {
    status = 'over';
  } else if (safeMin > 0 && safeLoad < safeMin) {
    status = 'under';
  } else if (safeOpt > 0) {
    const optLow = safeOpt * 0.9;
    const optHigh = Math.min(safeMax, safeOpt * 1.1);
    if (safeLoad >= optLow && safeLoad <= optHigh) status = 'optimal';
    else if (safeLoad > optHigh) status = 'heavy';
    else status = 'normal';
  } else {
    status = safeLoad >= safeMax * 0.85 ? 'heavy' : 'optimal';
  }

  return {
    configured: true,
    loadKg: safeLoad,
    maxCapKg: safeMax,
    ceilingKg,
    rawMaxPct,
    pinTrackPct,
    isOverweight,
    status,
    maxMarkerPct,
    optMarkerPct,
    segments,
  };
}

function formatTon(kg) {
  const tons = (Number(kg) || 0) / 1000;
  if (tons === 0) return '0';
  return Number.isInteger(tons) ? String(tons) : tons.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Multi-zone Truck Weight Capacity Gauge Bar (0T -> Max / Actual Load)
 * with color-coded operational zones and an upper pin + % indicator.
 */
export default function LoadCapacityGauge({
  loadKg = 0,
  minCapKg = 0,
  optCapKg = 0,
  maxCapKg = 0,
  isAr = true,
  variant = 'light',
  size = 'md',
  showTickLabels = true,
  className = '',
}) {
  const model = useMemo(
    () => computeLoadGaugeModel({ loadKg, minCapKg, optCapKg, maxCapKg }),
    [loadKg, minCapKg, optCapKg, maxCapKg]
  );

  if (!model.configured) {
    return (
      <div
        className={`text-[10px] font-medium ${
          variant === 'dark' ? 'text-slate-500' : 'text-slate-400'
        } ${className}`}
      >
        {isAr ? 'لم تسجل محددات الحمولة للمركبة' : 'Vehicle capacity not set'}
      </div>
    );
  }

  const isDark = variant === 'dark';
  const isSmall = size === 'sm';
  const zoneStyle = ZONE_STYLES[model.status] || ZONE_STYLES.normal;
  const tonUnit = isAr ? 'ط' : 'T';

  // Clamp floating pill horizontal anchor near bar edges while needle stays at exact pinTrackPct.
  const shiftPct = model.pinTrackPct <= 12 ? 0 : model.pinTrackPct >= 88 ? 100 : 50;
  const pillStyle = isAr
    ? { right: `${model.pinTrackPct}%`, transform: `translateX(${shiftPct}%)` }
    : { left: `${model.pinTrackPct}%`, transform: `translateX(-${shiftPct}%)` };

  const pinPosStyle = isAr
    ? { right: `calc(${model.pinTrackPct}% - 1px)` }
    : { left: `calc(${model.pinTrackPct}% - 1px)` };

  const headroomPosStyle = isAr
    ? { right: `${model.pinTrackPct}%`, left: 0 }
    : { left: `${model.pinTrackPct}%`, right: 0 };

  const maxMarkerStyle = isAr
    ? { right: `${model.maxMarkerPct}%` }
    : { left: `${model.maxMarkerPct}%` };

  const titleTooltip = [
    `${isAr ? 'الحمل الفعلي:' : 'Actual Load:'} ${(model.loadKg / 1000).toFixed(2)} ${isAr ? 'طن' : 'Ton'} (${model.rawMaxPct}%)`,
    minCapKg > 0 ? `${isAr ? 'الحد الأدنى:' : 'Min:'} ${formatTon(minCapKg)} ${tonUnit}` : null,
    optCapKg > 0 ? `${isAr ? 'المثالي:' : 'Optimum:'} ${formatTon(optCapKg)} ${tonUnit}` : null,
    `${isAr ? 'الأقصى:' : 'Max:'} ${formatTon(model.maxCapKg)} ${tonUnit}`,
    `${isAr ? 'الحالة:' : 'Zone:'} ${isAr ? zoneStyle.labelAr : zoneStyle.labelEn}`,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <div className={`w-full select-none ${className}`} title={titleTooltip}>
      {/* Upper Pin Percentage Floating Row */}
      <div className={`relative w-full ${isSmall ? 'h-4 mb-0.5' : 'h-5 mb-0.5'}`}>
        {/* Percentage Pill */}
        <div
          className="absolute bottom-1 z-20 pointer-events-none transition-all duration-300"
          style={pillStyle}
        >
          <span
            className={`inline-flex items-center font-mono font-black rounded-md border shadow-xs leading-none whitespace-nowrap ${
              isSmall ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[10px]'
            } ${isDark ? zoneStyle.pillDark : zoneStyle.pillLight}`}
          >
            {model.rawMaxPct}%
          </span>
        </div>

        {/* Downward Caret anchored strictly to actual pin X coordinate */}
        <div
          className="absolute bottom-0 z-20 pointer-events-none transition-all duration-300"
          style={
            isAr
              ? { right: `${model.pinTrackPct}%`, transform: 'translateX(50%)' }
              : { left: `${model.pinTrackPct}%`, transform: 'translateX(-50%)' }
          }
        >
          <div
            className={`w-0 h-0 border-x-[4px] border-x-transparent border-t-[4px] ${
              isDark ? zoneStyle.caretDark : zoneStyle.caretLight
            }`}
          />
        </div>
      </div>

      {/* Zoned Gauge Track */}
      <div className="relative w-full">
        <div
          className={`relative w-full rounded-full overflow-hidden flex border ${
            isSmall ? 'h-2' : 'h-2.5'
          } ${
            isDark
              ? 'bg-slate-800 border-slate-600/80'
              : 'bg-slate-200 border-slate-300/90'
          }`}
        >
          {model.segments.map((seg, idx) => (
            <div
              key={`${seg.key}-${idx}`}
              className={`h-full ${seg.barClass} ${
                idx > 0
                  ? isDark
                    ? 'border-s border-slate-900/45'
                    : 'border-s border-white/50'
                  : ''
              } transition-all duration-300`}
              style={{ width: `${seg.widthPct}%` }}
            />
          ))}

          {/* Subtle Unreached Headroom Veil beyond the Pin so full color spectrum stays visible */}
          {model.pinTrackPct < 100 && (
            <div
              className={`absolute inset-y-0 pointer-events-none transition-all duration-300 ${
                isDark ? 'bg-slate-950/60' : 'bg-white/60'
              }`}
              style={headroomPosStyle}
            />
          )}
        </div>

        {/* Max Capacity Threshold Line when Overweight */}
        {model.isOverweight && model.maxMarkerPct < 100 && (
          <div
            className={`absolute -top-0.5 -bottom-0.5 w-[2px] z-10 pointer-events-none ${
              isDark ? 'bg-white/90' : 'bg-slate-900/85'
            }`}
            style={maxMarkerStyle}
          />
        )}

        {/* Active Pin Needle */}
        <div
          className={`absolute -top-0.5 -bottom-0.5 w-[2.5px] rounded-full z-20 pointer-events-none transition-all duration-300 ${
            isDark
              ? 'bg-white ring-1 ring-slate-950 shadow-xs'
              : 'bg-slate-900 ring-1 ring-white shadow-xs'
          }`}
          style={pinPosStyle}
        />
      </div>

      {/* Scale Tick Labels below Track */}
      {showTickLabels && (
        <div
          className={`relative flex items-center justify-between font-mono leading-none mt-1 ${
            isSmall ? 'text-[10px]' : 'text-[10px]'
          } ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
        >
          <span>0{tonUnit}</span>

          {model.isOverweight && model.maxMarkerPct >= 22 && model.maxMarkerPct <= 84 && (
            <span
              className={`absolute top-0 font-bold ${
                isDark ? 'text-slate-300' : 'text-slate-700'
              }`}
              style={
                isAr
                  ? { right: `${model.maxMarkerPct}%`, transform: 'translateX(50%)' }
                  : { left: `${model.maxMarkerPct}%`, transform: 'translateX(-50%)' }
              }
            >
              {isAr ? `أقصى ${formatTon(model.maxCapKg)}` : `Max ${formatTon(model.maxCapKg)}`}
            </span>
          )}

          <span
            className={`font-bold ${
              model.isOverweight
                ? isDark
                  ? 'text-rose-400'
                  : 'text-rose-600'
                : isDark
                ? 'text-slate-300'
                : 'text-slate-700'
            }`}
          >
            {model.isOverweight
              ? `${formatTon(model.loadKg)}${tonUnit}`
              : `${formatTon(model.maxCapKg)}${tonUnit}`}
          </span>
        </div>
      )}
    </div>
  );
}
