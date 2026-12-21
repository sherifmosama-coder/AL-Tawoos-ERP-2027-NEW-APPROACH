import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  X,
  Download,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  RotateCw,
  FileText,
  FileImage,
  Paperclip,
  Lock,
  Printer,
} from 'lucide-react';
import {
  PRINTED_RECEIPT_KIND,
  hydratePrintedReceiptHtml,
} from '../utils/printedReceiptArchiveHelpers.js';

export default function AttachmentViewerModal({
  attachment,
  recordAttachments = [],
  isOpen,
  onClose
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  // Reset zoom & rotation on new attachment
  useEffect(() => {
    setZoom(1);
    setRotation(0);
  }, [attachment]);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const isPrintedPreviewOnly = Boolean(
    attachment &&
      typeof attachment === 'object' &&
      (attachment.kind === PRINTED_RECEIPT_KIND || attachment.previewOnly === true)
  );

  const hydratedReceiptHtml = useMemo(() => {
    if (!isPrintedPreviewOnly || !attachment) return '';
    return hydratePrintedReceiptHtml({
      receiptAtt: attachment,
      recordAttachments,
    });
  }, [isPrintedPreviewOnly, attachment, recordAttachments]);

  if (!isOpen || !attachment || typeof document === 'undefined') return null;

  const url = typeof attachment === 'string' ? attachment : (attachment.url || attachment.dataUrl || '');
  const name = typeof attachment === 'string' ? 'Attachment' : (attachment.name || 'مستند مرفق');
  const type = typeof attachment === 'object' ? (attachment.type || attachment.mimeType || '') : '';
  const isImage = !isPrintedPreviewOnly && (type.startsWith('image/') || url.startsWith('data:image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(url) || /\.(png|jpe?g|webp|gif|svg)$/i.test(name));
  const isPdf = !isPrintedPreviewOnly && (type === 'application/pdf' || url.startsWith('data:application/pdf') || /\.pdf$/i.test(url) || /\.pdf$/i.test(name));

  const handleDownload = () => {
    if (isPrintedPreviewOnly) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = name || 'attachment';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenNewTab = () => {
    if (isPrintedPreviewOnly) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return createPortal(
    <div role="dialog" aria-modal="true" className={`fixed inset-0 z-[100020] bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-between p-4 overflow-hidden animate-fadeIn ${isPrintedPreviewOnly ? 'print:hidden' : ''}`}>
      {/* Top Bar */}
      <div className="w-full max-w-5xl bg-slate-900/90 text-white px-5 py-3 rounded-2xl border border-slate-700/80 shadow-2xl flex items-center justify-between gap-3 z-10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {isPrintedPreviewOnly ? (
            <Printer className="h-5 w-5 text-violet-400 shrink-0" />
          ) : isImage ? (
            <FileImage className="h-5 w-5 text-blue-400 shrink-0" />
          ) : isPdf ? (
            <FileText className="h-5 w-5 text-rose-400 shrink-0" />
          ) : (
            <Paperclip className="h-5 w-5 text-slate-400 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold truncate" title={name}>
                {name}
              </h3>
              {isPrintedPreviewOnly && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/40 text-violet-200 text-[10px] font-black shrink-0">
                  <Lock className="h-2.5 w-2.5" />
                  <span>
                    {isAr
                      ? `للمعاينة فقط • الإصدار v${attachment.version || 1}`
                      : `Preview Only • Version v${attachment.version || 1}`}
                  </span>
                </span>
              )}
            </div>
            {isPrintedPreviewOnly ? (
              <span className="text-[10px] text-slate-300 font-mono block truncate">
                {attachment.printedAt ? new Date(attachment.printedAt).toLocaleString(isAr ? 'ar-EG' : 'en-US') : ''}
                {attachment.printedBy ? ` • ${attachment.printedBy}` : ''}
              </span>
            ) : attachment.size && (
              <span className="text-[10px] text-slate-400 font-mono">
                {attachment.size}
              </span>
            )}
          </div>
        </div>

        {/* Toolbar Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {isImage && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
                title={isAr ? 'تكبير' : 'Zoom In'}
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
                title={isAr ? 'تصغير' : 'Zoom Out'}
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
                title={isAr ? 'تدوير' : 'Rotate'}
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <div className="h-4 w-px bg-slate-700 mx-1" />
            </>
          )}

          {!isPrintedPreviewOnly && (
            <>
              <button
                type="button"
                onClick={handleDownload}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer flex items-center gap-1.5 text-xs font-bold"
                title={isAr ? 'تحميل' : 'Download'}
              >
                <Download className="h-4 w-4" />
                <span className="hidden sm:inline">{isAr ? 'تحميل' : 'Download'}</span>
              </button>

              <button
                type="button"
                onClick={handleOpenNewTab}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
                title={isAr ? 'فتح في تبويب مستقل' : 'Open in New Tab'}
              >
                <ExternalLink className="h-4 w-4" />
              </button>
            </>
          )}

          <div className="h-4 w-px bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
            title={isAr ? 'إغلاق (Esc)' : 'Close (Esc)'}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="w-full flex-1 flex items-center justify-center p-4 overflow-auto">
        {isPrintedPreviewOnly ? (
          <div
            className="max-w-full max-h-[82vh] overflow-auto rounded-2xl border border-slate-700 bg-slate-800/60 p-4 shadow-2xl"
            onContextMenu={(e) => e.preventDefault()}
          >
            <div
              className="pointer-events-none select-none mx-auto"
              dangerouslySetInnerHTML={{ __html: hydratedReceiptHtml }}
            />
          </div>
        ) : isImage ? (
          <div className="transition-transform duration-200 flex items-center justify-center max-w-full max-h-full">
            <img
              src={url}
              alt={name}
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                maxHeight: '80vh',
                maxWidth: '90vw'
              }}
              className="object-contain rounded-xl shadow-2xl transition-transform border border-slate-700"
            />
          </div>
        ) : isPdf ? (
          <div className="w-full max-w-5xl h-[80vh] bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-700">
            <iframe
              src={url}
              title={name}
              className="w-full h-full border-none rounded-2xl"
            />
          </div>
        ) : (
          <div className="text-center p-8 bg-slate-900 border border-slate-800 rounded-3xl text-slate-300 space-y-4 max-w-md">
            <Paperclip className="h-12 w-12 text-slate-500 mx-auto" />
            <h4 className="font-extrabold text-base text-white">{name}</h4>
            <p className="text-xs text-slate-400">
              {isAr
                ? 'لا يدعم المتصفح المعاينة المباشرة لهذا النوع من الملفات. يرجى تحميل الملف.'
                : 'Direct preview is not supported for this file type. Please download to view.'}
            </p>
            <button
              type="button"
              onClick={handleDownload}
              className="px-5 py-2.5 bg-brand-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>{isAr ? 'تحميل الملف الآن' : 'Download File Now'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Hint */}
      <div className="text-[11px] text-slate-400 font-medium py-1">
        {isPrintedPreviewOnly
          ? (isAr ? 'نسخة مطبوعة محفوظة للمعاينة فقط — اضغط Esc للإغلاق' : 'Archived printed version (Preview Only) — Press Esc to close')
          : (isAr ? 'اضغط Esc للإغلاق أو انقر بالخارج' : 'Press Esc to close or click backdrop')}
      </div>
    </div>,
    document.body
  );
}
