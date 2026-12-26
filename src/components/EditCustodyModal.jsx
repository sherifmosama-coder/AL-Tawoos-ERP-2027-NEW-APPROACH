import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import SplitUploadQrButton from './SplitUploadQrButton';
import { useTranslation } from 'react-i18next';
import {
  X,
  Wallet,
  Save,
  AlertTriangle,
  FileText,
  Paperclip,
  Trash2,
  Hash,
  Copy,
  Check,
  ShieldCheck
} from 'lucide-react';
import { updateCustodyOrAdvanceRecord } from '../utils/cashLedgerEngine.js';
import { fileToDataUrl } from '../firebase.js';
import SearchableSelect from './SearchableSelect.jsx';
import CopyableCode from './CopyableCode';

export default function EditCustodyModal({
  item,
  isOpen,
  onClose,
  currentUser,
  workersList = [],
  onSuccess
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const [workerId, setWorkerId] = useState('');
  const [notes, setNotes] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [signedDocument, setSignedDocument] = useState(null);
  const [reason, setReason] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (item) {
      setWorkerId(item.workerId || '');
      setNotes(item.notes || '');
      setAttachments(Array.isArray(item.attachments) ? [...item.attachments] : []);
      setSignedDocument(item.signedDocument || null);
      setReason('');
      setErrorMsg('');
    }
  }, [item]);

  const workerOptions = useMemo(() => {
    return workersList.map((w) => ({
      value: w.id,
      label: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
      sublabel: w.role || (isAr ? 'عامل' : 'Worker')
    }));
  }, [workersList, isAr]);

  if (!isOpen || !item) return null;

  const handleCopyId = () => {
    if (!item.id) return;
    navigator.clipboard.writeText(item.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setIsUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const fileData = await fileToDataUrl(file);
        if (fileData) uploaded.push(fileData);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      console.error('File upload error:', err);
    } finally {
      if (e.target) e.target.value = '';
      setIsUploading(false);
    }
  };

  const handleSignedDocUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const fileData = await fileToDataUrl(file);
      if (fileData) {
        setSignedDocument({
          ...fileData,
          isSignedAcknowledgement: true,
          uploadedAt: new Date().toISOString()
        });
      }
    } catch (err) {
      console.error('Signed doc upload error:', err);
    } finally {
      if (e.target) e.target.value = '';
      setIsUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال سبب التعديل للرقابة المالية' : 'Please provide reason for edit');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const selectedWorker = workersList.find((w) => w.id === workerId);
      const workerName = isAr
        ? (selectedWorker?.nameAr || selectedWorker?.name || workerId)
        : (selectedWorker?.name || selectedWorker?.nameAr || workerId);

      // Merge signedDocument into attachments if present
      const finalAttachments = [...attachments];
      if (signedDocument && !finalAttachments.some((a) => a.url === signedDocument.url || a.dataUrl === signedDocument.dataUrl)) {
        finalAttachments.push(signedDocument);
      }

      await updateCustodyOrAdvanceRecord({
        recordId: item.id,
        workerId: item.workerId,
        newWorkerId: workerId !== item.workerId ? workerId : null,
        newWorkerName: workerId !== item.workerId ? workerName : null,
        notes,
        attachments: finalAttachments,
        signedDocument,
        reason,
        currentUser
      });

      if (onSuccess) onSuccess();
      onClose();
    } catch (err) {
      setErrorMsg(err.message || (isAr ? 'فشل حفظ التعديلات' : 'Failed to save changes'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isCustody = item.type === 'custody_issue';
  const remaining = Number(item.remainingAmount) || Number(item.originalAmount) || 0;
  const original = Number(item.originalAmount) || 0;

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden my-auto ${
          isAr ? 'text-right' : 'text-left'
        }`}
      >
        {/* Header matching creation modal (issueModal) */}
        <div
          className={`px-6 py-4 text-white flex items-center justify-between shrink-0 ${
            isCustody
              ? 'bg-gradient-to-r from-amber-600 to-amber-700'
              : 'bg-gradient-to-r from-purple-600 to-purple-700'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Wallet className="h-5 w-5 text-white/90 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  className="text-sm font-extrabold"
                  title={
                    isAr
                      ? 'تعديل البيان والموظف المسؤول والمستندات الداعمة مع التوثيق الرقابي'
                      : 'Update statement notes, beneficiary worker, and supporting files with audit trail'
                  }
                >
                  {isAr
                    ? (isCustody ? 'تعديل العهدة' : 'تعديل السلفة')
                    : (isCustody ? 'Edit Custody' : 'Edit Advance')}
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/20 text-white border border-white/25">
                  {isCustody ? (isAr ? 'عهدة' : 'Custody') : (isAr ? 'سلفة' : 'Advance')}
                </span>
                <CopyableCode
                  code={item.id}
                  className="text-white/95 hover:text-white bg-white/15 px-2 py-0.5 rounded-md border border-white/25"
                  iconClassName="text-white/80"
                  title={isAr ? `نسخ الكود الموحد: ${item.id}` : `Copy SSOT ID: ${item.id}`}
                />
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={isAr ? 'إغلاق' : 'Close'}
            className="text-white/80 hover:text-white p-1 cursor-pointer transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form
          id="edit-custody-form"
          onSubmit={handleSubmit}
          className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1"
        >
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* SSOT Unique Identifier Banner (matches issueModal) */}
          <div className="p-3 bg-slate-900 text-white rounded-xl flex items-center justify-between shadow-xs gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 border ${
                  isCustody
                    ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                    : 'bg-purple-500/20 border-purple-400/40 text-purple-300'
                }`}
              >
                <Hash className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <span
                  className="text-[10px] text-slate-400 uppercase tracking-wider block font-mono"
                  title={isAr ? 'المعرف الرقمي الموحد للسند (SSOT ID)' : 'Single Source of Truth (SSOT ID)'}
                >
                  {isAr ? 'الكود الموحد' : 'SSOT ID'}
                </span>
                <CopyableCode
                  code={item.id}
                  className={`text-xs font-black ${
                    isCustody ? 'text-amber-300 hover:text-amber-200' : 'text-purple-300 hover:text-purple-200'
                  }`}
                  iconClassName={isCustody ? 'text-amber-400' : 'text-purple-400'}
                  title={isAr ? 'نسخ المعرف الموحد' : 'Copy SSOT ID'}
                />
              </div>
            </div>
          </div>

          {/* Amount Overview Card (Fixed / Audited) */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
            <div>
              <span
                className="text-[11px] text-slate-500 block font-semibold"
                title={isAr ? 'القيمة الأصلية للصرف' : 'Original Disbursed'}
              >
                {isAr ? 'الأصل:' : 'Original:'}
              </span>
              <span className="font-mono font-bold text-slate-800 text-sm">
                {original.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
              </span>
            </div>
            <div className="text-end">
              <span
                className="text-[11px] text-slate-500 block font-semibold"
                title={isAr ? 'الرصيد المعلق المتبقي' : 'Remaining Balance'}
              >
                {isAr ? 'المتبقي:' : 'Remaining:'}
              </span>
              <span
                className={`font-mono font-black text-sm ${
                  isCustody ? 'text-amber-700' : 'text-purple-700'
                }`}
              >
                {remaining.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
              </span>
            </div>
          </div>

          {/* Beneficiary Worker Selector */}
          <div>
            <label
              className="block font-bold text-slate-700 mb-1"
              title={isAr ? 'الموظف / صاحب العهدة' : 'Beneficiary Worker / Staff Member'}
            >
              {isAr ? 'المستفيد *' : 'Beneficiary *'}
            </label>
            <SearchableSelect
              options={workerOptions}
              value={workerId}
              onChange={(val) => setWorkerId(val)}
              placeholder={isAr ? 'اختر المستفيد...' : 'Select staff...'}
              isAr={isAr}
              className="w-full font-bold"
            />
            {workerId !== item.workerId && (
              <p
                className="text-[10px] text-amber-700 font-bold mt-1 flex items-center gap-1"
                title={
                  isAr
                    ? 'سيتم نقل رصيد هذه العهدة إلى الموظف الجديد في كشف الحساب.'
                    : 'Custody ledger balance will be reassigned to the selected worker.'
                }
              >
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>{isAr ? 'سيُنقل الرصيد للمستفيد الجديد' : 'Balance will be reassigned'}</span>
              </p>
            )}
          </div>

          {/* Description & Purpose Notes */}
          <div>
            <label
              className="block font-bold text-slate-700 mb-1"
              title={isAr ? 'البيان والغرض من الصرف' : 'Statement Purpose & Notes'}
            >
              {isAr ? 'البيان والغرض' : 'Notes'}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isCustody
                  ? (isAr ? 'مثال: عهدة صيانة خط 1 وشراء مستلزمات' : 'e.g. Line 1 maintenance supplies')
                  : (isAr ? 'مثال: سلفة زواج أو علاج تخصم من راتب الشهر' : 'e.g. Personal advance deducted from salary')
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none"
            />
          </div>

          {/* Signed Document Section (matching issueModal theme color) */}
          <div
            className={`p-3 border rounded-xl space-y-2 ${
              isCustody
                ? 'bg-amber-50/50 border-amber-200'
                : 'bg-purple-50/50 border-purple-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="font-extrabold text-slate-800 text-xs flex items-center gap-1.5"
                title={isAr ? 'إقرار الاستلام والتعهد الموقع من المستفيد' : 'Signed Beneficiary Acknowledgment'}
              >
                <ShieldCheck className={`h-4 w-4 ${isCustody ? 'text-amber-700' : 'text-purple-700'}`} />
                <span>{isAr ? 'الإقرار الموقع' : 'Signed Doc'}</span>
              </span>
              <SplitUploadQrButton
                isAr={isAr}
                size="sm"
                variant="primary"
                accept="image/*,application/pdf"
                label={
                  signedDocument
                    ? (isAr ? 'استبدال الإقرار' : 'Replace Doc')
                    : (isAr ? 'رفع الإقرار' : 'Upload Doc')
                }
                sessionLabel={isAr ? 'إقرار الاستلام الموقع' : 'Signed Custody Acknowledgment'}
                currentUser={currentUser}
                onFileSelect={(f) => handleSignedDocUpload({ target: { files: [f], value: '' } })}
                className="min-w-[150px]"
              />
            </div>
            {signedDocument ? (
              <div
                className={`flex items-center justify-between p-2 bg-white rounded-lg border text-[11px] ${
                  isCustody ? 'border-amber-200' : 'border-purple-200'
                }`}
              >
                <div className="flex items-center gap-1.5 truncate max-w-[280px]">
                  <FileText className={`h-3.5 w-3.5 shrink-0 ${isCustody ? 'text-amber-600' : 'text-purple-600'}`} />
                  <span className="font-bold text-slate-800 truncate">
                    {signedDocument.name || (isAr ? 'إقرار موقع' : 'Signed Document')}
                  </span>
                </div>
                <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 shrink-0">
                  {isAr ? 'مرفق' : 'Attached'}
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                {isAr ? 'لا يوجد إقرار' : 'No signed doc'}
              </p>
            )}
          </div>

          {/* General Supporting Attachments */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label
                className="block font-bold text-slate-700"
                title={isAr ? 'المستندات المؤيدة الإضافية' : 'Additional Supporting Attachments'}
              >
                {isAr ? 'مرفقات إضافية' : 'Attachments'}
              </label>
              <SplitUploadQrButton
                isAr={isAr}
                size="sm"
                multiple
                accept="image/*,application/pdf"
                label={isAr ? 'إرفاق ملفات' : 'Add Files'}
                sessionLabel={isAr ? 'مرفقات العهدة' : 'Custody Attachments'}
                currentUser={currentUser}
                onFilesSelect={(files) => handleFileUpload({ target: { files, value: '' } })}
                className="min-w-[140px]"
              />
            </div>
            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {attachments.map((a, i) => (
                  <div key={i} className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 rounded-lg text-[11px] text-slate-700 border border-slate-200">
                    <Paperclip className="h-3 w-3 text-slate-500 shrink-0" />
                    <span className="truncate max-w-[150px] font-medium">{a.name || `مستند ${i + 1}`}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer transition"
                      title={isAr ? 'حذف الملف' : 'Remove'}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">{isAr ? 'لا توجد مرفقات' : 'No attachments'}</p>
            )}
          </div>

          {/* Reason for Modification (Mandatory for Audit Trail) */}
          <div className="pt-2 border-t border-slate-200">
            <label
              className="block font-bold text-slate-800 mb-1"
              title={isAr ? 'سبب التعديل (إلزامي للرقابة والتدقيق الداخلي)' : 'Reason for Modification (Mandatory for Audit Trail)'}
            >
              {isAr ? 'سبب التعديل *' : 'Edit Reason *'}
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isAr ? 'مثال: تصحيح اسم المستفيد أو استيفاء الإقرار' : 'e.g. Corrected beneficiary / added signed doc'}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-slate-900 focus:outline-none text-xs"
            />
          </div>
        </form>

        {/* Sticky Footer matching creation modal */}
        <div className="flex items-center justify-end gap-2 px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 font-bold text-xs text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer transition"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            form="edit-custody-form"
            disabled={isSubmitting || isUploading || !reason.trim()}
            className={`px-5 py-2 font-bold text-xs rounded-xl text-white shadow-md cursor-pointer disabled:opacity-50 flex items-center gap-1.5 transition ${
              isCustody
                ? 'bg-amber-600 hover:bg-amber-500'
                : 'bg-purple-600 hover:bg-purple-500'
            }`}
          >
            <Save className="h-4 w-4" />
            <span>{isSubmitting ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ التعديلات' : 'Save Changes')}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
