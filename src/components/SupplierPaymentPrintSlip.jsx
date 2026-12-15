import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  X,
  Scissors,
  Building2,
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
import VatNumberDisplay from './VatNumberDisplay';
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
      <div className="flex flex-col justify-between h-[136mm] px-4 py-3 border-2 border-slate-800 rounded-xl bg-white text-slate-900 relative overflow-hidden">
        <div className="space-y-1.5">
          {/* Top Header */}
          <div className="flex items-start justify-between border-b-2 border-slate-800 pb-2 gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-blue-700 shrink-0" />
                <span className="font-black text-xs text-slate-900 truncate">{companyName}</span>
              </div>
              <p className="text-[9.5px] text-slate-600 font-semibold flex items-center gap-1.5 flex-wrap">
                <span>
                  {printMeta.isCheque
                    ? (isAr ? 'سند صرف وتسليم شيك مورد' : 'Supplier Cheque Payment Voucher')
                    : printMeta.isCash
                    ? (isAr ? 'سند صرف نقدي لمورد' : 'Supplier Cash Payment Voucher')
                    : (isAr ? 'سند إشعار سداد وتحويل لمورد' : 'Supplier Transfer Payment Voucher')}
                </span>
                {companyProfile.taxCardNumber && (
                  <>
                    <span>•</span>
                    <span>
                      {isAr ? 'ب.ض:' : 'VAT:'} <VatNumberDisplay value={companyProfile.taxCardNumber} />
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="text-center shrink-0">
              <h2 className="text-xs font-black text-slate-900 tracking-tight">
                {printMeta.isCheque
                  ? (isAr ? 'إيصال استلام شيك ومخالصة سداد' : 'CHEQUE RECEIPT & PAYMENT VOUCHER')
                  : (isAr ? 'إيصال استلام دفعة سداد مورد' : 'SUPPLIER PAYMENT RECEIPT')}
              </h2>
              <span
                className={`mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold border ${
                  isOriginal
                    ? 'bg-blue-50 text-blue-900 border-blue-700'
                    : 'bg-slate-100 text-slate-800 border-slate-600'
                }`}
              >
                {isOriginal
                  ? (isAr ? 'أصل الشركة — إقرار استلام المندوب' : 'COMPANY ORIGINAL — REP ACK')
                  : (isAr ? 'صورة — للمورد' : 'SUPPLIER COPY')}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="text-end font-mono text-[10px] space-y-0.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-300">
                <div>
                  <span className="text-slate-500 font-sans text-[9px]">{isAr ? 'رقم: ' : 'No: '}</span>
                  <span className="font-black text-slate-900">{docNumber}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-sans text-[9px]">{isAr ? 'تاريخ: ' : 'Date: '}</span>
                  <span className="font-bold">{paymentDate}</span>
                </div>
                {duesBatchId && duesBatchId !== docNumber && (
                  <div className="text-[8.5px] text-slate-500">{duesBatchId}</div>
                )}
              </div>
              {qrDataUrl && (
                <img src={qrDataUrl} alt="ERP QR" className="w-10 h-10 border border-slate-300 rounded p-0.5 bg-white shrink-0" />
              )}
            </div>
          </div>

          {/* Supplier, Method & Amount Grid */}
          <div className="grid grid-cols-12 gap-2 bg-slate-50/90 border border-slate-300 rounded-lg px-2.5 py-1.5 text-[10.5px]">
            <div className="col-span-5">
              <span className="text-slate-500 text-[9px] block">{isAr ? 'يُصرف إلى المورد:' : 'Paid To Supplier:'}</span>
              <span className="font-black text-slate-900 truncate block">{supplierDisplayName}</span>
              {activeSupplier.taxCardNumber && (
                <span className="text-[9px] font-mono text-slate-600">
                  {isAr ? 'ب.ض:' : 'Tax:'} <VatNumberDisplay value={activeSupplier.taxCardNumber} />
                </span>
              )}
            </div>
            <div className="col-span-4">
              <span className="text-slate-500 text-[9px] block">{isAr ? 'القناة والحساب / الشيك:' : 'Source & Ref:'}</span>
              <span className="font-bold text-slate-900 truncate block">{accountLabel}</span>
              <div className="text-[9.5px] font-mono text-slate-700 flex flex-wrap gap-x-2">
                {refSerial && <span>#{refSerial}</span>}
                {printMeta.isCheque && chequeDueDate && (
                  <span className="font-bold text-blue-800">
                    {isAr ? `استحقاق: ${chequeDueDate}` : `Due: ${chequeDueDate}`}
                  </span>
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

          {/* Tafqeet Bar */}
          <div className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-[10px] flex items-center justify-between gap-2">
            <div className="truncate">
              <span className="text-slate-500 font-semibold">{isAr ? 'فقط وقدره: ' : 'Amount in words: '}</span>
              <span className="font-extrabold text-slate-900">{tafqeetText}</span>
            </div>
            <span className="font-mono text-[9px] text-slate-500 shrink-0">
              {voucherTarget.notes || batchDoc?.notes || ''}
            </span>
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
                          +{extraGrnCount} {isAr ? 'مستندات أخرى' : 'more document(s)'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <div className="h-full min-h-[38mm] border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex flex-col items-center justify-center p-2 text-center">
                  <span className="text-[10px] font-extrabold text-slate-700">
                    {isAr ? 'دفعة تحت الحساب / غير مربوطة بأذون استلام بعد' : 'On-Account / Advance Supplier Payment'}
                  </span>
                  <span className="text-[9px] text-slate-500 mt-0.5">
                    {isAr ? 'تُسوى على الفواتير وأذون الاستلام في متابعة المستحقات' : 'Allocated against GRNs in #dues_tracking'}
                  </span>
                </div>
              )}
            </div>

            {printMeta.isCheque && (
              <div className="col-span-7 flex flex-col">
                <div
                  style={{ aspectRatio: '2.15 / 1', maxHeight: '46mm' }}
                  className="w-full border border-slate-400 rounded-lg bg-slate-50 overflow-hidden flex items-center justify-center relative mx-auto"
                >
                  {printMeta.resolvedSelectedImage ? (
                    <>
                      <img
                        src={printMeta.resolvedSelectedImage}
                        alt="Framed Cheque Copy"
                        className="w-full h-full object-contain bg-white"
                      />
                      <span className="absolute bottom-0.5 end-1 px-1.5 py-0.2 rounded bg-slate-900/75 text-white text-[8px] font-bold">
                        {isAr ? 'صورة الشيك المسلم' : 'Cheque Copy'}
                      </span>
                    </>
                  ) : (
                    <div className="flex flex-col items-center justify-center p-2 text-center text-rose-700">
                      <Camera className="h-5 w-5 mb-1 opacity-75" />
                      <span className="text-[9.5px] font-extrabold">
                        {isAr ? 'لم يتم التقاط صورة الشيك بعد' : 'Cheque picture not captured yet'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Acknowledgment & Signature Section */}
        {isOriginal ? (
          <div className="grid grid-cols-12 gap-2.5 pt-1.5 border-t border-slate-300 text-[9.5px]">
            <div className="col-span-3 text-center flex flex-col justify-between">
              <p className="font-bold text-slate-700">{isAr ? 'المُسلِّم (الخزينة/المالية)' : 'Delivered By'}</p>
              <div className="border-b border-dashed border-slate-400 w-28 mx-auto mt-5" />
            </div>
            <div className="col-span-9 bg-amber-50/60 border border-amber-300 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <p className="font-extrabold text-slate-900 text-[9.5px] leading-snug">
                  {isAr ? printMeta.undertakingAr : printMeta.undertakingEn}
                </p>
                <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[9.5px] text-slate-700 font-semibold">
                  <span>{isAr ? 'الاسم: ......................' : 'Name: ....................'}</span>
                  <span>{isAr ? 'الرقم القومي: .................' : 'National ID: ...............'}</span>
                  <span>{isAr ? 'التاريخ: .... / .... / 202' : 'Date: .... / .... / 202'}</span>
                </div>
              </div>
              <div className="h-11 w-24 border border-dashed border-amber-500 rounded bg-white flex items-center justify-center text-[8.5px] text-amber-900 font-bold text-center px-1 shrink-0">
                {isAr ? 'توقيع / ختم المورد' : 'Rep Sign & Stamp'}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-4 pt-1.5 border-t border-slate-300 text-[10px] text-center">
            <div>
              <p className="font-bold text-slate-700 mb-4">{isAr ? 'المحاسب' : 'Accountant'}</p>
              <div className="border-b border-dashed border-slate-400 w-32 mx-auto" />
            </div>
            <div>
              <p className="font-bold text-slate-700 mb-4">{isAr ? 'الاعتماد المالي' : 'Approved By'}</p>
              <div className="border-b border-dashed border-slate-400 w-32 mx-auto" />
            </div>
            <div>
              <p className="font-bold text-slate-700 mb-1">{isAr ? 'ختم الشركة' : 'Company Stamp'}</p>
              <div className="h-9 w-24 mx-auto border border-dashed border-slate-400 rounded flex items-center justify-center text-[8.5px] text-slate-400">
                {isAr ? 'الختم' : 'Stamp'}
              </div>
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
          body * {
            visibility: hidden !important;
          }
          #supplier-payment-a4-print-container,
          #supplier-payment-a4-print-container * {
            visibility: visible !important;
          }
          #supplier-payment-a4-print-container {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 210mm !important;
            height: 297mm !important;
            margin: 0 !important;
            padding: 6mm 8mm !important;
            background: white !important;
            box-shadow: none !important;
            z-index: 99999 !important;
          }
          @page {
            size: A4 portrait;
            margin: 0;
          }
        }
      `}</style>

      <div className="bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 max-w-5xl w-full max-h-[95vh] flex flex-col overflow-hidden">
        {/* Top Action Toolbar (Hidden in Print) */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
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
          <div className="px-5 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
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
        <div className="p-4 sm:p-6 overflow-y-auto flex justify-center bg-slate-200/70">
          <div
            id="supplier-payment-a4-print-container"
            className="bg-white shadow-lg border border-slate-300 w-[210mm] min-h-[297mm] p-[6mm_8mm] flex flex-col justify-between box-border"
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
