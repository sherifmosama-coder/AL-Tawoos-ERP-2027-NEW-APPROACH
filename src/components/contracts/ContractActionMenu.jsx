import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

const TONE_CLASSES = {
  default: 'text-slate-700 hover:bg-slate-100 hover:text-slate-900',
  amber: 'text-amber-800 hover:bg-amber-50',
  emerald: 'text-emerald-800 hover:bg-emerald-50',
  sky: 'text-sky-800 hover:bg-sky-50',
  indigo: 'text-indigo-800 hover:bg-indigo-50',
  violet: 'text-violet-800 hover:bg-violet-50',
  danger: 'text-rose-700 hover:bg-rose-50',
};

const ICON_TONE_CLASSES = {
  default: 'text-slate-500',
  amber: 'text-amber-600',
  emerald: 'text-emerald-600',
  sky: 'text-sky-600',
  indigo: 'text-indigo-600',
  violet: 'text-violet-600',
  danger: 'text-rose-600',
};

/**
 * Compact portal-rendered 3-vertical-dots action menu for cards and ledger rows.
 */
export default function ContractActionMenu({
  items = [],
  isAr = true,
  buttonTitle = '',
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const visibleItems = (items || []).filter(Boolean);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuWidth = 220;
    const estimatedHeight = Math.min(320, visibleItems.length * 40 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight + 12 && rect.top > spaceBelow;

    // Align menu end to trigger end in RTL/LTR, clamped inside viewport
    let left = isAr ? rect.left : rect.right - menuWidth;
    if (left + menuWidth > window.innerWidth - 10) {
      left = window.innerWidth - menuWidth - 10;
    }
    if (left < 10) left = 10;

    const top = openUp
      ? Math.max(10, rect.top - estimatedHeight - 6)
      : Math.min(window.innerHeight - estimatedHeight - 10, rect.bottom + 6);

    setCoords({ top, left, openUp });
  }, [isAr, visibleItems.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();

    const handleOutsideClick = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open, updatePosition]);

  if (visibleItems.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        title={buttonTitle || (isAr ? 'خيارات وإجراءات' : 'Actions')}
        className={`p-1.5 rounded-xl border transition cursor-pointer ${
          open
            ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            dir={isAr ? 'rtl' : 'ltr'}
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: '220px',
              zIndex: 9999,
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 text-xs space-y-0.5 animate-in fade-in duration-100"
          >
            {visibleItems.map((item, idx) => {
              const Icon = item.icon;
              const tone = item.tone || 'default';
              return (
                <React.Fragment key={item.key || idx}>
                  {item.dividerBefore && idx > 0 && (
                    <div className="my-1 border-t border-slate-100" />
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      if (typeof item.onClick === 'function') {
                        item.onClick();
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl font-bold transition cursor-pointer text-start ${
                      TONE_CLASSES[tone] || TONE_CLASSES.default
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {Icon && (
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            ICON_TONE_CLASSES[tone] || ICON_TONE_CLASSES.default
                          }`}
                        />
                      )}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-black shrink-0">
                        {item.badgeCount}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
