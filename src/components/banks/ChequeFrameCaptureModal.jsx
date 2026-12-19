import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Upload,
  RotateCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Check,
  X,
  RefreshCw,
  Move,
  AlertCircle,
} from 'lucide-react';
import {
  CHEQUE_FRAME_ASPECT,
  ID_CARD_FRAME_ASPECT,
  computeChequeFrameTransform,
  computeNormalizedImageDimensions,
} from '../../utils/supplierVoucherPrintHelpers';

export default function ChequeFrameCaptureModal({
  isOpen = false,
  onClose = () => {},
  onCaptured = () => {},
  isSaving = false,
  isAr = true,
  captureKind = 'cheque', // 'cheque' | 'recipient_id' | 'recipient_id_front' | 'recipient_id_back'
}) {
  const isRecipientId = String(captureKind || '').startsWith('recipient_id');
  const isRecipientBack = captureKind === 'recipient_id_back';
  const targetAspect = isRecipientId ? ID_CARD_FRAME_ASPECT : CHEQUE_FRAME_ASPECT;
  const aspectLabel = isRecipientId ? '1.585 : 1' : '2.15 : 1';
  const defaultFilePrefix = isRecipientBack
    ? 'recipient-id-back.jpg'
    : isRecipientId
    ? 'recipient-id-front.jpg'
    : 'cheque-frame.jpg';
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const frameBoxRef = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origPanX: 0, origPanY: 0 });

  const [mode, setMode] = useState('choose'); // 'choose' | 'camera' | 'crop'
  const [cameraError, setCameraError] = useState('');
  const [sourceImgUrl, setSourceImgUrl] = useState('');
  const [sourceFileName, setSourceFileName] = useState(defaultFilePrefix);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [frameBoxSize, setFrameBoxSize] = useState({ width: 0, height: 0 });
  const [videoSize, setVideoSize] = useState({ width: 4, height: 3 });
  const [zoom, setZoom] = useState(1);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore track stop error
        }
      });
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setMode('choose');
      setCameraError('');
      setSourceImgUrl('');
      setZoom(1);
      setRotationDeg(0);
      setPan({ x: 0, y: 0 });
    } else {
      setSourceFileName(defaultFilePrefix);
    }
    return () => stopCamera();
  }, [isOpen, defaultFilePrefix]);

  useEffect(() => {
    if (mode !== 'camera' || !videoRef.current || !streamRef.current) return;
    const vid = videoRef.current;
    vid.srcObject = streamRef.current;
    const updateDims = () => {
      if (vid.videoWidth > 0 && vid.videoHeight > 0) {
        setVideoSize({ width: vid.videoWidth, height: vid.videoHeight });
      }
    };
    vid.addEventListener('loadedmetadata', updateDims);
    vid.addEventListener('resize', updateDims);
    updateDims();
    vid.play().catch(() => {});
    return () => {
      vid.removeEventListener('loadedmetadata', updateDims);
      vid.removeEventListener('resize', updateDims);
    };
  }, [mode]);

  useLayoutEffect(() => {
    if (mode !== 'crop') {
      setFrameBoxSize({ width: 0, height: 0 });
      return undefined;
    }
    const el = frameBoxRef.current;
    if (!el) return undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFrameBoxSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mode, targetAspect, sourceImgUrl]);

  if (!isOpen || typeof document === 'undefined') return null;

  const startLiveCamera = async () => {
    setCameraError('');
    if (!navigator?.mediaDevices?.getUserMedia) {
      setCameraError(
        isAr
          ? 'الكاميرا المباشرة غير مدعومة في هذا المتصفح — يمكنك اختيار صورة أو استخدام كاميرا الهاتف أدناه.'
          : 'Live camera preview is not supported in this browser — please upload or capture using device camera.'
      );
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setMode('camera');
    } catch (err) {
      setCameraError(
        err?.name === 'NotAllowedError'
          ? isAr
            ? 'تم رفض إذن الكاميرا. اسمح بالوصول للكاميرا أو اختر صورة الشيك من الجهاز.'
            : 'Camera permission was denied. Allow camera access or upload an image file.'
          : isAr
            ? 'تعذر فتح الكاميرا على هذا الجهاز. يمكنك رفع صورة الشيك مباشرة.'
            : 'Could not open device camera. Please upload the cheque image directly.'
      );
    }
  };

  const snapFromCamera = () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth || !vid.videoHeight) return;

    // Capture full sensor frame proportionally without EXIF ambiguity
    const dims = computeNormalizedImageDimensions(vid.videoWidth, vid.videoHeight, 1800);
    const tmp = document.createElement('canvas');
    tmp.width = dims.width;
    tmp.height = dims.height;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(vid, 0, 0, dims.width, dims.height);

    const capturedUrl = tmp.toDataURL('image/jpeg', 0.92);
    stopCamera();
    setSourceImgUrl(capturedUrl);
    setSourceFileName(`${isRecipientId ? 'id' : 'cheque'}-cam-${Date.now()}.jpg`);
    setNaturalSize({ width: dims.width, height: dims.height });
    setZoom(1);
    setRotationDeg(0);
    setPan({ x: 0, y: 0 });
    setMode('crop');
  };

  const handleFilePicked = async (file) => {
    if (!file) return;
    // Normalize EXIF orientation & proportionally scale giant phone photos into clean upright bitmap pixels
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const dims = computeNormalizedImageDimensions(bitmap.width, bitmap.height, 1800);
        const tmp = document.createElement('canvas');
        tmp.width = dims.width;
        tmp.height = dims.height;
        const ctx = tmp.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, dims.width, dims.height);
        bitmap.close?.();
        const normalizedUrl = tmp.toDataURL('image/jpeg', 0.92);
        setSourceImgUrl(normalizedUrl);
        setSourceFileName(file.name || `${isRecipientId ? 'id' : 'cheque'}-${Date.now()}.jpg`);
        setNaturalSize({ width: dims.width, height: dims.height });
        setZoom(1);
        setRotationDeg(0);
        setPan({ x: 0, y: 0 });
        setMode('crop');
        return;
      } catch {
        // Fall through to FileReader + Image decoding
      }
    }

    const reader = new FileReader();
    reader.onload = () => {
      const resultUrl = String(reader.result || '');
      if (!resultUrl) return;
      const img = new Image();
      img.onload = () => {
        const natW = img.naturalWidth || 1200;
        const natH = img.naturalHeight || 600;
        const dims = computeNormalizedImageDimensions(natW, natH, 1800);
        const tmp = document.createElement('canvas');
        tmp.width = dims.width;
        tmp.height = dims.height;
        const ctx = tmp.getContext('2d');
        ctx.drawImage(img, 0, 0, dims.width, dims.height);
        const normalizedUrl = tmp.toDataURL('image/jpeg', 0.92);
        setSourceImgUrl(normalizedUrl);
        setSourceFileName(file.name || `${isRecipientId ? 'id' : 'cheque'}-${Date.now()}.jpg`);
        setNaturalSize({ width: dims.width, height: dims.height });
        setZoom(1);
        setRotationDeg(0);
        setPan({ x: 0, y: 0 });
        setMode('crop');
      };
      img.src = resultUrl;
    };
    reader.readAsDataURL(file);
  };

  const handlePointerDown = (e) => {
    if (mode !== 'crop') return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan({
      x: dragRef.current.origPanX + dx,
      y: dragRef.current.origPanY + dy,
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleConfirmCrop = () => {
    if (!sourceImgUrl || !frameBoxRef.current) return;
    const boxRect = frameBoxRef.current.getBoundingClientRect();
    const outW = isRecipientId ? 856 : 960;
    const outH = isRecipientId
      ? Math.round(outW / ID_CARD_FRAME_ASPECT) // 540px
      : Math.round(outW / CHEQUE_FRAME_ASPECT); // 447px
    const ratioToOut = outW / Math.max(1, boxRect.width);

    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || naturalSize.width || 1000;
      const natH = img.naturalHeight || naturalSize.height || 500;
      const tf = computeChequeFrameTransform({
        naturalWidth: natW,
        naturalHeight: natH,
        frameWidth: outW,
        aspect: targetAspect,
        frameHeight: outH,
        zoom,
        rotationDeg,
        panX: pan.x * ratioToOut,
        panY: pan.y * ratioToOut,
      });

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);

      ctx.save();
      ctx.translate(tf.translateX, tf.translateY);
      ctx.rotate(tf.rad);
      ctx.scale(tf.finalScale, tf.finalScale);
      ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
      ctx.restore();

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      onCaptured({
        dataUrl,
        name: sourceFileName.replace(/\.[^.]+$/, '') + '.jpg',
        mimeType: 'image/jpeg',
        size: dataUrl.length,
      });
    };
    img.src = sourceImgUrl;
  };

  const previewBaseScale = (() => {
    const w = frameBoxSize.width || frameBoxRef.current?.getBoundingClientRect().width || 0;
    const h = frameBoxSize.height || frameBoxRef.current?.getBoundingClientRect().height || 0;
    if (!w || !h || !naturalSize.width || !naturalSize.height) return 1;
    const rotSwapped = Math.abs(Math.round(rotationDeg) % 180) === 90;
    const effW = rotSwapped ? naturalSize.height : naturalSize.width;
    const effH = rotSwapped ? naturalSize.width : naturalSize.height;
    return Math.max(w / effW, h / effH);
  })();

  return createPortal(
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100010] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[94vh] overflow-y-auto flex flex-col">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Camera className="h-5 w-5 text-blue-400 shrink-0" />
            <div>
              <h3 className="font-black text-sm">
                {isRecipientBack
                  ? (isAr ? 'التقاط وتأطير ظهر بطاقة المستلم (اختياري)' : 'Capture & Frame Recipient ID — Back Side')
                  : isRecipientId
                  ? (isAr ? 'التقاط وتأطير وجه بطاقة المستلم (اختياري)' : 'Capture & Frame Recipient ID — Front Side')
                  : (isAr ? 'التقاط وتأطير صورة الشيك داخل الإطار' : 'Capture & Frame Cheque Image')}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isRecipientBack
                  ? (isAr
                      ? `اضبط ظهر بطاقة الرقم القومي للمستلم داخل الإطار القياسي (${aspectLabel})`
                      : `Align the back side of the recipient ID card inside the standard ${aspectLabel} frame`)
                  : isRecipientId
                  ? (isAr
                      ? `اضبط وجه بطاقة الرقم القومي للمستلم داخل الإطار القياسي (${aspectLabel})`
                      : `Align the front side of the recipient ID card inside the standard ${aspectLabel} frame`)
                  : (isAr
                      ? `اضبط حدود الشيك داخل الإطار القياسي (${aspectLabel}) لوضعه في إذن الاستلام وحفظه في الأرشيف`
                      : `Align the cheque inside the predefined ${aspectLabel} frame for the receipt printout & archive`)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg hover:bg-white/15 text-slate-300 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {cameraError && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
              <span>{cameraError}</span>
            </div>
          )}

          {/* Mode: Choose Capture Source */}
          {mode === 'choose' && (
            <div className="space-y-4">
              <div
                style={{ aspectRatio: `${targetAspect} / 1` }}
                className="w-full rounded-2xl border-2 border-dashed border-blue-300 bg-slate-50 flex flex-col items-center justify-center p-6 text-center gap-4 relative"
              >
                {/* Corner alignment brackets */}
                <span className="absolute top-3 start-3 w-5 h-5 border-t-2 border-s-2 border-blue-600 rounded-ts" />
                <span className="absolute top-3 end-3 w-5 h-5 border-t-2 border-e-2 border-blue-600 rounded-te" />
                <span className="absolute bottom-3 start-3 w-5 h-5 border-b-2 border-s-2 border-blue-600 rounded-bs" />
                <span className="absolute bottom-3 end-3 w-5 h-5 border-b-2 border-e-2 border-blue-600 rounded-be" />

                <div className="space-y-1">
                  <p className="font-extrabold text-sm text-slate-800">
                    {isRecipientBack
                      ? (isAr ? `إطار ظهر البطاقة القياسي (${aspectLabel})` : `ID Card Back Frame (${aspectLabel})`)
                      : isRecipientId
                      ? (isAr ? `إطار وجه البطاقة القياسي (${aspectLabel})` : `ID Card Front Frame (${aspectLabel})`)
                      : (isAr ? `منطقة إطار الشيك القياسي (${aspectLabel})` : `Predefined Cheque Capture Frame (${aspectLabel})`)}
                  </p>
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'التقط صورة بالكاميرا مباشرة أو اختر صورة من جهازك ثم اسحبها وكبّرها داخل الإطار'
                      : 'Take a photo with your camera or upload an existing image, then pan/zoom inside the frame'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={startLiveCamera}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                  >
                    <Camera className="h-4 w-4" />
                    <span>{isAr ? 'فتح الكاميرا المباشرة' : 'Open Live Camera'}</span>
                  </button>

                  <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-extrabold cursor-pointer shadow-2xs">
                    <Upload className="h-4 w-4 text-blue-600" />
                    <span>{isAr ? 'اختيار صورة / كاميرا الهاتف' : 'Upload / Mobile Camera'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFilePicked(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Mode: Live Camera Stream preserving exact sensor aspect ratio */}
          {mode === 'camera' && (
            <div className="space-y-3">
              <div
                style={{ aspectRatio: `${videoSize.width} / ${videoSize.height}` }}
                className="relative w-full max-h-[60vh] mx-auto bg-black rounded-2xl overflow-hidden flex items-center justify-center"
              >
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-contain"
                />
                {/* Dimmed mask with glowing 2.15:1 target frame */}
                <div className="absolute inset-0 flex items-center justify-center p-5 pointer-events-none">
                  <div
                    style={{ aspectRatio: `${targetAspect} / 1` }}
                    className="w-full max-w-[92%] border-2 border-blue-400 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.58)] relative"
                  >
                    <span className="absolute -top-6 start-1/2 -translate-x-1/2 bg-brand-600 text-white text-[10px] font-extrabold px-2.5 py-0.5 rounded-full whitespace-nowrap">
                      {isRecipientId
                        ? (isAr ? 'ضع البطاقة داخل هذا الإطار' : 'Place ID card inside this frame')
                        : (isAr ? 'ضع الشيك داخل هذا الإطار' : 'Place cheque inside this frame')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setMode('choose');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  {isAr ? 'رجوع' : 'Back'}
                </button>
                <button
                  type="button"
                  onClick={snapFromCamera}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-xs cursor-pointer"
                >
                  <Camera className="h-4 w-4" />
                  <span>{isAr ? 'التقاط الصورة الآن' : 'Capture Frame Now'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Mode: Interactive Pan / Zoom / Rotate Cropper inside Predefined 2.15:1 Frame */}
          {mode === 'crop' && sourceImgUrl && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Move className="h-3.5 w-3.5 text-blue-600" />
                  <span>
                    {isRecipientId
                      ? (isAr
                          ? 'اسحب الصورة بالماوس أو الإصبع لضبط البطاقة داخل الإطار'
                          : 'Drag image to center the ID card inside the frame')
                      : (isAr
                          ? 'اسحب الصورة بالماوس أو الإصبع لضبط الشيك داخل الإطار'
                          : 'Drag image to center the cheque inside the frame')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setRotationDeg(0);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="text-blue-700 hover:underline font-extrabold cursor-pointer inline-flex items-center gap-1"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                </button>
              </div>

              <div
                ref={frameBoxRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{ aspectRatio: `${targetAspect} / 1`, touchAction: 'none' }}
                className="relative w-full bg-slate-900 rounded-xl overflow-hidden border-2 border-blue-600 select-none cursor-grab active:cursor-grabbing"
              >
                <img
                  src={sourceImgUrl}
                  alt={isRecipientId ? 'Recipient ID frame preview' : 'Cheque frame preview'}
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    maxWidth: 'none',
                    maxHeight: 'none',
                    width: `${naturalSize.width || 1000}px`,
                    height: `${naturalSize.height || 500}px`,
                    transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) rotate(${rotationDeg}deg) scale(${previewBaseScale * zoom})`,
                    transformOrigin: 'center center',
                  }}
                />
                {/* Rule-of-thirds / corner overlay guide */}
                <div className="absolute inset-0 pointer-events-none border border-white/40">
                  <div className="absolute top-2 start-2 w-4 h-4 border-t-2 border-s-2 border-white" />
                  <div className="absolute top-2 end-2 w-4 h-4 border-t-2 border-e-2 border-white" />
                  <div className="absolute bottom-2 start-2 w-4 h-4 border-b-2 border-s-2 border-white" />
                  <div className="absolute bottom-2 end-2 w-4 h-4 border-b-2 border-e-2 border-white" />
                </div>
              </div>

              {/* Transform Controls: Zoom, 90° Rotate, Fine Tilt */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <ZoomOut className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <input
                    type="range"
                    min="0.5"
                    max="3"
                    step="0.05"
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                    className="flex-1 accent-blue-600"
                  />
                  <ZoomIn className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <span className="font-mono font-bold text-slate-700 w-10 text-end">
                    {zoom.toFixed(1)}x
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setRotationDeg((d) => d - 90)}
                      title={isAr ? 'تدوير 90° يسار' : 'Rotate -90°'}
                      className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotationDeg((d) => d + 90)}
                      title={isAr ? 'تدوير 90° يمين' : 'Rotate +90°'}
                      className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-1">
                    <span className="text-[10px] font-bold text-slate-500 shrink-0">
                      {isAr ? 'ميل:' : 'Tilt:'}
                    </span>
                    <input
                      type="range"
                      min="-180"
                      max="180"
                      step="1"
                      value={rotationDeg}
                      onChange={(e) => setRotationDeg(Number(e.target.value))}
                      className="flex-1 accent-blue-600"
                    />
                    <span className="font-mono text-[10px] font-bold text-slate-700 w-8 text-end">
                      {rotationDeg}°
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setSourceImgUrl('');
                    setMode('choose');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  {isAr ? 'تغيير الصورة' : 'Choose Another'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleConfirmCrop}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>
                    {isSaving
                      ? (isAr ? 'جاري الحفظ...' : 'Saving...')
                      : isRecipientBack
                        ? (isAr ? 'اعتماد وحفظ ظهر البطاقة' : 'Confirm & Save ID Back')
                        : isRecipientId
                        ? (isAr ? 'اعتماد وحفظ وجه البطاقة' : 'Confirm & Save ID Front')
                        : (isAr ? 'اعتماد الإطار وحفظ صورة الشيك' : 'Confirm Frame & Attach Cheque')}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
