import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Palette, ShieldAlert, Eye } from 'lucide-react';
import {
  getTabConfig,
  getStoredModuleAppearance,
  getIconComponent,
  hexToRgb
} from '../utils/tabAppearanceConfig';

// Exact Al-Tawoos peacock emblem path from public/favicon.svg (tight viewBox: -6 116 524 280)
export const TAWOOS_EMBLEM_PATH_D =
  'M226.137 304.072C226.122 300.969 226.152 298.691 226.228 297.533L193.569 209.48C191.662 203.138 188.598 196.993 184.421 191.415C164.452 164.61 126.594 159.085 99.8681 179.004C73.0661 198.9 67.5423 236.815 87.4659 263.545C91.7715 269.327 96.864 274.118 102.517 277.864L102.819 278.068L184.769 336.008L96.2965 278.908C90.9467 274.988 84.8554 271.802 78.1813 269.759C46.2111 260.003 12.4324 277.939 2.64841 309.884C-7.10534 341.783 10.8282 375.566 42.7228 385.351C49.6541 387.44 56.6081 388.227 63.3578 387.924L142.848 387.902C189.052 387.886 226.319 350.274 226.13 304.064L226.137 304.072ZM157.747 250.089L126.284 226.674H126.231C125.058 225.887 124.014 224.843 123.099 223.67C118.922 218.017 120.14 210.04 125.8 205.908C131.452 201.73 139.428 202.949 143.552 208.61C144.415 209.783 145.08 211.084 145.459 212.431L158.655 249.423L157.74 250.082L157.747 250.089ZM97.7796 342.093L58.5755 341.836H58.5225C57.0924 341.911 55.6168 341.707 54.2169 341.223C47.5202 339.134 43.7746 331.997 45.916 325.3C48.0045 318.625 55.1401 314.932 61.8368 317.02C63.2367 317.452 64.4852 318.118 65.5824 318.98L98.1429 341.049L97.7872 342.093H97.7796ZM509.329 309.891C499.575 277.939 465.713 260.003 433.819 269.766C427.114 271.802 421.031 274.988 415.703 278.916L327.072 336.144L409.226 278.076L409.484 277.871C415.144 274.125 420.236 269.335 424.542 263.553C444.443 236.823 438.911 198.915 412.185 179.011C385.383 159.085 347.48 164.617 327.579 191.423C323.402 197 320.315 203.146 318.355 209.487L292.802 278.431L290.94 283.502C291.372 286.862 291.629 290.358 292.673 293.007C294.966 298.819 298.855 300.242 301.027 305.926C302.336 309.346 302.412 312.517 302.275 314.636C299.339 312.805 296.396 310.966 293.46 309.135C292.681 308.696 291.477 308.052 289.972 307.394C283.32 304.495 280.12 305.388 273.544 304.041C263.866 302.051 256.753 298.047 254.891 300.091C254.044 301.022 253.613 302.308 253.613 302.308C253.613 302.308 253.287 303.36 253.287 304.548C253.287 350.577 290.592 387.902 336.614 387.909L448.597 387.939C455.422 388.242 462.376 387.455 469.179 385.366C501.126 375.581 519.083 341.798 509.299 309.899L509.329 309.891ZM367.283 212.439C367.714 211.092 368.327 209.79 369.19 208.617C373.367 202.964 381.289 201.738 386.942 205.915C392.594 210.04 393.82 218.017 389.643 223.677C388.78 224.85 387.683 225.895 386.51 226.682H386.435L354.971 250.097L354.132 249.439L367.275 212.447L367.283 212.439ZM456.928 334.79C455.505 335.221 454.022 335.403 452.622 335.35H452.57L413.365 335.577L412.979 334.533L445.487 312.548C446.607 311.685 447.886 310.996 449.308 310.588C456.012 308.499 463.118 312.169 465.206 318.867C467.295 325.565 463.625 332.701 456.928 334.79ZM256.004 124C222.634 124 195.605 151.033 195.605 184.46C195.605 187.979 195.832 191.34 196.467 194.73C196.566 195.517 196.77 196.334 196.952 197.205C197.254 198.862 197.693 200.444 198.177 202.094C198.48 202.911 198.737 203.645 198.964 204.44C199.04 204.568 199.093 204.742 199.169 204.924L226.576 293.545C227.825 281.723 231.215 271.84 239.107 265.286C240.022 264.522 240.991 263.833 241.937 263.197C239.977 261.161 235.8 254.842 234.423 253.54C230.344 253.185 226.243 254.433 223.39 250.763C218.245 244.27 224.995 235.884 232.509 239.222C237.45 241.386 236.027 246.79 238.267 250.892C239.061 252.269 243.798 258.611 245.531 261.26C247.241 260.442 249.02 259.829 250.858 259.322C249.738 255.319 248.308 246.048 246.734 243.422C245.667 241.636 243.246 241.893 241.513 239.88C232.516 229.482 253.053 220.438 254.786 232.895C255.572 238.427 252.341 239.366 252.084 241.636C251.751 244.466 254.453 252.95 254.763 256.643C254.861 257.279 254.861 257.915 254.861 258.505C256.874 258.248 258.887 258.119 260.9 258.202C261.028 257.029 261.134 255.682 261.202 255.198C261.634 251.474 264.388 243.551 263.268 240.418C262.526 238.223 260.34 237.413 260.665 233.894C261.785 222.353 280.18 225.69 275.39 237.943C273.915 241.712 271.826 240.902 269.859 242.582C267.922 244.186 266.265 253.866 265.22 258.558C267.21 258.838 269.117 259.3 271.001 259.905C273.294 256.568 278.008 250.506 278.493 249.28C279.923 245.761 278.546 241.916 282.745 239.472C293.422 233.281 299.612 252.443 286.952 253.412C285.575 253.487 283.948 252.874 283.26 253.026C281.118 253.51 277.834 258.838 275.133 261.532C282.163 264.892 287.77 270.682 290.032 278.681L290.516 277.13L293.241 268.313L294.671 263.78V263.757L312.884 204.924L313.013 204.44C313.27 203.653 313.573 202.911 313.807 202.094C314.314 200.436 314.753 198.779 315.109 197.205C315.291 196.342 315.412 195.525 315.54 194.73C316.153 191.415 316.456 187.979 316.456 184.46C316.463 151.033 289.381 124 256.004 124ZM267.975 170.399L256.662 208.004H255.565L244.078 170.528V170.452C243.594 169.181 243.291 167.697 243.291 166.146C243.291 158.578 249.996 152.569 257.797 153.628C263.949 154.469 268.724 159.955 268.716 166.161C268.716 167.629 268.459 169.052 267.975 170.399Z';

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
  customSubtitle = null,
  isReadOnly = false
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
  const resolvedModuleId = resolveModuleIdFromKey(tabConfig.moduleKey);
  const modApp = resolvedModuleId ? moduleAppearance[resolvedModuleId] : null;
  const title = customTitle || (isAr ? tabConfig.labelAr : tabConfig.labelEn);
  const category = customSubtitle || (isAr
    ? (modApp?.labelAr || tabConfig.categoryAr)
    : (modApp?.labelEn || tabConfig.categoryEn));

  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');

  return (
    <div
      className="relative w-full rounded-xl border bg-white px-3.5 sm:px-4 py-2.5 mb-3.5 overflow-hidden flex items-center justify-between gap-3"
      style={{
        borderColor: `rgba(${r}, ${g}, ${b}, 0.24)`
      }}
    >
      {/* V07-A bold double-layered symmetrical angled bookends */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 64"
        preserveAspectRatio="none"
        className={`absolute inset-0 w-full h-full pointer-events-none select-none ${isAr ? 'scale-x-[-1]' : ''}`}
      >
        <polygon points="0,0 155,0 100,64 0,64" fill={`rgba(${r}, ${g}, ${b}, 0.15)`} />
        <polygon points="0,0 92,0 44,64 0,64" fill={`rgba(${r}, ${g}, ${b}, 0.24)`} />
        <polygon points="1045,0 1200,0 1200,64 1100,64" fill={`rgba(${r}, ${g}, ${b}, 0.16)`} />
        <polygon points="1105,0 1200,0 1200,64 1152,64" fill={`rgba(${r}, ${g}, ${b}, 0.28)`} />
      </svg>

      {/* Centered Al-Tawoos peacock emblem */}
      <div className="absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 pointer-events-none select-none z-0 opacity-[0.10] sm:opacity-[0.17]">
        <svg
          viewBox="-6 116 524 280"
          fill={tabColor}
          className="w-20 sm:w-24 h-auto"
          aria-hidden="true"
        >
          <path d={TAWOOS_EMBLEM_PATH_D} />
        </svg>
      </div>

      {/* Start side: Solid compact icon badge + inline title & breadcrumb */}
      <div className="relative z-10 flex items-center gap-2.5 sm:gap-3 min-w-0">
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 shadow-xs text-white transition-transform duration-200 hover:scale-105"
          style={{ backgroundColor: tabColor }}
        >
          <IconComponent className="h-4 w-4 shrink-0" />
        </div>

        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <h1
            className="text-base sm:text-lg font-black tracking-tight truncate"
            style={{ color: darkerFoldColor }}
          >
            {title}
          </h1>

          <span
            className="hidden sm:inline-block w-1 h-1 rounded-full shrink-0"
            style={{ backgroundColor: `rgba(${r}, ${g}, ${b}, 0.45)` }}
          />

          <span
            className="text-[10px] sm:text-[10.5px] font-extrabold uppercase tracking-wide whitespace-nowrap"
            style={{ color: tabColor }}
          >
            {category || (isAr ? 'القسم الرئيسي' : 'Module Screen')}
          </span>

          <span className="font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded border bg-white/90 border-slate-200/80 text-slate-500">
            #{activeTab}
          </span>

          {isReadOnly && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-sky-300 bg-sky-50 text-sky-800 text-[10px] font-extrabold whitespace-nowrap"
              title={isAr ? 'وضع العرض فقط — التعديل والإجراءات معطلة وفقاً للصلاحيات' : 'View-only mode — editing and actions are disabled by permissions'}
            >
              <Eye className="h-3 w-3 shrink-0" />
              <span>{isAr ? 'عرض فقط' : 'View Only'}</span>
            </span>
          )}
        </div>
      </div>

      {/* Trailing side: Compact crisp white admin action pills */}
      <div className="relative z-10 flex items-center gap-1.5 sm:gap-2 shrink-0">
        {isGeneralAdmin && onOpenTabPermissions && (
          <button
            type="button"
            onClick={() => onOpenTabPermissions(activeTab)}
            className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-white/80 bg-white/95 hover:bg-white text-slate-800 shadow-xs text-[11px] font-bold transition cursor-pointer"
            title={isAr ? `ضبط صلاحيات تبويب: ${title}` : `Configure permissions for ${title}`}
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" style={{ color: tabColor }} />
            <span className="hidden sm:inline">
              {isAr ? 'صلاحيات التبويب' : 'Tab Permissions'}
            </span>
          </button>
        )}

        {isGeneralAdmin && onOpenTabCustomizer && (
          <button
            type="button"
            onClick={() => onOpenTabCustomizer(activeTab)}
            className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-white/80 bg-white/95 hover:bg-white text-slate-800 shadow-xs text-[11px] font-bold transition cursor-pointer"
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
  );
}
