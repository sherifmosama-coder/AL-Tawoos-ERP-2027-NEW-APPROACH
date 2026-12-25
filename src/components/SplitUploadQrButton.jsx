import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QrCode, Upload, Copy, X, CheckCircle2, Smartphone } from 'lucide-react';
import { doc, onSnapshot, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db, fileToDataUrl } from '../firebase';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import PeacockLoader from './PeacockLoader';

/**
 * Split Pill Upload Button (2/3 direct upload | 1/3 Mobile QR deep-link popover).
 * Works on BOTH unsaved "Create New" modals and existing Edit/View records
 * by relaying mobile camera captures through `mobile_upload_sessions/{sessionId}`.
 *
 * Props:
 *   onFiles(files: Array<File>, processedItems?: Array<{name,size,type,url,uploadedAt}>)
 *   - Either pass `onFileSelect(file)` for single file, OR `onFilesSelect(fileList)` for multiple,
 *     OR `onMobileDataReceived(dataItems)` to receive already-compressed `{ name, size, type, url, uploadedAt }` items.
 */
export default function SplitUploadQrButton({
  isAr = true,
  label,
  accept = 'image/*,application/pdf',
  multiple = false,
  disabled = false,
  isUploading = false,
  onFileSelect,
  onFilesSelect,
  onMobileDataReceived,
  currentUser = null,
  sessionLabel = '',
  size = 'md', // 'sm' | 'md'
  variant = 'light', // 'light' | 'primary' | 'amber' | 'slate'
  className = '',
  buttonTitle,
}) {
  const [internalUploading, setInternalUploading] = useState(false);
  const [mobileUploading, setMobileUploading] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [sessionId, setSessionId] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [receivedCount, setReceivedCount] = useState(0);
  const [popoverCoords, setPopoverCoords] = useState({ top: 0, left: 0 });
  const containerRef = useRef(null);
  const popoverRef = useRef(null);
  const processedKeysRef = useRef(new Set());
  const sessionIdRef = useRef('');
  const callbacksRef = useRef({ onFileSelect, onFilesSelect, onMobileDataReceived });

  // Keep latest callbacks in a ref so the persistent onSnapshot listener never hits stale closures
  callbacksRef.current = { onFileSelect, onFilesSelect, onMobileDataReceived };
  sessionIdRef.current = sessionId;

  const busy = Boolean(isUploading || internalUploading || mobileUploading);

  const buildMobileUrl = (sid) => {
    if (typeof window === 'undefined' || !sid) return '';
    return `${window.location.origin}/#mobile_upload?sessionId=${encodeURIComponent(sid)}`;
  };

  // Convert a data URL back to a File object when callers only implement onFileSelect / onFilesSelect
  const dataUrlToFile = (item) => {
    try {
      const arr = String(item.url || '').split(',');
      const mimeMatch = arr[0].match(/:(.*?);/);
      const mime = item.type || (mimeMatch ? mimeMatch[1] : 'image/jpeg');
      const bstr = atob(arr[1] || '');
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) u8arr[n] = bstr.charCodeAt(n);
      return new File([u8arr], item.name || `mobile-capture-${Date.now()}.jpg`, { type: mime });
    } catch {
      return null;
    }
  };

  const updatePopoverPosition = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(340, vw - 24);
    const estH = popoverRef.current?.offsetHeight || 280;

    const openUp = vh - rect.bottom < estH + 12 && rect.top > estH + 12;
    const top = openUp
      ? Math.max(12, rect.top - estH - 8)
      : Math.min(vh - estH - 12, rect.bottom + 8);

    const dir = document.documentElement.dir || (isAr ? 'rtl' : 'ltr');
    let left = dir === 'rtl' ? rect.left : rect.right - width;
    if (left < 12) left = 12;
    if (left + width > vw - 12) left = Math.max(12, vw - width - 12);
    setPopoverCoords({ top, left });
  };

  useLayoutEffect(() => {
    if (!qrOpen) return;
    updatePopoverPosition();
    const raf = requestAnimationFrame(updatePopoverPosition);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOpen, qrDataUrl, receivedCount]);

  useEffect(() => {
    if (!qrOpen) return;
    const handleOutside = (e) => {
      if (!(e?.target instanceof Node)) return;
      if (containerRef.current?.contains(e.target)) return;
      if (popoverRef.current?.contains(e.target)) return;
      setQrOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setQrOpen(false);
    };
    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOpen]);

  // Generate QR data URL whenever the popover opens for the active session
  useEffect(() => {
    if (!qrOpen || !sessionId) return undefined;
    let cancelled = false;
    const url = buildMobileUrl(sessionId);

    generateQRCodeDataURL(url, { width: 200, margin: 1, errorCorrectionLevel: 'M' }).then((d) => {
      if (!cancelled) setQrDataUrl(d || '');
    });

    return () => {
      cancelled = true;
    };
  }, [qrOpen, sessionId]);

  // Persistent session listener: stays alive even if the user clicks outside / minimizes the QR popover
  // so mobile uploads ALWAYS sync back onto desktop without silent drops.
  useEffect(() => {
    if (!sessionId) return undefined;
    let cancelled = false;

    const unsub = onSnapshot(
      doc(db, 'mobile_upload_sessions', sessionId),
      async (snap) => {
        if (cancelled || !snap.exists()) return;
        const data = snap.data() || {};
        setMobileUploading(data.status === 'uploading');

        const incoming = Array.isArray(data.files) ? data.files : [];
        const fresh = incoming.filter((item) => {
          const key = item.id || `${item.name}_${item.uploadedAt}`;
          if (processedKeysRef.current.has(key)) return false;
          processedKeysRef.current.add(key);
          return true;
        });
        if (fresh.length === 0) return;

        setReceivedCount((prev) => prev + fresh.length);
        setInternalUploading(true);
        try {
          const cbs = callbacksRef.current;
          if (typeof cbs.onMobileDataReceived === 'function') {
            await cbs.onMobileDataReceived(fresh);
          } else {
            const convertedFiles = fresh.map(dataUrlToFile).filter(Boolean);
            if (convertedFiles.length > 0) {
              if (typeof cbs.onFilesSelect === 'function') {
                await cbs.onFilesSelect(convertedFiles);
              } else if (typeof cbs.onFileSelect === 'function') {
                for (const f of convertedFiles) {
                  await cbs.onFileSelect(f);
                }
              }
            }
          }
        } catch (err) {
          console.error('Mobile upload relay callback failed:', err);
        } finally {
          if (!cancelled) setInternalUploading(false);
        }
      },
      (err) => {
        console.error('mobile_upload_sessions listener error:', err);
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Clean up ephemeral relay session document only when this component unmounts
  useEffect(() => {
    return () => {
      const sidToClean = sessionIdRef.current;
      if (sidToClean) {
        deleteDoc(doc(db, 'mobile_upload_sessions', sidToClean)).catch(() => {});
      }
    };
  }, []);

  const handleToggleQr = async (e) => {
    e.stopPropagation();
    if (disabled) return;
    if (qrOpen) {
      setQrOpen(false);
      return;
    }

    // Reuse an already-active session if the user just re-opens the popover before closing the modal
    if (sessionId) {
      setQrOpen(true);
      return;
    }

    const sid = `mob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    processedKeysRef.current = new Set();
    setReceivedCount(0);
    setMobileUploading(false);
    setQrDataUrl('');
    setSessionId(sid);
    setQrOpen(true);

    try {
      await setDoc(doc(db, 'mobile_upload_sessions', sid), {
        sessionId: sid,
        label: String(sessionLabel || label || (isAr ? 'رفع مرفق' : 'Upload Attachment')).slice(0, 140),
        accept,
        multiple: Boolean(multiple),
        status: 'idle',
        files: [],
        createdBy: String(currentUser?.id || currentUser?.uid || 'user'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('Failed creating mobile upload session:', err);
    }
  };

  const handleCloseQr = () => {
    setQrOpen(false);
    // Keep session listener alive while modal stays open so in-flight phone uploads still arrive
  };

  const handleDesktopFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setInternalUploading(true);
    try {
      if (typeof onMobileDataReceived === 'function') {
        const processed = [];
        for (const f of files) {
          const d = await fileToDataUrl(f);
          if (d) processed.push(d);
        }
        if (processed.length > 0) await onMobileDataReceived(processed);
      } else if (typeof onFilesSelect === 'function') {
        await onFilesSelect(files);
      } else if (typeof onFileSelect === 'function') {
        await onFileSelect(files[0]);
      }
    } finally {
      setInternalUploading(false);
    }
  };

  const resolvedLabel = label || (isAr ? 'رفع مرفق' : 'Upload File');

  const styleMap = {
    light: {
      shell: 'bg-white border-slate-300 text-slate-700',
      upload: 'hover:bg-slate-50',
      qr: 'border-slate-200 hover:bg-blue-50 text-blue-600',
      loaderVariant: 'brand',
    },
    amber: {
      shell: 'bg-amber-50 border-amber-300 text-amber-900',
      upload: 'hover:bg-amber-100',
      qr: 'border-amber-200 hover:bg-amber-100 text-amber-700',
      loaderVariant: 'brand',
    },
    slate: {
      shell: 'bg-slate-100 border-slate-200 text-slate-800',
      upload: 'hover:bg-slate-200',
      qr: 'border-slate-300 hover:bg-blue-50 text-blue-600',
      loaderVariant: 'brand',
    },
    primary: {
      shell: 'bg-brand-600 border-brand-600 text-white',
      upload: 'hover:bg-brand-700',
      qr: 'border-white/25 hover:bg-white/15 text-white',
      loaderVariant: 'white',
    },
  };
  const theme = styleMap[variant] || styleMap.light;
  const heightCls = size === 'sm' ? 'h-8 text-[11px]' : 'h-10 text-xs';

  return (
    <>
      <div
        ref={containerRef}
        className={`inline-flex items-stretch rounded-xl border overflow-hidden shadow-2xs transition ${theme.shell} ${heightCls} ${
          disabled ? 'opacity-50 pointer-events-none' : ''
        } ${className}`}
      >
        {/* 2/3 Direct Upload Trigger */}
        <label
          title={buttonTitle || resolvedLabel}
          className={`flex-[2] min-w-0 inline-flex items-center justify-center gap-1.5 px-3.5 font-bold cursor-pointer transition ${
            theme.upload
          } ${busy ? 'pointer-events-none opacity-80' : ''}`}
        >
          {busy ? (
            <PeacockLoader size="xxs" inline variant={theme.loaderVariant} />
          ) : (
            <Upload className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="whitespace-nowrap">
            {mobileUploading
              ? (isAr ? 'جاري الاستلام من الهاتف...' : 'Receiving from phone...')
              : busy
                ? (isAr ? 'جاري الرفع...' : 'Uploading...')
                : resolvedLabel}
          </span>
          <input
            type="file"
            accept={accept}
            multiple={multiple}
            disabled={disabled || busy}
            className="hidden"
            onChange={handleDesktopFileChange}
          />
        </label>

        {/* 1/3 Mobile QR Deep-Link Trigger */}
        <button
          type="button"
          onClick={handleToggleQr}
          title={isAr ? 'تصوير ورفع من الموبايل عبر QR' : 'Capture / Upload from Mobile QR'}
          aria-label={isAr ? 'رمز QR للموبايل' : 'Mobile QR Code'}
          className={`relative flex-[1] min-w-[38px] max-w-[46px] inline-flex items-center justify-center border-s transition cursor-pointer ${
            theme.qr
          } ${qrOpen ? 'bg-blue-600 text-white border-blue-600' : ''}`}
        >
          <QrCode className="w-4 h-4 shrink-0" />
          {!qrOpen && sessionId && (
            <span
              className={`absolute top-1.5 end-1.5 w-2 h-2 rounded-full ${
                mobileUploading ? 'bg-amber-400 animate-ping' : 'bg-emerald-500'
              }`}
              title={isAr ? 'جلسة الهاتف نشطة وتستقبل الصور تلقائياً' : 'Mobile session active'}
            />
          )}
        </button>
      </div>

      {/* Styled Portal QR Popover Tooltip */}
      {qrOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            dir={isAr ? 'rtl' : 'ltr'}
            style={{
              position: 'fixed',
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
              width: `${Math.min(340, window.innerWidth - 24)}px`,
              zIndex: 9999,
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-blue-200 rounded-2xl shadow-2xl p-4 space-y-3 animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 rounded-lg bg-blue-50 text-blue-600 shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900 truncate">
                    {isAr ? 'امسح الكود للتصوير من الهاتف' : 'Scan to Capture from Phone'}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {sessionLabel || resolvedLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseQr}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="relative flex items-center justify-center py-1">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Mobile Upload QR"
                  className="w-40 h-40 bg-white p-1.5 rounded-xl border border-slate-200"
                />
              ) : (
                <div className="w-40 h-40 rounded-xl border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center">
                  <PeacockLoader size="sm" />
                </div>
              )}
              {(mobileUploading || internalUploading) && (
                <div className="absolute inset-0 bg-white/90 backdrop-blur-[1px] rounded-xl flex flex-col items-center justify-center gap-2">
                  <PeacockLoader size="md" />
                  <p className="text-[11px] font-black text-brand-700 text-center px-2">
                    {isAr ? 'جاري استلام المرفق من الهاتف...' : 'Receiving attachment from phone...'}
                  </p>
                </div>
              )}
            </div>

            {receivedCount > 0 && (
              <div className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  {isAr
                    ? `تم استلام (${receivedCount}) مرفق بنجاح ✓`
                    : `Received (${receivedCount}) file(s) live ✓`}
                </span>
              </div>
            )}

            <p className="text-[11px] text-center text-slate-500 leading-relaxed">
              {isAr
                ? 'تصل الصور الملتقطة إلى هذا الحقل تلقائياً فوراً دون تحديث الصفحة.'
                : 'Photos taken on your phone sync straight into this field automatically.'}
            </p>

            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <span className="font-mono text-[10px] text-slate-400 truncate flex-1" dir="ltr">
                {buildMobileUrl(sessionId)}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(buildMobileUrl(sessionId));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer shrink-0"
              >
                <Copy className="w-3 h-3" />
                <span>{copied ? (isAr ? 'تم ✓' : 'Copied ✓') : (isAr ? 'نسخ' : 'Copy')}</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
