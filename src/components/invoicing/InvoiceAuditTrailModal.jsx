import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  History,
  Printer,
  Download,
  CheckCircle2,
  Ban,
  RefreshCw,
  ArrowRightLeft,
  FileText,
  User,
  Clock,
  Layers,
} from 'lucide-react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';

function formatAuditTimestamp(ts, isAr) {
  if (!ts) return '—';
  let d = null;
  if (typeof ts?.toDate === 'function') {
    d = ts.toDate();
  } else if (ts?._seconds) {
    d = new Date(ts._seconds * 1000);
  } else {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return String(ts);
  try {
    return d.toLocaleString(isAr ? 'ar-EG' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString();
  }
}

function toSortMs(ts) {
  if (!ts) return 0;
  if (typeof ts?.toDate === 'function') return ts.toDate().getTime();
  if (ts?._seconds) return ts._seconds * 1000;
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Rich, well-styled Chronological Audit Trail Modal for Issued Invoices & Delivery Notes.
 * Consolidates:
 *  - Document version chain (v1, v2...) & revision reasons
 *  - Print & PDF export tracking events (who printed/downloaded & when)
 *  - Void & Internal Tax Transformation events
 *  - Matching server `audit_logs` + source Sales Order `auditTrail` entries
 */
export default function InvoiceAuditTrailModal({
  isOpen,
  onClose,
  docItem = null,
  order = null,
  allInvoices = [],
  isAr = true,
  zIndexClass = 'z-[85]',
}) {
  const [serverLogs, setServerLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Collect all versions sharing the same (orderId, docType, sliceIndex) OR exact serial + docType
  const versionFamily = useMemo(() => {
    if (!docItem) return [];
    const targetSlice =
      docItem.sliceIndex !== null && docItem.sliceIndex !== undefined
        ? Number(docItem.sliceIndex)
        : null;
    return (allInvoices || [])
      .filter((d) => {
        if (!d) return false;
        const dSlice =
          d.sliceIndex !== null && d.sliceIndex !== undefined ? Number(d.sliceIndex) : null;
        return (
          d.id === docItem.id ||
          (d.orderId === docItem.orderId &&
            d.docType === docItem.docType &&
            dSlice === targetSlice) ||
          (d.serialNo === docItem.serialNo && d.docType === docItem.docType)
        );
      })
      .sort((a, b) => Number(b.version || 1) - Number(a.version || 1));
  }, [docItem, allInvoices]);

  useEffect(() => {
    if (!isOpen || !docItem) return undefined;
    let cancelled = false;
    setLoadingLogs(true);

    const docIds = Array.from(
      new Set([docItem.docId || docItem.id, ...versionFamily.map((v) => v.docId || v.id)].filter(Boolean))
    ).slice(0, 10);

    const fetchAll = async () => {
      try {
        const promises = [];
        if (docIds.length > 0) {
          promises.push(
            getDocs(query(collection(db, 'audit_logs'), where('docId', 'in', docIds)))
          );
        }
        if (docItem.orderId) {
          promises.push(
            getDocs(query(collection(db, 'audit_logs'), where('docId', '==', docItem.orderId)))
          );
        }
        const snaps = await Promise.all(promises);
        if (cancelled) return;
        const collected = new Map();
        snaps.forEach((snap) => {
          snap.docs.forEach((d) => {
            collected.set(d.id, { id: d.id, ...d.data() });
          });
        });
        setServerLogs(Array.from(collected.values()));
      } catch (err) {
        console.warn('Could not load audit_logs for invoice:', err?.message);
        if (!cancelled) setServerLogs([]);
      } finally {
        if (!cancelled) setLoadingLogs(false);
      }
    };

    fetchAll();
    return () => {
      cancelled = true;
    };
  }, [isOpen, docItem?.id, docItem?.orderId, versionFamily.length]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const timelineEvents = useMemo(() => {
    if (!docItem) return [];
    const items = [];
    const seenKeys = new Set();

    const pushUnique = (key, ev) => {
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      items.push({ id: key, ...ev });
    };

    // 1. Document version snapshots (commits, revisions, voiding, print/pdf output history)
    versionFamily.forEach((vDoc) => {
      const vNum = Number(vDoc.version || 1);
      const vLabel = vNum > 1 ? ` (v${vNum})` : '';
      const serialDisplay = `#${vDoc.serialNo}${vLabel}`;
      const isTransform = Boolean(vDoc.isInternalTaxTransformation);

      pushUnique(`commit-${vDoc.id}`, {
        ts: vDoc.createdAt || vDoc.createdAtServer,
        sortMs: toSortMs(vDoc.createdAt || vDoc.createdAtServer),
        category: vNum > 1 ? 'revision' : isTransform ? 'transform' : 'commit',
        titleAr:
          vNum > 1
            ? `اعتماد مراجعة جديدة ${serialDisplay}`
            : isTransform
              ? `إصدار فاتورة تحويل ضريبي داخلي ${serialDisplay}`
              : `اعتماد وإصدار المستند ${serialDisplay}`,
        titleEn:
          vNum > 1
            ? `Committed Revised Version ${serialDisplay}`
            : isTransform
              ? `Committed Internal Tax Transformation ${serialDisplay}`
              : `Committed Document ${serialDisplay}`,
        actor: vDoc.createdByName || vDoc.createdBy || 'System',
        detail: vDoc.revisionReason || vDoc.transformationReason || '',
        metaChips: [
          vDoc.cashSales ? (isAr ? 'بيع نقدي' : 'Cash Sales') : null,
          vDoc.hideBonus ? (isAr ? 'إخفاء البونص' : 'Bonus Hidden') : null,
          vDoc.totals?.grandTotal !== undefined
            ? `${Number(vDoc.totals.grandTotal || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} EGP`
            : null,
        ].filter(Boolean),
      });

      if (vDoc.supersededAt) {
        pushUnique(`superseded-${vDoc.id}`, {
          ts: vDoc.supersededAt,
          sortMs: toSortMs(vDoc.supersededAt),
          category: 'superseded',
          titleAr: `استبدال النسخة ${serialDisplay} بمراجعة أحدث`,
          titleEn: `Superseded ${serialDisplay} by newer revision`,
          actor: vDoc.supersededByName || vDoc.supersededBy || 'System',
          detail: vDoc.supersededByDocId ? `Next Doc: ${vDoc.supersededByDocId}` : '',
          metaChips: [],
        });
      }

      if (String(vDoc.status || '').toLowerCase() === 'voided' || vDoc.voidedAt) {
        pushUnique(`void-${vDoc.id}`, {
          ts: vDoc.voidedAt || vDoc.voidedAtServer,
          sortMs: toSortMs(vDoc.voidedAt || vDoc.voidedAtServer),
          category: 'void',
          titleAr: `إلغاء المستند (Void) ${serialDisplay}`,
          titleEn: `Voided Document ${serialDisplay}`,
          actor: vDoc.voidedByName || vDoc.voidedBy || 'System',
          detail: vDoc.voidReason || '',
          metaChips: [],
        });
      }

      const outs = Array.isArray(vDoc.outputHistory) ? vDoc.outputHistory : [];
      outs.forEach((outEv, idx) => {
        const isPdf = outEv?.type === 'pdf';
        pushUnique(`out-${vDoc.id}-${outEv?.at || idx}-${outEv?.type || 'print'}`, {
          ts: outEv?.at,
          sortMs: toSortMs(outEv?.at),
          category: isPdf ? 'pdf' : 'print',
          titleAr: isPdf
            ? `تصدير وحفظ كملف PDF ${serialDisplay}`
            : `طباعة المستند ${serialDisplay}`,
          titleEn: isPdf
            ? `Saved / Exported as PDF ${serialDisplay}`
            : `Printed Document ${serialDisplay}`,
          actor: outEv?.byName || outEv?.byId || 'User',
          detail: outEv?.lang ? `${isAr ? 'اللغة' : 'Language'}: ${String(outEv.lang).toUpperCase()}` : '',
          metaChips: [],
        });
      });
    });

    // 2. Server audit_logs records not already covered by outputHistory / commit
    serverLogs.forEach((log) => {
      if (
        log.action === 'SALES_INVOICE_COMMITTED' ||
        log.action === 'SALES_INVOICE_VOIDED' ||
        log.action === 'SALES_INVOICE_PRINTED' ||
        log.action === 'SALES_INVOICE_PDF_DOWNLOADED'
      ) {
        // Keep exact actor/details if missing from doc snapshot (e.g. legacy print/commit logs)
        const keyCheck = `${log.action}-${log.docId}-${log.timestamp || log.id}`;
        if (log.action === 'SALES_INVOICE_PRINTED' || log.action === 'SALES_INVOICE_PDF_DOWNLOADED') {
          return; // Covered concisely by outputHistory unless empty
        }
        if (log.action === 'SALES_INVOICE_COMMITTED' && versionFamily.some((v) => v.id === log.docId)) {
          return;
        }
        if (log.action === 'SALES_INVOICE_VOIDED' && versionFamily.some((v) => v.id === log.docId && v.voidedAt)) {
          return;
        }
        pushUnique(keyCheck, {
          ts: log.timestamp || log.createdAt,
          sortMs: toSortMs(log.timestamp || log.createdAt),
          category: 'order_log',
          titleAr: log.action || 'إجراء خادم',
          titleEn: log.action || 'Server Action',
          actor: log.effectiveUserName || log.actorEmail || 'System',
          detail: log.summary || '',
          metaChips: [],
        });
      } else {
        pushUnique(`srv-${log.id}`, {
          ts: log.timestamp || log.createdAt,
          sortMs: toSortMs(log.timestamp || log.createdAt),
          category: 'order_log',
          titleAr: log.summary || log.action || 'تحديث أمر البيع',
          titleEn: log.summary || log.action || 'Sales Order Update',
          actor: log.effectiveUserName || log.actorEmail || 'System',
          detail: log.action || '',
          metaChips: [],
        });
      }
    });

    // 3. Parent sales order embedded auditTrail entries
    const orderTrail = Array.isArray(order?.auditTrail) ? order.auditTrail : [];
    orderTrail.forEach((entry, idx) => {
      const ts = entry?.timestamp || entry?.at || entry?.createdAt;
      pushUnique(`ordtrail-${entry?.id || idx}`, {
        ts,
        sortMs: toSortMs(ts),
        category: 'order_edit',
        titleAr:
          entry?.actionAr ||
          entry?.summaryAr ||
          entry?.action ||
          entry?.note ||
          'تحديث على أمر البيع المرتبط',
        titleEn:
          entry?.actionEn ||
          entry?.summaryEn ||
          entry?.action ||
          entry?.note ||
          'Linked Sales Order Update',
        actor: entry?.userName || entry?.byName || entry?.user || 'User',
        detail: entry?.reason || entry?.details || '',
        metaChips: Array.isArray(entry?.changedFields) ? entry.changedFields.slice(0, 4) : [],
      });
    });

    return items.sort((a, b) => b.sortMs - a.sortMs);
  }, [docItem, versionFamily, serverLogs, order?.auditTrail, isAr]);

  if (!isOpen || !docItem) return null;

  const totalPrints = versionFamily.reduce((s, d) => s + Number(d.printCount || 0), 0);
  const totalPdfs = versionFamily.reduce((s, d) => s + Number(d.pdfCount || 0), 0);

  const badgeStyle = (cat) => {
    switch (cat) {
      case 'commit':
        return {
          bg: 'bg-emerald-50 border-emerald-200 text-emerald-700',
          icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
        };
      case 'revision':
        return {
          bg: 'bg-amber-50 border-amber-200 text-amber-800',
          icon: <RefreshCw className="w-4 h-4 text-amber-600" />,
        };
      case 'transform':
        return {
          bg: 'bg-indigo-50 border-indigo-200 text-indigo-700',
          icon: <ArrowRightLeft className="w-4 h-4 text-indigo-600" />,
        };
      case 'void':
        return {
          bg: 'bg-rose-50 border-rose-200 text-rose-700',
          icon: <Ban className="w-4 h-4 text-rose-600" />,
        };
      case 'superseded':
        return {
          bg: 'bg-slate-100 border-slate-300 text-slate-600',
          icon: <Layers className="w-4 h-4 text-slate-500" />,
        };
      case 'print':
        return {
          bg: 'bg-sky-50 border-sky-200 text-sky-700',
          icon: <Printer className="w-4 h-4 text-sky-600" />,
        };
      case 'pdf':
        return {
          bg: 'bg-violet-50 border-violet-200 text-violet-700',
          icon: <Download className="w-4 h-4 text-violet-600" />,
        };
      default:
        return {
          bg: 'bg-slate-50 border-slate-200 text-slate-700',
          icon: <FileText className="w-4 h-4 text-slate-500" />,
        };
    }
  };

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5`}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-indigo-300 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">
                {isAr ? 'سجل التدقيق الكامل للمستند' : 'Document Audit Trail & Output Log'}
              </h3>
              <p className="text-[11px] font-mono text-slate-300 truncate">
                #{docItem.serialNo}
                {Number(docItem.version || 1) > 1 ? ` • v${docItem.version}` : ''} • SO-
                {docItem.orderNo || docItem.orderId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Usage Summary Bar */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-700">
              <Layers className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {isAr ? `الإصدارات: ${versionFamily.length}` : `Versions: ${versionFamily.length}`}
              </span>
            </span>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${
                totalPrints > 0
                  ? 'bg-sky-50 border-sky-200 text-sky-900'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {totalPrints > 0
                  ? isAr
                    ? `تمت الطباعة (${totalPrints}×)`
                    : `Printed (${totalPrints}×)`
                  : isAr
                    ? 'لم يُطبع بعد'
                    : 'Not Printed'}
              </span>
            </span>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${
                totalPdfs > 0
                  ? 'bg-violet-50 border-violet-200 text-violet-900'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {totalPdfs > 0
                  ? isAr
                    ? `PDF (${totalPdfs}×)`
                    : `PDF Saved (${totalPdfs}×)`
                  : isAr
                    ? 'لا يوجد تصدير PDF'
                    : 'No PDF Export'}
              </span>
            </span>
          </div>

          {loadingLogs && (
            <span className="text-[11px] font-bold text-indigo-600 inline-flex items-center gap-1">
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>{isAr ? 'جاري تحميل السجل...' : 'Syncing server logs...'}</span>
            </span>
          )}
        </div>

        {/* Chronological Timeline */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40">
          {timelineEvents.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 font-bold">
              {isAr ? 'لا توجد أحداث مسجلة بعد.' : 'No audit events recorded yet.'}
            </div>
          ) : (
            <div className="relative space-y-3 before:absolute before:top-3 before:bottom-3 before:start-4 before:w-0.5 before:bg-slate-200">
              {timelineEvents.map((ev) => {
                const st = badgeStyle(ev.category);
                return (
                  <div key={ev.id} className="relative ps-10">
                    <div
                      className={`absolute start-0 top-1.5 w-8 h-8 rounded-full border flex items-center justify-center shadow-2xs ${st.bg}`}
                    >
                      {st.icon}
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-2xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-black text-xs text-slate-900">
                          {isAr ? ev.titleAr : ev.titleEn}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-slate-500">
                          <Clock className="w-3 h-3" />
                          <span>{formatAuditTimestamp(ev.ts, isAr)}</span>
                        </span>
                      </div>

                      {ev.detail && (
                        <div className="text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5">
                          {ev.detail}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-600">
                          <User className="w-3 h-3 text-slate-400" />
                          <span>{ev.actor}</span>
                        </span>

                        {ev.metaChips?.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {ev.metaChips.map((ch, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.2 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono text-[10px] font-bold"
                              >
                                {ch}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
