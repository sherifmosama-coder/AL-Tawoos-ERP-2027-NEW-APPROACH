import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Search, RotateCcw, Check, Palette, ExternalLink } from 'lucide-react';
import {
  ICON_REGISTRY,
  ICON_SEARCH_ALIASES,
  POPULAR_ICON_GROUPS,
  PRESET_COLOR_PALETTES,
  DEFAULT_MODULE_APPEARANCE,
  getIconComponent,
  hexToRgb,
} from '../utils/tabAppearanceConfig';

const ALL_ICON_NAMES = Object.keys(ICON_REGISTRY).sort();

export default function ModuleAppearanceModal({
  isOpen = false,
  moduleMeta = null, // { id, titleAr, titleEn, color, iconName }
  isAr = true,
  onClose = () => {},
  onSave = () => {},
}) {
  const [selectedColor, setSelectedColor] = useState('#014EA8');
  const [hexInput, setHexInput] = useState('#014EA8');
  const [selectedIconName, setSelectedIconName] = useState('Package');
  const [labelAr, setLabelAr] = useState('');
  const [labelEn, setLabelEn] = useState('');
  const [iconSearch, setIconSearch] = useState('');
  const [activeGroup, setActiveGroup] = useState('all');

  useEffect(() => {
    if (!isOpen || !moduleMeta) return;
    const def = DEFAULT_MODULE_APPEARANCE[moduleMeta.id] || { color: '#014EA8', iconName: 'Package', labelAr: '', labelEn: '' };
    const col = moduleMeta.color || def.color;
    setSelectedColor(col);
    setHexInput(col);
    setSelectedIconName(moduleMeta.iconName || def.iconName);
    setLabelAr(moduleMeta.titleAr || def.labelAr || '');
    setLabelEn(moduleMeta.titleEn || def.labelEn || '');
    setIconSearch('');
    setActiveGroup('all');
  }, [isOpen, moduleMeta]);

  const filteredIconNames = useMemo(() => {
    const q = iconSearch.trim().toLowerCase();
    let pool = ALL_ICON_NAMES;
    if (activeGroup !== 'all') {
      const grp = POPULAR_ICON_GROUPS.find((g) => g.id === activeGroup);
      if (grp?.icons?.length) {
        pool = grp.icons.filter((name) => Boolean(ICON_REGISTRY[name]));
      }
    }
    if (!q) return pool;
    return pool.filter((name) => {
      if (name.toLowerCase().includes(q)) return true;
      const aliases = ICON_SEARCH_ALIASES[name] || [];
      return aliases.some((a) => String(a).toLowerCase().includes(q));
    });
  }, [iconSearch, activeGroup]);

  if (!isOpen || !moduleMeta || typeof document === 'undefined') return null;

  const PreviewIcon = getIconComponent(selectedIconName);
  const { r, g, b } = hexToRgb(selectedColor);
  const def = DEFAULT_MODULE_APPEARANCE[moduleMeta.id] || { color: '#014EA8', iconName: 'Package' };

  const handleHexChange = (val) => {
    setHexInput(val);
    const cleaned = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
      setSelectedColor(cleaned.toLowerCase());
    }
  };

  return createPortal(
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[120] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="p-2 rounded-xl border border-white/20 shrink-0"
              style={{ backgroundColor: selectedColor }}
            >
              <PreviewIcon className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">
                {isAr
                  ? `تخصيص مظهر وحدة: ${labelAr || moduleMeta.titleAr}`
                  : `Customize Module: ${labelEn || moduleMeta.titleEn}`}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {isAr
                  ? 'ينعكس اللون والأيقونة على الرئيسية وشريط التنقل وأيقونة التبويب (Favicon)'
                  : 'Color & icon sync across Home, Top Navbar, and Browser Tab Favicon'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Live Preview Strip */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-[10px] font-black uppercase text-slate-400">
                {isAr ? 'معاينة حية:' : 'Live Preview:'}
              </span>

              {/* Landing Icon Preview */}
              <div
                className="p-2.5 rounded-xl border"
                style={{
                  backgroundColor: `rgba(${r}, ${g}, ${b}, 0.12)`,
                  borderColor: `rgba(${r}, ${g}, ${b}, 0.3)`,
                  color: selectedColor,
                }}
              >
                <PreviewIcon className="h-5 w-5" />
              </div>

              {/* Navbar Split Pill Preview */}
              <div
                className="inline-flex items-stretch rounded-full border text-xs font-bold overflow-hidden shadow-2xs"
                style={{
                  backgroundColor: selectedColor,
                  borderColor: selectedColor,
                  color: '#ffffff',
                }}
              >
                <span className="inline-flex items-center gap-1.5 ps-3 pe-2 py-1">
                  <PreviewIcon className="h-3.5 w-3.5 text-white" />
                  <span>{isAr ? (labelAr || moduleMeta.titleAr) : (labelEn || moduleMeta.titleEn)}</span>
                </span>
                <span className="inline-flex items-center justify-center ps-1.5 pe-2 border-s border-white/30">
                  <ExternalLink className="h-3 w-3 text-white/90" />
                </span>
              </div>

              {/* Favicon Preview */}
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200">
                <div
                  className="w-6 h-6 rounded-[5px] flex items-center justify-center shrink-0"
                  style={{ backgroundColor: selectedColor }}
                >
                  <PreviewIcon className="h-4 w-4 text-white" strokeWidth={2.4} />
                </div>
                <span className="text-[10px] font-bold text-slate-500">Favicon</span>
              </div>
            </div>
          </div>

          {/* Module Names (Arabic & English) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-black text-slate-800 block">
                {isAr ? 'اسم الوحدة (عربي)' : 'Module Name (Arabic)'}
              </label>
              <input
                type="text"
                dir="rtl"
                value={labelAr}
                onChange={(e) => setLabelAr(e.target.value)}
                placeholder={def.labelAr || moduleMeta.titleAr}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-black text-slate-800 block">
                {isAr ? 'اسم الوحدة (إنجليزي)' : 'Module Name (English)'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={labelEn}
                onChange={(e) => setLabelEn(e.target.value)}
                placeholder={def.labelEn || moduleMeta.titleEn}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>

          {/* Color Picker Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 text-xs font-black text-slate-800">
                <Palette className="h-3.5 w-3.5" style={{ color: selectedColor }} />
                <span>{isAr ? 'لون الوحدة (Color Code)' : 'Module Color Code'}</span>
              </label>

              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={selectedColor}
                  onChange={(e) => {
                    setSelectedColor(e.target.value);
                    setHexInput(e.target.value);
                  }}
                  className="w-8 h-7 rounded border border-slate-300 cursor-pointer bg-white p-0.5"
                  title={isAr ? 'اختيار لون مخصص' : 'Pick custom color'}
                />
                <input
                  type="text"
                  dir="ltr"
                  value={hexInput}
                  onChange={(e) => handleHexChange(e.target.value)}
                  placeholder="#014EA8"
                  className="w-24 px-2 py-1 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {PRESET_COLOR_PALETTES.map((p) => {
                const isActive = selectedColor.toLowerCase() === p.hex.toLowerCase();
                return (
                  <button
                    key={p.hex}
                    type="button"
                    onClick={() => {
                      setSelectedColor(p.hex);
                      setHexInput(p.hex);
                    }}
                    title={isAr ? p.labelAr : p.labelEn}
                    className={`w-8 h-8 rounded-xl border-2 flex items-center justify-center transition cursor-pointer ${
                      isActive
                        ? 'scale-110 ring-2 ring-offset-1 ring-slate-900 border-white shadow-sm'
                        : 'border-white/60 hover:scale-105'
                    }`}
                    style={{ backgroundColor: p.hex }}
                  >
                    {isActive && <Check className="h-4 w-4 text-white drop-shadow-xs" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Full Icon Library Section */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-800">
                {isAr
                  ? `مكتبة الأيقونات الكاملة (${ALL_ICON_NAMES.length})`
                  : `Full Icon Library (${ALL_ICON_NAMES.length})`}
              </span>
              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={iconSearch}
                  onChange={(e) => setIconSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم الأيقونة...' : 'Search icons...'}
                  className="w-full ps-8 pe-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>

            {/* Category filter chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveGroup('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  activeGroup === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                }`}
              >
                {isAr ? `الكل (${ALL_ICON_NAMES.length})` : `All (${ALL_ICON_NAMES.length})`}
              </button>
              {POPULAR_ICON_GROUPS.map((grp) => (
                <button
                  key={grp.id || grp.labelEn}
                  type="button"
                  onClick={() => setActiveGroup(grp.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    activeGroup === grp.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                  }`}
                >
                  {isAr ? grp.labelAr : grp.labelEn}
                </button>
              ))}
            </div>

            {/* Icon Grid */}
            <div className="grid grid-cols-6 sm:grid-cols-9 md:grid-cols-11 gap-1.5 max-h-60 overflow-y-auto p-2 rounded-xl border border-slate-200 bg-slate-50/70">
              {filteredIconNames.map((name) => {
                const Ic = ICON_REGISTRY[name];
                if (!Ic) return null;
                const isSelected = selectedIconName === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSelectedIconName(name)}
                    title={name}
                    style={
                      isSelected
                        ? {
                            backgroundColor: selectedColor,
                            borderColor: selectedColor,
                            color: '#ffffff',
                          }
                        : undefined
                    }
                    className={`aspect-square rounded-lg border flex items-center justify-center transition cursor-pointer ${
                      isSelected
                        ? 'shadow-sm scale-105'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900'
                    }`}
                  >
                    <Ic className="h-4 w-4" />
                  </button>
                );
              })}
              {filteredIconNames.length === 0 && (
                <div className="col-span-full py-6 text-center text-xs font-semibold text-slate-400">
                  {isAr ? 'لا توجد أيقونات مطابقة للبحث' : 'No icons match your search'}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedColor(def.color);
              setHexInput(def.color);
              setSelectedIconName(def.iconName);
              setLabelAr(def.labelAr || moduleMeta.titleAr || '');
              setLabelEn(def.labelEn || moduleMeta.titleEn || '');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isAr ? 'استعادة الافتراضي' : 'Reset Default'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(moduleMeta.id, {
                  color: selectedColor,
                  iconName: selectedIconName,
                  labelAr: labelAr.trim() || def.labelAr || moduleMeta.titleAr,
                  labelEn: labelEn.trim() || def.labelEn || moduleMeta.titleEn,
                });
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-white text-xs font-black shadow-sm transition cursor-pointer"
              style={{ backgroundColor: selectedColor }}
            >
              <Check className="h-3.5 w-3.5" />
              <span>{isAr ? 'حفظ وتطبيق' : 'Save & Apply'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
