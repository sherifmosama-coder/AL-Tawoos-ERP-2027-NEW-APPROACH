import React, { useState } from 'react';
import { FileText } from 'lucide-react';
import { db, functions } from '../../firebase';
import { openOrArchiveEtaPdf } from '../../utils/etaPdfArchiveClient';

/**
 * Reusable clickable pill for opening an archived ETA PDF (green) or archiving a
 * Valid Tax Invoice's ETA PDF on-demand (amber). Hidden automatically for Delivery Notes
 * or documents that are neither Valid nor already archived.
 */
export default function EtaPdfBadgeButton({
  docItem,
  docLabel = '',
  isAr = true,
  currentUser = {},
  size = 'xs', // 'xs' | 'sm' | 'menu'
  onArchived = null,
  onError = null,
  className = '',
  stopPropagation = true,
}) {
  const [busy, setBusy] = useState(false);
  const [localArchivedInfo, setLocalArchivedInfo] = useState(null);

  if (!docItem) return null;
  const docType = String(docItem.docType || '').trim();
  if (docType === 'DeliveryNote') return null;

  const isArchived = Boolean(docItem.etaPdfArchived || localArchivedInfo?.fileName);
  const etaStatus = String(docItem.etaStatus || '').toLowerCase();
  const isValidOnEta = etaStatus === 'valid' || etaStatus === 'external_valid';

  if (!isArchived && !isValidOnEta) return null;

  const fileName = localArchivedInfo?.fileName || docItem.etaPdfFileName || '';

  const handleClick = async (e) => {
    if (stopPropagation) e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const res = await openOrArchiveEtaPdf({
        db,
        functions,
        docItem,
        currentUser,
      });
      if (!isArchived && res) {
        setLocalArchivedInfo(res);
      }
      if (onArchived) onArchived(res);
    } catch (err) {
      if (onError) onError(err);
    } finally {
      setBusy(false);
    }
  };

  if (size === 'menu') {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={handleClick}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition cursor-pointer font-bold text-start disabled:opacity-50 ${
          isArchived
            ? 'text-emerald-800 hover:bg-emerald-50'
            : 'text-amber-900 hover:bg-amber-50'
        } ${className}`}
      >
        <span className="inline-flex items-center gap-2">
          <FileText className={`w-3.5 h-3.5 shrink-0 ${busy ? 'animate-pulse' : ''}`} />
          <span>
            {busy
              ? isAr
                ? 'جاري تحميل PDF...'
                : 'Loading PDF...'
              : isArchived
                ? isAr
                  ? `PDF ضريبي محفوظ ✓${docLabel ? ` (${docLabel})` : ''}`
                  : `Saved ETA PDF ✓${docLabel ? ` (${docLabel})` : ''}`
                : isAr
                  ? `أرشفة PDF الضريبي${docLabel ? ` (${docLabel})` : ''}`
                  : `Archive ETA PDF${docLabel ? ` (${docLabel})` : ''}`}
          </span>
        </span>
      </button>
    );
  }

  const paddingCls = size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-2 py-0.5 text-[10px]';
  const iconCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5';

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleClick}
      title={
        isArchived
          ? isAr
            ? `فتح نسخة PDF الضريبي المؤرشفة من ETA (${fileName})`
            : `Open permanently archived ETA PDF (${fileName})`
          : isAr
            ? 'حفظ وفتح نسخة PDF الرسمية من بوابة ETA'
            : 'Archive & open official ETA PDF'
      }
      className={`inline-flex items-center gap-1 ${paddingCls} rounded-full border font-black cursor-pointer disabled:opacity-50 transition ${
        isArchived
          ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800'
          : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
      } ${className}`}
    >
      <FileText className={`${iconCls} shrink-0 ${busy ? 'animate-pulse' : ''}`} />
      <span>
        {busy
          ? isAr
            ? 'جاري التحميل...'
            : 'Loading...'
          : isArchived
            ? isAr
              ? `ETA PDF${docLabel ? ` ${docLabel}` : ''} ✓`
              : `ETA PDF${docLabel ? ` ${docLabel}` : ''} ✓`
            : isAr
              ? `أرشفة PDF${docLabel ? ` ${docLabel}` : ''}`
              : `Archive PDF${docLabel ? ` ${docLabel}` : ''}`}
      </span>
    </button>
  );
}
