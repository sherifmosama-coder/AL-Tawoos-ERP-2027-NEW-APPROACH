import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  CreditCard,
  Eye,
  EyeOff,
  Languages,
  Columns2,
} from 'lucide-react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { tafqeetArabic } from '../utils/tafqeet';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import { getCompanyLogoSrc, getCompanyLogoFallbackSrc } from '../utils/brandLogos';
import ChequeFrameCaptureModal from './banks/ChequeFrameCaptureModal';
import MobileDeepLinkQrButton from './MobileDeepLinkQrButton';
import AttachmentViewerModal from './AttachmentViewerModal';
import {
  partitionRecordAttachments,
  tokenizeSlipHtmlForArchive,
} from '../utils/printedReceiptArchiveHelpers';
import {
  ID_CARD_FRAME_ASPECT,
  buildSupplierVoucherQrUrl,
  getDefaultVoucherSplitMode,
  resolveSupplierPaymentPrintMeta,
} from '../utils/supplierVoucherPrintHelpers';

export default function SupplierPaymentPrintSlip({
  isOpen = false,
  onClose = () => {},
  voucherTarget = null,
  supplier = null,
  originTab = '',
  currentUser = {},
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();

  const [bankDoc, setBankDoc] = useState(null);
  const [cashDoc, setCashDoc] = useState(null);
  const [batchDoc, setBatchDoc] = useState(null);
  const [fetchedSupplier, setFetchedSupplier] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrTargetUrl, setQrTargetUrl] = useState('');

  // In-modal language & A4 split controls
  const [modalIsAr, setModalIsAr] = useState(Boolean(isAr));
  const [splitRatio, setSplitRatio] = useState('1:1'); // '2:1' | '1:1' | 'full'
  const [hasManualSplitChoice, setHasManualSplitChoice] = useState(false);

  const [selectedImageUrl, setSelectedImageUrl] = useState('');
  const [capturedLocalAtt, setCapturedLocalAtt] = useState(null);

  const [selectedRecipientIdFrontUrl, setSelectedRecipientIdFrontUrl] = useState('');
  const [selectedRecipientIdBackUrl, setSelectedRecipientIdBackUrl] = useState('');
  const [capturedLocalIdFrontAtt, setCapturedLocalIdFrontAtt] = useState(null);
  const [capturedLocalIdBackAtt, setCapturedLocalIdBackAtt] = useState(null);
  const [includeRecipientId, setIncludeRecipientId] = useState(true);
  const [promptBackIdCapture, setPromptBackIdCapture] = useState(false);

  const [captureModalKind, setCaptureModalKind] = useState(''); // '' | 'cheque' | 'recipient_id_front' | 'recipient_id_back'
  const [isAttachingCopy, setIsAttachingCopy] = useState(false);
  const [attachStatusMsg, setAttachStatusMsg] = useState({ type: '', text: '' });
  const [previewPrintedAtt, setPreviewPrintedAtt] = useState(null);
  const printContainerRef = useRef(null);

  const bankTxId = String(
    voucherTarget?.bankTxId ||
      (voucherTarget?.sourceType === 'bank_tx' ? voucherTarget?.sourceId : '') ||
      batchDoc?.linkedBankTxId ||
      ''
  ).trim();

  const cashTxId = String(
    voucherTarget?.cashTxId ||
      ((voucherTarget?.sourceType === 'cash_voucher' || voucherTarget?.sourceType === 'cash_tx')
        ? voucherTarget?.sourceId
        : '') ||
      batchDoc?.linkedCashTxId ||
      ''
  ).trim();

  const duesBatchId = String(
    voucherTarget?.duesBatchId ||
      bankDoc?.duesBatchId ||
      cashDoc?.duesBatchId ||
      (voucherTarget?.sourceType === 'dues_batch' ? voucherTarget?.sourceId : '') ||
      ''
  ).trim();

  const supplierId = String(
    supplier?.id ||
      voucherTarget?.supplierId ||
      bankDoc?.partnerId ||
      cashDoc?.partnerId ||
      batchDoc?.supplierId ||
      ''
  ).trim();

  // Sync modal defaults whenever a voucher opens
  useEffect(() => {
    if (!isOpen) return;
    setModalIsAr(Boolean(isAr));
    setHasManualSplitChoice(false);
    setPromptBackIdCapture(false);
  }, [isOpen, isAr, voucherTarget?.sourceId]);

  // Live Firestore subscriptions so photos captured on mobile via QR appear immediately on desktop
  useEffect(() => {
    if (!isOpen || !voucherTarget) {
      setBankDoc(null);
      setCashDoc(null);
      setBatchDoc(null);
      setFetchedSupplier(null);
      setSelectedImageUrl('');
      setCapturedLocalAtt(null);
      setSelectedRecipientIdFrontUrl('');
      setSelectedRecipientIdBackUrl('');
      setCapturedLocalIdFrontAtt(null);
      setCapturedLocalIdBackAtt(null);
      setIncludeRecipientId(true);
      setPromptBackIdCapture(false);
      setAttachStatusMsg({ type: '', text: '' });
      return undefined;
    }

    const unsubs = [];
    if (bankTxId) {
      unsubs.push(
        onSnapshot(
          doc(db, 'bank_transactions', bankTxId),
          (snap) => setBankDoc(snap.exists() ? { id: snap.id, ...snap.data() } : null),
          () => {}
        )
      );
    } else {
      setBankDoc(null);
    }

    if (cashTxId) {
      unsubs.push(
        onSnapshot(
          doc(db, 'cash_transactions', cashTxId),
          (snap) => setCashDoc(snap.exists() ? { id: snap.id, ...snap.data() } : null),
          () => {}
        )
      );
    } else {
      setCashDoc(null);
    }

    if (duesBatchId) {
      unsubs.push(
        onSnapshot(
          doc(db, 'dues_batches', duesBatchId),
          (snap) => setBatchDoc(snap.exists() ? { id: snap.id, ...snap.data() } : null),
          () => {}
        )
      );
    } else {
      setBatchDoc(null);
    }

    return () => {
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore unsubscribe failure
        }
      });
    };
  }, [isOpen, voucherTarget, bankTxId, cashTxId, duesBatchId]);

  useEffect(() => {
    if (!isOpen || supplier || !supplierId) return undefined;
    let cancelled = false;
    getDoc(doc(db, 'suppliers', supplierId))
      .then((sSnap) => {
        if (!cancelled && sSnap && sSnap.exists()) {
          setFetchedSupplier({ id: sSnap.id, ...sSnap.data() });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, supplier, supplierId]);

  useEffect(() => {
    if (!isOpen || !voucherTarget) return;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
    const link = buildSupplierVoucherQrUrl({
      origin,
      originTab,
      bankTxId,
      duesBatchId,
      cashTxId,
      sourceType: voucherTarget.sourceType,
      sourceId: voucherTarget.sourceId,
    });
    setQrTargetUrl(link);
    if (link) {
      generateQRCodeDataURL(link, { width: 192, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
    }
  }, [isOpen, voucherTarget, originTab, bankTxId, duesBatchId, cashTxId]);

  const effectiveTarget = useMemo(() => {
    if (!voucherTarget) return null;
    const localExtras = [];
    if (capturedLocalAtt) localExtras.push(capturedLocalAtt);
    if (capturedLocalIdFrontAtt) localExtras.push(capturedLocalIdFrontAtt);
    if (capturedLocalIdBackAtt) localExtras.push(capturedLocalIdBackAtt);
    const rawList = [
      ...(Array.isArray(bankDoc?.attachments) ? bankDoc.attachments : []),
      ...(Array.isArray(cashDoc?.attachments) ? cashDoc.attachments : []),
      ...(Array.isArray(batchDoc?.attachments) ? batchDoc.attachments : []),
      ...localExtras,
      ...(Array.isArray(voucherTarget.attachments) ? voucherTarget.attachments : []),
    ];
    return {
      ...voucherTarget,
      attachments: rawList,
    };
  }, [voucherTarget, bankDoc, cashDoc, batchDoc, capturedLocalAtt, capturedLocalIdFrontAtt, capturedLocalIdBackAtt]);

  const { printedReceipts: archivedPrintouts } = useMemo(
    () => partitionRecordAttachments(effectiveTarget?.attachments || []),
    [effectiveTarget]
  );

  const printMeta = useMemo(
    () =>
      resolveSupplierPaymentPrintMeta({
        voucherTarget: effectiveTarget || {},
        bankDoc,
        cashDoc,
        batchDoc,
        selectedImageUrl,
        selectedRecipientIdFrontUrl,
        selectedRecipientIdBackUrl,
        includeRecipientId,
      }),
    [
      effectiveTarget,
      bankDoc,
      cashDoc,
      batchDoc,
      selectedImageUrl,
      selectedRecipientIdFrontUrl,
      selectedRecipientIdBackUrl,
      includeRecipientId,
    ]
  );

  // Set default 2:1 (Cheques) or 1:1 (Cash/Transfer) until user switches manually
  useEffect(() => {
    if (!isOpen || hasManualSplitChoice) return;
    setSplitRatio(getDefaultVoucherSplitMode({ isCheque: printMeta.isCheque }));
  }, [isOpen, printMeta.isCheque, hasManualSplitChoice]);

  if (!isOpen || !voucherTarget || typeof document === 'undefined') return null;

  const slipIsAr = modalIsAr;
  const isTwoToOne = splitRatio === '2:1';
  const isFullPage = splitRatio === 'full';
  const printerUserName =
    (slipIsAr
      ? currentUser?.nameAr || currentUser?.name || currentUser?.displayName
      : currentUser?.name || currentUser?.nameAr || currentUser?.displayName) || '';
  const activeSupplier = supplier || fetchedSupplier || {};
  const amount = Math.max(
    0,
    Number(
      voucherTarget.amount ??
        voucherTarget.grossAmount ??
        batchDoc?.netReleaseAmount ??
        cashDoc?.amount ??
        bankDoc?.credit ??
        bankDoc?.debit ??
        0
    ) || 0
  );
  const currency = voucherTarget.currency || bankDoc?.currency || cashDoc?.currency || 'EGP';
  const tafqeetText = tafqeetArabic(amount, currency);
  const docNumber = voucherTarget.sourceId || bankTxId || cashTxId || duesBatchId || '—';
  const paymentDate =
    voucherTarget.paymentDate ||
    voucherTarget.date ||
    batchDoc?.paymentDate ||
    cashDoc?.date ||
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
    cashDoc?.safeName ||
    batchDoc?.sourceLabel ||
    voucherTarget.bankAccountId ||
    '—';
  const supplierDisplayName =
    activeSupplier.taxpayerLegalName ||
    activeSupplier.name ||
    voucherTarget.supplierName ||
    bankDoc?.partnerName ||
    bankDoc?.counterAccountNameAr ||
    cashDoc?.partnerName ||
    batchDoc?.supplierName ||
    supplierId ||
    '—';

  const companyName = slipIsAr
    ? companyProfile.tradeNameAr || companyProfile.legalName
    : companyProfile.tradeNameEn || companyProfile.legalName;

  const hasAnyIdAttachments = printMeta.recipientIdAttachments.length > 0;
  const hasVisibleIdFront = Boolean(printMeta.resolvedRecipientIdFrontImage);
  const hasVisibleIdBack = Boolean(printMeta.resolvedRecipientIdBackImage);
  const hasAnyVisibleId = hasVisibleIdFront || hasVisibleIdBack;

  const handleFrameCaptured = async (capturedAtt) => {
    const activeKind = captureModalKind || 'cheque';
    const isIdFront = activeKind === 'recipient_id_front' || activeKind === 'recipient_id';
    const isIdBack = activeKind === 'recipient_id_back';
    const mediaKind = isIdBack
      ? 'recipient_id_back'
      : isIdFront
      ? 'recipient_id_front'
      : 'cheque_copy';
    const localObj = { ...capturedAtt, kind: mediaKind, id: `LOCAL-${Date.now()}` };

    if (isIdFront) {
      setCapturedLocalIdFrontAtt(localObj);
      setSelectedRecipientIdFrontUrl(capturedAtt.dataUrl);
      setIncludeRecipientId(true);
      setPromptBackIdCapture(true);
    } else if (isIdBack) {
      setCapturedLocalIdBackAtt(localObj);
      setSelectedRecipientIdBackUrl(capturedAtt.dataUrl);
      setIncludeRecipientId(true);
      setPromptBackIdCapture(false);
    } else {
      setCapturedLocalAtt(localObj);
      setSelectedImageUrl(capturedAtt.dataUrl);
    }
    setCaptureModalKind('');
    setAttachStatusMsg({ type: '', text: '' });

    const persistCollection = bankTxId
      ? 'bank_transactions'
      : cashTxId
        ? 'cash_transactions'
        : duesBatchId
          ? 'dues_batches'
          : '';
    const persistDocId = bankTxId || cashTxId || duesBatchId;

    if (!persistCollection || !persistDocId) return;

    setIsAttachingCopy(true);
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
      setAttachStatusMsg({
        type: 'success',
        text: isIdBack
          ? (slipIsAr
              ? `تم حفظ صورة ظهر البطاقة على السجل (${persistDocId}) ✓`
              : `Recipient ID back archived on ${persistDocId} ✓`)
          : isIdFront
          ? (slipIsAr
              ? `تم حفظ صورة وجه البطاقة على السجل (${persistDocId}) ✓`
              : `Recipient ID front archived on ${persistDocId} ✓`)
          : (slipIsAr
              ? `تم حفظ صورة الشيك المؤطرة على السجل (${persistDocId}) ✓`
              : `Framed cheque copy archived on ${persistDocId} ✓`),
      });
    } catch (err) {
      setAttachStatusMsg({
        type: 'error',
        text:
          err?.message ||
          (slipIsAr
            ? 'تعذر أرشفة الصورة في السجل لكنها جاهزة للطباعة.'
            : 'Could not archive image to record; ready for print.'),
      });
    } finally {
      setIsAttachingCopy(false);
    }
  };

  const handlePrint = () => {
    if (!printMeta.canPrint) return;
    const rawHtml = printContainerRef.current?.outerHTML || '';
    window.print();

    const persistCollection = bankTxId
      ? 'bank_transactions'
      : cashTxId
        ? 'cash_transactions'
        : duesBatchId
          ? 'dues_batches'
          : '';
    const persistDocId = bankTxId || cashTxId || duesBatchId;
    if (!persistCollection || !persistDocId || !rawHtml) return;

    const { htmlTemplate, mediaRefs, fallbackMedia } = tokenizeSlipHtmlForArchive({
      rawHtml,
      chequeSrc: printMeta.resolvedSelectedImage,
      idFrontSrc: printMeta.resolvedRecipientIdFrontImage,
      idBackSrc: printMeta.resolvedRecipientIdBackImage,
      recordAttachments: effectiveTarget?.attachments || [],
    });

    const fn = httpsCallable(functions, 'financeArchivePrintedVoucher');
    fn({
      targetCollection: persistCollection,
      targetDocId: persistDocId,
      slipType: 'supplier_payment',
      language: slipIsAr ? 'ar' : 'en',
      splitRatio,
      htmlTemplate,
      mediaRefs,
      fallbackMedia,
      currentUser,
    })
      .then((res) => {
        const ver = res?.data?.version;
        setAttachStatusMsg({
          type: 'success',
          text: slipIsAr
            ? `تم حفظ النسخة المطبوعة رقم v${ver || (archivedPrintouts.length + 1)} على السجل للمعاينة فقط ✓`
            : `Archived printed copy v${ver || (archivedPrintouts.length + 1)} (Preview Only) on record ✓`,
        });
      })
      .catch((err) => {
        setAttachStatusMsg({
          type: 'error',
          text:
            err?.message ||
            (slipIsAr
              ? 'تعذر حفظ نسخة المعاينة من الطباعة على السجل.'
              : 'Could not archive printed copy to record.'),
        });
      });
  };

  const renderHalfVoucher = (halfType) => {
    const isOriginal = halfType === 'original';
    const isCompactSupplierCopy = !isOriginal && isTwoToOne;
    const isExpandedCompanyCopy = isOriginal && (isTwoToOne || isFullPage);

    const halfHeightClass = isFullPage
      ? 'sp-full-page-sheet min-h-[268mm]'
      : isOriginal
      ? isTwoToOne
        ? 'h-[184mm]'
        : 'h-[132mm]'
      : isTwoToOne
      ? 'h-[80mm]'
      : 'h-[132mm]';

    const maxRows = isFullPage
      ? isOriginal
        ? 12
        : 14
      : isOriginal
      ? isTwoToOne
        ? 6
        : 4
      : isTwoToOne
      ? 2
      : 6;
    const visibleGrnRows = printMeta.allocatedItems.slice(0, maxRows);
    const extraGrnCount = Math.max(0, printMeta.allocatedItems.length - visibleGrnRows.length);

    return (
      <div
        className={`flex flex-col justify-between ${halfHeightClass} ${
          isCompactSupplierCopy ? 'px-3.5 py-2' : 'px-4 py-2.5'
        } border-2 border-slate-800 rounded-xl bg-white text-slate-900 relative overflow-hidden`}
      >
        <div className={isCompactSupplierCopy ? 'space-y-1' : 'space-y-1.5'}>
          {/* Top Header */}
          <div
            className={`flex items-center justify-between border-b-2 border-slate-800 ${
              isCompactSupplierCopy ? 'pb-1' : 'pb-1.5'
            } gap-2`}
          >
            <div className="flex items-center min-w-0 shrink-0">
              <img
                src={getCompanyLogoSrc(slipIsAr)}
                alt={companyName}
                onError={(e) => {
                  e.currentTarget.src = getCompanyLogoFallbackSrc(slipIsAr);
                }}
                className={`${isCompactSupplierCopy ? 'h-7 max-w-[96px]' : 'h-9 max-w-[115px]'} w-auto object-contain shrink-0`}
              />
            </div>

            <div className="text-center shrink-0">
              <h2 className="text-xs font-black text-slate-900 tracking-tight">
                {printMeta.isCheque
                  ? (slipIsAr ? 'إيصال استلام شيك' : 'CHEQUE RECEIPT')
                  : printMeta.isCash
                  ? (slipIsAr ? 'سند صرف نقدي' : 'CASH PAYMENT')
                  : (slipIsAr ? 'إشعار سداد بنكي' : 'TRANSFER RECEIPT')}
              </h2>
              <span
                className={`mt-0.5 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                  isOriginal
                    ? 'bg-blue-50 text-blue-900 border-blue-700'
                    : 'bg-slate-100 text-slate-800 border-slate-500'
                }`}
              >
                {isOriginal
                  ? (slipIsAr ? 'أصل الشركة' : 'COMPANY COPY')
                  : printMeta.isSupplierPayee
                    ? (slipIsAr ? 'صورة المورد' : 'SUPPLIER COPY')
                    : (slipIsAr ? 'صورة المستلم' : 'RECIPIENT COPY')}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="text-end font-mono text-[10px] space-y-0.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-300">
                <div className="font-black text-slate-900">{docNumber}</div>
                <div className="text-slate-600">{paymentDate}</div>
              </div>
              {isOriginal && qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="ERP QR"
                  className="w-9 h-9 border border-slate-300 rounded p-0.5 bg-white shrink-0"
                />
              )}
            </div>
          </div>

          {/* Concise Supplier, Channel & Amount Row */}
          <div
            className={`grid grid-cols-12 gap-2 bg-slate-50/90 border border-slate-300 rounded-lg px-2.5 ${
              isCompactSupplierCopy ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]'
            }`}
          >
            <div className="col-span-5">
              <span className="text-slate-500 text-[10px] block">
                {printMeta.isSupplierPayee
                  ? (slipIsAr ? 'المورد:' : 'Supplier:')
                  : (slipIsAr ? 'المستفيد / الحساب:' : 'Payee / Account:')}
              </span>
              <span className="font-black text-slate-900 truncate block">{supplierDisplayName}</span>
            </div>
            <div className="col-span-4">
              <span className="text-slate-500 text-[10px] block">{slipIsAr ? 'الحساب / المرجع:' : 'Account / Ref:'}</span>
              <span className="font-bold text-slate-900 truncate block">{accountLabel}</span>
              <div className="text-[10px] font-mono text-slate-700 flex flex-wrap gap-x-2">
                {refSerial && <span>#{refSerial}</span>}
                {printMeta.isCheque && chequeDueDate && (
                  <span className="font-bold text-blue-800">{chequeDueDate}</span>
                )}
              </div>
            </div>
            <div className="col-span-3 text-end">
              <span className="text-slate-500 text-[10px] block">{slipIsAr ? 'المبلغ:' : 'Amount:'}</span>
              <span className="font-mono font-black text-sm text-slate-900">
                {amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className="text-[10px] font-bold text-slate-600 ms-1">{currency}</span>
            </div>
          </div>

          {/* Concise Tafqeet Bar */}
          <div className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-0.5 text-[10px] truncate">
            <span className="font-extrabold text-slate-900">{tafqeetText}</span>
          </div>

          {/* Middle Body: GRNs Table + Company-Only Images (Cheque / ID Front & Back) */}
          {isOriginal ? (
            <div className="space-y-2">
              <div
                className={`grid gap-2.5 items-stretch ${
                  printMeta.isCheque ? 'grid-cols-12' : 'grid-cols-1'
                }`}
              >
                <div className={printMeta.isCheque ? 'col-span-5' : ''}>
                  {visibleGrnRows.length > 0 ? (
                    <table className="w-full border-collapse border border-slate-300 text-[10px]">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800 font-bold">
                          <th className="border border-slate-300 px-1.5 py-0.5 text-start">
                            {slipIsAr ? 'المستند' : 'Doc'}
                          </th>
                          <th className="border border-slate-300 px-1.5 py-0.5 text-center">
                            {slipIsAr ? 'النوع' : 'Type'}
                          </th>
                          <th className="border border-slate-300 px-1.5 py-0.5 text-end">
                            {slipIsAr ? 'القيمة' : 'Amt'}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleGrnRows.map((item, i) => {
                          const amtVal = Number(item.releasedAmount ?? item.allocatedAmount ?? item.amount ?? 0);
                          const isRet = String(item.docType || '').toLowerCase().includes('return');
                          return (
                            <tr key={item.trancheId || item.id || i} className="font-mono">
                              <td className="border border-slate-300 px-1.5 py-0.5 font-bold truncate max-w-[95px]">
                                {item.docId || item.trancheId || '—'}
                              </td>
                              <td className="border border-slate-300 px-1 py-0.5 text-center font-sans">
                                {isRet ? (slipIsAr ? 'مرتجع' : 'RTN') : (slipIsAr ? 'استلام' : 'GRN')}
                              </td>
                              <td
                                className={`border border-slate-300 px-1.5 py-0.5 text-end font-bold ${
                                  isRet ? 'text-rose-700' : 'text-slate-900'
                                }`}
                              >
                                {isRet ? '-' : ''}
                                {Math.abs(amtVal).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                              </td>
                            </tr>
                          );
                        })}
                        {extraGrnCount > 0 && (
                          <tr>
                            <td colSpan={3} className="border border-slate-300 px-1.5 py-0.5 text-center text-[10px] text-slate-500 font-bold">
                              +{extraGrnCount} {slipIsAr ? 'أخرى' : 'more'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <div
                      className={`h-full ${
                        isExpandedCompanyCopy ? 'min-h-[40mm]' : 'min-h-[30mm]'
                      } border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-2 text-center`}
                    >
                      <span className="text-[10px] font-bold text-slate-600">
                        {slipIsAr ? 'دفعة تحت الحساب' : 'On-Account Payment'}
                      </span>
                    </div>
                  )}
                </div>

                {printMeta.isCheque && (
                  <div className="col-span-7 flex flex-col">
                    <div
                      style={{
                        aspectRatio: '2.15 / 1',
                        maxHeight: isExpandedCompanyCopy ? '66mm' : '46mm',
                      }}
                      className="w-full border border-slate-400 rounded-lg bg-white overflow-hidden flex items-center justify-center mx-auto"
                    >
                      {printMeta.resolvedSelectedImage ? (
                        <img
                          src={printMeta.resolvedSelectedImage}
                          alt="Framed Cheque Copy"
                          className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center p-2 text-center text-slate-400">
                          <Camera className="h-5 w-5 mb-1 opacity-60" />
                          <span className="text-[10px] font-bold">
                            {slipIsAr ? 'صورة الشيك اختيارية (غير مرفقة)' : 'Cheque picture optional (not attached)'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Dedicated spacious ID Front + Back row in 2:1 Expanded Company Copy */}
              {isExpandedCompanyCopy && hasAnyVisibleId && (
                <div className="flex items-center justify-end gap-3 pt-1">
                  {hasVisibleIdFront && (
                    <div className="flex flex-col items-center">
                      <div
                        style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                        className="w-[46mm] border border-slate-400 rounded-md overflow-hidden bg-white flex items-center justify-center"
                      >
                        <img
                          src={printMeta.resolvedRecipientIdFrontImage}
                          alt="Recipient ID Front"
                          className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                        />
                      </div>
                      <span className="text-[10px] font-bold text-slate-600 mt-0.5">
                        {slipIsAr ? 'بطاقة المستلم (الوجه)' : 'Recipient ID (Front)'}
                      </span>
                    </div>
                  )}
                  {hasVisibleIdBack && (
                    <div className="flex flex-col items-center">
                      <div
                        style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                        className="w-[46mm] border border-slate-400 rounded-md overflow-hidden bg-white flex items-center justify-center"
                      >
                        <img
                          src={printMeta.resolvedRecipientIdBackImage}
                          alt="Recipient ID Back"
                          className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                        />
                      </div>
                      <span className="text-[10px] font-bold text-slate-600 mt-0.5">
                        {slipIsAr ? 'بطاقة المستلم (الخلف)' : 'Recipient ID (Back)'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Supplier Copy: NEVER renders Cheque image or ID photos */
            <div>
              {visibleGrnRows.length > 0 ? (
                <table className="w-full border-collapse border border-slate-300 text-[10px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800 font-bold">
                      <th className="border border-slate-300 px-1.5 py-0.5 text-start">
                        {slipIsAr ? 'المستند' : 'Doc'}
                      </th>
                      <th className="border border-slate-300 px-1.5 py-0.5 text-center">
                        {slipIsAr ? 'النوع' : 'Type'}
                      </th>
                      <th className="border border-slate-300 px-1.5 py-0.5 text-end">
                        {slipIsAr ? 'القيمة' : 'Amt'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleGrnRows.map((item, i) => {
                      const amtVal = Number(item.releasedAmount ?? item.allocatedAmount ?? item.amount ?? 0);
                      const isRet = String(item.docType || '').toLowerCase().includes('return');
                      return (
                        <tr key={item.trancheId || item.id || i} className="font-mono">
                          <td className="border border-slate-300 px-1.5 py-0.5 font-bold truncate max-w-[110px]">
                            {item.docId || item.trancheId || '—'}
                          </td>
                          <td className="border border-slate-300 px-1 py-0.5 text-center font-sans">
                            {isRet ? (slipIsAr ? 'مرتجع' : 'RTN') : (slipIsAr ? 'استلام' : 'GRN')}
                          </td>
                          <td
                            className={`border border-slate-300 px-1.5 py-0.5 text-end font-bold ${
                              isRet ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {isRet ? '-' : ''}
                            {Math.abs(amtVal).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                    {extraGrnCount > 0 && (
                      <tr>
                        <td colSpan={3} className="border border-slate-300 px-1.5 py-0.5 text-center text-[10px] text-slate-500 font-bold">
                          +{extraGrnCount} {slipIsAr ? 'مستندات أخرى' : 'more documents'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <div
                  className={`${
                    isCompactSupplierCopy ? 'min-h-[10mm] py-1.5' : 'min-h-[26mm] p-2'
                  } border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center text-center`}
                >
                  <span className="text-[10px] font-bold text-slate-600">
                    {slipIsAr ? 'دفعة تحت الحساب' : 'On-Account Payment'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Acknowledgment & Signature Section (Signatures Only — No Stamps) */}
        {isOriginal ? (
          <div className="pt-1.5 border-t border-slate-300 flex items-end justify-between gap-3 text-[10px]">
            <div className="flex-1 min-w-0 space-y-1.5">
              <p className="font-bold text-slate-800 truncate">
                {slipIsAr ? printMeta.undertakingAr : printMeta.undertakingEn}
              </p>
              {/* Strictly 2 Signatures: Prominent Recipient Signature + Hander Signature */}
              <div className="grid grid-cols-12 gap-4 items-end pt-0.5">
                <div className="col-span-7 bg-slate-50/80 border border-slate-300 rounded-lg px-3 py-1.5">
                  <span className="block font-black text-[10px] text-slate-900">
                    {slipIsAr ? 'توقيع المستلم (إقرار بالاستلام):' : 'Recipient Signature (Acknowledgment):'}
                  </span>
                  <div className={`border-b-2 border-dashed border-slate-500 ${isExpandedCompanyCopy ? 'mt-6' : 'mt-4'}`} />
                </div>
                <div className="col-span-5 px-2 py-1">
                  <span className="block font-bold text-[10px] text-slate-700 text-center">
                    {slipIsAr ? 'توقيع المُسلِّم:' : 'Handed By:'}
                  </span>
                  {printerUserName && (
                    <span className="block text-[9.5px] font-bold text-slate-900 text-center truncate mt-0.5">
                      {printerUserName}
                    </span>
                  )}
                  <div
                    className={`border-b border-dashed border-slate-400 ${
                      printerUserName
                        ? isExpandedCompanyCopy
                          ? 'mt-3'
                          : 'mt-1.5'
                        : isExpandedCompanyCopy
                        ? 'mt-6'
                        : 'mt-4'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* In 1:1 compact Company Copy, show small ID Front / Back cards cleanly beside the signatures */}
            {!isExpandedCompanyCopy && hasAnyVisibleId && (
              <div className="shrink-0 flex items-end gap-1.5">
                {hasVisibleIdFront && (
                  <div className="flex flex-col items-center">
                    <div
                      style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                      className="w-[29mm] border border-slate-400 rounded overflow-hidden bg-white flex items-center justify-center"
                    >
                      <img
                        src={printMeta.resolvedRecipientIdFrontImage}
                        alt="Recipient ID Front"
                        className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                      />
                    </div>
                    <span className="text-[7px] font-bold text-slate-500 leading-tight mt-0.5">
                      {slipIsAr ? 'البطاقة (وجه)' : 'ID Front'}
                    </span>
                  </div>
                )}
                {hasVisibleIdBack && (
                  <div className="flex flex-col items-center">
                    <div
                      style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                      className="w-[29mm] border border-slate-400 rounded overflow-hidden bg-white flex items-center justify-center"
                    >
                      <img
                        src={printMeta.resolvedRecipientIdBackImage}
                        alt="Recipient ID Back"
                        className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                      />
                    </div>
                    <span className="text-[7px] font-bold text-slate-500 leading-tight mt-0.5">
                      {slipIsAr ? 'البطاقة (خلف)' : 'ID Back'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            className={`grid grid-cols-2 gap-8 ${
              isCompactSupplierCopy ? 'pt-1.5 text-[10px]' : 'pt-2 text-[10px]'
            } border-t border-slate-300 text-center`}
          >
            <div>
              <p className={`font-bold text-slate-700 ${isCompactSupplierCopy ? 'mb-3' : 'mb-5'}`}>
                {slipIsAr ? 'المحاسب' : 'Accountant'}
              </p>
              <div className="border-b border-dashed border-slate-400 w-36 mx-auto" />
            </div>
            <div>
              <p className={`font-bold text-slate-700 ${isCompactSupplierCopy ? 'mb-3' : 'mb-5'}`}>
                {slipIsAr ? 'الاعتماد' : 'Approved By'}
              </p>
              <div className="border-b border-dashed border-slate-400 w-36 mx-auto" />
            </div>
          </div>
        )}
      </div>
    );
  };

  return createPortal(
    <div
      id="supplier-payment-print-portal"
      dir={slipIsAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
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
            margin: 0 auto !important;
            padding: 5mm 7mm !important;
            background: white !important;
            box-shadow: none !important;
            border: none !important;
            ${
              isFullPage
                ? `
            display: block !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            `
                : `
            height: 286mm !important;
            max-height: 286mm !important;
            page-break-inside: avoid !important;
            page-break-after: avoid !important;
            break-inside: avoid !important;
            break-after: avoid !important;
            `
            }
          }
          ${
            isFullPage
              ? `
          #supplier-payment-a4-print-container .sp-full-page-sheet {
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          #supplier-payment-a4-print-container .sp-page-break-copy {
            break-before: page !important;
            page-break-before: always !important;
          }
          `
              : ''
          }
        }
      `}</style>

      <div className="sp-print-modal-shell bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 max-w-5xl w-full max-h-[95vh] flex flex-col overflow-hidden">
        {/* Top Modal Header (Title, In-Modal Language Switcher & Close) */}
        <div className="no-print-area bg-slate-900 text-white px-5 py-3 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {printMeta.isCash ? (
              <Vault className="h-5 w-5 text-blue-400 shrink-0" />
            ) : printMeta.isCheque ? (
              <FileText className="h-5 w-5 text-amber-400 shrink-0" />
            ) : (
              <Landmark className="h-5 w-5 text-blue-400 shrink-0" />
            )}
            <div className="min-w-0">
              <h3 className="font-bold text-sm truncate">
                {slipIsAr
                  ? `معاينة وطباعة سند سداد مورد (${docNumber})`
                  : `Supplier Payment Voucher Printout (${docNumber})`}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {isFullPage
                  ? slipIsAr
                    ? 'صفحتان A4 مستقلتان: أصل الشركة (لتوقيع المستلم + الصور) + صورة المورد'
                    : 'Two separate A4 pages: Company Copy (Signature + Media) & Supplier Copy'
                  : slipIsAr
                  ? 'نصفين على ورقة A4: أصل الشركة (لتوقيع المستلم + الصور) + صورة المورد'
                  : 'Single-sheet A4 two-up: Company Copy (Signature + Media) & Supplier Copy'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* In-Modal Language Toggle */}
            <div className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-xl p-0.5 text-[11px] font-bold">
              <Languages className="h-3.5 w-3.5 text-slate-400 mx-1.5" />
              <button
                type="button"
                onClick={() => setModalIsAr(true)}
                className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                  slipIsAr ? 'bg-brand-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                عربي
              </button>
              <button
                type="button"
                onClick={() => setModalIsAr(false)}
                className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                  !slipIsAr ? 'bg-brand-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Dedicated Printout Configurator Bar (Visual Hierarchy by Importance & Use Case) */}
        <div className="no-print-area bg-white border-b border-slate-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {/* Capture & Companion Tools */}
          <div className="flex flex-wrap items-center gap-2">
            {/* 1. Mandatory Cheque Photo Capture (Cheques Only) */}
            {printMeta.isCheque && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isAttachingCopy}
                  onClick={() => setCaptureModalKind('cheque')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition ${
                    printMeta.resolvedSelectedImage
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
                      : 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm animate-pulse'
                  }`}
                >
                  <Camera className="h-4 w-4" />
                  <span>
                    {printMeta.resolvedSelectedImage
                      ? (slipIsAr ? 'إعادة تصوير الشيك' : 'Retake Cheque')
                      : (slipIsAr ? 'تصوير الشيك داخل الإطار' : 'Capture Cheque')}
                  </span>
                </button>

                {printMeta.imageAttachments.length > 1 && (
                  <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 px-1.5 py-1 rounded-lg">
                    <ImageIcon className="h-3 w-3 text-slate-500" />
                    {printMeta.imageAttachments.map((att, idx) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => setSelectedImageUrl(att.dataUrl)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                          printMeta.resolvedSelectedImage === att.dataUrl
                            ? 'bg-brand-600 text-white'
                            : 'text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        #{idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 2. Optional ID Front / Back Capture Flow (All Payment Types) */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isAttachingCopy}
                onClick={() => setCaptureModalKind('recipient_id_front')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition border ${
                  hasAnyIdAttachments
                    ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                }`}
              >
                <CreditCard className="h-3.5 w-3.5 text-emerald-600" />
                <span>
                  {printMeta.recipientIdFrontAttachments.length > 0
                    ? (slipIsAr ? 'تحديث وجه البطاقة' : 'Retake ID Front')
                    : (slipIsAr ? 'صورة البطاقة (اختياري)' : 'ID Photo (Optional)')}
                </span>
              </button>

              {printMeta.recipientIdFrontAttachments.length > 0 && (
                <button
                  type="button"
                  disabled={isAttachingCopy}
                  onClick={() => setCaptureModalKind('recipient_id_back')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition border ${
                    printMeta.recipientIdBackAttachments.length > 0
                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  <span>
                    {printMeta.recipientIdBackAttachments.length > 0
                      ? (slipIsAr ? 'تحديث الخلف ✓' : 'ID Back ✓')
                      : (slipIsAr ? '+ الخلف (اختياري)' : '+ ID Back')}
                  </span>
                </button>
              )}

              {hasAnyIdAttachments && (
                <button
                  type="button"
                  onClick={() => setIncludeRecipientId((prev) => !prev)}
                  title={
                    includeRecipientId
                      ? (slipIsAr ? 'إخفاء صور البطاقة من الطباعة' : 'Hide ID photos from printout')
                      : (slipIsAr ? 'إظهار صور البطاقة في الطباعة' : 'Show ID photos on printout')
                  }
                  className={`p-1.5 rounded-lg border text-xs cursor-pointer transition ${
                    includeRecipientId
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-slate-100 border-slate-300 text-slate-400 hover:text-slate-700'
                  }`}
                >
                  {includeRecipientId ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>

            {/* 3. Mobile-Phone Deep Link QR Trigger */}
            <MobileDeepLinkQrButton
              targetUrl={qrTargetUrl}
              isAr={slipIsAr}
              variant="light"
            />

            {archivedPrintouts.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap bg-violet-50 border border-violet-200 px-2 py-1 rounded-lg">
                <span className="text-[10px] font-black text-violet-900">
                  {slipIsAr ? 'نسخ مطبوعة:' : 'Printed:'}
                </span>
                {archivedPrintouts.map((prn) => (
                  <button
                    key={prn.id || prn.version}
                    type="button"
                    onClick={() => setPreviewPrintedAtt(prn)}
                    title={slipIsAr ? 'معاينة فقط' : 'Preview Only'}
                    className="px-1.5 py-0.5 rounded bg-white hover:bg-violet-600 hover:text-white border border-violet-300 text-violet-800 font-mono text-[10px] font-bold transition cursor-pointer"
                  >
                    v{prn.version}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Group: Page Split Switcher + Primary Print CTA */}
          <div className="flex items-center gap-2.5">
            <div
              className="inline-flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5 text-[11px] font-bold"
              title={slipIsAr ? 'تخطيط الطباعة (2:1 / 1:1 / صفحتان)' : 'Print Layout (2:1 / 1:1 / Full Page)'}
            >
              <Columns2 className="h-3.5 w-3.5 text-slate-500 mx-1.5" />
              <button
                type="button"
                onClick={() => {
                  setSplitRatio('2:1');
                  setHasManualSplitChoice(true);
                }}
                className={`px-2 py-1 rounded-md transition cursor-pointer ${
                  isTwoToOne ? 'bg-white text-blue-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2:1
              </button>
              <button
                type="button"
                onClick={() => {
                  setSplitRatio('1:1');
                  setHasManualSplitChoice(true);
                }}
                className={`px-2 py-1 rounded-md transition cursor-pointer ${
                  splitRatio === '1:1' ? 'bg-white text-blue-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1:1
              </button>
              <button
                type="button"
                onClick={() => {
                  setSplitRatio('full');
                  setHasManualSplitChoice(true);
                }}
                className={`px-2 py-1 rounded-md transition cursor-pointer whitespace-nowrap ${
                  isFullPage ? 'bg-white text-blue-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {slipIsAr ? 'صفحتان' : 'Full Page'}
              </button>
            </div>

            <button
              type="button"
              disabled={isAttachingCopy}
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-black transition cursor-pointer shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Printer className="h-4 w-4" />
              <span>{slipIsAr ? 'طباعة السند (A4)' : 'Print Voucher (A4)'}</span>
            </button>
          </div>
        </div>

        {/* Post-Front ID Sequential Choice Prompt */}
        {promptBackIdCapture && (
          <div className="no-print-area px-5 py-2.5 border-b border-emerald-200 bg-emerald-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-900 font-bold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                {slipIsAr
                  ? 'تم حفظ وجه البطاقة ✓ — هل ترغب في تصوير ظهر البطاقة أيضاً؟'
                  : 'Front ID side saved ✓ — Would you like to capture the back side too?'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPromptBackIdCapture(false);
                  setCaptureModalKind('recipient_id_back');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{slipIsAr ? 'تصوير الخلف أيضاً' : 'Capture Back Too'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPromptBackIdCapture(false)}
                className="px-3 py-1 rounded-lg bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold cursor-pointer"
              >
                {slipIsAr ? 'حفظ الوجه فقط' : 'Keep Front Only'}
              </button>
            </div>
          </div>
        )}

        {/* Status / Optional Cheque Reminder Banner (Screen Only) */}
        {(attachStatusMsg.text || (printMeta.isCheque && !printMeta.hasChequeImage)) && (
          <div className="no-print-area px-5 py-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            {printMeta.isCheque && !printMeta.hasChequeImage ? (
              <div className="flex items-center gap-2 text-amber-800 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  {slipIsAr
                    ? 'اختياري: لم تُرفق صورة الشيك بعد — يمكنك التقاطها من الشريط أعلاه أو عبر QR الموبايل، أو الطباعة مباشرة.'
                    : 'Optional: No cheque photo attached yet — capture via toolbar / Mobile QR, or print directly.'}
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
            ref={printContainerRef}
            id="supplier-payment-a4-print-container"
            className={
              isFullPage
                ? 'bg-white shadow-lg border border-slate-300 w-[210mm] min-w-[210mm] shrink-0 p-[5mm_7mm] flex flex-col gap-5 box-border'
                : 'bg-white shadow-lg border border-slate-300 w-[210mm] min-w-[210mm] shrink-0 h-[286mm] p-[5mm_7mm] flex flex-col justify-between box-border'
            }
          >
            {/* Top Portion / Page 1: Company Copy (Rep Acknowledgment + Media) */}
            {renderHalfVoucher('original')}

            {/* Dashed Scissors Cut Line (Split modes only) */}
            {!isFullPage && (
              <div className="flex items-center gap-2.5 py-0.5 my-0.5 text-slate-400">
                <div className="flex-1 border-b border-dashed border-slate-400" />
                <Scissors className="h-3.5 w-3.5 shrink-0" />
                <div className="flex-1 border-b border-dashed border-slate-400" />
              </div>
            )}

            {/* Bottom Portion / Page 2: Supplier Copy (No Media) */}
            {isFullPage ? (
              <div className="sp-page-break-copy">
                {renderHalfVoucher('copy')}
              </div>
            ) : (
              renderHalfVoucher('copy')
            )}
          </div>
        </div>
      </div>

      {/* Interactive Cheque / Recipient ID Frame Capture Modal */}
      <ChequeFrameCaptureModal
        isOpen={Boolean(captureModalKind)}
        captureKind={captureModalKind || 'cheque'}
        onClose={() => setCaptureModalKind('')}
        onCaptured={handleFrameCaptured}
        isSaving={isAttachingCopy}
        isAr={slipIsAr}
      />

      {/* Preview-Only Reader for Archived Printed Versions */}
      <AttachmentViewerModal
        attachment={previewPrintedAtt}
        recordAttachments={effectiveTarget?.attachments || []}
        isOpen={Boolean(previewPrintedAtt)}
        onClose={() => setPreviewPrintedAtt(null)}
      />
    </div>,
    document.body
  );
}
