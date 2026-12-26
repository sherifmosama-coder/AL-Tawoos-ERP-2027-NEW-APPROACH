import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import { db, fileToDataUrl } from '../../firebase';
import { Paperclip, Upload, Eye, Trash2, X, FileText, FileImage } from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import AttachmentViewerModal from '../AttachmentViewerModal';
import { useNotification } from '../../context/NotificationContext';
import { OPENING_RECORDS_COLLECTION } from '../../utils/openingBalancesSchema';

/**
 * Downscales large images client-side (max 1600px, JPEG 0.8) so mobile camera photos
 * fit comfortably inside Firestore's 800KB attachment limit.
 */
async function prepareAttachmentFile(file) {
  if (!file) return null;
  if (file.type?.startsWith('image/') && file.size > 650 * 1024 && typeof document !== 'undefined') {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        try {
          const maxDim = 1600;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);
          URL.revokeObjectURL(objUrl);
          if (approxBytes > 800 * 1024) {
            reject(new Error('Image is still larger than 800 KB after compression. Please choose a smaller file.'));
            return;
          }
          resolve({
            name: file.name.replace(/\.\w+$/, '.jpg'),
            size: `${(approxBytes / 1024).toFixed(1)} KB`,
            type: 'image/jpeg',
            url: dataUrl,
            uploadedAt: new Date().toISOString(),
          });
        } catch (err) {
          URL.revokeObjectURL(objUrl);
          reject(err);
        }
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(objUrl);
        reject(err);
      };
      img.src = objUrl;
    });
  }
  return fileToDataUrl(file);
}

/**
 * Universal Tab Attachments button & modal shown in OpeningSessionBar for ALL 10 tabs.
 * Stores each file as its own `opening_balance_records` doc (`recordKind: 'tab_attachment'`)
 * so tabs have unlimited attachments with zero 1MB doc limit and zero firestore.rules changes.
 */
export default function OpeningTabAttachmentsButton({
  tab,
  currentUser,
  isAr = true,
  isLocked = false,
}) {
  const { showAlert, showConfirm, showToast } = useNotification();
  const fileInputRef = useRef(null);

  const [isOpen, setIsOpen] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [previewAtt, setPreviewAtt] = useState(null);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  useEffect(() => {
    if (!tab?.id) return undefined;
    const q = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', tab.id)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((d) => d.recordKind === 'tab_attachment' && !d.isDeleted)
          .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
        setAttachments(list);
      },
      (err) => console.warn('Could not load tab attachments:', err?.message)
    );
    return () => unsub();
  }, [tab?.id]);

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || isLocked) return;

    setUploading(true);
    try {
      let uploadedCount = 0;
      for (const file of files) {
        const prepared = await prepareAttachmentFile(file);
        if (!prepared) continue;
        const key = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const docId = `OBATT-${tab.id}-${key}`;
        await setDoc(doc(db, OPENING_RECORDS_COLLECTION, docId), {
          tabId: tab.id,
          recordKind: 'tab_attachment',
          entityId: docId,
          name: prepared.name,
          size: prepared.size,
          type: prepared.type || '',
          url: prepared.url,
          note: noteInput.trim().slice(0, 200),
          uploadedBy: actorId,
          uploadedByName: actorName,
          uploadedAt: new Date().toISOString(),
          updatedBy: actorId,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
          isDeleted: false,
        });
        uploadedCount += 1;
      }
      setNoteInput('');
      if (uploadedCount > 0) {
        showToast(
          isAr ? `تم رفع ${uploadedCount} مرفق بنجاح` : `Uploaded ${uploadedCount} attachment(s)`
        );
      }
    } catch (err) {
      console.error('Attachment upload failed:', err);
      showAlert({
        title: isAr ? 'فشل الرفع' : 'Upload Failed',
        message: err?.message || 'Could not upload file.',
        variant: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (att) => {
    if (isLocked) return;
    const ok = await showConfirm({
      title: isAr ? 'حذف المرفق' : 'Delete File',
      message: isAr ? `هل تريد حذف "${att.name}"؟` : `Remove "${att.name}"?`,
      confirmLabel: isAr ? 'حذف' : 'Remove',
      cancelLabel: isAr ? 'إلغاء' : 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await setDoc(
        doc(db, OPENING_RECORDS_COLLECTION, att.id),
        {
          tabId: tab.id,
          recordKind: 'tab_attachment',
          isDeleted: true,
          updatedBy: actorId,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(isAr ? 'تم حذف المرفق' : 'Attachment removed');
    } catch (err) {
      showAlert({
        title: isAr ? 'فشل الحذف' : 'Delete Failed',
        message: err?.message || 'Could not delete attachment.',
        variant: 'error',
      });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={isAr ? 'المرفقات' : 'Attachments'}
        title={isAr ? 'مرفقات التبويب (صور / PDF)' : 'Tab attachments (images / PDF)'}
        className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
          attachments.length > 0
            ? 'bg-brand-50 border-brand-200 text-brand-700 hover:bg-brand-100'
            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
        }`}
      >
        <Paperclip className="w-3.5 h-3.5" />
        <span>{isAr ? 'مرفقات' : 'Files'}</span>
        {attachments.length > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-brand-600 text-white font-mono text-[10px] font-black leading-tight">
            {attachments.length}
          </span>
        )}
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isAr ? 'مرفقات التبويب' : 'Tab Attachments'}
            dir={isAr ? 'rtl' : 'ltr'}
            className="fixed inset-0 z-[115] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          >
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
                <div
                  className="flex items-center gap-2.5 min-w-0"
                  title={
                    isAr
                      ? `مرفقات تبويب ${tab?.labelAr || tab?.id}`
                      : `Attachments for ${tab?.labelEn || tab?.id}`
                  }
                >
                  <Paperclip className="w-4 h-4 text-sky-300 shrink-0" />
                  <h3 className="text-sm font-black truncate">
                    {isAr
                      ? `مرفقات • ${tab?.shortLabelAr || tab?.id}`
                      : `Files • ${tab?.shortLabelEn || tab?.id}`}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  title={isAr ? 'إغلاق' : 'Close'}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-4">
                {!isLocked && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder={isAr ? 'وصف مختصر...' : 'Short note...'}
                      title={
                        isAr
                          ? 'وصف مختصر للمرفق (اختياري)'
                          : 'Optional short label or note for attachment'
                      }
                      className="w-full h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:border-brand-600 outline-none"
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.pdf"
                      multiple
                      className="hidden"
                      onChange={handleFilesSelected}
                    />
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      title={
                        isAr
                          ? 'رفع صور أو ملفات PDF (الحد الأقصى 800KB لكل ملف)'
                          : 'Upload images or PDFs (max 800KB per file)'
                      }
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-black transition cursor-pointer"
                    >
                      {uploading ? (
                        <PeacockLoader size="xxs" inline variant="white" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>
                        {uploading
                          ? isAr ? 'جاري الرفع...' : 'Uploading...'
                          : isAr ? 'رفع ملفات' : 'Upload Files'}
                      </span>
                    </button>
                  </div>
                )}

                {attachments.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400 font-semibold border border-dashed border-slate-200 rounded-xl">
                    {isAr ? 'لا توجد مرفقات بعد' : 'No attachments yet'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {attachments.map((att) => {
                      const isImg =
                        String(att.type || '').startsWith('image/') ||
                        String(att.url || '').startsWith('data:image/');
                      return (
                        <div
                          key={att.id}
                          className="p-2.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 text-brand-600 flex items-center justify-center shrink-0">
                              {isImg ? <FileImage className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-slate-800 truncate">{att.name}</div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400">
                                <CopyableCode code={att.id} />
                                <span className="truncate">
                                  {att.size || ''}{att.uploadedByName ? ` • ${att.uploadedByName}` : ''}
                                  {att.note ? ` — ${att.note}` : ''}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewAtt(att)}
                              aria-label={isAr ? 'معاينة' : 'Preview'}
                              title={isAr ? 'معاينة' : 'Preview'}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-brand-700 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {!isLocked && (
                              <button
                                type="button"
                                onClick={() => handleDelete(att)}
                                aria-label={isAr ? 'حذف' : 'Delete'}
                                title={isAr ? 'حذف' : 'Delete'}
                                className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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
        )}

      <AttachmentViewerModal
        attachment={previewAtt}
        recordAttachments={attachments}
        isOpen={Boolean(previewAtt)}
        onClose={() => setPreviewAtt(null)}
      />
    </>
  );
}
