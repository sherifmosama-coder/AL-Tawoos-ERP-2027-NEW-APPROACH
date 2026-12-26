import React, { useEffect, useId, useRef } from 'react';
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

const STROKE_WIDTH_BY_SIZE = {
  xxs: 9.0,
  xs: 6.5,
  sm: 4.2,
  md: 3.0,
  lg: 2.4,
  xl: 2.2,
};

const VARIANT_PALETTE = {
  brand: {
    outline: '#94a3b8',
    gradStops: ['#38BDF8', '#0D6CBA', '#014EA8', '#023471'],
    backWave: 'rgba(56, 189, 248, 0.42)',
    meniscus: 'rgba(224, 242, 254, 0.88)',
    causticLight: ['#ffffff', '#e0f2fe', '#7dd3fc'],
    causticSky: ['#e0f2fe', '#38BDF8'],
    textClass: 'text-[#0D6CBA]',
  },
  royal: {
    outline: '#94a3b8',
    gradStops: ['#38BDF8', '#0D6CBA', '#014EA8', '#023471'],
    backWave: 'rgba(56, 189, 248, 0.42)',
    meniscus: 'rgba(224, 242, 254, 0.88)',
    causticLight: ['#ffffff', '#e0f2fe', '#7dd3fc'],
    causticSky: ['#e0f2fe', '#38BDF8'],
    textClass: 'text-[#014EA8]',
  },
  emerald: {
    outline: '#94a3b8',
    gradStops: ['#34D399', '#10B981', '#059669', '#065F46'],
    backWave: 'rgba(52, 211, 153, 0.42)',
    meniscus: 'rgba(209, 250, 229, 0.88)',
    causticLight: ['#ffffff', '#d1fae5', '#6ee7b7'],
    causticSky: ['#d1fae5', '#34D399'],
    textClass: 'text-emerald-700',
  },
  white: {
    outline: 'rgba(255, 255, 255, 0.55)',
    gradStops: ['#FFFFFF', '#F0F9FF', '#E0F2FE', '#BAE6FD'],
    backWave: 'rgba(255, 255, 255, 0.45)',
    meniscus: 'rgba(255, 255, 255, 0.95)',
    causticLight: ['#ffffff', '#e0f2fe', '#e0f2fe'],
    causticSky: ['#ffffff', '#e0f2fe'],
    textClass: 'text-white',
  },
};

// Exact Al-Tawoos emblem subpaths from public/favicon.svg (tight viewBox: -6 116 524 280)
const EMBLEM_PARTS = [
  {
    id: 'centerEye',
    start: 0.0,
    end: 0.14,
    d: 'M267.975 170.399L256.662 208.004H255.565L244.078 170.528V170.452C243.594 169.181 243.291 167.697 243.291 166.146C243.291 158.578 249.996 152.569 257.797 153.628C263.949 154.469 268.724 159.955 268.716 166.161C268.716 167.629 268.459 169.052 267.975 170.399Z',
  },
  {
    id: 'centerPlume',
    start: 0.03,
    end: 0.25,
    d: 'M256.004 124C222.634 124 195.605 151.033 195.605 184.46C195.605 187.979 195.832 191.34 196.467 194.73C196.566 195.517 196.77 196.334 196.952 197.205C197.254 198.862 197.693 200.444 198.177 202.094C198.48 202.911 198.737 203.645 198.964 204.44C199.04 204.568 199.093 204.742 199.169 204.924L226.576 293.545C227.825 281.723 231.215 271.84 239.107 265.286C240.022 264.522 240.991 263.833 241.937 263.197C239.977 261.161 235.8 254.842 234.423 253.54C230.344 253.185 226.243 254.433 223.39 250.763C218.245 244.27 224.995 235.884 232.509 239.222C237.45 241.386 236.027 246.79 238.267 250.892C239.061 252.269 243.798 258.611 245.531 261.26C247.241 260.442 249.02 259.829 250.858 259.322C249.738 255.319 248.308 246.048 246.734 243.422C245.667 241.636 243.246 241.893 241.513 239.88C232.516 229.482 253.053 220.438 254.786 232.895C255.572 238.427 252.341 239.366 252.084 241.636C251.751 244.466 254.453 252.95 254.763 256.643C254.861 257.279 254.861 257.915 254.861 258.505C256.874 258.248 258.887 258.119 260.9 258.202C261.028 257.029 261.134 255.682 261.202 255.198C261.634 251.474 264.388 243.551 263.268 240.418C262.526 238.223 260.34 237.413 260.665 233.894C261.785 222.353 280.18 225.69 275.39 237.943C273.915 241.712 271.826 240.902 269.859 242.582C267.922 244.186 266.265 253.866 265.22 258.558C267.21 258.838 269.117 259.3 271.001 259.905C273.294 256.568 278.008 250.506 278.493 249.28C279.923 245.761 278.546 241.916 282.745 239.472C293.422 233.281 299.612 252.443 286.952 253.412C285.575 253.487 283.948 252.874 283.26 253.026C281.118 253.51 277.834 258.838 275.133 261.532C282.163 264.892 287.77 270.682 290.032 278.681L290.516 277.13L293.241 268.313L294.671 263.78V263.757L312.884 204.924L313.013 204.44C313.27 203.653 313.573 202.911 313.807 202.094C314.314 200.436 314.753 198.779 315.109 197.205C315.291 196.342 315.412 195.525 315.54 194.73C316.153 191.415 316.456 187.979 316.456 184.46C316.463 151.033 289.381 124 256.004 124Z',
  },
  {
    id: 'leftUpperEye',
    start: 0.08,
    end: 0.23,
    d: 'M157.747 250.089L126.284 226.674H126.231C125.058 225.887 124.014 224.843 123.099 223.67C118.922 218.017 120.14 210.04 125.8 205.908C131.452 201.73 139.428 202.949 143.552 208.61C144.415 209.783 145.08 211.084 145.459 212.431L158.655 249.423L157.74 250.082L157.747 250.089Z',
  },
  {
    id: 'rightUpperEye',
    start: 0.08,
    end: 0.23,
    d: 'M367.283 212.439C367.714 211.092 368.327 209.79 369.19 208.617C373.367 202.964 381.289 201.738 386.942 205.915C392.594 210.04 393.82 218.017 389.643 223.677C388.78 224.85 387.683 225.895 386.51 226.682H386.435L354.971 250.097L354.132 249.439L367.275 212.447L367.283 212.439Z',
  },
  {
    id: 'leftLowerEye',
    start: 0.14,
    end: 0.3,
    d: 'M97.7796 342.093L58.5755 341.836H58.5225C57.0924 341.911 55.6168 341.707 54.2169 341.223C47.5202 339.134 43.7746 331.997 45.916 325.3C48.0045 318.625 55.1401 314.932 61.8368 317.02C63.2367 317.452 64.4852 318.118 65.5824 318.98L98.1429 341.049L97.7872 342.093H97.7796Z',
  },
  {
    id: 'rightLowerEye',
    start: 0.14,
    end: 0.3,
    d: 'M456.928 334.79C455.505 335.221 454.022 335.403 452.622 335.35H452.57L413.365 335.577L412.979 334.533L445.487 312.548C446.607 311.685 447.886 310.996 449.308 310.588C456.012 308.499 463.118 312.169 465.206 318.867C467.295 325.565 463.625 332.701 456.928 334.79Z',
  },
  {
    id: 'leftWing',
    start: 0.09,
    end: 0.34,
    d: 'M226.137 304.072C226.122 300.969 226.152 298.691 226.228 297.533L193.569 209.48C191.662 203.138 188.598 196.993 184.421 191.415C164.452 164.61 126.594 159.085 99.8681 179.004C73.0661 198.9 67.5423 236.815 87.4659 263.545C91.7715 269.327 96.864 274.118 102.517 277.864L102.819 278.068L184.769 336.008L96.2965 278.908C90.9467 274.988 84.8554 271.802 78.1813 269.759C46.2111 260.003 12.4324 277.939 2.64841 309.884C-7.10534 341.783 10.8282 375.566 42.7228 385.351C49.6541 387.44 56.6081 388.227 63.3578 387.924L142.848 387.902C189.052 387.886 226.319 350.274 226.13 304.064L226.137 304.072Z',
  },
  {
    id: 'rightWing',
    start: 0.09,
    end: 0.34,
    d: 'M509.329 309.891C499.575 277.939 465.713 260.003 433.819 269.766C427.114 271.802 421.031 274.988 415.703 278.916L327.072 336.144L409.226 278.076L409.484 277.871C415.144 274.125 420.236 269.335 424.542 263.553C444.443 236.823 438.911 198.915 412.185 179.011C385.383 159.085 347.48 164.617 327.579 191.423C323.402 197 320.315 203.146 318.355 209.487L292.802 278.431L290.94 283.502C291.372 286.862 291.629 290.358 292.673 293.007C294.966 298.819 298.855 300.242 301.027 305.926C302.336 309.346 302.412 312.517 302.275 314.636C299.339 312.805 296.396 310.966 293.46 309.135C292.681 308.696 291.477 308.052 289.972 307.394C283.32 304.495 280.12 305.388 273.544 304.041C263.866 302.051 256.753 298.047 254.891 300.091C254.044 301.022 253.613 302.308 253.613 302.308C253.613 302.308 253.287 303.36 253.287 304.548C253.287 350.577 290.592 387.902 336.614 387.909L448.597 387.939C455.422 388.242 462.376 387.455 469.179 385.366C501.126 375.581 519.083 341.798 509.299 309.899L509.329 309.891Z',
  },
];

const COMBINED_EMBLEM_D = EMBLEM_PARTS.map((p) => p.d).join('');
const DURATION_MS = 7200;
const FILL_OPACITY = 0.85;
const WAVE_X_START = -12;
const WAVE_X_END = 524;
const WAVE_SEGMENTS = 28;
const LIQUID_BOTTOM_Y = 408;
const LIQUID_TOP_Y = 110;
const LIQUID_ANCHOR_BOTTOM = 415;

const CAUSTIC_CENTERS = [
  { cx: 118, cy: 295 },
  { cx: 382, cy: 280 },
  { cx: 256, cy: 205 },
  { cx: 275, cy: 340 },
];

const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
const easeInOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

function buildWaveEdge(yBase, amp, phase, freq) {
  let pts = '';
  const span = WAVE_X_END - WAVE_X_START;
  for (let i = 0; i <= WAVE_SEGMENTS; i++) {
    const frac = i / WAVE_SEGMENTS;
    const x = WAVE_X_START + frac * span;
    const y =
      yBase +
      Math.sin(frac * Math.PI * 2 * freq + phase) * amp +
      Math.cos(frac * Math.PI * 2 * (freq * 0.55) - phase * 0.75) * (amp * 0.42);
    pts += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  return pts;
}

function buildFilledLiquidPath(yBase, amp, phase, freq) {
  const span = WAVE_X_END - WAVE_X_START;
  let rev = '';
  for (let i = WAVE_SEGMENTS; i >= 0; i--) {
    const frac = i / WAVE_SEGMENTS;
    const x = WAVE_X_START + frac * span;
    const y =
      yBase +
      Math.sin(frac * Math.PI * 2 * freq + phase) * amp +
      Math.cos(frac * Math.PI * 2 * (freq * 0.55) - phase * 0.75) * (amp * 0.42);
    rev += `L${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  return `M${WAVE_X_START} ${LIQUID_ANCHOR_BOTTOM} L${WAVE_X_END} ${LIQUID_ANCHOR_BOTTOM} ${rev} Z`;
}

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
  const strokeWidth = STROKE_WIDTH_BY_SIZE[size] || STROKE_WIDTH_BY_SIZE.md;
  const meniscusStroke = size === 'xxs' ? 5.0 : size === 'xs' ? 4.0 : 2.6;
  const useBlur = size === 'md' || size === 'lg' || size === 'xl';

  const masterGroupRef = useRef(null);
  const drawCircleRef = useRef(null);
  const liquidMaskPathRef = useRef(null);
  const unfilledMaskPathRef = useRef(null);
  const backWavePathRef = useRef(null);
  const meniscusPathRef = useRef(null);
  const greyPathRefs = useRef([]);
  const causticRefs = useRef([]);

  const emblemClipId = `peacock-clip-${uid}`;
  const drawMaskId = `peacock-draw-mask-${uid}`;
  const drawGradId = `peacock-draw-grad-${uid}`;
  const liquidMaskId = `peacock-liquid-mask-${uid}`;
  const unfilledMaskId = `peacock-unfilled-mask-${uid}`;
  const liveGradId = `peacock-live-grad-${uid}`;
  const causticLightId = `peacock-caustic-light-${uid}`;
  const causticSkyId = `peacock-caustic-sky-${uid}`;
  const causticBlurId = `peacock-caustic-blur-${uid}`;

  useEffect(() => {
    if (!animate) return undefined;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderFrame = (t, nowMs) => {
      // Timeline (7.2s):
      // 0.00 - 0.34: Inside-out grey hairline draw (no faint guide)
      // 0.34 - 0.84: Calm, slow bottom -> top wavy liquid fill (outline hidden on filled parts)
      // 0.84 - 0.94: Hold full emblem with gently shimmering water light reflections
      // 0.94 - 1.00: Gentle fade out before looping
      const drawProgress = easeOutCubic(clamp01(t / 0.34));
      const drawRadius = drawProgress * 315;

      const liquidRaw = clamp01((t - 0.34) / 0.5);
      const liquidProgress = easeInOutCubic(liquidRaw);
      const liquidY = LIQUID_BOTTOM_Y - liquidProgress * (LIQUID_BOTTOM_Y - LIQUID_TOP_Y);

      const waveEnv = t >= 0.34 && t <= 0.84 ? Math.sin(liquidRaw * Math.PI) : 0;
      const waveAmp = waveEnv * 11.5;
      const wavePhase = liquidRaw * Math.PI * 5.2;

      const primaryWaveD = t < 0.34 ? '' : buildFilledLiquidPath(liquidY, waveAmp, wavePhase, 1.85);
      const backWaveD = t < 0.34 ? '' : buildFilledLiquidPath(liquidY - 7, waveAmp * 1.15, wavePhase + 2.2, 1.65);
      const meniscusD = t < 0.34 ? '' : buildWaveEdge(liquidY, waveAmp, wavePhase, 1.85);

      const waveFxOpacity =
        t >= 0.34 && t <= 0.84
          ? Math.min(clamp01(liquidRaw / 0.08), clamp01((1 - liquidRaw) / 0.12))
          : 0;

      const sec = nowMs * 0.001;
      const causticBaseEnv = t < 0.36 ? 0 : easeOutCubic(clamp01((t - 0.36) / 0.12));
      const fadeOpacity = t < 0.94 ? 1 : 1 - easeInOutCubic(clamp01((t - 0.94) / 0.06));

      if (masterGroupRef.current) {
        masterGroupRef.current.setAttribute('opacity', fadeOpacity.toFixed(3));
      }
      if (drawCircleRef.current) {
        drawCircleRef.current.setAttribute('r', drawRadius.toFixed(1));
      }
      if (liquidMaskPathRef.current) {
        liquidMaskPathRef.current.setAttribute('d', primaryWaveD);
      }
      if (unfilledMaskPathRef.current) {
        unfilledMaskPathRef.current.setAttribute('d', primaryWaveD);
      }
      if (backWavePathRef.current) {
        backWavePathRef.current.setAttribute('d', backWaveD);
        backWavePathRef.current.setAttribute('opacity', (waveFxOpacity * 0.95).toFixed(3));
      }
      if (meniscusPathRef.current) {
        meniscusPathRef.current.setAttribute('d', meniscusD);
        meniscusPathRef.current.setAttribute('opacity', (waveFxOpacity * 0.9).toFixed(3));
      }

      const cParams = [
        {
          tx: Math.sin(sec * 0.9) * 34,
          ty: Math.cos(sec * 0.7) * 18,
          rot: -10 + Math.sin(sec * 0.6) * 8,
          sx: 0.92 + Math.sin(sec * 1.1) * 0.12,
          op: 0.18 + 0.18 * (0.5 + 0.5 * Math.sin(sec * 1.3)),
        },
        {
          tx: Math.cos(sec * 0.8 + 1.4) * 38,
          ty: Math.sin(sec * 0.65 + 0.8) * 16,
          rot: 12 + Math.cos(sec * 0.55) * 9,
          sx: 0.9 + Math.cos(sec * 0.95) * 0.14,
          op: 0.16 + 0.19 * (0.5 + 0.5 * Math.sin(sec * 1.15 + 2.1)),
        },
        {
          tx: Math.sin(sec * 0.75 + 2.6) * 24,
          ty: Math.cos(sec * 0.9 + 1.2) * 22,
          rot: Math.sin(sec * 0.5) * 10,
          sx: 0.94 + Math.sin(sec * 1.25 + 1.0) * 0.12,
          op: 0.14 + 0.2 * (0.5 + 0.5 * Math.cos(sec * 1.05 + 0.7)),
        },
        {
          tx: Math.sin(sec * 0.65 + 4.1) * 26,
          ty: Math.sin(sec * 0.5 + 0.4) * 10,
          rot: 0,
          sx: 0.96 + Math.cos(sec * 0.85) * 0.08,
          op: 0.15 + 0.17 * (0.5 + 0.5 * Math.sin(sec * 0.95 + 3.4)),
        },
      ];

      causticRefs.current.forEach((el, i) => {
        if (!el) return;
        const p = cParams[i];
        const { cx, cy } = CAUSTIC_CENTERS[i];
        el.setAttribute(
          'transform',
          `translate(${(cx + p.tx).toFixed(1)} ${(cy + p.ty).toFixed(1)}) rotate(${p.rot.toFixed(1)}) scale(${p.sx.toFixed(2)} 1) translate(${-cx} ${-cy})`
        );
        el.setAttribute('opacity', (p.op * causticBaseEnv).toFixed(3));
      });

      greyPathRefs.current.forEach((el, i) => {
        if (!el) return;
        const gp = EMBLEM_PARTS[i];
        const localT = clamp01((t - gp.start) / (gp.end - gp.start));
        const dashOffset = 100 * (1 - easeInOutCubic(localT));
        el.setAttribute('stroke-dashoffset', dashOffset.toFixed(2));
      });
    };

    if (prefersReduced) {
      renderFrame(0.88, 0);
      return undefined;
    }

    let rafId = 0;
    const cycleStart = performance.now();

    const tick = (now) => {
      const elapsed = now - cycleStart;
      const t = (elapsed % DURATION_MS) / DURATION_MS;
      renderFrame(t, now);
      rafId = requestAnimationFrame(tick);
    };

    renderFrame(0, cycleStart);
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [animate]);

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
      {/* SVG Container */}
      <div
        className={`relative flex items-center justify-center shrink-0 aspect-[524/280] ${
          SIZE_CLASSES[size] || SIZE_CLASSES.md
        }`}
      >
        <svg
          width="524"
          height="280"
          viewBox="-6 116 524 280"
          className="w-full h-full overflow-visible relative z-10"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={liveGradId} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor={palette.gradStops[0]} />
              <stop offset="34%" stopColor={palette.gradStops[1]} />
              <stop offset="70%" stopColor={palette.gradStops[2]} />
              <stop offset="100%" stopColor={palette.gradStops[3]} />
            </linearGradient>

            {animate && (
              <>
                <clipPath id={emblemClipId}>
                  <path d={COMBINED_EMBLEM_D} clipRule="evenodd" />
                </clipPath>

                <radialGradient id={drawGradId}>
                  <stop offset="0%" stopColor="white" stopOpacity="1" />
                  <stop offset="84%" stopColor="white" stopOpacity="1" />
                  <stop offset="100%" stopColor="white" stopOpacity="0" />
                </radialGradient>

                <mask id={drawMaskId}>
                  <rect x="-20" y="100" width="552" height="320" fill="black" />
                  <circle ref={drawCircleRef} cx="256" cy="276" r="0" fill={`url(#${drawGradId})`} />
                </mask>

                <mask id={liquidMaskId}>
                  <rect x="-20" y="100" width="552" height="320" fill="black" />
                  <path ref={liquidMaskPathRef} d="" fill="white" />
                </mask>

                <mask id={unfilledMaskId}>
                  <rect x="-20" y="100" width="552" height="320" fill="white" />
                  <path ref={unfilledMaskPathRef} d="" fill="black" />
                </mask>

                <radialGradient id={causticLightId} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={palette.causticLight[0]} stopOpacity="0.92" />
                  <stop offset="42%" stopColor={palette.causticLight[1]} stopOpacity="0.52" />
                  <stop offset="100%" stopColor={palette.causticLight[2]} stopOpacity="0" />
                </radialGradient>

                <radialGradient id={causticSkyId} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={palette.causticSky[0]} stopOpacity="0.82" />
                  <stop offset="50%" stopColor={palette.causticSky[1]} stopOpacity="0.35" />
                  <stop offset="100%" stopColor={palette.causticSky[1]} stopOpacity="0" />
                </radialGradient>

                {useBlur && (
                  <filter id={causticBlurId} x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" />
                  </filter>
                )}
              </>
            )}
          </defs>

          {animate ? (
            <g ref={masterGroupRef}>
              {/* Layer 1: Inside-out grey hairline outline, hidden wherever water fills in */}
              <g mask={`url(#${unfilledMaskId})`}>
                <g
                  mask={`url(#${drawMaskId})`}
                  fill="none"
                  stroke={palette.outline}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {EMBLEM_PARTS.map((p, idx) => (
                    <path
                      key={p.id}
                      ref={(el) => {
                        greyPathRefs.current[idx] = el;
                      }}
                      d={p.d}
                      pathLength="100"
                      strokeDasharray="100"
                      strokeDashoffset="100"
                    />
                  ))}
                </g>
              </g>

              {/* Layer 2: Secondary translucent leading wave just above the main water surface */}
              <g clipPath={`url(#${emblemClipId})`}>
                <path ref={backWavePathRef} d="" fill={palette.backWave} opacity="0" />
              </g>

              {/* Layer 3: Borderless liquid gradient fill + drifting water light reflections (caustics) */}
              <g mask={`url(#${liquidMaskId})`}>
                <path
                  d={COMBINED_EMBLEM_D}
                  fill={`url(#${liveGradId})`}
                  fillRule="evenodd"
                  fillOpacity={FILL_OPACITY}
                />

                <g
                  clipPath={`url(#${emblemClipId})`}
                  filter={useBlur ? `url(#${causticBlurId})` : undefined}
                >
                  <ellipse
                    ref={(el) => {
                      causticRefs.current[0] = el;
                    }}
                    cx="118"
                    cy="295"
                    rx="68"
                    ry="20"
                    fill={`url(#${causticLightId})`}
                    opacity="0"
                  />
                  <ellipse
                    ref={(el) => {
                      causticRefs.current[1] = el;
                    }}
                    cx="382"
                    cy="280"
                    rx="74"
                    ry="18"
                    fill={`url(#${causticLightId})`}
                    opacity="0"
                  />
                  <ellipse
                    ref={(el) => {
                      causticRefs.current[2] = el;
                    }}
                    cx="256"
                    cy="205"
                    rx="46"
                    ry="28"
                    fill={`url(#${causticSkyId})`}
                    opacity="0"
                  />
                  <path
                    ref={(el) => {
                      causticRefs.current[3] = el;
                    }}
                    d="M140 342 Q215 316 290 344 T410 332 Q345 362 250 356 T140 342 Z"
                    fill={`url(#${causticSkyId})`}
                    opacity="0"
                  />
                </g>
              </g>

              {/* Layer 4: Delicate bright water meniscus line along the rising wave crest */}
              <g clipPath={`url(#${emblemClipId})`}>
                <path
                  ref={meniscusPathRef}
                  d=""
                  fill="none"
                  stroke={palette.meniscus}
                  strokeWidth={meniscusStroke}
                  strokeLinecap="round"
                  opacity="0"
                />
              </g>
            </g>
          ) : (
            <path
              d={COMBINED_EMBLEM_D}
              fill={`url(#${liveGradId})`}
              fillRule="evenodd"
              fillOpacity={FILL_OPACITY}
            />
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
      <div role="dialog" aria-modal="true" data-modal-layout="centered" className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4 z-[99999]">
        <div className={`${cardSurface} p-8 rounded-3xl shadow-2xl flex flex-col items-center`}>
          {loaderGraphic}
        </div>
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
  }

  return loaderGraphic;
}
