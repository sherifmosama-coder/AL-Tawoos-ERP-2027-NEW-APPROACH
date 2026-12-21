import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  QrCode,
  Camera,
  X,
  Upload,
  RefreshCw,
  Flashlight,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Keyboard,
} from 'lucide-react';
import { resolveScannedQrRoute } from '../utils/qrNavigationHelpers';

/**
 * Universal in-app QR Scanner modal using pure-JS jsQR so it works uniformly
 * across iOS Safari, Android Chrome, and Desktop webcams (plus image upload & manual paste fallback).
 */
export default function QrScannerModal({
  isOpen = false,
  onClose = () => {},
  onScanned = null,
  isAr = true,
  titleAr = 'ماسح كود QR داخل النظام',
  titleEn = 'In-App QR Scanner',
  subtitleAr = 'وجّه الكاميرا إلى كود QR (جرد مخزون، بوابة استلام، ملصق باليتة، أو إيصال) للفتح مباشرة دون مغادرة الجلسة.',
  subtitleEn = 'Point the camera at any ERP QR code (stocktake, inward gate, pallet sticker, or voucher) to open directly in this session.',
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const fileInputRef = useRef(null);
  const torchOnRef = useRef(false);

  const [cameraState, setCameraState] = useState('idle'); // 'idle' | 'starting' | 'active' | 'error'
  const [cameraError, setCameraError] = useState('');
  const [devices, setDevices] = useState([]);
  const [selectedDeviceIndex, setSelectedDeviceIndex] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [showManualInput, setShowManualInput] = useState(false);
  const [scanResult, setScanResult] = useState(null); // { raw, resolved }

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    torchOnRef.current = false;
    setTorchOn(false);
    setTorchSupported(false);
  };

  const handleDetectedPayload = (rawText) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const resolved = resolveScannedQrRoute(rawText, origin);
    if (resolved.kind === 'unknown') {
      setCameraError(
        isAr
          ? `تمت قراءة النص (${String(rawText).slice(0, 60)}) لكنه لا يطابق رابطاً أو كود باليتة معروفاً.`
          : `Scanned text (${String(rawText).slice(0, 60)}) is not a recognized ERP link or pallet code.`
      );
      return;
    }

    stopCamera();
    setScanResult({ raw: rawText, resolved });

    if (typeof onScanned === 'function') {
      onScanned(rawText, resolved);
      return;
    }

    if (resolved.kind === 'internal_route' && resolved.canonicalHash) {
      setTimeout(() => {
        if (typeof window !== 'undefined') {
          if (window.location.hash === resolved.canonicalHash) {
            window.dispatchEvent(new HashChangeEvent('hashchange'));
          } else {
            window.location.hash = resolved.canonicalHash;
          }
        }
        onClose();
      }, 280);
    }
  };

  const startScanLoop = () => {
    const tick = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !streamRef.current) return;

      if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data) {
            handleDetectedPayload(code.data);
            return;
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const startCamera = async (deviceIdOverride = null) => {
    stopCamera();
    setCameraError('');
    setScanResult(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('error');
      setCameraError(
        isAr
          ? 'المتصفح لا يدعم تشغيل الكاميرا المباشر هنا. يمكنك رفع صورة للكود أو لصق الرابط.'
          : 'Camera access is not available in this browser context. You can upload a QR photo or paste the code.'
      );
      return;
    }

    setCameraState('starting');
    try {
      const constraints = {
        audio: false,
        video: deviceIdOverride
          ? { deviceId: { exact: deviceIdOverride } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (navigator.mediaDevices.enumerateDevices) {
        try {
          const allDevs = await navigator.mediaDevices.enumerateDevices();
          const videoDevs = allDevs.filter((d) => d.kind === 'videoinput');
          setDevices(videoDevs);
        } catch {
          // non-blocking
        }
      }

      const [videoTrack] = stream.getVideoTracks();
      const caps = videoTrack?.getCapabilities ? videoTrack.getCapabilities() : {};
      setTorchSupported(Boolean(caps?.torch));

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
      }
      setCameraState('active');
      startScanLoop();
    } catch (err) {
      setCameraState('error');
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          isAr
            ? 'تم رفض إذن الكاميرا. اسمح بالكاميرا من إعدادات المتصفح أو استخدم زر "رفع / تصوير صورة QR" بالأسفل.'
            : 'Camera permission denied. Allow camera access in browser settings or use "Upload / Capture QR Image" below.'
        );
      } else {
        setCameraError(
          isAr
            ? 'تعذر فتح الكاميرا الخلفية على هذا الجهاز. جرب تصوير الكود أو لصق الرابط.'
            : 'Unable to start camera stream on this device. Try uploading a QR photo or pasting the link.'
        );
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setScanResult(null);
      setCameraError('');
      setManualInput('');
      setShowManualInput(false);
      return undefined;
    }
    startCamera();
    return () => {
      stopCamera();
    };
  }, [isOpen]);

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const nextIdx = (selectedDeviceIndex + 1) % devices.length;
    setSelectedDeviceIndex(nextIdx);
    startCamera(devices[nextIdx]?.deviceId);
  };

  const handleToggleTorch = async () => {
    const [track] = streamRef.current?.getVideoTracks?.() || [];
    if (!track || !torchSupported) return;
    const next = !torchOnRef.current;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      torchOnRef.current = next;
      setTorchOn(next);
    } catch {
      // hardware may reject torch mid-stream
    }
  };

  const handleFileDecode = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (code?.data) {
          handleDetectedPayload(code.data);
        } else {
          setCameraError(
            isAr
              ? 'لم يتم العثور على كود QR واضح داخل هذه الصورة. حاول التقاط صورة أوضح.'
              : 'No clear QR code detected inside this photo. Please try a sharper shot.'
          );
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setCameraError(isAr ? 'تعذر قراءة ملف الصورة.' : 'Failed to load selected image file.');
    };
    img.src = objectUrl;
  };

  if (!isOpen) return null;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[140] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
    >
      <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-brand-600/20 border border-blue-400/30 text-blue-300 shrink-0">
              <QrCode className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">{isAr ? titleAr : titleEn}</h3>
              <p className="text-[11px] text-slate-300 truncate">
                {isAr ? subtitleAr : subtitleEn}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scanner Body */}
        <div className="p-4 space-y-3 overflow-y-auto">
          {/* Live Video Frame */}
          <div className="relative w-full aspect-[4/3] bg-slate-950 rounded-2xl overflow-hidden border border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`w-full h-full object-cover ${cameraState === 'active' ? 'block' : 'hidden'}`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {cameraState === 'active' && !scanResult && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-48 h-48 sm:w-56 sm:h-56 border-2 border-blue-400/80 rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] relative">
                  <span className="absolute -top-0.5 -start-0.5 w-6 h-6 border-t-4 border-s-4 border-blue-400 rounded-tl-xl" />
                  <span className="absolute -top-0.5 -end-0.5 w-6 h-6 border-t-4 border-e-4 border-blue-400 rounded-tr-xl" />
                  <span className="absolute -bottom-0.5 -start-0.5 w-6 h-6 border-b-4 border-s-4 border-blue-400 rounded-bl-xl" />
                  <span className="absolute -bottom-0.5 -end-0.5 w-6 h-6 border-b-4 border-e-4 border-blue-400 rounded-br-xl" />
                </div>
              </div>
            )}

            {cameraState === 'starting' && (
              <div className="text-center text-slate-200 space-y-2 p-4">
                <Camera className="h-8 w-8 mx-auto text-blue-400 animate-pulse" />
                <p className="text-xs font-bold">
                  {isAr ? 'جاري تشغيل الكاميرا...' : 'Starting camera...'}
                </p>
              </div>
            )}

            {cameraState === 'error' && !scanResult && (
              <div className="text-center text-slate-300 space-y-2 p-5">
                <AlertTriangle className="h-8 w-8 mx-auto text-amber-400" />
                <p className="text-xs font-bold leading-relaxed max-w-xs mx-auto">
                  {cameraError}
                </p>
              </div>
            )}

            {scanResult && (
              <div className="text-center text-white space-y-2.5 p-5 bg-emerald-950/90 w-full h-full flex flex-col items-center justify-center">
                <CheckCircle2 className="h-10 w-10 text-emerald-400" />
                <p className="text-sm font-black">
                  {isAr ? 'تمت قراءة الكود بنجاح!' : 'QR Code Recognized!'}
                </p>
                {scanResult.resolved.kind === 'internal_route' ? (
                  <p className="text-xs text-emerald-200 font-mono truncate max-w-full px-3" dir="ltr">
                    {scanResult.resolved.canonicalHash}
                  </p>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <p className="text-xs text-slate-300 font-mono truncate max-w-xs" dir="ltr">
                      {scanResult.raw}
                    </p>
                    {scanResult.resolved.kind === 'external_url' && (
                      <a
                        href={scanResult.resolved.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-bold"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>{isAr ? 'فتح الرابط الخارجي' : 'Open External Link'}</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Overlay hardware buttons (switch camera / torch) */}
            {cameraState === 'active' && (
              <div className="absolute bottom-3 end-3 flex items-center gap-2">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    className={`p-2 rounded-xl border backdrop-blur-md transition cursor-pointer ${
                      torchOn
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-900/75 text-white border-white/20 hover:bg-slate-900'
                    }`}
                    title={isAr ? 'تشغيل/إطفاء الفلاش' : 'Toggle Flashlight'}
                  >
                    <Flashlight className="h-4 w-4" />
                  </button>
                )}
                {devices.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="p-2 rounded-xl bg-slate-900/75 text-white border border-white/20 hover:bg-slate-900 backdrop-blur-md transition cursor-pointer"
                    title={isAr ? 'تبديل الكاميرا' : 'Switch Camera'}
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
          </div>

          {cameraError && cameraState === 'active' && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span className="flex-1">{cameraError}</span>
            </div>
          )}

          {/* Secondary Utility Controls: Photo Capture/Upload + Retry Camera + Manual Paste */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileDecode}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold transition cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{isAr ? 'التقاط / رفع صورة QR' : 'Capture / Upload QR'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowManualInput((prev) => !prev)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span>{isAr ? 'إدخال يدوي' : 'Enter Code'}</span>
            </button>

            <button
              type="button"
              onClick={() => startCamera()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition cursor-pointer"
              title={isAr ? 'إعادة تشغيل الكاميرا' : 'Restart Camera'}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          {showManualInput && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualInput.trim()) handleDetectedPayload(manualInput.trim());
              }}
              className="flex items-center gap-2 p-2.5 bg-slate-50 rounded-2xl border border-slate-200"
            >
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder={isAr ? 'الصق الرابط أو رقم الباليتة PAL-...' : 'Paste link or pallet code PAL-...'}
                dir="ltr"
                className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-mono focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>{isAr ? 'فتح' : 'Go'}</span>
                <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
