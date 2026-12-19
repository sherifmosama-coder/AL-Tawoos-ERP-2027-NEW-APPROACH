import React, { useEffect, useState } from 'react';
import { QrCode, Copy, X } from 'lucide-react';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';

/**
 * Reusable mobile-phone-deep-link QR trigger & scannable panel.
 * Scanning the generated QR opens the target ERP view directly on a mobile device
 * (e.g. a receipt printout or document capture screen) and syncs updates back live via Firestore.
 */
export default function MobileDeepLinkQrButton({
  targetUrl = '',
  isAr = true,
  buttonLabelAr = 'QR للموبايل',
  buttonLabelEn = 'Mobile QR',
  titleAr = 'امسح الكود بكاميرا الهاتف لفتح هذه النافذة مباشرة',
  titleEn = 'Scan with your phone camera to open this exact window',
  subtitleAr = 'أي صور أو تحديثات يتم رفعها من الهاتف تظهر هنا تلقائياً فوراً دون إعادة تحميل.',
  subtitleEn = 'Photos or updates captured on mobile sync live onto this desktop screen automatically.',
  isOpen: controlledOpen,
  onToggle,
  buttonClassName = '',
  variant = 'light', // 'light' | 'dark'
}) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [internalOpen, setInternalOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isPanelOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setPanelOpen = (next) => {
    const val = typeof next === 'function' ? next(isPanelOpen) : next;
    if (onToggle) {
      onToggle(val);
    } else {
      setInternalOpen(val);
    }
  };

  useEffect(() => {
    if (!targetUrl) {
      setQrDataUrl('');
      return undefined;
    }
    let cancelled = false;
    generateQRCodeDataURL(targetUrl, { width: 200, margin: 1, errorCorrectionLevel: 'M' }).then(
      (url) => {
        if (!cancelled) setQrDataUrl(url || '');
      }
    );
    return () => {
      cancelled = true;
    };
  }, [targetUrl]);

  if (!targetUrl || !qrDataUrl) return null;

  const btnStyle =
    variant === 'dark'
      ? isPanelOpen
        ? 'bg-brand-600 text-white border-blue-500'
        : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700'
      : isPanelOpen
        ? 'bg-brand-600 text-white border-blue-600 shadow-xs'
        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300';

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setPanelOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${btnStyle} ${buttonClassName}`}
        title={isAr ? titleAr : titleEn}
      >
        <QrCode className={`h-3.5 w-3.5 ${isPanelOpen ? 'text-white' : 'text-blue-600'}`} />
        <span>{isAr ? buttonLabelAr : buttonLabelEn}</span>
      </button>

      {isPanelOpen && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="fixed sm:absolute top-auto sm:top-full mt-2 start-4 sm:start-0 end-4 sm:end-auto z-[92] sm:w-[400px] bg-white border border-blue-200 rounded-2xl shadow-2xl p-4 flex items-center gap-3.5 text-start"
        >
          <img
            src={qrDataUrl}
            alt="Mobile Deep Link QR"
            className="w-28 h-28 bg-white p-1.5 rounded-xl border border-slate-200 shrink-0"
          />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-black text-slate-900 leading-snug">
                {isAr ? titleAr : titleEn}
              </p>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {isAr ? subtitleAr : subtitleEn}
            </p>
            <div className="flex items-center gap-2 pt-0.5">
              <span className="font-mono text-[10px] text-slate-400 truncate flex-1" dir="ltr">
                {targetUrl}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(targetUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer shrink-0"
              >
                <Copy className="h-3 w-3" />
                <span>
                  {copied
                    ? (isAr ? 'تم النسخ ✓' : 'Copied ✓')
                    : (isAr ? 'نسخ' : 'Copy')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
