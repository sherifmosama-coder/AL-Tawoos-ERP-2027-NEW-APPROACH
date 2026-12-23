import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Palette, ShieldAlert } from 'lucide-react';
import {
  getTabConfig,
  getStoredModuleAppearance,
  getIconComponent,
  hexToRgb
} from '../utils/tabAppearanceConfig';

function resolveModuleIdFromKey(moduleKey) {
  if (!moduleKey) return '';
  if (['safes', 'bank_accounts', 'vehicles', 'settings', 'master_data'].includes(moduleKey)) {
    return 'master_data';
  }
  if (['purchases', 'production', 'finance', 'sales', 'hr', 'opening_balances'].includes(moduleKey)) {
    return moduleKey;
  }
  return '';
}

export default function TabPageHeaderBanner({
  activeTab,
  currentUser = {},
  onOpenTabCustomizer = null,
  onOpenTabPermissions = null,
  customTitle = null,
  customSubtitle = null
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const [moduleAppearance, setModuleAppearance] = useState(() => getStoredModuleAppearance());

  useEffect(() => {
    const handleUpdate = () => setModuleAppearance(getStoredModuleAppearance());
    window.addEventListener('app_tab_config_updated', handleUpdate);
    return () => window.removeEventListener('app_tab_config_updated', handleUpdate);
  }, []);

  const tabConfig = getTabConfig(activeTab);
  const IconComponent = getIconComponent(tabConfig.iconName);
  const tabColor = tabConfig.color || '#059669';
  const { r, g, b } = hexToRgb(tabColor);

  const darkRgb = {
    r: Math.round(r * 0.56),
    g: Math.round(g * 0.56),
    b: Math.round(b * 0.56)
  };
  const darkerFoldColor = `rgb(${darkRgb.r}, ${darkRgb.g}, ${darkRgb.b})`;
  const lightRgb = {
    r: Math.min(255, Math.round(r + (255 - r) * 0.22)),
    g: Math.min(255, Math.round(g + (255 - g) * 0.22)),
    b: Math.min(255, Math.round(b + (255 - b) * 0.22))
  };
  const lighterColor = `rgb(${lightRgb.r}, ${lightRgb.g}, ${lightRgb.b})`;
  const resolvedModuleId = resolveModuleIdFromKey(tabConfig.moduleKey);
  const modApp = resolvedModuleId ? moduleAppearance[resolvedModuleId] : null;
  const title = customTitle || (isAr ? tabConfig.labelAr : tabConfig.labelEn);
  const category = isAr
    ? (modApp?.labelAr || tabConfig.categoryAr)
    : (modApp?.labelEn || tabConfig.categoryEn);

  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');

  return (
    <div
      className="relative w-full rounded-xl border bg-white px-4 sm:px-6 py-3.5 sm:py-4 mb-3.5 overflow-hidden"
      style={{
        borderColor: `rgba(${r}, ${g}, ${b}, 0.24)`,
        boxShadow: `0 10px 24px -10px rgba(15, 23, 42, 0.26), 0 3px 8px -3px rgba(15, 23, 42, 0.12)`
      }}
    >
      {/* Tactile layered white S-curve ribbon transitioning into the colored gradient (GPU-friendly vector shadow, no blur filter) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 120"
        preserveAspectRatio="none"
        className={`absolute inset-0 w-full h-full pointer-events-none select-none ${isAr ? 'scale-x-[-1]' : ''}`}
      >
        <defs>
          <linearGradient id={`hdrColorFill-${activeTab}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={darkerFoldColor} />
            <stop offset="55%" stopColor={tabColor} />
            <stop offset="100%" stopColor={lighterColor} />
          </linearGradient>
        </defs>

        {/* Solid colored gradient wing on the trailing side */}
        <path
          d="M405,0 C460,26 502,42 542,72 C568,91 592,106 615,120 L1200,120 L1200,0 Z"
          fill={`url(#hdrColorFill-${activeTab})`}
        />

        {/* Fast layered vector shadow beneath the white S-curve ribbon (replaces expensive feDropShadow blur) */}
        <path
          d="M276,0 C324,32 384,50 434,63 C484,76 524,95 556,120 L620,120 C596,88 558,60 508,38 C468,21 436,12 410,0 Z"
          fill="#0f172a"
          fillOpacity="0.035"
        />
        <path
          d="M289,0 C336,30 395,47 444,60 C493,72 532,91 564,120 L620,120 C596,88 558,60 508,38 C468,21 436,12 410,0 Z"
          fill="#0f172a"
          fillOpacity="0.055"
        />
        <path
          d="M298,0 C345,29 402,45 450,58 C499,70 537,89 569,120 L620,120 C596,88 558,60 508,38 C468,21 436,12 410,0 Z"
          fill="#0f172a"
          fillOpacity="0.075"
        />

        {/* Elevated white S-curve ribbon */}
        <path
          d="M305,0 C352,28 408,44 456,56 C504,68 542,88 574,120 L620,120 C596,88 558,60 508,38 C468,21 436,12 410,0 Z"
          fill="#ffffff"
        />
      </svg>

      {/* Subtle white Al Tawoos peacock emblem embossed into the colored gradient wing */}
      <img
        src="/favicon-inverted.svg"
        alt=""
        aria-hidden="true"
        className={`absolute top-1/2 -translate-y-1/2 w-28 sm:w-36 h-28 sm:h-36 object-contain pointer-events-none select-none opacity-[0.20] ${
          isAr ? 'left-[22%] sm:left-[28%]' : 'right-[22%] sm:right-[28%]'
        }`}
      />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        {/* Start side (on pure white chevron): Stylized Icon Badge + Title & Breadcrumb */}
        <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 max-w-[65%] sm:max-w-[46%]">
          <div
            className="p-2.5 sm:p-3 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 hover:scale-105"
            style={{
              background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.16) 0%, rgba(${r}, ${g}, ${b}, 0.06) 100%)`,
              borderColor: `rgba(${r}, ${g}, ${b}, 0.32)`,
              color: tabColor
            }}
          >
            <IconComponent className="h-5 w-5 sm:h-6 sm:w-6 shrink-0" />
          </div>

          <div className="min-w-0">
            {/* Category / Subtitle Pill */}
            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
              <span
                className="inline-flex items-center gap-1 text-[10.5px] font-extrabold tracking-tight uppercase"
                style={{ color: tabColor }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: tabColor }}
                />
                {category || (isAr ? 'القسم الرئيسي' : 'Module Screen')}
              </span>

              <span className="font-mono text-[9.5px] text-slate-500 font-semibold bg-slate-100 px-1.5 py-0.25 rounded border border-slate-200/80">
                #{activeTab}
              </span>
            </div>

            {/* Main Screen Title */}
            <h1
              className="text-lg sm:text-xl md:text-2xl font-black tracking-tight truncate"
              style={{ color: darkerFoldColor }}
            >
              {title}
            </h1>
          </div>
        </div>

        {/* Trailing side (on colored gradient): Admin Configuration Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isGeneralAdmin && onOpenTabPermissions && (
            <button
              type="button"
              onClick={() => onOpenTabPermissions(activeTab)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer border border-white/60 bg-white/95 hover:bg-white text-slate-800 hover:text-emerald-700"
              title={isAr ? `ضبط صلاحيات تبويب: ${title}` : `Configure permissions for ${title}`}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span className="hidden sm:inline">
                {isAr ? 'صلاحيات التبويب' : 'Tab Permissions'}
              </span>
            </button>
          )}

          {isGeneralAdmin && onOpenTabCustomizer && (
            <button
              type="button"
              onClick={() => onOpenTabCustomizer(activeTab)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer border border-white/60 bg-white/95 hover:bg-white text-slate-800 hover:text-slate-950"
              title={isAr ? `تخصيص مسمى ولون وأيقونة: ${title}` : `Customize tab appearance for ${title}`}
            >
              <Palette className="h-3.5 w-3.5 shrink-0" style={{ color: tabColor }} />
              <span className="hidden sm:inline">
                {isAr ? 'تخصيص مظهر التبويب' : 'Customize Tab'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
