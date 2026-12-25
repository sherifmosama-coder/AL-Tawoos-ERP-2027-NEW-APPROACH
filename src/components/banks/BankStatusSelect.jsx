import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Filter, Clock } from 'lucide-react';
import { BANK_TX_STATUSES, BANK_TX_STATUS_MAP } from '../../utils/bankEngine';
import BankStatusIcon from './BankStatusIcon';

export default function BankStatusSelect({
  value = 'draft',
  onChange = () => {},
  disabledStatusIds = [],
  includeFilterOptions = false,
  isAr = true,
  compact = false,
  className = '',
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 190 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const disabledSet = new Set(disabledStatusIds || []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onMouseDown = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target)
      ) {
        setIsOpen(false);
      }
    };
    const onScrollOrResize = () => {
      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const w = Math.max(rect.width, 195);
        const estH = includeFilterOptions ? 340 : 250;
        const top = rect.bottom + estH > vh && rect.top > estH ? rect.top - estH - 4 : rect.bottom + 4;
        const left = Math.max(8, Math.min(vw - w - 8, rect.left));
        setMenuPos({ top, left, width: w });
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen, includeFilterOptions]);

  const handleToggle = () => {
    if (!isOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const w = Math.max(rect.width, 195);
      const estH = includeFilterOptions ? 340 : 250;
      const top = rect.bottom + estH > vh && rect.top > estH ? rect.top - estH - 4 : rect.bottom + 4;
      const left = Math.max(8, Math.min(vw - w - 8, rect.left));
      setMenuPos({ top, left, width: w });
    }
    setIsOpen((v) => !v);
  };

  const statusItems = BANK_TX_STATUSES.map((st) => ({
    id: st.id,
    label: isAr ? st.shortAr : st.shortEn || st.labelEn,
    tooltip: isAr ? st.labelAr : st.labelEn,
    badgeClass: st.badgeClass,
    isStatus: true,
    disabled: disabledSet.has(st.id),
  }));

  const filterPrefixItems = includeFilterOptions
    ? [
        {
          id: 'all',
          label: isAr ? 'كل الحالات' : 'All Statuses',
          tooltip: isAr ? 'عرض جميع الحالات' : 'Show all statuses',
          badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
          iconKind: 'filter',
          disabled: false,
        },
        {
          id: 'pending',
          label: isAr ? 'معلق + متوقع' : 'Not Yet + Expected',
          tooltip: isAr ? 'الحركات المعلقة والمتوقعة فقط' : 'Not Yet and Expected combined',
          badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
          iconKind: 'pending',
          disabled: false,
        },
      ]
    : [];

  const allOptions = [...filterPrefixItems, ...statusItems];
  const activeOpt =
    allOptions.find((o) => o.id === value) ||
    allOptions[0] || {
      id: value,
      label: value,
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
    };

  const activeMeta = BANK_TX_STATUS_MAP[value] || null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        title={activeOpt.tooltip || activeOpt.label}
        className={`inline-flex items-center justify-between gap-1.5 rounded-xl border font-extrabold transition cursor-pointer ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-3 py-2 text-xs'
        } ${activeMeta?.badgeClass || activeOpt.badgeClass || 'bg-slate-50 text-slate-800 border-slate-200'} ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {activeOpt.isStatus || activeMeta ? (
            <BankStatusIcon status={value} className={compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
          ) : activeOpt.iconKind === 'pending' ? (
            <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          ) : (
            <Filter className="h-3.5 w-3.5 text-slate-500 shrink-0" />
          )}
          <span className="truncate">{activeOpt.label}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 opacity-70 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            dir={isAr ? 'rtl' : 'ltr'}
            style={{
              position: 'fixed',
              top: `${menuPos.top}px`,
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              zIndex: 120,
            }}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 p-1.5 space-y-0.5 text-xs animate-in fade-in zoom-in-95 duration-100"
          >
            {allOptions.map((opt) => {
              const isSelected = opt.id === value;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  title={opt.tooltip || opt.label}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.id);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl font-bold transition text-start cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-extrabold ${
                      isSelected ? 'bg-white/15 text-white border-white/25' : opt.badgeClass
                    }`}
                  >
                    {opt.isStatus ? (
                      <BankStatusIcon
                        status={opt.id}
                        className={`h-3.5 w-3.5 shrink-0 ${isSelected ? '!text-white' : ''}`}
                      />
                    ) : opt.iconKind === 'pending' ? (
                      <Clock className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-white' : 'text-amber-600'}`} />
                    ) : (
                      <Filter className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-white' : 'text-slate-500'}`} />
                    )}
                    <span>{opt.label}</span>
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
