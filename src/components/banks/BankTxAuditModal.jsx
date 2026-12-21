import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  History,
  X,
  User,
  Clock,
  ArrowRight,
  Edit3,
  PlusCircle,
  CheckCircle2,
  ShieldCheck,
  ShieldOff,
  Coins,
  ArrowLeftRight,
  RotateCcw,
  Lock,
  Unlock,
  FileCheck2
} from 'lucide-react';
import { BANK_TX_STATUS_MAP } from '../../utils/bankEngine';

function formatAuditTimestamp(ts, isAr = true) {
  if (!ts) return '—';
  try {
    const d = ts?.toDate ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    return d.toLocaleString(isAr ? 'ar-EG' : 'en-US', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ts);
  }
}

function formatDiffVal(val, isAr = true) {
  if (val === null || val === undefined || val === '') return isAr ? 'فارغ' : 'Empty';
  if (typeof val === 'boolean') return val ? (isAr ? 'نعم' : 'Yes') : (isAr ? 'لا' : 'No');
  if (typeof val === 'number') {
    return val.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  return String(val);
}

function getActionMeta(action, isAr = true) {
  switch (action) {
    case 'created':
      return {
        label: isAr ? 'إنشاء حركة' : 'Created',
        badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500',
        icon: PlusCircle,
      };
    case 'value_date_confirmed':
      return {
        label: isAr ? 'تأكيد تاريخ القيمة الفعلي' : 'Value Date Confirmed',
        badge: 'bg-teal-50 text-teal-800 border-teal-200',
        dot: 'bg-teal-500',
        icon: CheckCircle2,
      };
    case 'status_changed':
      return {
        label: isAr ? 'تغيير الحالة' : 'Status Changed',
        badge: 'bg-amber-50 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
        icon: FileCheck2,
      };
    case 'edited':
      return {
        label: isAr ? 'تعديل بيانات' : 'Edited',
        badge: 'bg-blue-50 text-blue-800 border-blue-200',
        dot: 'bg-blue-500',
        icon: Edit3,
      };
    case 'revised_toggled':
      return {
        label: isAr ? 'تحديث قفل المراجعة' : 'Revised Toggle',
        badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
        dot: 'bg-indigo-500',
        icon: ShieldCheck,
      };
    case 'fee_synced':
      return {
        label: isAr ? 'تزامن عمولة (.2)' : 'Fee Synced (.2)',
        badge: 'bg-purple-50 text-purple-800 border-purple-200',
        dot: 'bg-purple-500',
        icon: Coins,
      };
    case 'mirror_synced':
      return {
        label: isAr ? 'تزامن طرف مقابل (.3)' : 'Mirror Synced (.3)',
        badge: 'bg-cyan-50 text-cyan-800 border-cyan-200',
        dot: 'bg-cyan-500',
        icon: ArrowLeftRight,
      };
    case 'reversed':
      return {
        label: isAr ? 'إلغاء / عكس قيد' : 'Reversed / Cancelled',
        badge: 'bg-rose-50 text-rose-800 border-rose-200',
        dot: 'bg-rose-500',
        icon: RotateCcw,
      };
    default:
      return {
        label: isAr ? 'إجراء نظام' : 'System Event',
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        dot: 'bg-slate-400',
        icon: History,
      };
  }
}

export default function BankTxAuditModal({
  isOpen,
  tx = null,
  onClose = () => {},
  isAr = true,
}) {
  const [filterCat, setFilterCat] = useState('all'); // 'all' | 'lifecycle' | 'amounts' | 'revisions'

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const events = useMemo(() => {
    const raw = Array.isArray(tx?.auditTrail) ? [...tx.auditTrail] : [];
    raw.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    if (filterCat === 'all') return raw;
    if (filterCat === 'lifecycle') {
      return raw.filter((ev) => ['created', 'status_changed', 'value_date_confirmed'].includes(ev.action));
    }
    if (filterCat === 'amounts') {
      return raw.filter((ev) =>
        ['edited', 'fee_synced', 'mirror_synced'].includes(ev.action) ||
        (ev.fieldDiffs || []).some((d) => ['debit', 'credit', 'feeAmount', 'counterAccountCode'].includes(d.field))
      );
    }
    if (filterCat === 'revisions') {
      return raw.filter((ev) => ['revised_toggled', 'reversed'].includes(ev.action));
    }
    return raw;
  }, [tx, filterCat]);

  if (!isOpen || !tx) return null;

  const statusMeta = BANK_TX_STATUS_MAP[tx.status] || BANK_TX_STATUS_MAP.not_yet;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[90] flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-blue-500/20 border border-blue-400/30 text-blue-300 shrink-0">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-sm sm:text-base">
                  {isAr ? 'سجل التدقيق والمراجعة الكامل' : 'Complete Transaction Audit Trail'}
                </h3>
                <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-white/10 text-blue-200 border border-white/15">
                  {tx.id}
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusMeta.badgeClass}`}>
                  {isAr ? statusMeta.labelAr : statusMeta.labelEn}
                </span>
                {tx.isRevised ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                    <Lock className="h-3 w-3" />
                    <span>{isAr ? 'مراجع ومقفل' : 'Revised & Locked'}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-slate-300 border border-white/15">
                    <Unlock className="h-3 w-3" />
                    <span>{isAr ? 'غير مقفل' : 'Unlocked'}</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 mt-1 truncate">
                {tx.bankAccountNameAr || tx.bankAccountId}
                {tx.feeChildId ? ` • ${isAr ? 'عمولة:' : 'Fee:'} ${tx.feeChildId}` : ''}
                {tx.mirrorChildId ? ` • ${isAr ? 'طرف مقابل:' : 'Mirror:'} ${tx.mirrorChildId}` : ''}
                {tx.linkedCashTxId ? ` • ${isAr ? 'خزينة:' : 'Safe:'} ${tx.linkedCashTxId}` : ''}
                {tx.status === 'done' && !tx.linkedSafeId && tx.linkKind !== 'own_mirror' ? ` • JE-BNK-${tx.id}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Filter Bar */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', ar: 'الكل', en: 'All Events' },
              { id: 'lifecycle', ar: 'التواريخ والحالة', en: 'Lifecycle & Dates' },
              { id: 'amounts', ar: 'المبالغ والحسابات', en: 'Amounts & Rules' },
              { id: 'revisions', ar: 'المراجعة والإلغاء', en: 'Revisions & Reversals' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterCat(tab.id)}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                  filterCat === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {isAr ? tab.ar : tab.en}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-mono font-bold text-slate-500">
            {events.length} {isAr ? 'سجل' : 'events'}
          </span>
        </div>

        {/* Timeline Body */}
        <div className="flex-1 overflow-y-auto p-5 bg-slate-50/40">
          {events.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-400 font-bold">
              <ShieldOff className="h-8 w-8 mx-auto mb-2 text-slate-300" />
              {isAr ? 'لا توجد أحداث مسجلة تحت هذا الفلتر.' : 'No audit events match this filter.'}
            </div>
          ) : (
            <div className="relative space-y-4 before:absolute before:top-3 before:bottom-3 before:start-[15px] before:w-0.5 before:bg-slate-200">
              {events.map((ev, idx) => {
                const meta = getActionMeta(ev.action, isAr);
                const ActionIcon = meta.icon;
                const diffs = Array.isArray(ev.fieldDiffs) ? ev.fieldDiffs : [];
                return (
                  <div key={ev.id || idx} className="relative ps-10">
                    <span
                      className={`absolute start-1.5 top-2.5 h-5 w-5 rounded-full flex items-center justify-center ring-4 ring-white shadow-2xs ${meta.dot}`}
                    >
                      <ActionIcon className="h-3 w-3 text-white" />
                    </span>

                    <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-2xs space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${meta.badge}`}>
                            {meta.label}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                            <User className="h-3 w-3 text-slate-400" />
                            <span>{ev.actorName || ev.actorId || 'System'}</span>
                          </span>
                          {ev.actedAsPersona && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              Persona: {ev.actedAsPersona}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500">
                          <Clock className="h-3 w-3 text-slate-400" />
                          <span>{formatAuditTimestamp(ev.timestamp, isAr)}</span>
                        </span>
                      </div>

                      <p className="text-xs font-bold text-slate-800">
                        {isAr ? (ev.summaryAr || ev.summaryEn) : (ev.summaryEn || ev.summaryAr)}
                      </p>

                      {ev.reason && (
                        <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 font-semibold">
                          <span className="font-extrabold">{isAr ? 'السبب: ' : 'Reason: '}</span>
                          {ev.reason}
                        </div>
                      )}

                      {diffs.length > 0 && (
                        <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                          {diffs.map((d, dIdx) => (
                            <div
                              key={`${d.field}-${dIdx}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-200 text-[11px]"
                            >
                              <span className="font-extrabold text-slate-600">
                                {isAr ? (d.labelAr || d.field) : (d.labelEn || d.field)}:
                              </span>
                              <span className="font-mono text-rose-600 line-through">
                                {formatDiffVal(d.before, isAr)}
                              </span>
                              <ArrowRight className={`h-3 w-3 text-slate-400 ${isAr ? 'rotate-180' : ''}`} />
                              <span className="font-mono font-bold text-emerald-700">
                                {formatDiffVal(d.after, isAr)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
