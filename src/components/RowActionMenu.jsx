import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

const ITEM_ROW_CLASSES = {
  danger: 'text-rose-700 hover:bg-rose-50',
  default: 'text-slate-800 hover:bg-slate-100',
};

const ICON_TONE_CLASSES = {
  default: 'text-slate-500',
  primary: 'text-indigo-600',
  info: 'text-blue-600',
  success: 'text-emerald-600',
  warning: 'text-amber-600',
  danger: 'text-rose-600',
  purple: 'text-purple-600',
};

/**
 * Unified 3-vertical-dots (MoreVertical) context menu rendered via document.body portal
 * so it is never clipped by overflow-x-auto tables.
 *
 * Each item in `items` supports:
 *   { key, label, icon, onClick, tone, disabled, hidden, dividerBefore, title, onFileSelect, accept }
 */
export default function RowActionMenu({
  items = [],
  isAr = true,
  size = 'sm', // 'xs' | 'sm' | 'md'
  buttonTitle,
  className = '',
  menuMinWidth = 220,
}) {
  const visibleItems = (items || []).filter((item) => item && !item.hidden);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, placement: 'bottom' });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estimatedH = menuRef.current?.offsetHeight || Math.min(340, visibleItems.length * 36 + 16);
    const width = Math.max(menuMinWidth, menuRef.current?.offsetWidth || menuMinWidth);

    const openUp = vh - rect.bottom < estimatedH + 12 && rect.top > estimatedH + 12;
    const top = openUp
      ? Math.max(8, rect.top - estimatedH - 4)
      : Math.min(vh - estimatedH - 8, rect.bottom + 4);

    // Align menu edge to button end (left in RTL, right in LTR)
    const dir = document.documentElement.dir || (isAr ? 'rtl' : 'ltr');
    let left = dir === 'rtl' ? rect.left : rect.right - width;
    if (left < 8) left = 8;
    if (left + width > vw - 8) left = Math.max(8, vw - width - 8);

    setCoords({ top, left, placement: openUp ? 'top' : 'bottom' });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    // Second pass once portal DOM height is measured
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, visibleItems.length]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (triggerRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  if (visibleItems.length === 0) return null;

  const sizeClass =
    size === 'xs'
      ? 'w-7 h-7 rounded-lg'
      : size === 'md'
        ? 'w-9 h-9 rounded-xl'
        : 'w-8 h-8 rounded-lg';

  const iconClass = size === 'xs' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  const resolvedTitle = buttonTitle || (isAr ? 'إجراءات' : 'Actions');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title={open ? undefined : resolvedTitle}
        aria-label={resolvedTitle}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={`inline-flex items-center justify-center border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition cursor-pointer shrink-0 ${
          open ? 'ring-2 ring-brand-500/30 bg-slate-100 text-slate-900 border-slate-300' : ''
        } ${sizeClass} ${className}`}
      >
        <MoreVertical className={iconClass} />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir={isAr ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              minWidth: `${menuMinWidth}px`,
              zIndex: 9999,
            }}
            className="bg-white border border-slate-200/90 rounded-2xl shadow-lg shadow-slate-900/10 p-1.5 text-[13px] font-semibold leading-snug animate-in fade-in zoom-in-95 duration-100"
          >
            {visibleItems.map((item, idx) => {
              const IconComp = item.icon;
              const isDanger = item.tone === 'danger';
              const rowCls = isDanger ? ITEM_ROW_CLASSES.danger : ITEM_ROW_CLASSES.default;
              const iconToneCls = ICON_TONE_CLASSES[item.tone] || ICON_TONE_CLASSES.default;

              const inner = (
                <>
                  {IconComp && (
                    <span className={`shrink-0 flex items-center justify-center w-4 h-4 ${iconToneCls}`}>
                      {React.isValidElement(IconComp) ? IconComp : <IconComp className="w-4 h-4" />}
                    </span>
                  )}
                  <span className="truncate flex-1 text-start">{item.label}</span>
                </>
              );

              return (
                <React.Fragment key={item.key || idx}>
                  {item.dividerBefore && idx > 0 && (
                    <div className="my-1.5 border-t border-slate-100" />
                  )}
                  {typeof item.onFileSelect === 'function' ? (
                    <label
                      role="menuitem"
                      title={item.title || item.label}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition cursor-pointer ${rowCls} ${
                        item.disabled ? 'opacity-40 pointer-events-none' : ''
                      }`}
                    >
                      {inner}
                      <input
                        type="file"
                        accept={item.accept || 'image/*,application/pdf'}
                        className="hidden"
                        disabled={item.disabled}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          setOpen(false);
                          if (f) item.onFileSelect(f);
                        }}
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      title={item.title || item.label}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        if (typeof item.onClick === 'function') item.onClick(e);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition ${rowCls} ${
                        item.disabled
                          ? 'opacity-40 cursor-not-allowed'
                          : 'cursor-pointer'
                      }`}
                    >
                      {inner}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
