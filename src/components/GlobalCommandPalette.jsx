import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, Home, QrCode, Globe, CornerDownLeft, X } from 'lucide-react';
import { getIconComponent } from '../utils/tabAppearanceConfig';

export default function GlobalCommandPalette({
  isOpen,
  onClose,
  items = [],
  onSelectTab,
  onToggleLanguage,
  onOpenQrScanner,
  isAr = false,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const quickActions = useMemo(
    () => [
      {
        kind: 'action',
        id: 'action_home',
        labelAr: 'العودة للبوابة الرئيسية',
        labelEn: 'Return to ERP Hub',
        subAr: 'الشاشة الرئيسية والوحدات',
        subEn: 'Main hub & modules overview',
        Icon: Home,
        color: '#014EA8',
        run: () => onSelectTab?.('landing', 'landing'),
      },
      {
        kind: 'action',
        id: 'action_qr',
        labelAr: 'فتح ماسح رمز QR',
        labelEn: 'Open QR Scanner',
        subAr: 'مسح باركود البالتات أو المستندات',
        subEn: 'Scan pallet or document QR code',
        Icon: QrCode,
        color: '#0D6CBA',
        run: () => onOpenQrScanner?.(),
      },
      {
        kind: 'action',
        id: 'action_lang',
        labelAr: isAr ? 'التبديل إلى الإنجليزية (LTR)' : 'Switch to Arabic (RTL)',
        labelEn: isAr ? 'Switch to English (LTR)' : 'Switch to Arabic (RTL)',
        subAr: 'تغيير لغة واتجاه الواجهة',
        subEn: 'Toggle UI language & direction',
        Icon: Globe,
        color: '#059669',
        run: () => onToggleLanguage?.(),
      },
    ],
    [isAr, onOpenQrScanner, onSelectTab, onToggleLanguage]
  );

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, '');

    const matchedScreens = items
      .filter((it) => {
        if (!q) return true;
        const hay = `${it.id} ${it.labelAr || ''} ${it.labelEn || ''} ${it.moduleLabelAr || ''} ${it.moduleLabelEn || ''} ${it.module || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .map((it) => ({
        kind: 'screen',
        ...it,
      }));

    const matchedActions = quickActions.filter((act) => {
      if (!q) return true;
      const hay = `${act.id} ${act.labelAr} ${act.labelEn} ${act.subAr} ${act.subEn}`.toLowerCase();
      return hay.includes(q);
    });

    return [...matchedActions, ...matchedScreens];
  }, [items, query, quickActions]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const id = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(id);
  }, [isOpen]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredEntries.length === 0 ? 0 : (prev + 1) % filteredEntries.length
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredEntries.length === 0 ? 0 : (prev - 1 + filteredEntries.length) % filteredEntries.length
        );
      } else if (e.key === 'Enter') {
        const entry = filteredEntries[activeIndex];
        if (!entry) return;
        e.preventDefault();
        executeEntry(entry);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, filteredEntries, activeIndex]);

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector(`[data-cmd-idx="${activeIndex}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const executeEntry = (entry) => {
    onClose?.();
    if (entry.kind === 'action') {
      entry.run?.();
    } else if (entry.kind === 'screen') {
      onSelectTab?.(entry.module, entry.id);
    }
  };

  if (!isOpen) return null;

  const actionsCount = filteredEntries.filter((e) => e.kind === 'action').length;
  const screensCount = filteredEntries.length - actionsCount;

  const modal = (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'لوحة الأوامر السريعة' : 'Global Command Palette'}
      className="no-print fixed inset-0 z-[9998] bg-slate-900/50 backdrop-blur-[2px] flex items-start justify-center pt-[10vh] sm:pt-[14vh] px-3 sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100 shrink-0">
          <Search className="w-4 h-4 text-[#014EA8] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isAr
                ? 'ابحث عن شاشة أو قسم أو #وسم أو أمر سريع...'
                : 'Jump to any screen, module, #tag, or quick action...'
            }
            className="flex-1 text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none bg-transparent min-w-0"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label={isAr ? 'مسح البحث' : 'Clear search'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
          >
            ESC
          </button>
        </div>

        {/* Results List */}
        <div ref={listRef} className="overflow-y-auto p-2 space-y-1 flex-1">
          {filteredEntries.length === 0 ? (
            <div className="py-10 text-center text-xs font-semibold text-slate-400">
              {isAr ? 'لا توجد شاشات أو أوامر مطابقة' : 'No matching screens or commands'}
            </div>
          ) : (
            filteredEntries.map((entry, idx) => {
              const isActive = idx === activeIndex;
              const isFirstAction = entry.kind === 'action' && idx === 0;
              const isFirstScreen = entry.kind === 'screen' && idx === actionsCount;

              const IconComp =
                entry.kind === 'action' ? entry.Icon : getIconComponent(entry.iconName);
              const accent = entry.color || '#014EA8';
              const label = isAr ? entry.labelAr : entry.labelEn;
              const sub =
                entry.kind === 'action'
                  ? isAr
                    ? entry.subAr
                    : entry.subEn
                  : isAr
                  ? entry.moduleLabelAr
                  : entry.moduleLabelEn;

              return (
                <React.Fragment key={`${entry.kind}-${entry.module || 'act'}-${entry.id}`}>
                  {isFirstAction && (
                    <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      {isAr ? 'إجراءات سريعة' : 'Quick Actions'}
                    </div>
                  )}
                  {isFirstScreen && (
                    <div className="px-2.5 pt-2.5 pb-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      {isAr ? `الشاشات والتبويبات (${screensCount})` : `Screens & Tabs (${screensCount})`}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeEntry(entry)}
                    className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-start transition cursor-pointer ${
                      isActive
                        ? 'bg-[#eef5fd] text-[#014EA8] border border-[#b8d4f5]/80'
                        : 'border border-transparent hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border"
                        style={{
                          backgroundColor: isActive ? '#014EA8' : `${accent}14`,
                          borderColor: isActive ? '#014EA8' : `${accent}30`,
                          color: isActive ? '#ffffff' : accent,
                        }}
                      >
                        <IconComp className="w-4 h-4 shrink-0" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold truncate">{label}</div>
                        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500 truncate">
                          <span>{sub}</span>
                          {entry.kind === 'screen' && (
                            <span className="font-mono text-[9.5px] text-slate-400">#{entry.id}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    {isActive && (
                      <CornerDownLeft className="w-3.5 h-3.5 text-[#014EA8] shrink-0" />
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10.5px] font-semibold text-slate-400 shrink-0">
          <div className="flex items-center gap-3">
            <span>↑↓ {isAr ? 'للتنقل' : 'Navigate'}</span>
            <span>↵ {isAr ? 'للفتح' : 'Open'}</span>
          </div>
          <span className="font-mono text-[10px]">⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
