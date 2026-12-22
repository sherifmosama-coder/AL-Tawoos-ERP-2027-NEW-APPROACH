import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Camera, FileText, CreditCard, CheckCircle2, AlertCircle } from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import { tafqeetArabic } from '../utils/tafqeet';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import ChequeFrameCaptureModal from './banks/ChequeFrameCaptureModal';

function formatMoney(n) {
  return (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getAttachmentDataUrl(att) {
  return att?.dataUrl || att?.url || '';
}

export default function ConsolidatedGrnPaymentPrintSlip({
  isOpen = false,
  onClose,
  grnId = '',
  invoiceNumber = '',
  supplier = null,
  grnTotalAmount = 0,
  grnRemainingAmount = 0,
  dateGroups = [],
  currentUser = null,
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();
  const [selectedDate, setSelectedDate] = useState(() => dateGroups[0]?.paymentDate || '');
  const [slipLang, setSlipLang] = useState(isAr ? 'ar' : 'en');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [captureTarget, setCaptureTarget] = useState(null); // { kind, bankTxId, batchId, cashVoucherId, label }
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachMsg, setAttachMsg] = useState({ type: '', text: '' });
  const [localChequeImages, setLocalChequeImages] = useState({}); // { [paymentKey]: dataUrl }
  const [localIdFrontUrl, setLocalIdFrontUrl] = useState('');
  const [localIdBackUrl, setLocalIdBackUrl] = useState('');

  const slipIsAr = slipLang === 'ar';

  useEffect(() => {
    setSlipLang(isAr ? 'ar' : 'en');
  }, [isAr]);

  useEffect(() => {
    if (dateGroups.length > 0 && !dateGroups.some((g) => g.paymentDate === selectedDate)) {
      setSelectedDate(dateGroups[0].paymentDate);
    }
  }, [dateGroups, selectedDate]);

  useEffect(() => {
    if (!isOpen || !grnId) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
    const url = `${origin}/#dues_tracking?module=finance&subTab=suppliers`;
    generateQRCodeDataURL(url, { width: 120, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
  }, [isOpen, grnId]);

  const activeGroup = useMemo(
    () => dateGroups.find((g) => g.paymentDate === selectedDate) || dateGroups[0] || { paymentDate: '', payments: [] },
    [dateGroups, selectedDate]
  );

  const payments = activeGroup.payments || [];
  const totalAmount = useMemo(
    () => payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    [payments]
  );

  const chequePayments = useMemo(
    () => payments.filter((p) => p.isCheque || p.chequeSerial || p.bankTxId),
    [payments]
  );

  // Pull existing Recipient National ID front/back from any payment in the active date group
  const resolvedIdFrontUrl = useMemo(() => {
    if (localIdFrontUrl) return localIdFrontUrl;
    for (const p of payments) {
      const hit = (p.attachments || []).find(
        (a) => a?.kind === 'recipient_id_front' || a?.kind === 'recipient_id'
      );
      if (hit) return getAttachmentDataUrl(hit);
    }
    return '';
  }, [localIdFrontUrl, payments]);

  const resolvedIdBackUrl = useMemo(() => {
    if (localIdBackUrl) return localIdBackUrl;
    for (const p of payments) {
      const hit = (p.attachments || []).find((a) => a?.kind === 'recipient_id_back');
      if (hit) return getAttachmentDataUrl(hit);
    }
    return '';
  }, [localIdBackUrl, payments]);

  const primaryPersistTarget = useMemo(() => {
    const first = payments[0];
    if (!first) return { collection: '', docId: '' };
    if (first.bankTxId) return { collection: 'bank_transactions', docId: first.bankTxId };
    if (first.cashVoucherId) return { collection: 'cash_transactions', docId: first.cashVoucherId };
    if (first.batchId) return { collection: 'dues_batches', docId: first.batchId };
    return { collection: '', docId: '' };
  }, [payments]);

  const handleFrameCaptured = async (capturedAtt) => {
    if (!captureTarget || !capturedAtt?.dataUrl) return;
    const { kind, bankTxId, cashVoucherId, batchId, paymentKey } = captureTarget;
    const isIdFront = kind === 'recipient_id_front';
    const isIdBack = kind === 'recipient_id_back';
    const mediaKind = isIdBack ? 'recipient_id_back' : isIdFront ? 'recipient_id_front' : 'cheque_copy';

    if (isIdFront) {
      setLocalIdFrontUrl(capturedAtt.dataUrl);
    } else if (isIdBack) {
      setLocalIdBackUrl(capturedAtt.dataUrl);
    } else if (paymentKey) {
      setLocalChequeImages((prev) => ({ ...prev, [paymentKey]: capturedAtt.dataUrl }));
    }

    setCaptureTarget(null);
    setAttachMsg({ type: '', text: '' });

    const persistCollection = isIdFront || isIdBack
      ? primaryPersistTarget.collection
      : bankTxId
      ? 'bank_transactions'
      : cashVoucherId
      ? 'cash_transactions'
      : batchId
      ? 'dues_batches'
      : '';
    const persistDocId = isIdFront || isIdBack
      ? primaryPersistTarget.docId
      : bankTxId || cashVoucherId || batchId || '';

    if (!persistCollection || !persistDocId) return;

    setIsAttaching(true);
    try {
      const fn = httpsCallable(functions, 'financeAttachChequeCopy');
      await fn({
        txId: persistDocId,
        targetCollection: persistCollection,
        targetDocId: persistDocId,
        mediaKind,
        attachment: capturedAtt,
        currentUser,
      });
      setAttachMsg({
        type: 'success',
        text: slipIsAr
          ? `تم حفظ الصورة بنجاح على (${persistDocId}) ✓`
          : `Image archived on ${persistDocId} ✓`,
      });
    } catch (err) {
      setAttachMsg({
        type: 'error',
        text:
          err?.message ||
          (slipIsAr
            ? 'تعذر أرشفة الصورة في السجل لكنها جاهزة للطباعة.'
            : 'Could not archive image; ready for print.'),
      });
    } finally {
      setIsAttaching(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const companyName = slipIsAr
    ? companyProfile.tradeNameAr || companyProfile.legalName
    : companyProfile.tradeNameEn || companyProfile.legalName;

  const supplierLegalName =
    supplier?.taxpayerLegalName || supplier?.legalName || supplier?.name || supplier?.nameAr || '—';

  const tafqeetText = tafqeetArabic(Math.abs(totalAmount), 'EGP');

  const renderHeader = (copyLabel, compact = false) => (
    <div className={`border-b-2 border-slate-900 ${compact ? 'pb-2 mb-2.5' : 'pb-3 mb-3'} flex items-start justify-between gap-4`}>
      <div className="space-y-0.5 max-w-[70%]">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className={`${compact ? 'text-sm' : 'text-base sm:text-lg'} font-black text-slate-950`}>
            {companyName}
          </h1>
          <span className="px-2 py-0.5 rounded border border-slate-900 bg-slate-100 text-[10px] font-black text-slate-900">
            {copyLabel}
          </span>
        </div>
        <p className={`${compact ? 'text-[10px]' : 'text-xs'} font-bold text-indigo-900`}>
          {slipIsAr ? 'سند سداد مورد مجمع' : 'Consolidated Supplier Payment Voucher'}
        </p>
        {!compact && (
          <div className="flex flex-wrap gap-x-3 text-[10px] text-slate-600 font-mono">
            {companyProfile.commercialRegister && <span>{slipIsAr ? 'س.ت:' : 'CR:'} {companyProfile.commercialRegister}</span>}
            {companyProfile.taxCardNumber && <span>{slipIsAr ? 'ب.ض:' : 'Tax ID:'} {companyProfile.taxCardNumber}</span>}
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {qrDataUrl && (
          <div className="flex flex-col items-center gap-0.5">
            <img
              src={qrDataUrl}
              alt="QR"
              className={`${compact ? 'w-11 h-11' : 'w-14 h-14'} border border-slate-300 rounded p-0.5 bg-white`}
            />
            <span className="text-[8px] font-black text-slate-700">{slipIsAr ? 'للنظام' : 'ERP'}</span>
          </div>
        )}
      </div>
    </div>
  );

  const renderMetaStrip = () => (
    <div className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 mb-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
      <div>
        <span className="text-slate-500 block text-[9px]">{slipIsAr ? 'المورد:' : 'Supplier:'}</span>
        <strong className="text-slate-900 text-[11px]">{supplierLegalName}</strong>
      </div>
      <div>
        <span className="text-slate-500 block text-[9px]">{slipIsAr ? 'إذن الاستلام:' : 'GRN:'}</span>
        <strong className="font-mono text-slate-900">{grnId || '—'}</strong>
      </div>
      {invoiceNumber ? (
        <div>
          <span className="text-slate-500 block text-[9px]">{slipIsAr ? 'فاتورة:' : 'Invoice:'}</span>
          <strong className="font-mono text-slate-900">#{invoiceNumber}</strong>
        </div>
      ) : (
        <div>
          <span className="text-slate-500 block text-[9px]">{slipIsAr ? 'عدد الدفعات:' : 'Payments:'}</span>
          <strong className="font-mono text-slate-900">{payments.length}</strong>
        </div>
      )}
      <div>
        <span className="text-slate-500 block text-[9px]">{slipIsAr ? 'تاريخ السداد:' : 'Payment Date:'}</span>
        <strong className="font-mono text-indigo-900">{activeGroup.paymentDate || '—'}</strong>
      </div>
    </div>
  );

  const renderPaymentsTable = (compact = false) => (
    <table className={`w-full table-fixed border-collapse ${compact ? 'text-[9.5px] mb-2.5' : 'text-[10.5px] mb-3'}`}>
      <thead>
        <tr className="bg-slate-100 text-slate-900 font-bold border-y-2 border-slate-900">
          <th className="py-1.5 px-1.5 text-center w-[5%]">#</th>
          <th className="py-1.5 px-1.5 text-start w-[20%]">{slipIsAr ? 'السند' : 'Voucher'}</th>
          <th className="py-1.5 px-1.5 text-start w-[27%]">{slipIsAr ? 'البنك / الخزينة' : 'Bank / Source'}</th>
          <th className="py-1.5 px-1.5 text-start w-[16%]">{slipIsAr ? 'رقم الشيك' : 'Cheque #'}</th>
          <th className="py-1.5 px-1.5 text-start w-[15%]">{slipIsAr ? 'الاستحقاق' : 'Due Date'}</th>
          <th className="py-1.5 px-1.5 text-end w-[17%]">{slipIsAr ? 'المبلغ (ج.م)' : 'Amount (EGP)'}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200">
        {payments.map((p, idx) => (
          <tr key={p.paymentKey || p.batchId || idx} className="avoid-break">
            <td className="py-1.5 px-1.5 text-center font-mono text-slate-500">{idx + 1}</td>
            <td className="py-1.5 px-1.5 font-mono text-[9.5px] text-slate-700 break-all">
              {p.batchId || p.bankTxId || p.cashVoucherId || '—'}
            </td>
            <td className="py-1.5 px-1.5 font-medium text-slate-900 break-words">
              {p.bankName || p.sourceLabel || '—'}
            </td>
            <td dir="ltr" className="py-1.5 px-1.5 font-mono font-bold text-slate-900 text-start">
              {p.chequeSerial || '—'}
            </td>
            <td dir="ltr" className="py-1.5 px-1.5 font-mono text-slate-700 text-start whitespace-nowrap">
              {p.chequeDueDate || p.paymentDate || '—'}
            </td>
            <td dir="ltr" className="py-1.5 px-1.5 font-mono font-black text-slate-950 text-end tabular-nums whitespace-nowrap">
              {formatMoney(p.amount)}
            </td>
          </tr>
        ))}
        <tr className="bg-slate-100 border-t-2 border-slate-900 font-black text-slate-950">
          <td colSpan={5} className="py-2 px-2 text-start">
            {slipIsAr ? `الإجمالي (${payments.length} دفعة):` : `Total (${payments.length} payments):`}
          </td>
          <td dir="ltr" className="py-2 px-1.5 text-end font-mono text-xs tabular-nums whitespace-nowrap">
            {formatMoney(totalAmount)}
          </td>
        </tr>
      </tbody>
    </table>
  );

  return createPortal(
    <div id="isolated-consolidated-grn-voucher-portal">
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media screen {
          #isolated-consolidated-grn-voucher-portal {
            position: fixed;
            inset: 0;
            z-index: 99999;
            background-color: rgba(15, 23, 42, 0.78);
            backdrop-filter: blur(4px);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: flex-start;
            padding: 4.5rem 1.25rem 3rem;
            overflow-y: auto;
            gap: 1.25rem;
          }
          .consolidated-a4-page {
            background-color: #ffffff;
            width: 100%;
            max-width: 210mm;
            min-height: 297mm;
            padding: 10mm 12mm;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.3);
            border-radius: 10px;
            box-sizing: border-box;
            flex-shrink: 0;
          }
        }

        @media print {
          @page {
            size: A4 portrait;
            margin: 8mm 10mm;
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body > *:not(#isolated-consolidated-grn-voucher-portal) {
            display: none !important;
          }
          #isolated-consolidated-grn-voucher-portal {
            position: static !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: transparent !important;
            overflow: visible !important;
            display: block !important;
          }
          .consolidated-a4-page {
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            height: auto !important;
          }
          .consolidated-page-2 {
            break-before: page !important;
            page-break-before: always !important;
          }
          .avoid-break {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `,
        }}
      />

      {/* Floating Preview Toolbar */}
      <div className="fixed top-3 right-4 left-4 z-50 max-w-[210mm] mx-auto px-3.5 py-2 bg-slate-900/95 text-white rounded-2xl shadow-xl backdrop-blur-md no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="font-extrabold text-xs truncate">
            {slipIsAr ? `سند سداد مجمع — ${grnId}` : `Consolidated Voucher — ${grnId}`}
          </span>
          {dateGroups.length > 1 && (
            <div className="flex items-center gap-1 flex-wrap">
              {dateGroups.map((g) => (
                <button
                  key={g.paymentDate}
                  type="button"
                  onClick={() => setSelectedDate(g.paymentDate)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold transition cursor-pointer ${
                    g.paymentDate === activeGroup.paymentDate
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {g.paymentDate} ({g.payments.length})
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center bg-slate-800 p-0.5 rounded-lg border border-slate-700 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => setSlipLang('ar')}
              className={`px-2 py-0.5 rounded cursor-pointer ${slipIsAr ? 'bg-white text-slate-900' : 'text-slate-300'}`}
            >
              عربي
            </button>
            <button
              type="button"
              onClick={() => setSlipLang('en')}
              className={`px-2 py-0.5 rounded cursor-pointer ${!slipIsAr ? 'bg-white text-slate-900' : 'text-slate-300'}`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              setCaptureTarget({
                kind: 'recipient_id_front',
                label: slipIsAr ? 'وجه البطاقة الشخصية للمستلم' : 'Recipient ID Front',
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold border border-slate-600 cursor-pointer"
          >
            <CreditCard className="h-3.5 w-3.5 text-amber-300" />
            <span>{slipIsAr ? 'وجه البطاقة' : 'ID Front'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setCaptureTarget({
                kind: 'recipient_id_back',
                label: slipIsAr ? 'ظهر البطاقة الشخصية للمستلم' : 'Recipient ID Back',
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold border border-slate-600 cursor-pointer"
          >
            <CreditCard className="h-3.5 w-3.5 text-sky-300" />
            <span>{slipIsAr ? 'ظهر البطاقة' : 'ID Back'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{slipIsAr ? 'طباعة (صفحتان)' : 'Print (2 Pages)'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-300 hover:text-white rounded-lg cursor-pointer"
            title={slipIsAr ? 'إغلاق' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {attachMsg.text && (
        <div
          dir={slipIsAr ? 'rtl' : 'ltr'}
          className={`no-print max-w-[210mm] w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border ${
            attachMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {attachMsg.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{attachMsg.text}</span>
        </div>
      )}

      {/* PAGE 1: SUPPLIER COPY (Full A4) */}
      <div
        dir={slipIsAr ? 'rtl' : 'ltr'}
        className={`consolidated-a4-page text-slate-900 font-sans flex flex-col justify-between ${slipIsAr ? 'text-right' : 'text-left'}`}
      >
        <div>
          {renderHeader(slipIsAr ? 'نسخة المورد' : 'Supplier Copy', false)}
          {renderMetaStrip()}
          {renderPaymentsTable(false)}

          {/* Tafqeet + GRN Balance Summary */}
          <div className="avoid-break bg-slate-50 border border-slate-300 rounded-xl p-3 mb-4 space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="font-bold text-slate-600">{slipIsAr ? 'المبلغ كتابة:' : 'Amount in Words:'}</span>
              {grnTotalAmount > 0 && (
                <span className="font-mono text-[10px] text-slate-600">
                  {slipIsAr ? 'قيمة الإذن:' : 'GRN Total:'}{' '}
                  <strong className="text-slate-900">{formatMoney(grnTotalAmount)}</strong>
                  {grnRemainingAmount > 0.01 && (
                    <>
                      {' '}• {slipIsAr ? 'المتبقي:' : 'Remaining:'}{' '}
                      <strong className="text-amber-800">{formatMoney(grnRemainingAmount)}</strong>
                    </>
                  )}
                </span>
              )}
            </div>
            <p className="text-xs font-black text-slate-950">
              {slipIsAr ? `فقط وقدره ${tafqeetText} لا غير.` : `${formatMoney(totalAmount)} EGP Only.`}
            </p>
          </div>
        </div>

        {/* Supplier Copy Signatures */}
        <div className="avoid-break pt-6 border-t border-slate-300 grid grid-cols-2 gap-12 text-center text-[11px]">
          <div>
            <span className="text-slate-600 font-bold block mb-10">{slipIsAr ? 'المحاسب' : 'Accountant'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
          <div>
            <span className="text-slate-600 font-bold block mb-10">{slipIsAr ? 'الاعتماد' : 'Approved By'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
        </div>
      </div>

      {/* PAGE 2: COMPANY ARCHIVE COPY (Full A4) */}
      <div
        dir={slipIsAr ? 'rtl' : 'ltr'}
        className={`consolidated-a4-page consolidated-page-2 text-slate-900 font-sans flex flex-col justify-between ${slipIsAr ? 'text-right' : 'text-left'}`}
      >
        <div>
          {renderHeader(slipIsAr ? 'نسخة الشركة للأرشيف' : 'Company Archive Copy', true)}
          {renderMetaStrip()}
          {renderPaymentsTable(true)}

          {/* Cheque Photos Grid (2 per row) */}
          {chequePayments.length > 0 && (
            <div className="mb-3">
              <div className="text-[10px] font-black text-slate-800 mb-1.5 border-b border-slate-200 pb-1">
                {slipIsAr ? 'صور الشيكات المرفقة:' : 'Attached Cheque Copies:'}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {chequePayments.map((p, idx) => {
                  const key = p.paymentKey || p.bankTxId || p.batchId || String(idx);
                  const imgSrc = localChequeImages[key] || p.chequeImageUrl || '';
                  return (
                    <div
                      key={key}
                      className="avoid-break border border-slate-300 rounded-xl p-2 bg-slate-50/40 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between text-[9px] font-mono font-bold text-slate-700 gap-1">
                        <span dir="ltr">#{p.chequeSerial || p.bankTxId || p.batchId}</span>
                        <span dir="ltr">{p.chequeDueDate || p.paymentDate}</span>
                        <span dir="ltr" className="text-slate-950">{formatMoney(p.amount)}</span>
                      </div>
                      {imgSrc ? (
                        <div className="relative bg-white border border-slate-200 rounded-lg overflow-hidden flex items-center justify-center">
                          <img
                            src={imgSrc}
                            alt={`Cheque ${p.chequeSerial || ''}`}
                            className="w-full h-36 object-contain"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCaptureTarget({
                                kind: 'cheque',
                                paymentKey: key,
                                bankTxId: p.bankTxId,
                                cashVoucherId: p.cashVoucherId,
                                batchId: p.batchId,
                              })
                            }
                            className="no-print absolute bottom-1.5 end-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900/80 text-white text-[9px] font-bold cursor-pointer hover:bg-slate-900"
                          >
                            <Camera className="h-3 w-3" />
                            <span>{slipIsAr ? 'إعادة تصوير' : 'Retake'}</span>
                          </button>
                        </div>
                      ) : (
                        <div className="h-24 rounded-lg border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1.5 no-print">
                          <button
                            type="button"
                            onClick={() =>
                              setCaptureTarget({
                                kind: 'cheque',
                                paymentKey: key,
                                bankTxId: p.bankTxId,
                                cashVoucherId: p.cashVoucherId,
                                batchId: p.batchId,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold cursor-pointer"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            <span>{slipIsAr ? 'تصوير الشيك' : 'Capture Cheque'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recipient National ID (Front & Back) */}
          {(resolvedIdFrontUrl || resolvedIdBackUrl) && (
            <div className="avoid-break mb-3">
              <div className="text-[10px] font-black text-slate-800 mb-1.5 border-b border-slate-200 pb-1">
                {slipIsAr ? 'إثبات هوية المستلم:' : 'Recipient National ID:'}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {resolvedIdFrontUrl && (
                  <div className="border border-slate-300 rounded-xl p-1.5 bg-white text-center">
                    <img src={resolvedIdFrontUrl} alt="ID Front" className="w-full h-28 object-contain" />
                    <span className="text-[9px] text-slate-500 font-bold">{slipIsAr ? 'الوجه' : 'Front'}</span>
                  </div>
                )}
                {resolvedIdBackUrl && (
                  <div className="border border-slate-300 rounded-xl p-1.5 bg-white text-center">
                    <img src={resolvedIdBackUrl} alt="ID Back" className="w-full h-28 object-contain" />
                    <span className="text-[9px] text-slate-500 font-bold">{slipIsAr ? 'الظهر' : 'Back'}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Company Archive Copy Signatures */}
        <div className="avoid-break pt-5 border-t border-slate-300 grid grid-cols-2 gap-12 text-center text-[11px]">
          <div>
            <span className="text-slate-900 font-black block mb-10">{slipIsAr ? 'توقيع المستلم' : 'Recipient Signature'}</span>
            <div className="border-b border-dotted border-slate-500 w-3/4 mx-auto" />
          </div>
          <div>
            <span className="text-slate-600 font-bold block mb-10">{slipIsAr ? 'المُسَلِّم' : 'Handed By'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
        </div>
      </div>

      <ChequeFrameCaptureModal
        isOpen={Boolean(captureTarget)}
        captureKind={captureTarget?.kind || 'cheque'}
        onClose={() => setCaptureTarget(null)}
        onCaptured={handleFrameCaptured}
        isSaving={isAttaching}
        isAr={slipIsAr}
      />
    </div>,
    document.body
  );
}
