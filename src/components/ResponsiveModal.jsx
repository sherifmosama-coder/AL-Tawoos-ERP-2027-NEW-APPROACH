import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/**
 * ResponsiveModal (#4):
 * - Desktop (`sm+`): Centered modal dialog (`rounded-2xl`, `max-h-[90dvh]`)
 * - Mobile (`< sm`): Bottom-anchored sheet (`rounded-t-3xl rounded-b-none`, drag handle,
 *   safe-area bottom padding, sticky header & footer)
 * - Does NOT close on accidental Escape by default (`closeOnEscape = false` per DESIGN.md)
 */
export default function ResponsiveModal({
  isOpen,
  onClose,
  title = '',
  subtitle = '',
  icon = null,
  footer = null,
  maxWidthClass = 'sm:max-w-lg',
  closeOnBackdrop = false,
  closeOnEscape = false,
  isAr = false,
  bodyClassName = 'p-4 sm:p-5',
  children,
}) {
  useEffect(() => {
    if (!isOpen || !closeOnEscape) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, closeOnEscape, onClose]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const modal = (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      className="no-print fixed inset-0 z-[9990] bg-slate-900/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => {
        if (closeOnBackdrop) onClose?.();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white rounded-t-3xl rounded-b-none sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[90dvh] overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 sm:fade-in duration-200`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Sticky Header */}
        {(title || onClose) && (
          <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0 bg-white">
            <div className="flex items-center gap-2.5 min-w-0">
              {icon && <div className="shrink-0">{icon}</div>}
              <div className="min-w-0">
                {title && (
                  <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <p className="text-[11px] font-semibold text-slate-500 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 flex items-center justify-center transition cursor-pointer shrink-0"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Scrollable Body */}
        <div className={`flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>

        {/* Sticky Footer */}
        {footer && (
          <div className="px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3.5 border-t border-slate-100 bg-slate-50/80 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
