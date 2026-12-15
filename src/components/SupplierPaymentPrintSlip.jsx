import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  X,
  Scissors,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Landmark,
  Vault,
  FileText,
  Image as ImageIcon,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { tafqeetArabic } from '../utils/tafqeet';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import ChequeFrameCaptureModal from './banks/ChequeFrameCaptureModal';
import { resolveSupplierPaymentPrintMeta } from '../utils/supplierVoucherPrintHelpers';

export default function SupplierPaymentPrintSlip({
  isOpen = false,
  onClose = () => {},
  voucherTarget = null,
  supplier = null,
  currentUser = {},
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();

  const [bankDoc, setBankDoc] = useState(null);
  const [batchDoc, setBatchDoc] = useState(null);
  const [fetchedSupplier, setFetchedSupplier] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [selectedImageUrl, setSelectedImageUrl] = useState('');
  const [capturedLocalAtt, setCapturedLocalAtt] = useState(null);
  const [isCaptureModalOpen, setIsCaptureModalOpen] = useState(false);
  const [isAttachingCopy, setIsAttachingCopy] = useState(false);
  const [attachStatusMsg, setAttachStatusMsg] = useState({ type: '', text: '' });

  const bankTxId = String(
    voucherTarget?.bankTxId ||
      (voucherTarget?.sourceType === 'bank_tx' ? voucherTarget?.sourceId : '') ||
      batchDoc?.linkedBankTxId ||
      ''
  ).trim();

  const duesBatchId = String(
    voucherTarget?.duesBatchId ||
      bankDoc?.duesBatchId ||
      (voucherTarget?.sourceType === 'dues_batch' ? voucherTarget?.sourceId : '') ||
      ''
  ).trim();

  const supplierId = String(
    supplier?.id ||
      voucherTarget?.supplierId ||
      bankDoc?.partnerId ||
      batchDoc?.supplierId ||
      ''
  ).trim();

  useEffect(() => {
    if (!isOpen || !voucherTarget) {
      setBankDoc(null);
      setBatchDoc(null);
      setFetchedSupplier(null);
      setSelectedImageUrl('');
      setCapturedLocalAtt(null);
      setAttachStatusMsg({ type: '', text: '' });
      return undefined;
    }

    let cancelled = false;
    async function hydrateContext() {
      const targetBankId = String(
        voucherTarget.bankTxId ||
          (voucherTarget.sourceType === 'bank_tx' ? voucherTarget.sourceId : '') ||
          ''
      ).trim();
      const targetBatchId = String(
        voucherTarget.duesBatchId ||
          (voucherTarget.sourceType === 'dues_batch' ? voucherTarget.sourceId : '') ||
          ''
      ).trim();

      try {
        const [bSnap, dSnap] = await Promise.all([
          targetBankId ? getDoc(doc(db, 'bank_transactions', targetBankId)).catch(() => null) : Promise.resolve(null),
          targetBatchId ? getDoc(doc(db, 'dues_batches', targetBatchId)).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        const bData = bSnap && bSnap.exists() ? { id: bSnap.id, ...bSnap.data() } : null;
        const dData = dSnap && dSnap.exists() ? { id: dSnap.id, ...dSnap.data() } : null;
        setBankDoc(bData);
        setBatchDoc(dData);

        const resolvedSupId = String(
          supplier?.id || voucherTarget.supplierId || bData?.partnerId || dData?.supplierId || ''
        ).trim();
        if (!supplier && resolvedSupId) {
          const sSnap = await getDoc(doc(db, 'suppliers', resolvedSupId)).catch(() => null);
          if (!cancelled && sSnap && sSnap.exists()) {
            setFetchedSupplier({ id: sSnap.id, ...sSnap.data() });
          }
        }
      } catch {
        // Ignore enrichment fetch failures; inline props still render
      }
    }

    hydrateContext();
    return () => {
      cancelled = true;
    };
  }, [isOpen, voucherTarget, supplier]);

  useEffect(() => {
    if (!isOpen || !voucherTarget) return;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
    const docId = voucherTarget.sourceId || bankTxId || duesBatchId || 'PAY';
    const link = bankTxId
      ? `${origin}/?tab=banks&subTab=journal&txId=${encodeURIComponent(bankTxId)}`
      : `${origin}/?tab=dues_tracking&subTab=suppliers&recordId=${encodeURIComponent(docId)}`;
    generateQRCodeDataURL(link, { width: 128, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
  }, [isOpen, voucherTarget, bankTxId, duesBatchId]);

  const effectiveTarget = useMemo(() => {
    if (!voucherTarget) return null;
    if (!capturedLocalAtt) return voucherTarget;
    return {
      ...voucherTarget,
      attachments: [capturedLocalAtt, ...(Array.isArray(voucherTarget.attachments) ? voucherTarget.attachments : [])],
    };
  }, [voucherTarget, capturedLocalAtt]);

  const printMeta = useMemo(
    () =>
      resolveSupplierPaymentPrintMeta({
        voucherTarget: effectiveTarget || {},
        bankDoc,
        batchDoc,
        selectedImageUrl,
      }),
    [effectiveTarget, bankDoc, batchDoc, selectedImageUrl]
  );

  if (!isOpen || !voucherTarget || typeof document === 'undefined') return null;

  const activeSupplier = supplier || fetchedSupplier || {};
  const amount = Math.max(
    0,
    Number(
      voucherTarget.amount ??
        voucherTarget.grossAmount ??
        batchDoc?.netReleaseAmount ??
        bankDoc?.credit ??
        bankDoc?.debit ??
        0
    ) || 0
  );
  const currency = voucherTarget.currency || bankDoc?.currency || 'EGP';
  const tafqeetText = tafqeetArabic(amount, currency);
  const docNumber = voucherTarget.sourceId || bankTxId || duesBatchId || '—';
  const paymentDate =
    voucherTarget.paymentDate ||
    voucherTarget.date ||
    batchDoc?.paymentDate ||
    bankDoc?.postingDate ||
    new Date().toISOString().slice(0, 10);
  const chequeDueDate =
    voucherTarget.dueDate ||
    bankDoc?.chequeDueDate ||
    bankDoc?.documentDate ||
    batchDoc?.chequeDueDate ||
    '';
  const refSerial =
    voucherTarget.refNumber ||
    voucherTarget.ref ||
    bankDoc?.chequeSerial ||
    bankDoc?.refNumber ||
    batchDoc?.chequeNumber ||
    batchDoc?.transferRefNumber ||
    '';
  const accountLabel =
    voucherTarget.accountLabel ||
    bankDoc?.bankAccountNameAr ||
    batchDoc?.sourceLabel ||
    voucherTarget.bankAccountId ||
    '—';
  const supplierDisplayName =
    activeSupplier.taxpayerLegalName ||
    activeSupplier.name ||
    voucherTarget.supplierName ||
    bankDoc?.partnerName ||
    batchDoc?.supplierName ||
    supplierId ||
    '—';

  const companyName = isAr
    ? companyProfile.tradeNameAr || companyProfile.legalName
    : companyProfile.tradeNameEn || companyProfile.legalName;

  const handleChequeCaptured = async (capturedAtt) => {
    setCapturedLocalAtt({ ...capturedAtt, kind: 'cheque_copy', id: `LOCAL-${Date.now()}` });
    setSelectedImageUrl(capturedAtt.dataUrl);
    setIsCaptureModalOpen(false);
    setAttachStatusMsg({ type: '', text: '' });

    if (!bankTxId) return;

    setIsAttachingCopy(true);
    try {
      const fn = httpsCallable(functions, 'financeAttachChequeCopy');
      await fn({
        txId: bankTxId,
        attachment: capturedAtt,
        currentUser,
      });
      setAttachStatusMsg({
        type: 'success',
        text: isAr
          ? `تم حفظ صورة الشيك المؤطرة على الحركة (${bankTxId}) ✓`
          : `Framed cheque copy archived on ${bankTxId} ✓`,
      });
    } catch (err) {
      setAttachStatusMsg({
        type: 'error',
        text: err?.message || (isAr ? 'تعذر أرشفة الصورة في السجل لكنها جاهزة للطباعة.' : 'Could not archive image to record; ready for print.'),
      });
    } finally {
      setIsAttachingCopy(false);
    }
  };

  const handlePrint = () => {
    if (!printMeta.canPrint) return;
    window.print();
  };

  const visibleGrnRows = printMeta.allocatedItems.slice(0, printMeta.isCheque ? 4 : 6);
  const extraGrnCount = Math.max(0, printMeta.allocatedItems.length - visibleGrnRows.length);

  const renderHalfVoucher = (halfType) => {
    const isOriginal = halfType === 'original';

    return (
      <div className="flex flex-col justify-between h-[132mm] px-4 py-2.5 border-2 border-slate-800 rounded-xl bg-white text-slate-900 relative overflow-hidden">
        <div className="space-y-1.5">
          {/* Top Header */}
          <div className="flex items-center justify-between border-b-2 border-slate-800 pb-2 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/logo.svg"
                alt={companyName}
                onError={(e) => {
                  e.currentTarget.src = '/logo-inverted.svg';
                }}
                className="h-8 w-auto max-w-[90px] object-contain shrink-0"
              />
              <span className="font-black text-xs text-slate-900 truncate">{companyName}</span>
            </div>

            <div className="text-center shrink-0">
              <h2 className="text-xs font-black text-slate-900 tracking-tight">
                {printMeta.isCheque
                  ? (isAr ? 'إيصال استلام شيك' : 'CHEQUE RECEIPT')
                  : printMeta.isCash
                  ? (isAr ? 'سند صرف نقدي' : 'CASH PAYMENT')
                  : (isAr ? 'إشعار سداد بنكي' : 'TRANSFER RECEIPT')}
              </h2>
              <span
                className={`mt-0.5 inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-extrabold border ${
                  isOriginal
                    ? 'bg-blue-50 text-blue-900 border-blue-700'
                    : 'bg-slate-100 text-slate-800 border-slate-500'
                }`}
              >
                {isOriginal
                  ? (isAr ? 'أصل الشركة' : 'COMPANY COPY')
                  : (isAr ? 'صورة المورد' : 'SUPPLIER COPY')}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="text-end font-mono text-[10px] space-y-0.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-300">
                <div className="font-black text-slate-900">{docNumber}</div>
                <div className="text-slate-600">{paymentDate}</div>
              </div>
              {qrDataUrl && (
                <img src={qrDataUrl} alt="ERP QR" className="w-9 h-9 border border-slate-300 rounded p-0.5 bg-white shrink-0" />
              )}
            </div>
          </div>

          {/* Concise Supplier, Channel & Amount Row */}
          <div className="grid grid-cols-12 gap-2 bg-slate-50/90 border border-slate-300 rounded-lg px-2.5 py-1.5 text-[10.5px]">
            <div className="col-span-5">
              <span className="text-slate-500 text-[9px] block">{isAr ? 'المورد:' : 'Supplier:'}</span>
              <span className="font-black text-slate-900 truncate block">{supplierDisplayName}</span>
            </div>
            <div className="col-span-4">
              <span className="text-slate-500 text-[9px] block">{isAr ? 'الحساب / المرجع:' : 'Account / Ref:'}</span>
              <span className="font-bold text-slate-900 truncate block">{accountLabel}</span>
              <div className="text-[9.5px] font-mono text-slate-700 flex flex-wrap gap-x-2">
                {refSerial && <span>#{refSerial}</span>}
                {printMeta.isCheque && chequeDueDate && (
                  <span className="font-bold text-blue-800">{chequeDueDate}</span>
                )}
              </div>
            </div>
            <div className="col-span-3 text-end">
              <span className="text-slate-500 text-[9px] block">{isAr ? 'المبلغ:' : 'Amount:'}</span>
              <span className="font-mono font-black text-sm text-slate-900">
                {amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className="text-[9.5px] font-bold text-slate-600 ms-1">{currency}</span>
            </div>
          </div>

          {/* Concise Tafqeet Bar */}
          <div className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-[10px] truncate">
            <span className="font-extrabold text-slate-900">{tafqeetText}</span>
          </div>

          {/* Middle Body: GRNs Table + Predefined Cheque Picture Frame */}
          <div className={`grid gap-2.5 items-stretch ${printMeta.isCheque ? 'grid-cols-12' : 'grid-cols-1'}`}>
            <div className={printMeta.isCheque ? 'col-span-5' : ''}>
              {visibleGrnRows.length > 0 ? (
                <table className="w-full border-collapse border border-slate-300 text-[9.5px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800 font-bold">
                      <th className="border border-slate-300 px-1.5 py-0.5 text-start">{isAr ? 'المستند' : 'Doc'}</th>
                      <th className="border border-slate-300 px-1.5 py-0.5 text-center">{isAr ? 'النوع' : 'Type'}</th>
                      <th className="border border-slate-300 px-1.5 py-0.5 text-end">{isAr ? 'القيمة' : 'Amt'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleGrnRows.map((item, i) => {
                      const amtVal = Number(item.releasedAmount ?? item.allocatedAmount ?? item.amount ?? 0);
                      const isRet = String(item.docType || '').toLowerCase().includes('return');
                      return (
                        <tr key={item.trancheId || item.id || i} className="font-mono">
                          <td className="border border-slate-300 px-1.5 py-0.5 font-bold truncate max-w-[90px]">
                            {item.docId || item.trancheId || '—'}
                          </td>
                          <td className="border border-slate-300 px-1 py-0.5 text-center font-sans">
                            {isRet ? (isAr ? 'مرتجع' : 'RTN') : (isAr ? 'استلام' : 'GRN')}
                          </td>
                          <td className={`border border-slate-300 px-1.5 py-0.5 text-end font-bold ${isRet ? 'text-rose-700' : 'text-slate-900'}`}>
                            {isRet ? '-' : ''}
                            {Math.abs(amtVal).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                    {extraGrnCount > 0 && (
                      <tr>
                        <td colSpan={3} className="border border-slate-300 px-1.5 py-0.5 text-center text-[9px] text-slate-500 font-bold">
                          +{extraGrnCount} {isAr ? 'أخرى' : 'more'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <div className="h-full min-h-[36mm] border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-2 text-center">
                  <span className="text-[10px] font-bold text-slate-600">
                    {isAr ? 'دفعة تحت الحساب' : 'On-Account Payment'}
                  </span>
                </div>
              )}
            </div>

            {printMeta.isCheque && (
              <div className="col-span-7 flex flex-col">
                <div
                  style={{ aspectRatio: '2.15 / 1', maxHeight: '54mm' }}
                  className="w-full border border-slate-400 rounded-lg bg-white overflow-hidden flex items-center justify-center mx-auto"
                >
                  {printMeta.resolvedSelectedImage ? (
                    <img
                      src={printMeta.resolvedSelectedImage}
                      alt="Framed Cheque Copy"
                      className="w-full h-full object-contain bg-white"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center p-2 text-center text-rose-700">
                      <Camera className="h-5 w-5 mb-1 opacity-75" />
                      <span className="text-[9.5px] font-extrabold">
                        {isAr ? 'صورة الشيك مطلوبة' : 'Cheque picture required'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Acknowledgment & Signature Section (Signatures Only — No Stamps) */}
        {isOriginal ? (
          <div className="pt-2 border-t border-slate-300 space-y-1.5 text-[9.5px]">
            <p className="font-bold text-slate-800">
              {isAr ? printMeta.undertakingAr : printMeta.undertakingEn}
            </p>
            <div className="grid grid-cols-12 gap-2 items-end pt-1 font-semibold text-slate-700">
              <div className="col-span-4">
                <span>{isAr ? 'اسم المستلم:' : 'Recipient:'}</span>
                <div className="border-b border-dashed border-slate-400 mt-3.5" />
              </div>
              <div className="col-span-3">
                <span>{isAr ? 'الرقم القومي:' : 'National ID:'}</span>
                <div className="border-b border-dashed border-slate-400 mt-3.5" />
              </div>
              <div className="col-span-3">
                <span>{isAr ? 'توقيع المستلم:' : 'Recipient Sign:'}</span>
                <div className="border-b border-dashed border-slate-400 mt-3.5" />
              </div>
              <div className="col-span-2 text-center">
                <span>{isAr ? 'المُسلِّم:' : 'Delivered By:'}</span>
                <div className="border-b border-dashed border-slate-400 mt-3.5" />
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-8 pt-2 border-t border-slate-300 text-[10px] text-center">
            <div>
              <p className="font-bold text-slate-700 mb-5">{isAr ? 'المحاسب' : 'Accountant'}</p>
              <div className="border-b border-dashed border-slate-400 w-40 mx-auto" />
            </div>
            <div>
              <p className="font-bold text-slate-700 mb-5">{isAr ? 'الاعتماد' : 'Approved By'}</p>
              <div className="border-b border-dashed border-slate-400 w-40 mx-auto" />
            </div>
          </div>
        )}
      </div>
    );
  };

  return createPortal(
    <div
      id="supplier-payment-print-portal"
      dir={isAr ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[85] bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }
          body > *:not(#supplier-payment-print-portal) {
            display: none !important;
          }
          #supplier-payment-print-portal,
          #supplier-payment-print-portal .sp-print-modal-shell,
          #supplier-payment-print-portal .sp-print-scroll-wrap {
            position: static !important;
            display: block !important;
            width: 100% !important;
            max-width: none !important;
            height: auto !important;
            max-height: none !important;
            padding: 0 !important;
            margin: 0 !important;
            overflow: visible !important;
            background: white !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
          }
          #supplier-payment-print-portal .no-print-area {
            display: none !important;
          }
          #supplier-payment-a4-print-container {
            position: static !important;
            width: 210mm !important;
            height: 286mm !important;
            max-height: 286mm !important;
            margin: 0 auto !important;
            padding: 5mm 7mm !important;
            background: white !important;
            box-shadow: none !important;
            border: none !important;
            page-break-inside: avoid !important;
            page-break-after: avoid !important;
            break-inside: avoid !important;
            break-after: avoid !important;
          }
        }
      `}</style>

      <div className="sp-print-modal-shell bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 max-w-5xl w-full max-h-[95vh] flex flex-col overflow-hidden">
        {/* Top Action Toolbar (Hidden in Print) */}
        <div className="no-print-area bg-slate-900 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            {printMeta.isCash ? (
              <Vault className="h-5 w-5 text-blue-400" />
            ) : printMeta.isCheque ? (
              <FileText className="h-5 w-5 text-amber-400" />
            ) : (
              <Landmark className="h-5 w-5 text-blue-400" />
            )}
            <div>
              <h3 className="font-bold text-sm">
                {isAr
                  ? `معاينة وطباعة سند سداد مورد (${docNumber})`
                  : `Supplier Payment Voucher Printout (${docNumber})`}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isAr
                  ? 'نصفين على ورقة A4: أصل الشركة (لتوقيع المندوب بالاستلام) + صورة للمورد'
                  : 'Two-up half-page A4: Company Original (for rep receipt signature) + Supplier Copy'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {printMeta.isCheque && (
              <>
                {printMeta.imageAttachments.length > 1 && (
                  <div className="flex items-center gap-1 bg-white/10 px-2 py-1 rounded-xl">
                    <ImageIcon className="h-3.5 w-3.5 text-slate-300" />
                    {printMeta.imageAttachments.map((att, idx) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => setSelectedImageUrl(att.dataUrl)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                          printMeta.resolvedSelectedImage === att.dataUrl
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:bg-white/15'
                        }`}
                      >
                        #{idx + 1}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={isAttachingCopy}
                  onClick={() => setIsCaptureModalOpen(true)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition ${
                    printMeta.resolvedSelectedImage
                      ? 'bg-slate-700 hover:bg-slate-600 text-white border border-slate-600'
                      : 'bg-amber-500 hover:bg-amber-600 text-slate-950 animate-pulse'
                  }`}
                >
                  <Camera className="h-4 w-4" />
                  <span>
                    {printMeta.resolvedSelectedImage
                      ? (isAr ? 'إعادة التقاط / تأطير الشيك' : 'Recapture / Reframe Cheque')
                      : (isAr ? 'التقاط وتأطير صورة الشيك' : 'Capture / Frame Cheque')}
                  </span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={!printMeta.canPrint || isAttachingCopy}
              onClick={handlePrint}
              title={
                !printMeta.canPrint
                  ? (isAr ? 'يجب التقاط أو إرفاق صورة الشيك أولاً' : 'Capture or attach cheque picture first')
                  : ''
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Printer className="h-4 w-4" />
              <span>{isAr ? 'طباعة السند (A4)' : 'Print Voucher (A4)'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Status / Cheque Enforcement Banner (Screen Only) */}
        {(attachStatusMsg.text || (printMeta.isCheque && !printMeta.resolvedSelectedImage)) && (
          <div className="no-print-area px-5 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
            {printMeta.isCheque && !printMeta.resolvedSelectedImage ? (
              <div className="flex items-center gap-2 text-rose-700 font-extrabold">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>
                  {isAr
                    ? 'تنبيه: هذا السند خاص بشيك صادر — زر الطباعة معطل حتى يتم التقاط وتأطير صورة الشيك أولاً.'
                    : 'Cheque Voucher Gate: Capture and frame the cheque picture before printing.'}
                </span>
              </div>
            ) : (
              <div
                className={`flex items-center gap-2 font-bold ${
                  attachStatusMsg.type === 'error' ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{attachStatusMsg.text}</span>
              </div>
            )}
          </div>
        )}

        {/* Scrollable A4 Sheet Preview */}
        <div className="sp-print-scroll-wrap p-4 sm:p-6 overflow-y-auto flex justify-center bg-slate-200/70">
          <div
            id="supplier-payment-a4-print-container"
            className="bg-white shadow-lg border border-slate-300 w-[210mm] h-[286mm] p-[5mm_7mm] flex flex-col justify-between box-border"
          >
            {/* Top Half: Company Copy (Rep Acknowledgment) */}
            {renderHalfVoucher('original')}

            {/* Dashed Scissors Cut Line */}
            <div className="flex items-center gap-2 py-1 my-0.5 text-slate-400">
              <Scissors className="h-3.5 w-3.5 shrink-0" />
              <div className="flex-1 border-b border-dashed border-slate-400" />
              <span className="text-[9px] font-bold tracking-wider uppercase px-1">
                {isAr ? 'خط القطع — نصفين متطابقين' : 'Cut Line — 2 Copies'}
              </span>
              <div className="flex-1 border-b border-dashed border-slate-400" />
            </div>

            {/* Bottom Half: Supplier Copy */}
            {renderHalfVoucher('copy')}
          </div>
        </div>
      </div>

      {/* Interactive Cheque Frame Capture Modal */}
      <ChequeFrameCaptureModal
        isOpen={isCaptureModalOpen}
        onClose={() => setIsCaptureModalOpen(false)}
        onCaptured={handleChequeCaptured}
        isSaving={isAttachingCopy}
        isAr={isAr}
      />
    </div>,
    document.body
  );
}
