import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  History,
  X,
  User,
  Clock,
  ArrowRight,
  Edit3,
  PlusCircle,
  Copy,
  Coins,
  FileCheck2,
  Trash2,
  Building2,
  Search,
  AlertCircle,
  Handshake,
  Tag,
  Receipt
} from 'lucide-react';
import { computeContractLifecycleStatus } from '../../utils/clientContractsEngine';

function formatAuditDateTime(ts, isAr = true) {
  if (!ts) return '—';
  try {
    const d = ts?.toDate ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    return d.toLocaleString(isAr ? 'ar-EG' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return String(ts);
  }
}

export function getAuditActionMeta(action, isAr = true) {
  switch (action) {
    case 'create':
      return {
        bg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        icon: PlusCircle,
        label: isAr ? 'إنشاء جديد' : 'Created'
      };
    case 'edit':
      return {
        bg: 'bg-blue-50 text-blue-800 border-blue-200',
        icon: Edit3,
        label: isAr ? 'تعديل بيانات' : 'Edited'
      };
    case 'renew':
      return {
        bg: 'bg-violet-50 text-violet-800 border-violet-200',
        icon: Copy,
        label: isAr ? 'تجديد فترة' : 'Renewed'
      };
    case 'auto_closed':
      return {
        bg: 'bg-amber-50 text-amber-800 border-amber-200',
        icon: Clock,
        label: isAr ? 'إغلاق تلقائي' : 'Auto Closed'
      };
    case 'settle':
      return {
        bg: 'bg-teal-50 text-teal-800 border-teal-200',
        icon: Coins,
        label: isAr ? 'تسوية تحصيل' : 'Settlement'
      };
    case 'eta_update':
      return {
        bg: 'bg-sky-50 text-sky-800 border-sky-200',
        icon: FileCheck2,
        label: isAr ? 'تحديث ETA' : 'ETA Update'
      };
    case 'delete':
      return {
        bg: 'bg-rose-50 text-rose-800 border-rose-200',
        icon: Trash2,
        label: isAr ? 'حذف سجل' : 'Deleted'
      };
    default:
      return {
        bg: 'bg-slate-100 text-slate-700 border-slate-200',
        icon: History,
        label: isAr ? 'إجراء نظام' : 'System Event'
      };
  }
}

function getRecordTypeMeta(recordType, isAr = true) {
  switch (recordType) {
    case 'invoice_discount':
      return {
        bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        icon: Tag,
        label: isAr ? 'خصم فاتورة' : 'Invoice Discount'
      };
    case 'deduction':
      return {
        bg: 'bg-violet-50 text-violet-700 border-violet-200',
        icon: Receipt,
        label: isAr ? 'إشعار خصم' : 'Deduction'
      };
    default:
      return {
        bg: 'bg-amber-50 text-amber-800 border-amber-200',
        icon: Handshake,
        label: isAr ? 'عقد عميل' : 'Contract'
      };
  }
}

export function AuditEntryCard({
  entry,
  isAr = true,
  showTargetMeta = false,
  onOpenRecord = null
}) {
  const badge = getAuditActionMeta(entry.action, isAr);
  const ActionIcon = badge.icon;
  const rMeta = getRecordTypeMeta(entry.recordType, isAr);
  const RTypeIcon = rMeta.icon;

  const metadataDiffs = entry.changes?.metadata || [];
  const ruleDiffs = entry.changes?.ruleChanges || [];
  const productDiffs = entry.changes?.productChanges || [];

  const canOpenTarget = Boolean(
    showTargetMeta &&
      typeof onOpenRecord === 'function' &&
      !entry.isDeletedTarget &&
      entry.targetId
  );

  return (
    <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-3 transition hover:border-slate-300">
      {/* Entry Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-black text-[11px] ${badge.bg}`}>
            <ActionIcon className="w-3.5 h-3.5" />
            <span>{badge.label}</span>
          </span>

          {showTargetMeta && (
            <>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${rMeta.bg}`}>
                <RTypeIcon className="w-3 h-3" />
                <span>{rMeta.label}</span>
              </span>

              {canOpenTarget ? (
                <button
                  type="button"
                  onClick={() => onOpenRecord(entry.targetId)}
                  className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono text-[11px] font-black cursor-pointer transition"
                  title={isAr ? 'فتح السجل الكامل' : 'Open record audit modal'}
                >
                  {entry.targetCode || entry.targetId}
                </button>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[11px] font-bold">
                  {entry.targetCode || entry.targetId}
                </span>
              )}

              {(entry.clientName || entry.clientNameEn) && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-bold">
                  <Building2 className="w-3 h-3 text-slate-400" />
                  <span>{isAr ? entry.clientName : (entry.clientNameEn || entry.clientName)}</span>
                </span>
              )}
            </>
          )}

          <div className="flex items-center gap-1 font-bold text-slate-800">
            <User className="w-3.5 h-3.5 text-slate-400" />
            <span>{entry.performedBy || (isAr ? 'مستخدم معتمد' : 'User')}</span>
          </div>

          {entry.isLegacyBaseline && (
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold">
              {isAr ? 'بيانات إنشاء سابقة' : 'Pre-Audit Baseline'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-slate-400 font-mono text-[11px]">
          <Clock className="w-3 h-3 text-slate-400" />
          <span>{formatAuditDateTime(entry.timestamp, isAr)}</span>
        </div>
      </div>

      {/* Summary Callout */}
      <div className="text-xs font-semibold text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
        {isAr ? (entry.summaryAr || entry.summaryEn || '—') : (entry.summaryEn || entry.summaryAr || '—')}
      </div>

      {/* Metadata Changes */}
      {metadataDiffs.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            {isAr ? 'تعديلات الحقول والبيانات الأساسية:' : 'Field Changes:'}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {metadataDiffs.map((m, mIdx) => (
              <div key={m.field || mIdx} className="bg-slate-50/70 p-2 rounded-xl border border-slate-200">
                <span className="text-slate-400 font-semibold block text-[11px]">
                  {isAr ? m.labelAr : m.labelEn}
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] mt-0.5">
                  <span className="line-through text-rose-600/80 break-all">{String(m.oldValue)}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="font-bold text-emerald-700 break-all">{String(m.newValue)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Contract Rules Changes */}
      {ruleDiffs.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            {isAr ? 'بنود وشروط الخصومات التعاقدية:' : 'Contract Rules Changes:'}
          </span>
          <div className="space-y-1.5">
            {ruleDiffs.map((rc, rIdx) => {
              const chipCls =
                rc.type === 'added'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : rc.type === 'removed'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-blue-50 text-blue-800 border-blue-200';
              const tagTxt =
                rc.type === 'added' ? '+' : rc.type === 'removed' ? '-' : '~';
              return (
                <div
                  key={`${rc.shortRef}_${rIdx}`}
                  className={`px-3 py-2 rounded-xl border text-xs flex flex-wrap items-center gap-2 ${chipCls}`}
                >
                  <span className="font-mono font-black px-1.5 py-0.5 rounded bg-white/80 text-[10px]">
                    {tagTxt} {rc.shortRef}
                  </span>
                  <span className="font-semibold">
                    {isAr ? rc.summaryAr : rc.summaryEn}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Product Discount Changes */}
      {productDiffs.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            {isAr ? `تغييرات نسب خصم الأصناف (${productDiffs.length}):` : `Product Discount Changes (${productDiffs.length}):`}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {productDiffs.map((pc, pIdx) => {
              const cls =
                pc.type === 'added'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : pc.type === 'removed'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-blue-50 text-blue-800 border-blue-200';
              return (
                <span
                  key={`${pc.productId}_${pIdx}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold ${cls}`}
                >
                  <span className="font-mono opacity-60">{pc.productCode}</span>
                  <span>{isAr ? pc.productNameAr : pc.productNameEn}</span>
                  <span className="font-mono font-black">
                    {pc.type === 'added'
                      ? `+${pc.newPct}%`
                      : pc.type === 'removed'
                        ? `-${pc.oldPct}%`
                        : `${pc.oldPct}% ➔ ${pc.newPct}%`}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ContractAuditModal({
  isOpen,
  onClose,
  record,
  isAr = true
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [actionFilter, setActionFilter] = useState('all');

  const auditTrail = useMemo(
    () => (Array.isArray(record?.auditTrail) ? record.auditTrail : []),
    [record]
  );

  const filteredEntries = useMemo(() => {
    const list = [...auditTrail].reverse();
    return list.filter((entry) => {
      if (actionFilter !== 'all') {
        if (actionFilter === 'create_renew' && entry.action !== 'create' && entry.action !== 'renew') {
          return false;
        }
        if (actionFilter === 'edit' && entry.action !== 'edit') return false;
        if (actionFilter === 'auto_closed' && entry.action !== 'auto_closed') return false;
        if (actionFilter === 'settle_eta' && entry.action !== 'settle' && entry.action !== 'eta_update') {
          return false;
        }
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const hay = [
          entry.performedBy,
          entry.summaryAr,
          entry.summaryEn,
          entry.action,
          ...(entry.changes?.metadata || []).map((m) => `${m.labelAr} ${m.labelEn} ${m.oldValue} ${m.newValue}`),
          ...(entry.changes?.ruleChanges || []).map((r) => `${r.shortRef} ${r.summaryAr} ${r.summaryEn}`),
          ...(entry.changes?.productChanges || []).map((p) => `${p.productCode} ${p.productNameAr} ${p.productNameEn}`)
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditTrail, actionFilter, searchTerm]);

  if (!isOpen || !record) return null;

  const rType = record.recordType || 'contract';
  const rMeta = getRecordTypeMeta(rType, isAr);
  const recordCode = record.contractNumber || record.code || record.voucherCode || record.id;
  const derivedStatus =
    rType === 'deduction'
      ? (record.status || 'open')
      : computeContractLifecycleStatus(record);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shadow-inner">
              <History className="w-5 h-5 text-indigo-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-200 font-bold">
                  {recordCode}
                </span>
                <span className="text-xs px-2 py-0.5 rounded bg-white/10 text-slate-200 font-bold">
                  {rMeta.label}
                </span>
                {(record.clientName || record.clientNameEn) && (
                  <span className="text-xs px-2 py-0.5 rounded bg-purple-500/20 text-purple-200 font-bold flex items-center gap-1">
                    <Building2 className="w-3 h-3" />
                    <span>{isAr ? record.clientName : (record.clientNameEn || record.clientName)}</span>
                  </span>
                )}
              </div>
              <h3 className="text-base font-black mt-0.5">
                {isAr ? 'سجل التدقيق وتاريخ التعديلات التفصيلي' : 'Comprehensive Audit Trail & Revision History'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-white/10 rounded-xl transition text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Metadata Strip */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
          <div className="bg-white p-2.5 rounded-xl border border-slate-200">
            <span className="text-slate-400 font-semibold block">{isAr ? 'أنشئ بواسطة:' : 'Created By:'}</span>
            <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5">
              <User className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">{record.createdByName || record.createdBy || (isAr ? 'مستخدم النظام' : 'System')}</span>
            </span>
            <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
              {formatAuditDateTime(record.createdAt, isAr)}
            </span>
          </div>

          <div className="bg-white p-2.5 rounded-xl border border-slate-200">
            <span className="text-slate-400 font-semibold block">{isAr ? 'آخر تعديل بواسطة:' : 'Last Modified By:'}</span>
            <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5">
              <Edit3 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="truncate">{record.updatedByName || record.updatedBy || record.createdByName || '—'}</span>
            </span>
            <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
              {formatAuditDateTime(record.updatedAt || record.createdAt, isAr)}
            </span>
          </div>

          <div className="bg-white p-2.5 rounded-xl border border-slate-200">
            <span className="text-slate-400 font-semibold block">{isAr ? 'إجمالي التعديلات:' : 'Total Revisions:'}</span>
            <span className="font-black text-indigo-700 text-sm mt-0.5 block font-mono">
              {auditTrail.length} {isAr ? 'إجراء مدوّن' : 'events'}
            </span>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {isAr ? 'سجل غير قابل للتعديل' : 'Immutable audit log'}
            </span>
          </div>

          <div className="bg-white p-2.5 rounded-xl border border-slate-200">
            <span className="text-slate-400 font-semibold block">{isAr ? 'الحالة والفترة:' : 'Status & Period:'}</span>
            <span className="font-bold text-slate-800 mt-0.5 block uppercase text-[11px]">
              {derivedStatus}
            </span>
            <span className="text-[10px] text-slate-500 block mt-0.5 font-mono">
              {record.startDate || record.usableAfterDate || '—'}
              {rType !== 'deduction' ? ` ➔ ${record.endDate || (isAr ? 'مفتوح' : 'Open')}` : ''}
            </span>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="px-6 py-2.5 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'ابحث في السجل بالمسؤول، البند، أو الصنف...' : 'Search audit by user, rule, or product...'}
              className="w-full ps-9 pe-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'all', ar: `الكل (${auditTrail.length})`, en: `All (${auditTrail.length})`, active: 'bg-slate-900 text-white', idle: 'bg-slate-100 hover:bg-slate-200 text-slate-600' },
              { id: 'create_renew', ar: 'الإنشاء والتجديد', en: 'Create / Renew', active: 'bg-emerald-700 text-white', idle: 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700' },
              { id: 'edit', ar: 'التعديلات', en: 'Edits', active: 'bg-blue-700 text-white', idle: 'bg-blue-50 hover:bg-blue-100 text-blue-700' },
              { id: 'auto_closed', ar: 'الإغلاق التلقائي', en: 'Auto-Closed', active: 'bg-amber-700 text-white', idle: 'bg-amber-50 hover:bg-amber-100 text-amber-800' },
              { id: 'settle_eta', ar: 'التسويات و ETA', en: 'Settlements / ETA', active: 'bg-teal-700 text-white', idle: 'bg-teal-50 hover:bg-teal-100 text-teal-700' }
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setActionFilter(pill.id)}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                  actionFilter === pill.id ? pill.active : pill.idle
                }`}
              >
                {isAr ? pill.ar : pill.en}
              </button>
            ))}
          </div>
        </div>

        {/* Timeline */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1 bg-slate-50/40">
          {auditTrail.length === 0 ? (
            <div className="p-10 text-center space-y-3 bg-white rounded-2xl border border-slate-200">
              <History className="w-12 h-12 text-slate-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-slate-700 font-bold text-sm">
                  {isAr ? 'لا توجد أحداث تدقيق مسجلة لهذا السجل بعد' : 'No audit events recorded for this record yet'}
                </p>
                <p className="text-xs text-slate-500">
                  {isAr
                    ? 'تم إنشاء هذا السجل قبل تفعيل التتبع التفصيلي، وسيتم تدوين أي تعديل أو تجديد جديد تلقائياً.'
                    : 'This record was created prior to detailed audit tracking; future edits will appear here automatically.'}
                </p>
              </div>
              {(record.createdByName || record.createdBy) && (
                <div className="pt-2 text-xs text-slate-500 font-mono">
                  {isAr ? 'المنشئ الأولي:' : 'Initial Creator:'}{' '}
                  <strong>{record.createdByName || record.createdBy}</strong> ({formatAuditDateTime(record.createdAt, isAr)})
                </div>
              )}
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="p-8 text-center space-y-2 bg-white rounded-2xl border border-slate-200">
              <AlertCircle className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-slate-500 font-bold text-xs">
                {isAr ? 'لا توجد سجلات تطابق معايير البحث الحالية' : 'No audit entries match current search filter'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredEntries.map((entry, idx) => (
                <AuditEntryCard key={entry.id || idx} entry={entry} isAr={isAr} showTargetMeta={false} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
