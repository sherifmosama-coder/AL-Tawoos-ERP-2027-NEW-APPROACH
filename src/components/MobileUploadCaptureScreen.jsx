import React, { useEffect, useState } from 'react';
import { Camera, Upload, CheckCircle2, X, FileText } from 'lucide-react';
import { doc, onSnapshot, updateDoc, arrayUnion, serverTimestamp } from 'firebase/firestore';
import { db, fileToDataUrl } from '../firebase';
import PeacockLoader from './PeacockLoader';

/**
 * Full-screen mobile-first camera capture & file relay screen.
 * Opened via `#mobile_upload?sessionId=<id>` from any SplitUploadQrButton QR code.
 */
export default function MobileUploadCaptureScreen({ sessionId = '', isAr = true, onClose }) {
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'not_found' | 'error'
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [uploadedCount, setUploadedCount] = useState(0);

  useEffect(() => {
    if (!sessionId) {
      setStatus('not_found');
      return undefined;
    }
    const unsub = onSnapshot(
      doc(db, 'mobile_upload_sessions', sessionId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          setSession({ id: snap.id, ...data });
          setUploadedCount(Array.isArray(data.files) ? data.files.length : 0);
          setStatus('ready');
        } else {
          setStatus('not_found');
        }
      },
      (err) => {
        console.error('Failed loading mobile upload session:', err);
        setStatus('error');
      }
    );
    return () => unsub();
  }, [sessionId]);

  const handleUploadFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !sessionId) return;

    setIsUploading(true);
    setErrorMsg('');
    try {
      // Broadcast active upload state so desktop immediately shows the animated PeacockLoader
      updateDoc(doc(db, 'mobile_upload_sessions', sessionId), {
        status: 'uploading',
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      const processed = [];
      for (const f of files) {
        const res = await fileToDataUrl(f);
        if (res?.url) {
          processed.push({
            id: `mobf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: res.name || f.name,
            size: res.size,
            type: res.type || f.type || 'image/jpeg',
            url: res.url,
            uploadedAt: res.uploadedAt || new Date().toISOString(),
          });
        }
      }
      if (processed.length > 0) {
        await updateDoc(doc(db, 'mobile_upload_sessions', sessionId), {
          files: arrayUnion(...processed),
          status: 'uploaded',
          updatedAt: serverTimestamp(),
        });
      } else {
        updateDoc(doc(db, 'mobile_upload_sessions', sessionId), {
          status: 'idle',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      console.error('Mobile capture upload failed:', err);
      updateDoc(doc(db, 'mobile_upload_sessions', sessionId), {
        status: 'error',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      setErrorMsg(
        err?.message ||
          (isAr ? 'تعذر رفع الملف. حاول مرة أخرى.' : 'Upload failed. Please try again.')
      );
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[999] bg-slate-900/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-5 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-brand-50 text-brand-700 border border-brand-200 shrink-0">
              <Camera className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-900 truncate">
                {session?.label || (isAr ? 'رفع مرفق من الهاتف' : 'Upload Attachment from Mobile')}
              </h2>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                {sessionId}
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {status === 'loading' ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3">
            <PeacockLoader size="md" />
            <p className="text-xs font-bold text-slate-500">
              {isAr ? 'جاري تجهيز جلسة الرفع...' : 'Preparing upload session...'}
            </p>
          </div>
        ) : status === 'not_found' ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-sm font-black text-slate-800">
              {isAr ? 'انتهت صلاحية جلسة الرفع أو غير موجودة' : 'Upload session expired or not found'}
            </p>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'امسح رمز QR جديد من شاشة الكمبيوتر.'
                : 'Please scan a fresh QR code from your desktop screen.'}
            </p>
          </div>
        ) : status === 'error' ? (
          <div className="py-8 text-center text-xs font-bold text-rose-600">
            {isAr ? 'تعذر الاتصال بجلسة الرفع. تأكد من الاتصال بالإنترنت.' : 'Failed to connect to upload session.'}
          </div>
        ) : (
          <>
            {errorMsg && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {errorMsg}
              </div>
            )}

            {isUploading && (
              <div className="p-4 rounded-2xl bg-brand-50/70 border border-brand-200 flex flex-col items-center justify-center gap-2.5 text-center">
                <PeacockLoader size="md" />
                <p className="text-xs font-black text-brand-900">
                  {isAr ? 'جاري ضغط وإرسال المرفق إلى الكمبيوتر...' : 'Compressing & sending attachment to desktop...'}
                </p>
              </div>
            )}

            <div className="space-y-3">
              <label
                className={`w-full flex items-center justify-center gap-2.5 py-4 px-5 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-black shadow-md transition cursor-pointer ${
                  isUploading ? 'opacity-70 pointer-events-none' : ''
                }`}
              >
                {isUploading ? (
                  <PeacockLoader size="xxs" inline variant="white" />
                ) : (
                  <Camera className="w-5 h-5" />
                )}
                <span>
                  {isUploading
                    ? (isAr ? 'جاري الإرسال للكمبيوتر...' : 'Sending to desktop...')
                    : (isAr ? 'التقاط صورة بالكاميرا' : 'Take Photo with Camera')}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple={Boolean(session?.multiple)}
                  className="hidden"
                  onChange={handleUploadFiles}
                />
              </label>

              <label
                className={`w-full flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold transition cursor-pointer ${
                  isUploading ? 'opacity-70 pointer-events-none' : ''
                }`}
              >
                {isUploading ? (
                  <PeacockLoader size="xxs" inline />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{isAr ? 'اختيار صورة أو PDF من الهاتف' : 'Choose Photo or PDF'}</span>
                <input
                  type="file"
                  accept={session?.accept || 'image/*,application/pdf'}
                  multiple={Boolean(session?.multiple)}
                  className="hidden"
                  onChange={handleUploadFiles}
                />
              </label>
            </div>

            {uploadedCount > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-black text-emerald-700">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isAr
                      ? `تم إرسال ${uploadedCount} مرفق — ظاهر الآن على الكمبيوتر ✓`
                      : `${uploadedCount} file(s) sent — live on desktop ✓`}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {(session?.files || []).map((f, idx) => (
                    <div
                      key={f.id || idx}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs"
                    >
                      <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-800 truncate flex-1">{f.name}</span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">{f.size}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
