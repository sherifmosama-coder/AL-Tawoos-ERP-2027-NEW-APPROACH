import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, ChevronDown, Check, X } from 'lucide-react';

/**
 * Portal-based Multi-Select Searchable Dropdown
 * Used for Central Warehouses (branches), Product Categories, and Specific Products.
 */
export default function MultiSearchableSelect({
  options = [],
  values = [],
  onChange,
  placeholder = '-- Select --',
  isAr = true,
  disabled = false,
  emptyText = '',
  maxChips = 6,
  accentColor = 'indigo'
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [coords, setCoords] = useState(null);
  const containerRef = useRef(null);
  const popoverRef = useRef(null);
  const searchInputRef = useRef(null);

  const selectedSet = useMemo(
    () => new Set((Array.isArray(values) ? values : []).map((v) => String(v))),
    [values]
  );

  const normalizedOptions = useMemo(() => {
    return (options || []).map((opt) => {
      if (typeof opt === 'string') {
        return { value: opt, label: opt, sublabel: '', searchStr: opt.toLowerCase() };
      }
      const value = String(opt.value ?? opt.id ?? '');
      const label = opt.label ?? opt.nameAr ?? opt.name ?? opt.nameEn ?? value;
      const sublabel = opt.sublabel || '';
      const searchStr = `${value} ${label} ${sublabel} ${opt.searchStr || ''}`.toLowerCase();
      return { value, label, sublabel, searchStr };
    });
  }, [options]);

  const selectedOptions = useMemo(
    () => normalizedOptions.filter((o) => selectedSet.has(o.value)),
    [normalizedOptions, selectedSet]
  );

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter((o) => o.searchStr.includes(q));
  }, [normalizedOptions, searchQuery]);

  const updateCoords = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setIsOpen(false);
      return;
    }
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 260 && rect.top > spaceBelow;
    setCoords({
      left: rect.left,
      width: Math.max(rect.width, 260),
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateCoords();
    if (searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onScrollOrResize = (e) => {
      if (popoverRef.current && e?.target instanceof Node && popoverRef.current.contains(e.target)) return;
      updateCoords();
    };
    const onOutsideClick = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (
        containerRef.current?.contains(e.target) ||
        popoverRef.current?.contains(e.target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('mousedown', onOutsideClick);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('mousedown', onOutsideClick);
    };
  }, [isOpen]);

  const toggleValue = (val) => {
    const next = new Set(selectedSet);
    if (next.has(val)) next.delete(val);
    else next.add(val);
    onChange(Array.from(next));
  };

  const handleSelectAllFiltered = () => {
    const next = new Set(selectedSet);
    filteredOptions.forEach((o) => next.add(o.value));
    onChange(Array.from(next));
  };

  const handleClearAll = () => {
    onChange([]);
  };

  const chipColor =
    accentColor === 'emerald'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : accentColor === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-indigo-50 text-indigo-800 border-indigo-200';

  return (
    <div ref={containerRef} className="relative w-full" dir={isAr ? 'rtl' : 'ltr'}>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={() => !disabled && setIsOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setIsOpen((v) => !v);
          }
        }}
        className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border bg-white flex items-center justify-between gap-2 text-xs transition ${
          disabled
            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
            : isOpen
              ? 'border-indigo-500 ring-2 ring-indigo-500/20 cursor-pointer'
              : 'border-slate-300 hover:border-slate-400 cursor-pointer'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
          {selectedOptions.length === 0 ? (
            <span className="text-slate-400 font-medium px-1">{placeholder}</span>
          ) : (
            <>
              {selectedOptions.slice(0, maxChips).map((opt) => (
                <span
                  key={opt.value}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold border ${chipColor}`}
                >
                  <span className="truncate max-w-[160px]">{opt.label}</span>
                  {!disabled && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleValue(opt.value);
                      }}
                      className="hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
              {selectedOptions.length > maxChips && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-black">
                  +{selectedOptions.length - maxChips}
                </span>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {selectedOptions.length > 0 && !disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClearAll();
              }}
              className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
              title={isAr ? 'مسح الكل' : 'Clear all'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </div>
      </div>

      {isOpen && coords && createPortal(
        <div
          ref={popoverRef}
          dir={isAr ? 'rtl' : 'ltr'}
          style={{
            position: 'fixed',
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            ...(coords.openUp
              ? { bottom: `${window.innerHeight - coords.top}px` }
              : { top: `${coords.top}px` }),
          }}
          className="z-[9999] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-72"
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50 space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isAr ? 'ابحث...' : 'Search...'}
                className="w-full ps-8 pe-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
            {filteredOptions.length > 0 && (
              <div className="flex items-center justify-between text-[10px] font-bold px-1">
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="text-indigo-700 hover:underline cursor-pointer"
                >
                  {isAr ? `تحديد الكل (${filteredOptions.length})` : `Select all (${filteredOptions.length})`}
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  {isAr ? 'إلغاء التحديد' : 'Clear'}
                </button>
              </div>
            )}
          </div>

          <div className="overflow-y-auto divide-y divide-slate-50 p-1">
            {filteredOptions.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-400">
                {emptyText || (isAr ? 'لا توجد خيارات مطابقة' : 'No matching options')}
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const checked = selectedSet.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggleValue(opt.value)}
                    className={`w-full px-2.5 py-2 rounded-lg text-start flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                      checked ? 'bg-indigo-50/80 text-indigo-950 font-bold' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{opt.label}</div>
                      {opt.sublabel && (
                        <div className="text-[10px] text-slate-400 truncate">{opt.sublabel}</div>
                      )}
                    </div>
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
