import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { getCompanyLogoSrc, getCompanyLogoFallbackSrc } from '../utils/brandLogos';

const SIZE_CLASSES = {
  xxs: 'w-4 h-auto',
  xs: 'w-6 h-auto',
  sm: 'w-12 h-auto',
  md: 'w-24 h-auto',
  lg: 'w-36 h-auto',
  xl: 'w-48 h-auto',
};

const VARIANT_PALETTE = {
  brand: {
    fill: '#0D6CBA',
    hi: '#38BDF8',
    textClass: 'text-[#0D6CBA]',
    glowClass: 'bg-[#0D6CBA]/30',
  },
  royal: {
    fill: '#014EA8',
    hi: '#60A5FA',
    textClass: 'text-[#014EA8]',
    glowClass: 'bg-[#014EA8]/30',
  },
  emerald: {
    fill: '#059669',
    hi: '#34D399',
    textClass: 'text-emerald-700',
    glowClass: 'bg-emerald-500/25',
  },
  white: {
    fill: '#FFFFFF',
    hi: '#E0F2FE',
    textClass: 'text-white',
    glowClass: 'bg-white/25',
  },
};

const PEACOCK_PATH_D =
  'M298.85,237.94c-.02-4.1,.02-7.11,.12-8.64l-43.16-116.35c-2.52-8.38-6.57-16.5-12.09-23.87-26.39-35.42-76.42-42.72-111.74-16.4-35.42,26.29-42.72,76.39-16.39,111.71,5.69,7.64,12.42,13.97,19.89,18.92l.4,.27,108.3,76.56-116.92-75.45c-7.07-5.18-15.12-9.39-23.94-12.09-42.25-12.89-86.89,10.81-99.82,53.02-12.89,42.15,10.81,86.79,52.96,99.72,9.16,2.76,18.35,3.8,27.27,3.4h.4l104.65-.03c61.06-.02,110.31-49.72,110.06-110.78Zm-90.38-71.33l-41.58-30.94h-.07c-1.55-1.04-2.93-2.42-4.14-3.97-5.52-7.47-3.91-18.01,3.57-23.47,7.47-5.52,18.01-3.91,23.46,3.57,1.14,1.55,2.02,3.27,2.52,5.05l17.44,48.88-1.21,.87Zm-79.25,121.57l-51.81-.34h-.07c-1.89,.1-3.84-.17-5.69-.81-8.85-2.76-13.8-12.19-10.97-21.04,2.76-8.82,12.19-13.7,21.04-10.94,1.85,.57,3.5,1.45,4.95,2.59l43.03,29.16-.47,1.38Zm543.88-42.55c-12.89-42.22-57.64-65.92-99.79-53.02-8.86,2.69-16.9,6.9-23.94,12.09l-117.13,75.62,108.57-76.73,.34-.27c7.48-4.95,14.21-11.28,19.9-18.92,26.3-35.32,18.99-85.41-16.33-111.71-35.42-26.33-85.51-19.02-111.81,16.4-5.52,7.37-9.6,15.49-12.19,23.87l-33.77,91.1-2.46,6.7c.57,4.44,.91,9.06,2.29,12.56,3.03,7.68,8.17,9.56,11.04,17.07,1.73,4.52,1.83,8.71,1.65,11.51-3.88-2.42-7.77-4.85-11.65-7.27-1.03-.58-2.62-1.43-4.61-2.3-8.79-3.83-13.02-2.65-21.71-4.43-12.79-2.63-22.19-7.92-24.65-5.22-1.12,1.23-1.69,2.93-1.69,2.93s-.43,1.39-.43,2.96c0,60.82,49.3,110.14,110.12,110.15l147.59,.04h.4c9.02,.4,18.21-.64,27.2-3.4,42.22-12.93,65.95-57.57,53.02-99.72ZM485.38,116.86c.57-1.78,1.38-3.5,2.52-5.05,5.52-7.47,15.99-9.09,23.46-3.57,7.47,5.45,9.09,15.99,3.57,23.47-1.14,1.55-2.59,2.93-4.14,3.97h-.1l-41.58,30.94-1.11-.87,17.37-48.88Zm118.47,161.67c-1.88,.57-3.84,.81-5.69,.74h-.07l-51.81,.3-.51-1.38,42.96-29.05c1.48-1.14,3.17-2.05,5.05-2.59,8.86-2.76,18.25,2.09,21.01,10.94,2.76,8.85-2.09,18.28-10.94,21.04ZM338.32,0c-44.1,0-79.82,35.72-79.82,79.89,0,4.65,.3,9.09,1.14,13.57,.13,1.04,.4,2.12,.64,3.27,.4,2.19,.98,4.28,1.62,6.46,.4,1.08,.74,2.05,1.04,3.1,.1,.17,.17,.4,.27,.64l28.51,92.15,7.71,24.95c1.65-15.62,6.13-28.68,16.56-37.34,1.21-1.01,2.49-1.92,3.74-2.76-2.59-2.69-8.11-11.04-9.93-12.76-5.39-.47-10.81,1.18-14.58-3.67-6.8-8.58,2.12-19.66,12.05-15.25,6.53,2.86,4.65,10,7.61,15.42,1.05,1.82,7.31,10.2,9.6,13.7,2.26-1.08,4.61-1.89,7.04-2.56-1.48-5.29-3.37-17.54-5.45-21.01-1.41-2.36-4.61-2.02-6.9-4.68-11.89-13.74,15.25-25.69,17.54-9.23,1.04,7.31-3.23,8.55-3.57,11.55-.44,3.74,3.13,14.95,3.54,19.83,.13,.84,.13,1.68,.13,2.46,2.66-.34,5.32-.51,7.98-.4,.17-1.55,.31-3.33,.4-3.97,.57-4.92,4.21-15.39,2.73-19.53-.98-2.9-3.87-3.97-3.44-8.62,1.48-15.25,25.79-10.84,19.46,5.35-1.95,4.98-4.71,3.91-7.31,6.13-2.56,2.12-4.75,14.91-6.13,21.11,2.63,.37,5.15,.98,7.64,1.78,3.03-4.41,9.26-12.42,9.9-14.04,1.89-4.65,.07-9.73,5.62-12.96,14.11-8.18,22.29,17.14,5.56,18.42-1.82,.1-3.97-.71-4.88-.51-2.83,.64-7.17,7.68-10.74,11.24,9.29,4.44,16.7,12.09,19.69,22.66l.64-2.05,3.6-11.65,1.89-5.99v-.03l24.07-77.74,.17-.64c.34-1.04,.74-2.02,1.05-3.1,.67-2.19,1.25-4.38,1.72-6.46,.24-1.14,.4-2.22,.57-3.27,.81-4.38,1.21-8.92,1.21-13.57C418.22,35.72,382.43,0,338.32,0Zm15.82,61.31l-14.95,49.69h-1.45l-15.18-49.52v-.1c-.64-1.68-1.04-3.64-1.04-5.69,0-10,8.86-17.94,19.17-16.54,8.13,1.11,14.44,8.36,14.43,16.56,0,1.94-.34,3.82-.98,5.6Z';

const ASSEMBLE_CLIPS = [
  '338.315,348.84 -106,468 -140,120 -36,82',
  '338.315,348.84 -41,88 -80,-100 192,-87',
  '338.315,348.84 192,-87 484,-87',
  '338.315,348.84 484,-87 756,-100 717,88',
  '338.315,348.84 713,82 816,120 783,468',
];

const SKELETON_KPI_ITEMS = [0, 1, 2, 3];
const SKELETON_TABLE_ROWS = [0, 1, 2, 3, 4, 5];
const SKELETON_SIDEBAR_ITEMS = [0, 1, 2, 3, 4, 5];
const SKELETON_MODULE_WIDTHS = ['w-20', 'w-22', 'w-24', 'w-24', 'w-16', 'w-24'];

/**
 * Calm static workspace content skeleton matching the ERP module card layout
 * (banner + 4 KPI cards + toolbar/table rows), paired with Option C boot splash.
 */
export function ErpWorkspaceContentSkeleton() {
  return (
    <div aria-hidden="true" className="flex-1 flex flex-col gap-5 select-none pointer-events-none">
      {/* Banner silhouette matching TabPageHeaderBanner */}
      <div className="rounded-2xl bg-slate-50/90 border border-slate-200/80 p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-brand-100/75 border border-brand-200/60 shrink-0" />
          <div className="space-y-2">
            <div className="h-3.5 w-40 sm:w-52 rounded-md bg-slate-200/80" />
            <div className="h-2.5 w-24 sm:w-32 rounded-md bg-slate-200/55" />
          </div>
        </div>
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <div className="h-8 w-24 rounded-xl bg-white border border-slate-200/80" />
          <div className="h-8 w-24 rounded-xl bg-brand-100/60 border border-brand-200/60" />
        </div>
      </div>

      {/* KPI Strip silhouette */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {SKELETON_KPI_ITEMS.map((idx) => (
          <div
            key={idx}
            className="rounded-xl bg-slate-50/80 border border-slate-200/70 p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="h-2.5 w-20 rounded bg-slate-200/75" />
              <div className="w-6 h-6 rounded-lg bg-slate-200/60" />
            </div>
            <div className="h-5 w-24 rounded-md bg-slate-200/85" />
          </div>
        ))}
      </div>

      {/* Toolbar + Table silhouette */}
      <div className="flex-1 rounded-2xl border border-slate-200/80 bg-white overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="h-7 w-28 rounded-lg bg-slate-200/75" />
            <div className="h-7 w-20 rounded-lg bg-slate-200/55" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-7 w-36 hidden sm:block rounded-lg bg-slate-200/60" />
            <div className="h-7 w-20 rounded-lg bg-brand-100/65" />
          </div>
        </div>
        <div className="divide-y divide-slate-100/90 flex-1">
          {SKELETON_TABLE_ROWS.map((row) => (
            <div key={row} className="px-4 py-3.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/60 shrink-0" />
                <div className="space-y-1.5 flex-1 max-w-xs">
                  <div className="h-3 w-3/4 rounded bg-slate-200/75" />
                  <div className="h-2.5 w-1/2 rounded bg-slate-200/50" />
                </div>
              </div>
              <div className="hidden md:flex items-center gap-3">
                <div className="h-5 w-16 rounded-full bg-slate-100 border border-slate-200/60" />
                <div className="h-3 w-20 rounded bg-slate-200/65" />
              </div>
              <div className="h-6 w-14 rounded-lg bg-slate-100 border border-slate-200/60 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function PeacockLoader({
  size = 'md', // 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  fullScreen = false,
  bootSkeleton = false,
  isAr = true,
  inline = false,
  animate = true,
  variant = 'brand', // 'brand' | 'royal' | 'emerald' | 'white'
  text = '',
  message = '',
  className = '',
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const displayText = text || message || '';
  const palette = VARIANT_PALETTE[variant] || VARIANT_PALETTE.brand;
  const isInline = inline && !fullScreen;
  const isCompact = size === 'xxs' || size === 'xs' || isInline;

  const pathId = `peacock-master-path-${uid}`;
  const sheenGradId = `peacock-sheen-${uid}`;
  const filterId = `sapphire-bloom-${uid}`;

  const loaderGraphic = (
    <div
      role="status"
      aria-label={displayText ? undefined : 'Loading'}
      className={
        isInline
          ? `inline-flex flex-row items-center justify-center gap-1.5 select-none ${className}`
          : `flex flex-col items-center justify-center gap-3 select-none ${className}`
      }
    >
      {animate && (
        <style>{`
          @keyframes tawoosAssembleP1 {
            0%, 4%    { transform: translate(-150px, 75px) rotate(-26deg) scale(0.7); opacity: 0; }
            18%       { opacity: 0.45; }
            58%, 88%  { transform: translate(0, 0) rotate(0deg) scale(1); opacity: 1; }
            97%, 100% { transform: translate(0, 0) scale(0.96); opacity: 0; }
          }
          @keyframes tawoosAssembleP2 {
            0%, 8%    { transform: translate(-120px, -110px) rotate(-18deg) scale(0.72); opacity: 0; }
            22%       { opacity: 0.45; }
            60%, 88%  { transform: translate(0, 0) rotate(0deg) scale(1); opacity: 1; }
            97%, 100% { transform: translate(0, 0) scale(0.96); opacity: 0; }
          }
          @keyframes tawoosAssembleP3 {
            0%, 12%   { transform: translate(0px, -140px) scale(0.7); opacity: 0; }
            26%       { opacity: 0.45; }
            62%, 88%  { transform: translate(0, 0) scale(1); opacity: 1; }
            97%, 100% { transform: translate(0, 0) scale(0.96); opacity: 0; }
          }
          @keyframes tawoosAssembleP4 {
            0%, 8%    { transform: translate(120px, -110px) rotate(18deg) scale(0.72); opacity: 0; }
            22%       { opacity: 0.45; }
            60%, 88%  { transform: translate(0, 0) rotate(0deg) scale(1); opacity: 1; }
            97%, 100% { transform: translate(0, 0) scale(0.96); opacity: 0; }
          }
          @keyframes tawoosAssembleP5 {
            0%, 4%    { transform: translate(150px, 75px) rotate(26deg) scale(0.7); opacity: 0; }
            18%       { opacity: 0.45; }
            58%, 88%  { transform: translate(0, 0) rotate(0deg) scale(1); opacity: 1; }
            97%, 100% { transform: translate(0, 0) scale(0.96); opacity: 0; }
          }
          @keyframes tawoosAssembleIgnite {
            0%, 54%   { opacity: 0; }
            66%, 86%  { opacity: 1; }
            97%, 100% { opacity: 0; }
          }
          @keyframes tawoosAssembleGlow {
            0%, 54%   { transform: scale(0.8); opacity: 0; }
            68%, 86%  { transform: scale(1.18); opacity: 0.55; }
            97%, 100% { transform: scale(0.9); opacity: 0; }
          }
          @keyframes tawoosBootSlide {
            0%   { transform: translateX(-110%); }
            100% { transform: translateX(260%); }
          }

          .tawoos-assemble-piece {
            transform-box: view-box;
            transform-origin: 338.315px 200px;
            opacity: 0;
          }
          .tawoos-assemble-p1 { animation: tawoosAssembleP1 3s cubic-bezier(0.22, 1, 0.36, 1) both infinite; }
          .tawoos-assemble-p2 { animation: tawoosAssembleP2 3s cubic-bezier(0.22, 1, 0.36, 1) both infinite; }
          .tawoos-assemble-p3 { animation: tawoosAssembleP3 3s cubic-bezier(0.22, 1, 0.36, 1) both infinite; }
          .tawoos-assemble-p4 { animation: tawoosAssembleP4 3s cubic-bezier(0.22, 1, 0.36, 1) both infinite; }
          .tawoos-assemble-p5 { animation: tawoosAssembleP5 3s cubic-bezier(0.22, 1, 0.36, 1) both infinite; }
          .tawoos-assemble-ignite { opacity: 0; animation: tawoosAssembleIgnite 3s ease-out both infinite; }
          .tawoos-assemble-glow {
            opacity: 0;
            animation: tawoosAssembleGlow 3s ease-out both infinite;
            will-change: transform, opacity;
          }
          .tawoos-boot-slide {
            animation: tawoosBootSlide 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
            will-change: transform;
          }

          @media (prefers-reduced-motion: reduce) {
            .tawoos-assemble-piece,
            .tawoos-assemble-ignite {
              animation-duration: 6s;
            }
            .tawoos-assemble-glow {
              animation: none;
              opacity: 0.35;
            }
            .tawoos-boot-slide {
              animation-duration: 4s;
            }
          }
        `}</style>
      )}

      {/* SVG Container */}
      <div
        className={`relative flex items-center justify-center shrink-0 aspect-[676.63/348.84] ${
          SIZE_CLASSES[size] || SIZE_CLASSES.md
        }`}
      >
        {animate && !isCompact && (
          <div
            className={`absolute -bottom-2 w-3/4 h-1/2 ${palette.glowClass} rounded-full blur-xl tawoos-assemble-glow pointer-events-none`}
          />
        )}

        <svg
          width="676.63"
          height="348.84"
          viewBox="0 0 676.63 348.84"
          className="w-full h-auto overflow-visible relative z-10"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <path id={pathId} d={PEACOCK_PATH_D} />

            {animate && (
              <>
                <linearGradient id={sheenGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={palette.hi} />
                  <stop offset="100%" stopColor={palette.fill} />
                </linearGradient>

                {ASSEMBLE_CLIPS.map((pts, i) => (
                  <clipPath key={i} id={`peacock-clip-${uid}-${i}`}>
                    <polygon points={pts} />
                  </clipPath>
                ))}

                {!isCompact && (
                  <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="4" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                )}
              </>
            )}
          </defs>

          {animate ? (
            <>
              {ASSEMBLE_CLIPS.map((_, i) => (
                <g key={i} className={`tawoos-assemble-piece tawoos-assemble-p${i + 1}`}>
                  <use
                    href={`#${pathId}`}
                    clipPath={`url(#peacock-clip-${uid}-${i})`}
                    fill={palette.fill}
                    opacity={isCompact ? '0.6' : '0.42'}
                  />
                </g>
              ))}

              <g className="tawoos-assemble-ignite">
                <use
                  href={`#${pathId}`}
                  fill={`url(#${sheenGradId})`}
                  filter={!isCompact ? `url(#${filterId})` : undefined}
                  opacity="1"
                />
              </g>
            </>
          ) : (
            <use href={`#${pathId}`} fill={palette.fill} opacity="1" />
          )}
        </svg>
      </div>

      {displayText && (
        <span className={`text-xs font-bold ${palette.textClass} tracking-wide`}>
          {displayText}
        </span>
      )}
    </div>
  );

  if (fullScreen && bootSkeleton) {
    const logoPrimary = getCompanyLogoSrc(isAr);
    const logoFallback = getCompanyLogoFallbackSrc(isAr);

    const skeletonBootOverlay = (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        style={{ fontFamily: "'Cairo', sans-serif" }}
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[99999] bg-slate-50 text-slate-800 flex flex-col overflow-hidden select-none"
        aria-busy="true"
      >
        {/* Static Shell TopNavbar matching TopNavbar.jsx */}
        <header aria-hidden="true" className="bg-white border-b border-slate-200 shadow-xs shrink-0 pointer-events-none">
          <div className="px-2.5 sm:px-3 md:px-5 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 shrink-0">
              <img
                src="/favicon.svg"
                alt=""
                className="sm:hidden h-9 w-9 object-contain opacity-85"
              />
              <img
                src={logoPrimary}
                alt=""
                onError={(e) => { e.currentTarget.src = logoFallback; }}
                className="hidden sm:block h-8 md:h-9 w-auto max-w-[160px] md:max-w-[185px] object-contain opacity-85"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="w-[38px] h-[38px] rounded-xl bg-slate-100 border border-slate-200/70" />
              <div className="w-[38px] h-[38px] rounded-xl bg-slate-100 border border-slate-200/70" />
              <div className="w-[38px] h-[38px] rounded-xl bg-slate-100 border border-slate-200/70 hidden sm:block" />
              <div className="hidden lg:block w-36 h-[38px] rounded-xl bg-slate-100 border border-slate-200/70" />
              <div className="w-[38px] h-[38px] rounded-xl bg-slate-100 border border-slate-200/70" />
              <div className="w-[38px] h-[38px] rounded-xl bg-slate-100 border border-slate-200/70" />
            </div>
          </div>

          <div className="border-t border-slate-100 bg-slate-50/80 px-2.5 sm:px-3 md:px-5 py-1.5 flex items-center gap-1.5 overflow-hidden">
            {SKELETON_MODULE_WIDTHS.map((wClass, idx) => (
              <div
                key={idx}
                className={`${wClass} min-h-[32px] rounded-full border shrink-0 ${
                  idx === 2
                    ? 'bg-brand-600/12 border-brand-200'
                    : 'bg-white border-slate-200/80'
                }`}
              />
            ))}
          </div>
        </header>

        {/* Static Body (Sidebar + White Workspace Card) matching App.jsx */}
        <div aria-hidden="true" className="flex flex-1 min-h-0 pointer-events-none">
          <aside className="hidden md:flex md:w-18 bg-white border-e border-slate-200 py-2.5 px-2 flex-col justify-between shadow-xs shrink-0">
            <div className="space-y-2 flex flex-col items-center">
              <div className="w-8 h-6 rounded-lg bg-slate-100 self-end mb-1" />
              {SKELETON_SIDEBAR_ITEMS.map((idx) => (
                <div
                  key={idx}
                  className={`w-10 h-10 rounded-xl border ${
                    idx === 0
                      ? 'bg-brand-50 border-brand-200/80'
                      : 'bg-slate-100/90 border-slate-200/60'
                  }`}
                />
              ))}
            </div>
            <div className="space-y-2 flex flex-col items-center pt-3 border-t border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200/60" />
              <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200/60" />
            </div>
          </aside>

          <main className="flex-1 p-2.5 sm:p-4 md:p-8 min-w-0 flex overflow-hidden">
            <div className="flex-1 bg-white rounded-2xl shadow-xs border border-slate-200 p-3 sm:p-5 md:p-6 flex flex-col overflow-hidden">
              <ErpWorkspaceContentSkeleton />
            </div>
          </main>
        </div>

        {/* Light Frosted Center Stage Pill over the Static ERP Skeleton */}
        <div className="absolute inset-0 bg-slate-50/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-10">
          <div className="bg-white/90 backdrop-blur-xl border border-brand-200/75 px-9 py-7 sm:px-12 sm:py-8 rounded-3xl shadow-[0_24px_64px_-16px_rgba(1,78,168,0.18)] flex flex-col items-center gap-3 max-w-sm w-full">
            {loaderGraphic}
            <div className="w-32 h-1 rounded-full bg-brand-100 overflow-hidden" aria-hidden="true">
              <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#014EA8] via-[#38BDF8] to-[#014EA8] tawoos-boot-slide" />
            </div>
          </div>
        </div>
      </div>
    );

    return typeof document !== 'undefined'
      ? createPortal(skeletonBootOverlay, document.body)
      : skeletonBootOverlay;
  }

  if (fullScreen) {
    const cardSurface =
      variant === 'white'
        ? 'bg-slate-900/95 border border-slate-700/80'
        : 'bg-white/95 border border-slate-200/80';

    const overlay = (
      <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4 z-[99999]">
        <div className={`${cardSurface} p-8 rounded-3xl shadow-2xl flex flex-col items-center`}>
          {loaderGraphic}
        </div>
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
  }

  return loaderGraphic;
}
