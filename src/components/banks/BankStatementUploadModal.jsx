import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FileText,
  Info,
  Scale,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../../firebase';
import {
  computeErpBalanceAsOfDate,
  getAccountDisplayName,
  inferBankGroup,
  resolveBankGroupBrand,
} from '../../utils/bankEngine';
import {
  MAX_BANK_STATEMENT_PDF_BYTES,
  saveBankStatementWithPdf,
} from '../../utils/bankStatementStorage';
import BankGroupAvatar from './BankGroupAvatar';

function formatMoney(n) {
  return Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getMonthPreset(offsetMonths = 0) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + offsetMonths;
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

export default function BankStatementUploadModal({
  isOpen,
  onClose,
  bankAccount = {},
  bankConfig = {},
  bankTransactions = [],
  existingStatements = [],
  editingStatement = null,
  seedDates = null, // { periodStart, periodEnd }
  currentUser = {},
  onSaved = () => {},
  isAr = true,
}) {
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);
  const titleId = useId();

  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [closingBalanceInput, setClosingBalanceInput] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Reset form when opened or switching target record
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setSelectedFile(null);

    if (editingStatement) {
      setPeriodStart(editingStatement.periodStart || '');
      setPeriodEnd(editingStatement.periodEnd || '');
      setClosingBalanceInput(
        editingStatement.statementClosingBalance !== undefined
          ? String(editingStatement.statementClosingBalance)
          : ''
      );
      setNotes(editingStatement.notes || '');
      return;
    }

    const thisMonth = getMonthPreset(0);
    const startVal = seedDates?.periodStart || thisMonth.start;
    let endVal = seedDates?.periodEnd || thisMonth.end;
    if (startVal && (!endVal || endVal < startVal)) {
      const [yy, mm] = startVal.split('-').map(Number);
      if (yy && mm) {
        endVal = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
      } else {
        endVal = startVal;
      }
    }
    setPeriodStart(startVal);
    setPeriodEnd(endVal);
    setClosingBalanceInput('');
    setNotes('');
  }, [isOpen, editingStatement, seedDates]);

  // Sync native <dialog> showModal / close
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
    return undefined;
  }, [isOpen]);

  // Light-dismiss fallback for browsers without closedBy
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined;
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const bankGroup = inferBankGroup(bankAccount);
  const brand = resolveBankGroupBrand(bankGroup, bankConfig);

  const overlappingStatements = useMemo(() => {
    if (!periodStart || !periodEnd || periodEnd < periodStart) return [];
    return (existingStatements || []).filter((s) => {
      if (!s || s.isDeleted) return false;
      if (s.bankAccountId !== bankAccount.id) return false;
      if (editingStatement && s.id === editingStatement.id) return false;
      return s.periodStart <= periodEnd && s.periodEnd >= periodStart;
    });
  }, [existingStatements, bankAccount.id, editingStatement, periodStart, periodEnd]);

  const erpAsOf = useMemo(
    () => computeErpBalanceAsOfDate(bankAccount, bankTransactions, periodEnd),
    [bankAccount, bankTransactions, periodEnd]
  );

  const parsedClosing =
    closingBalanceInput.trim() === '' ? null : Number(closingBalanceInput);
  const variance =
    parsedClosing !== null && Number.isFinite(parsedClosing)
      ? Number((parsedClosing - erpAsOf.erpAsOfBalance).toFixed(2))
      : null;
  const isMatched = variance !== null && Math.abs(variance) < 0.01;

  const handleFileChange = (e) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = String(file.name || '').toLowerCase();
    if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
      setErrorMsg(
        isAr
          ? 'يرجى اختيار ملف PDF فقط لكشف الحساب البنكي.'
          : 'Only PDF (.pdf) files are accepted for bank statements.'
      );
      return;
    }
    if (file.size > MAX_BANK_STATEMENT_PDF_BYTES) {
      setErrorMsg(
        isAr
          ? `حجم الملف (${(file.size / (1024 * 1024)).toFixed(2)} MB) يتجاوز الحد الأقصى (5 MB).`
          : `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 5 MB limit.`
      );
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!periodStart || !periodEnd) {
      setErrorMsg(isAr ? 'يرجى تحديد بداية ونهاية الفترة.' : 'Please select both start and end dates.');
      return;
    }
    if (periodEnd < periodStart) {
      setErrorMsg(
        isAr ? 'تاريخ نهاية الفترة لا يمكن أن يكون قبل البداية.' : 'Period end date cannot precede start date.'
      );
      return;
    }
    if (parsedClosing === null || !Number.isFinite(parsedClosing)) {
      setErrorMsg(
        isAr
          ? 'يرجى إدخال الرصيد الختامي كما ورد في كشف الحساب.'
          : 'Please enter the statement closing balance.'
      );
      return;
    }
    if (!editingStatement && !selectedFile) {
      setErrorMsg(isAr ? 'يرجى إرفاق ملف كشف الحساب PDF.' : 'Please attach the PDF statement file.');
      return;
    }

    setIsSaving(true);
    try {
      const saved = await saveBankStatementWithPdf({
        db,
        existingStatement: editingStatement,
        bankAccount,
        periodStart,
        periodEnd,
        statementClosingBalance: parsedClosing,
        erpBalanceAtSave: erpAsOf.erpAsOfBalance,
        notes,
        pdfFile: selectedFile,
        currentUser,
      });
      onSaved(saved);
      dialogRef.current?.close();
    } catch (err) {
      setErrorMsg(err?.message || (isAr ? 'تعذر حفظ كشف الحساب.' : 'Failed to save statement.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      dir={isAr ? 'rtl' : 'ltr'}
      className="m-auto w-[min(660px,calc(100vw-1.5rem))] max-h-[90dvh] rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl p-0 overflow-hidden open:flex open:flex-col"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-900 text-white shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="md" />
          <div className="min-w-0">
            <h1 id={titleId} className="text-sm sm:text-base font-black truncate">
              {editingStatement
                ? isAr
                  ? 'تعديل كشف حساب بنكي (PDF)'
                  : 'Edit Bank Statement (PDF)'
                : isAr
                  ? 'رفع كشف حساب بنكي جديد (PDF)'
                  : 'Upload Bank Statement (PDF)'}
            </h1>
            <div className="text-[11px] text-slate-300 truncate flex items-center gap-2">
              <span>{getAccountDisplayName(bankAccount, isAr)}</span>
              <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px]">
                {bankAccount.currency || 'EGP'}
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={isAr ? 'إغلاق' : 'Close'}
          className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Quick Period Presets */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-blue-600" />
              <span>{isAr ? 'الفترة التي يغطيها كشف الحساب' : 'Statement Coverage Period'}</span>
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const p = getMonthPreset(0);
                  setPeriodStart(p.start);
                  setPeriodEnd(p.end);
                }}
                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-[11px] font-bold text-slate-700 hover:text-blue-700 border border-slate-200 transition cursor-pointer"
              >
                {isAr ? 'الشهر الحالي' : 'This Month'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = getMonthPreset(-1);
                  setPeriodStart(p.start);
                  setPeriodEnd(p.end);
                }}
                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-[11px] font-bold text-slate-700 hover:text-blue-700 border border-slate-200 transition cursor-pointer"
              >
                {isAr ? 'الشهر الماضي' : 'Last Month'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                {isAr ? 'من تاريخ *' : 'From Date *'}
              </span>
              <input
                type="date"
                required
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                {isAr ? 'إلى تاريخ *' : 'To Date (Period End) *'}
              </span>
              <input
                type="date"
                required
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Overlap Info Notice (Non-blocking) */}
        {overlappingStatements.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-[11px] text-sky-900">
            <Info className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-extrabold">
                {isAr
                  ? `تتداخل هذه الفترة مع ${overlappingStatements.length} كشف حساب مسجل مسبقاً (مسموح):`
                  : `Overlaps with ${overlappingStatements.length} existing statement(s) (allowed):`}
              </span>
              <div className="font-mono text-[10px] mt-0.5 text-sky-800">
                {overlappingStatements
                  .slice(0, 3)
                  .map((s) => `${s.periodStart} → ${s.periodEnd}`)
                  .join(' • ')}
              </div>
            </div>
          </div>
        )}

        {/* Statement Closing Balance + Live As-Of ERP Comparison */}
        <div className="space-y-2.5">
          <div>
            <label className="text-xs font-extrabold text-slate-700 block mb-1">
              {isAr
                ? `الرصيد الختامي بنهاية الفترة (${periodEnd || '...'}) حسب كشف البنك *`
                : `Closing Balance as of ${periodEnd || '...'} (Per Bank Statement) *`}
            </label>
            <input
              type="number"
              step="0.01"
              required
              placeholder="0.00"
              value={closingBalanceInput}
              onChange={(e) => setClosingBalanceInput(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-600 flex items-center gap-1.5">
                <Scale className="h-3.5 w-3.5 text-indigo-600" />
                <span>
                  {isAr
                    ? `رصيد النظام الدفتري المنفذ حتى ${periodEnd || 'اليوم'}:`
                    : `ERP Cleared Book Balance (as of ${periodEnd || 'today'}):`}
                </span>
              </span>
              <span className="font-mono font-black text-slate-900">
                {formatMoney(erpAsOf.erpAsOfBalance)} {bankAccount.currency || 'EGP'}
              </span>
            </div>

            {erpAsOf.postPeriodDoneCount > 0 && (
              <div className="text-[10px] text-slate-500">
                {isAr
                  ? `(تم استبعاد ${erpAsOf.postPeriodDoneCount} حركة منفذة بعد تاريخ ${periodEnd} للوصول لرصيد التاريخ التاريخي)`
                  : `(Adjusted for ${erpAsOf.postPeriodDoneCount} transaction(s) cleared after ${periodEnd})`}
              </div>
            )}

            {variance !== null && (
              <div
                className={`flex items-center justify-between rounded-xl px-3 py-2 border text-xs font-extrabold ${
                  isMatched
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {isMatched ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                  )}
                  <span>
                    {isMatched
                      ? isAr
                        ? 'مطابق تماماً لرصيد النظام'
                        : 'Matched with ERP Balance'
                      : isAr
                        ? 'الفرق (كشف البنك − النظام):'
                        : 'Variance (Statement − ERP):'}
                  </span>
                </span>
                <span className="font-mono">
                  {variance > 0 ? `+${formatMoney(variance)}` : formatMoney(variance)}{' '}
                  {bankAccount.currency || 'EGP'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* PDF Upload Box */}
        <div className="space-y-1.5">
          <label className="text-xs font-extrabold text-slate-700 block">
            {isAr
              ? 'ملف كشف الحساب البنكي (PDF — حتى 5 ميجابايت)'
              : 'Bank Statement PDF File (Up to 5 MB)'}{' '}
            {!editingStatement && '*'}
          </label>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-2xl border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-blue-50/40 px-4 py-4 flex items-center justify-between gap-3 transition cursor-pointer text-start"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2.5 rounded-xl bg-white border border-slate-200 shadow-2xs shrink-0">
                {selectedFile || editingStatement?.fileName ? (
                  <FileText className="h-5 w-5 text-rose-600" />
                ) : (
                  <Upload className="h-5 w-5 text-blue-600" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-slate-800 truncate">
                  {selectedFile
                    ? selectedFile.name
                    : editingStatement?.fileName
                      ? editingStatement.fileName
                      : isAr
                        ? 'اضغط لاختيار ملف PDF لكشف الحساب...'
                        : 'Click to select PDF bank statement...'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(1)} KB`
                    : editingStatement?.fileSizeBytes
                      ? `${(editingStatement.fileSizeBytes / 1024).toFixed(1)} KB • ${
                          isAr ? 'اضغط لاستبدال الملف الحالي' : 'Click to replace current PDF'
                        }`
                      : isAr
                        ? 'يدعم الضغط والتجزئة التلقائية حتى 5 MB'
                        : 'Auto-compressed & chunked storage up to 5 MB'}
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0">
              {isAr ? 'استعراض' : 'Browse'}
            </span>
          </button>
        </div>

        {/* Optional Notes */}
        <div>
          <label className="text-xs font-extrabold text-slate-700 block mb-1">
            {isAr ? 'ملاحظات (اختياري)' : 'Notes (Optional)'}
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              isAr
                ? 'مثال: شيكات قيد التحصيل بنهاية الشهر، عمولات بنكية غير مقيدة...'
                : 'e.g. Cheques in transit at month end, unposted bank fees...'
            }
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => dialogRef.current?.close()}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-xs font-extrabold text-white shadow-xs transition cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>
              {isSaving
                ? isAr
                  ? 'جاري الرفع والحفظ...'
                  : 'Uploading & Saving...'
                : editingStatement
                  ? isAr
                    ? 'حفظ التعديلات'
                    : 'Save Changes'
                  : isAr
                    ? 'رفع وحفظ الكشف'
                    : 'Upload & Save Statement'}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
