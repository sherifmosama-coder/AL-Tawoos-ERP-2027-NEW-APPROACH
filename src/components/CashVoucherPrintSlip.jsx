import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Printer,
  X,
  CheckCircle2,
  ShieldCheck,
  QrCode,
  Receipt,
  Camera,
  CreditCard,
  Eye,
  EyeOff,
  Languages,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import { tafqeetArabic } from '../utils/tafqeet.js';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator.js';
import { EGP_DENOMINATIONS } from '../utils/cashLedgerEngine.js';
import { useCompanyProfile } from '../hooks/useCompanyProfile.js';
import { isVirtualSafe } from '../utils/virtualSafeHelpers.js';
import SafeAvatar from './SafeAvatar.jsx';
import VatNumberDisplay from './VatNumberDisplay.jsx';
import ChequeFrameCaptureModal from './banks/ChequeFrameCaptureModal.jsx';
import { getCompanyLogoSrc, getCompanyLogoFallbackSrc } from '../utils/brandLogos.js';
import MobileDeepLinkQrButton from './MobileDeepLinkQrButton.jsx';
import AttachmentViewerModal from './AttachmentViewerModal.jsx';
import {
  ID_CARD_FRAME_ASPECT,
  resolveSupplierPaymentPrintMeta,
} from '../utils/supplierVoucherPrintHelpers.js';
import {
  partitionRecordAttachments,
  tokenizeSlipHtmlForArchive,
} from '../utils/printedReceiptArchiveHelpers.js';

export default function CashVoucherPrintSlip({
  voucher,
  safe,
  activeSafeId,
  currentUser = {},
  onClose,
}) {
  const { i18n } = useTranslation();
  const appIsAr = i18n.language === 'ar';
  const { companyProfile } = useCompanyProfile();

  const [modalIsAr, setModalIsAr] = useState(appIsAr);
  const [liveCashDoc, setLiveCashDoc] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [capturedLocalIdFrontAtt, setCapturedLocalIdFrontAtt] = useState(null);
  const [capturedLocalIdBackAtt, setCapturedLocalIdBackAtt] = useState(null);
  const [includeRecipientId, setIncludeRecipientId] = useState(true);
  const [promptBackIdCapture, setPromptBackIdCapture] = useState(false);
  const [captureModalKind, setCaptureModalKind] = useState(''); // '' | 'recipient_id_front' | 'recipient_id_back'
  const [isAttachingCopy, setIsAttachingCopy] = useState(false);
  const [attachStatusMsg, setAttachStatusMsg] = useState({ type: '', text: '' });
  const [previewPrintedAtt, setPreviewPrintedAtt] = useState(null);
  const printContainerRef = useRef(null);

  useEffect(() => {
    setModalIsAr(appIsAr);
  }, [appIsAr, voucher?.id]);

  // Live Firestore subscription so ID photos captured on mobile via QR appear immediately on desktop
  useEffect(() => {
    setLiveCashDoc(null);
    setCapturedLocalIdFrontAtt(null);
    setCapturedLocalIdBackAtt(null);
    setPromptBackIdCapture(false);
    setAttachStatusMsg({ type: '', text: '' });
    if (!voucher?.id) return undefined;
    const unsub = onSnapshot(
      doc(db, 'cash_transactions', voucher.id),
      (snap) => {
        if (snap.exists()) setLiveCashDoc({ id: snap.id, ...snap.data() });
      },
      () => {}
    );
    return () => unsub();
  }, [voucher?.id]);

  const effectiveSafeId = activeSafeId || safe?.id;
  const safeIdForUrl = voucher?.safeId || safe?.id || 'SAFE-01';
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
  const qrTargetUrl = voucher?.id
    ? `${currentOrigin}/#cash_safes?module=finance&subTab=${encodeURIComponent(safeIdForUrl)}&voucherId=${encodeURIComponent(voucher.id)}&printVoucher=1`
    : '';

  useEffect(() => {
    if (qrTargetUrl) {
      generateQRCodeDataURL(qrTargetUrl, { width: 150, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
    } else {
      setQrDataUrl('');
    }
  }, [qrTargetUrl]);

  const liveVoucher = useMemo(() => {
    if (!voucher) return null;
    const mergedAttachments = [
      ...(capturedLocalIdFrontAtt ? [capturedLocalIdFrontAtt] : []),
      ...(capturedLocalIdBackAtt ? [capturedLocalIdBackAtt] : []),
      ...(Array.isArray(liveCashDoc?.attachments) ? liveCashDoc.attachments : []),
      ...(Array.isArray(voucher?.attachments) ? voucher.attachments : []),
    ];
    return {
      ...voucher,
      ...(liveCashDoc || {}),
      attachments: mergedAttachments,
    };
  }, [voucher, liveCashDoc, capturedLocalIdFrontAtt, capturedLocalIdBackAtt]);

  const idMediaMeta = useMemo(
    () =>
      resolveSupplierPaymentPrintMeta({
        voucherTarget: liveVoucher || {},
        cashDoc: liveVoucher,
        includeRecipientId,
      }),
    [liveVoucher, includeRecipientId]
  );

  const { printedReceipts: archivedPrintouts } = useMemo(
    () => partitionRecordAttachments(liveVoucher?.attachments || []),
    [liveVoucher]
  );

  if (!liveVoucher) return null;

  const isAr = modalIsAr;
  const isTransfer = liveVoucher.type === 'safe_transfer';
  const isTargetSafe = isTransfer && Boolean(effectiveSafeId && liveVoucher.targetSafeId === effectiveSafeId);
  const isOutflow = isTransfer ? !isTargetSafe : (liveVoucher.direction === 'out');
  const isInflow = isTransfer ? isTargetSafe : (liveVoucher.direction === 'in');

  const tafqeetText = tafqeetArabic(liveVoucher.amount, liveVoucher.currency || 'EGP');

  const handlePrint = () => {
    const rawHtml = printContainerRef.current?.outerHTML || '';
    window.print();
    if (!liveVoucher?.id || !rawHtml) return;

    const { htmlTemplate, mediaRefs, fallbackMedia } = tokenizeSlipHtmlForArchive({
      rawHtml,
      idFrontSrc: includeRecipientId ? idMediaMeta.resolvedRecipientIdFrontImage : '',
      idBackSrc: includeRecipientId ? idMediaMeta.resolvedRecipientIdBackImage : '',
      recordAttachments: liveVoucher.attachments || [],
    });

    const fn = httpsCallable(functions, 'financeArchivePrintedVoucher');
    fn({
      targetCollection: 'cash_transactions',
      targetDocId: liveVoucher.id,
      slipType: 'cash_voucher',
      language: isAr ? 'ar' : 'en',
      splitRatio: '1:1',
      htmlTemplate,
      mediaRefs,
      fallbackMedia,
      currentUser,
    })
      .then((res) => {
        const ver = res?.data?.version;
        setAttachStatusMsg({
          type: 'success',
          text: isAr
            ? `تم حفظ النسخة المطبوعة رقم v${ver || (archivedPrintouts.length + 1)} على السند للمعاينة فقط ✓`
            : `Archived printed copy v${ver || (archivedPrintouts.length + 1)} (Preview Only) ✓`,
        });
      })
      .catch((err) => {
        setAttachStatusMsg({
          type: 'error',
          text:
            err?.message ||
            (isAr ? 'تعذر حفظ نسخة المعاينة من الطباعة.' : 'Could not archive printed copy.'),
        });
      });
  };

  const handleFrameCaptured = async (capturedAtt) => {
    const kindCaptured = captureModalKind || 'recipient_id_front';
    const isIdBack = kindCaptured === 'recipient_id_back';
    setCaptureModalKind('');
    if (!capturedAtt?.dataUrl) return;

    const taggedAtt = { ...capturedAtt, kind: kindCaptured };
    if (isIdBack) {
      setCapturedLocalIdBackAtt(taggedAtt);
      setIncludeRecipientId(true);
      setPromptBackIdCapture(false);
    } else {
      setCapturedLocalIdFrontAtt(taggedAtt);
      setIncludeRecipientId(true);
      setPromptBackIdCapture(true);
    }

    if (!liveVoucher.id) return;
    setIsAttachingCopy(true);
    try {
      const fn = httpsCallable(functions, 'financeAttachChequeCopy');
      await fn({
        txId: liveVoucher.id,
        targetCollection: 'cash_transactions',
        targetDocId: liveVoucher.id,
        mediaKind: kindCaptured,
        attachment: taggedAtt,
        currentUser,
      });
      setAttachStatusMsg({
        type: 'success',
        text: isIdBack
          ? (isAr ? `تم حفظ ظهر البطاقة على السند (${liveVoucher.id}) ✓` : `ID back archived on ${liveVoucher.id} ✓`)
          : (isAr ? `تم حفظ وجه البطاقة على السند (${liveVoucher.id}) ✓` : `ID front archived on ${liveVoucher.id} ✓`),
      });
    } catch (err) {
      setAttachStatusMsg({
        type: 'error',
        text:
          err?.message ||
          (isAr ? 'تعذر أرشفة الصورة في السجل لكنها جاهزة للطباعة.' : 'Could not archive image to record; ready for print.'),
      });
    } finally {
      setIsAttachingCopy(false);
    }
  };

  const hasVisibleIdFront = includeRecipientId && Boolean(idMediaMeta.resolvedRecipientIdFrontImage);
  const hasVisibleIdBack = includeRecipientId && Boolean(idMediaMeta.resolvedRecipientIdBackImage);
  const hasAnyVisibleId = hasVisibleIdFront || hasVisibleIdBack;

  const companyName = isAr
    ? (companyProfile.tradeNameAr || companyProfile.legalName)
    : (companyProfile.tradeNameEn || companyProfile.legalName);

  const safeName = isAr ? (safe?.nameAr || liveVoucher.safeId) : (safe?.nameEn || safe?.nameAr || liveVoucher.safeId);

  let typeName = isAr ? (liveVoucher.typeAr || liveVoucher.type) : (liveVoucher.typeEn || liveVoucher.typeAr || liveVoucher.type);
  if (isTransfer) {
    typeName = isTargetSafe
      ? (isAr ? 'سند تحويل نقدية وارد (استلام)' : 'Inter-Safe Transfer Receipt Slip')
      : (isAr ? 'سند تحويل نقدية صادر (إرسال)' : 'Inter-Safe Transfer Outflow Slip');
  }

  let mainAccName = isAr ? (liveVoucher.mainAccountAr || liveVoucher.mainAccount) : (liveVoucher.mainAccountEn || liveVoucher.mainAccountAr || liveVoucher.mainAccount);
  if (isTransfer) {
    mainAccName = isTargetSafe
      ? (isAr ? 'تحويل وارد من خزينة' : 'Transfer from Safe')
      : (isAr ? 'تحويل صادر إلى خزينة' : 'Transfer to Safe');
  }

  let counterpartyLabel = isOutflow ? (isAr ? 'المنصرف إليه:' : 'Paid To:') : (isAr ? 'المستلم منه:' : 'Received From:');
  let counterpartyName = liveVoucher.subAccountName || liveVoucher.subAccountId || (isAr ? 'غير محدد' : 'Unspecified');
  let counterpartySub = liveVoucher.subAccountId;

  if (isTransfer) {
    if (isTargetSafe) {
      counterpartyLabel = isAr ? 'الخزينة المحولة (المصدر):' : 'Source Vault:';
      counterpartyName = liveVoucher.sourceSafeNameAr || liveVoucher.sourceSafeNameEn || liveVoucher.sourceSafeId;
      counterpartySub = liveVoucher.sourceSafeId;
    } else {
      counterpartyLabel = isAr ? 'الخزينة المستلمة (الوجهة):' : 'Destination Vault:';
      counterpartyName = liveVoucher.targetSafeNameAr || liveVoucher.targetSafeNameEn || liveVoucher.targetSafeId;
      counterpartySub = liveVoucher.targetSafeId;
    }
  }

  // Filter denominations with count !== 0 for non-dense breakdown (including negative change notes)
  const activeDenominations = liveVoucher.denominations
    ? EGP_DENOMINATIONS.filter((d) => (Number(liveVoucher.denominations[d]) || 0) !== 0)
    : [];

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div id="isolated-financial-print-portal">
      {/* Dynamic Scoped Print CSS Styles for STRICT 1-Page Portrait A4 */}
      <style dangerouslySetInnerHTML={{__html: `
        @media screen {
          #isolated-financial-print-portal {
            position: fixed;
            inset: 0;
            z-index: 99999;
          }
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 6mm 10mm;
          }
          html, body {
            width: 100% !important;
            height: auto !important;
            max-height: 100% !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: hidden !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #root,
          body > *:not(#isolated-financial-print-portal) {
            display: none !important;
            height: 0 !important;
            max-height: 0 !important;
            overflow: hidden !important;
          }
          #isolated-financial-print-portal {
            display: block !important;
            position: static !important;
            width: 100% !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          .voucher-print-modal-overlay {
            position: static !important;
            display: block !important;
            width: 100% !important;
            height: auto !important;
            padding: 0 !important;
            margin: 0 !important;
            overflow: visible !important;
            background: transparent !important;
          }
          #printable-cash-voucher {
            position: relative !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 190mm !important;
            height: auto !important;
            max-height: 270mm !important;
            margin: 0 auto !important;
            padding: 0 !important;
            box-shadow: none !important;
            border: none !important;
            background: #ffffff !important;
            page-break-inside: avoid !important;
            page-break-after: avoid !important;
            page-break-before: avoid !important;
            break-inside: avoid !important;
            break-after: avoid !important;
            break-before: avoid !important;
          }
          .no-print-area {
            display: none !important;
          }
        }
      `}} />

      {/* Screen Overlay Modal */}
      <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto voucher-print-modal-overlay print:static print:p-0 print:m-0 print:bg-white print:overflow-visible print:w-full print:h-auto">
        {/* Top Floating Control Bar (Hidden during print) */}
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center justify-center gap-2 bg-slate-900/95 text-white px-4 py-2 rounded-2xl shadow-2xl border border-slate-700 max-w-[96vw] no-print-area">
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-lg active:scale-95"
          >
            <Printer className="h-4 w-4" />
            <span>{isAr ? 'طباعة السند (A4 فردي)' : 'Print Voucher (Single A4)'}</span>
          </button>

          <button
            type="button"
            onClick={() => setCaptureModalKind('recipient_id_front')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5 text-emerald-400" />
            <span>
              {idMediaMeta.resolvedRecipientIdFrontImage
                ? (isAr ? 'تحديث صورة البطاقة' : 'Update Recipient ID')
                : (isAr ? 'إرفاق بطاقة المستلم' : 'Attach Recipient ID')}
            </span>
          </button>

          {idMediaMeta.resolvedRecipientIdFrontImage && !idMediaMeta.resolvedRecipientIdBackImage && (
            <button
              type="button"
              onClick={() => setCaptureModalKind('recipient_id_back')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 rounded-xl font-bold text-[11px] transition cursor-pointer"
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>{isAr ? '+ خلف البطاقة' : '+ ID Back'}</span>
            </button>
          )}

          {idMediaMeta.recipientIdAttachments.length > 0 && (
            <button
              type="button"
              onClick={() => setIncludeRecipientId((prev) => !prev)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                includeRecipientId
                  ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
              title={isAr ? 'إظهار/إخفاء البطاقة في الطباعة' : 'Toggle Recipient ID on print'}
            >
              {includeRecipientId ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>{isAr ? 'البطاقة' : 'ID'}</span>
            </button>
          )}

          <MobileDeepLinkQrButton
            targetUrl={qrTargetUrl}
            isAr={isAr}
            variant="dark"
            buttonLabelAr="QR للموبايل"
            buttonLabelEn="Mobile QR"
          />

          {archivedPrintouts.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-800 border border-violet-500/40 px-2 py-1 rounded-xl">
              <span className="text-[10px] font-bold text-violet-300">
                {isAr ? 'نسخ:' : 'Printed:'}
              </span>
              {archivedPrintouts.map((prn) => (
                <button
                  key={prn.id || prn.version}
                  type="button"
                  onClick={() => setPreviewPrintedAtt(prn)}
                  title={isAr ? 'معاينة فقط' : 'Preview Only'}
                  className="px-1.5 py-0.5 rounded bg-violet-500/20 hover:bg-violet-600 text-violet-200 font-mono text-[10px] font-bold cursor-pointer"
                >
                  v{prn.version}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setModalIsAr((prev) => !prev)}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
          >
            <Languages className="h-3.5 w-3.5 text-blue-400" />
            <span>{isAr ? 'EN' : 'عربي'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold text-xs transition cursor-pointer"
          >
            <X className="h-4 w-4" />
            <span>{isAr ? 'إغلاق' : 'Close'}</span>
          </button>
        </div>

        {/* Sequential Back ID Prompt & Archive Feedback Banner */}
        {(promptBackIdCapture || attachStatusMsg.text) && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center gap-2 px-4 py-2 rounded-xl shadow-xl border text-xs bg-white/95 backdrop-blur-xs border-emerald-300 max-w-[92vw] no-print-area">
            {promptBackIdCapture ? (
              <>
                <span className="font-bold text-emerald-950">
                  {isAr ? 'تم حفظ وجه البطاقة ✓ — هل تريد تصوير ظهر البطاقة أيضاً؟' : 'Front ID saved ✓ — Capture back side too?'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPromptBackIdCapture(false);
                    setCaptureModalKind('recipient_id_back');
                  }}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer"
                >
                  {isAr ? 'تصوير الخلف أيضاً' : 'Capture Back Too'}
                </button>
                <button
                  type="button"
                  onClick={() => setPromptBackIdCapture(false)}
                  className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'حفظ الوجه فقط' : 'Save Front Only'}
                </button>
              </>
            ) : (
              <span className={`font-bold ${attachStatusMsg.type === 'error' ? 'text-amber-700' : 'text-emerald-700'}`}>
                {attachStatusMsg.text}
              </span>
            )}
          </div>
        )}

        {/* A4 Printable Document Container - Fitted to single portrait A4 */}
        <div
          ref={printContainerRef}
          id="printable-cash-voucher"
          className="bg-white text-slate-900 w-full max-w-[210mm] max-h-[297mm] p-6 sm:p-7 rounded-2xl shadow-2xl border border-slate-200 text-right font-sans my-auto print:my-0 flex flex-col justify-between print:border-none print:shadow-none print:p-0 print:m-0 print:max-w-none print:w-full print:rounded-none"
          dir={isAr ? 'rtl' : 'ltr'}
        >
          <div>
            {/* 1. Header: Authentic Brand Logo, System_config SSOT & Voucher Meta */}
            <div className="border-b border-slate-300 pb-2.5 mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <img
                  src={getCompanyLogoSrc(isAr)}
                  alt="Logo"
                  onError={(e) => { e.currentTarget.src = getCompanyLogoFallbackSrc(isAr); }}
                  className="h-11 w-auto max-w-[140px] object-contain shrink-0"
                />
                <div>
                  <h1 className="text-sm sm:text-base font-black text-slate-900 leading-tight">
                    {companyName}
                  </h1>
                  <div className="text-[10px] text-slate-600 font-mono mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>{isAr ? 'رقم ضريبي:' : 'Tax ID:'}</span>
                    {companyProfile.taxCardNumber ? (
                      <VatNumberDisplay value={companyProfile.taxCardNumber} />
                    ) : (
                      <span>—</span>
                    )}
                    <span className="text-slate-300">|</span>
                    <span>{isAr ? 'س.ت:' : 'CR:'}</span>
                    <span>{companyProfile.commercialRegister || '—'}</span>
                  </div>
                </div>
              </div>

            <div className="text-left border-s border-slate-200 ps-4">
              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider inline-block ${
                isOutflow ? 'bg-rose-50 text-rose-800 border border-rose-200' :
                isInflow ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' :
                'bg-amber-50 text-amber-800 border border-amber-200'
              }`}>
                {typeName}
              </span>
              <div className="text-xs font-mono font-black text-slate-900 mt-1">
                <span className="text-[10px] font-normal text-slate-400 me-1">{isAr ? 'رقم:' : 'No:'}</span>
                {liveVoucher.id}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                {liveVoucher.createdAt ? new Date(liveVoucher.createdAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US') : ''} • {liveVoucher.createdAt ? new Date(liveVoucher.createdAt).toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' }) : ''}
              </div>
              {safe?.logoDataUrl && (
                <div className="mt-1 flex items-center justify-end gap-1.5">
                  <SafeAvatar safe={safe} size="xs" />
                  <span className="text-[10px] font-bold text-slate-600">{safeName}</span>
                </div>
              )}
            </div>
          </div>

          {/* 2. Primary Financial Block: Amount & Tafqeet (Light, Simple outline) */}
          <div className="bg-slate-50/60 border border-slate-200 rounded-xl p-2.5 mb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 flex-1">
              <span className="text-[10px] font-bold text-slate-400 block uppercase">
                {isAr ? 'كتابة:' : 'In Words:'}
              </span>
              <p className="text-xs sm:text-sm font-black text-slate-900 font-serif leading-relaxed">
                {tafqeetText}
              </p>
            </div>

            <div className="text-start sm:text-end shrink-0 sm:border-s sm:border-slate-200 sm:ps-4">
              <span className="text-[10px] font-bold text-slate-400 block uppercase">
                {isAr ? 'المبلغ:' : 'Amount:'}
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-black font-mono text-slate-900">
                  {Number(liveVoucher.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-xs font-bold text-slate-600">{liveVoucher.currency || 'EGP'}</span>
              </div>
              <span className="text-[10px] text-slate-500 font-medium">
                {isAr ? 'الخزينة:' : 'Safe:'} <strong className="text-slate-800">{safeName}</strong>
              </span>
            </div>
          </div>

          {/* 3. Transaction Details Specs Grid (Concise & Clean) */}
          <div className="border border-slate-200 rounded-xl overflow-hidden mb-2.5 text-xs">
            <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200 bg-slate-50/50">
              <div className="p-2">
                <span className="text-[10px] text-slate-400 block font-bold mb-0.5">
                  {counterpartyLabel}
                </span>
                <span className="font-extrabold text-slate-900 block text-xs">
                  {counterpartyName}
                </span>
                {counterpartySub && counterpartyName !== counterpartySub && (
                  <span className="text-[10px] text-slate-400 font-mono block mt-0.5">{counterpartySub}</span>
                )}
              </div>

              <div className="p-2">
                <span className="text-[10px] text-slate-400 block font-bold mb-0.5">
                  {isAr ? 'الحساب:' : 'Account:'}
                </span>
                <span className="font-extrabold text-slate-800 block text-xs">
                  {mainAccName || (isAr ? 'خزينة رئيسية' : 'Main Cash Safe')}
                </span>
                <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                  {liveVoucher.sourceSafeId || liveVoucher.safeId || 'SAFE-01'}
                </span>
              </div>
            </div>

            {/* Description Row */}
            <div className="p-2 bg-white">
              <span className="text-[10px] text-slate-400 block font-bold mb-0.5">
                {isAr ? 'البيان:' : 'Description:'}
              </span>
              <p className="text-slate-800 font-medium leading-relaxed text-xs">
                {liveVoucher.description || (isAr ? 'صرف نقدية' : 'Cash transaction')}
              </p>
              {(liveVoucher.transferRef || Number(liveVoucher.feeAmount) > 0) && (
                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-mono">
                  {liveVoucher.transferRef && (
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold" dir="ltr">
                      RRN: {liveVoucher.transferRef}
                    </span>
                  )}
                  {Number(liveVoucher.feeAmount) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                      {isAr ? 'العمولة:' : 'Fee:'} {Number(liveVoucher.feeAmount).toLocaleString()} {liveVoucher.currency || 'EGP'}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 4. Banknote Breakdown (Compact, non-dense — hidden for virtual safes) */}
          {!isVirtualSafe(safe) && activeDenominations.length > 0 && (
            <div className="border border-slate-200 rounded-xl p-1.5 mb-2 bg-slate-50/50 text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-bold text-slate-600">
                  {isAr ? 'الفئات:' : 'Denominations:'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeDenominations.map((denom) => {
                  const count = Number(liveVoucher.denominations[denom]) || 0;
                  const isChange = count < 0;
                  const totalForDenom = count * denom;
                  return (
                    <div
                      key={denom}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-mono border ${
                        isChange ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    >
                      <span className="font-black text-slate-900">{denom} {isAr ? 'ج' : 'EGP'}</span>
                      <span className="text-slate-400">×</span>
                      <span className={`font-extrabold ${isChange ? 'text-amber-800' : 'text-emerald-800'}`}>{count}</span>
                      <span className="text-slate-400">=</span>
                      <span className="text-slate-700 font-bold">{totalForDenom.toLocaleString()}</span>
                      {isChange && (
                        <span className="text-[10px] px-1 bg-amber-200/80 text-amber-900 rounded font-semibold ms-0.5">
                          {isAr ? 'فكة' : 'Chg'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Change Exchange Breakdown (if present) */}
          {liveVoucher.type === 'change_exchange' && liveVoucher.changeExchangeDetails && (
            <div className="grid grid-cols-2 gap-2 mb-2 p-2 bg-amber-50/50 rounded-xl border border-amber-200 text-xs">
              <div>
                <span className="font-bold text-rose-700 block mb-0.5 text-[10px]">{isAr ? 'فئات منصرفة:' : 'Outflow Notes:'}</span>
                <div className="space-y-0.5">
                  {Object.entries(liveVoucher.changeExchangeDetails.notesGivenOut || {}).map(([d, c]) => (
                    Number(c) > 0 && <span key={d} className="inline-block bg-white px-1.5 py-0.5 rounded border border-rose-200 text-rose-800 font-mono text-[10px] ms-1">{c}x {d}</span>
                  ))}
                </div>
              </div>
              <div>
                <span className="font-bold text-emerald-700 block mb-0.5 text-[10px]">{isAr ? 'فئات مستلمة:' : 'Inflow Notes:'}</span>
                <div className="space-y-0.5">
                  {Object.entries(liveVoucher.changeExchangeDetails.notesTakenIn || {}).map(([d, c]) => (
                    Number(c) > 0 && <span key={d} className="inline-block bg-white px-1.5 py-0.5 rounded border border-emerald-200 text-emerald-800 font-mono text-[10px] ms-1">{c}x {d}</span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Tax Details (if present) */}
          {liveVoucher.taxDocumentType === 'taxable' && liveVoucher.taxDetails && (
            <div className="border border-purple-200 bg-purple-50/30 p-2 rounded-xl mb-2 flex items-center justify-between text-[11px] text-purple-950">
              <div className="flex items-center gap-1.5">
                <Receipt className="h-3.5 w-3.5 text-purple-700 shrink-0" />
                <span className="font-bold">{isAr ? 'فاتورة' : 'Invoice'}</span>
                {liveVoucher.taxDetails.invoiceNumber && (
                  <span className="font-mono text-slate-700 ms-1">(#{liveVoucher.taxDetails.invoiceNumber})</span>
                )}
              </div>
              <div className="flex items-center gap-3 font-mono text-[10px]">
                {liveVoucher.taxDetails.vatAmount > 0 && <span>{isAr ? 'ض.ق.م:' : 'VAT:'} {liveVoucher.taxDetails.vatAmount}</span>}
                {liveVoucher.taxDetails.withholdingAmount > 0 && <span>{isAr ? 'خصم:' : 'WHT:'} {liveVoucher.taxDetails.withholdingAmount}</span>}
              </div>
            </div>
          )}

          {/* Optional Recipient National ID Front & Back Cards (Compact above Signatures) */}
          {hasAnyVisibleId && (
            <div className="border border-slate-200 rounded-xl p-2 mb-2 bg-slate-50/40 flex items-center gap-3">
              <span className="text-[10px] font-extrabold text-slate-600 shrink-0">
                {isAr ? 'بطاقة المستلم:' : 'Recipient ID:'}
              </span>
              <div className="flex items-center gap-2.5 flex-wrap">
                {hasVisibleIdFront && (
                  <div className="flex flex-col items-center">
                    <div
                      style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                      className="w-[34mm] border border-slate-400 rounded overflow-hidden bg-white flex items-center justify-center"
                    >
                      <img
                        src={idMediaMeta.resolvedRecipientIdFrontImage}
                        alt="Recipient ID Front"
                        className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                      />
                    </div>
                    <span className="text-[7.5px] font-bold text-slate-500 mt-0.5">
                      {isAr ? 'الوجه' : 'Front'}
                    </span>
                  </div>
                )}
                {hasVisibleIdBack && (
                  <div className="flex flex-col items-center">
                    <div
                      style={{ aspectRatio: `${ID_CARD_FRAME_ASPECT} / 1` }}
                      className="w-[34mm] border border-slate-400 rounded overflow-hidden bg-white flex items-center justify-center"
                    >
                      <img
                        src={idMediaMeta.resolvedRecipientIdBackImage}
                        alt="Recipient ID Back"
                        className="max-w-full max-h-full w-auto h-auto object-contain bg-white"
                      />
                    </div>
                    <span className="text-[7.5px] font-bold text-slate-500 mt-0.5">
                      {isAr ? 'الخلف' : 'Back'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 5. Bottom Section: QR Code & 3 Signatures */}
        <div className="pt-2 border-t border-slate-300">
          <div className="flex items-end justify-between gap-4">
            {/* QR Code Deep-Link */}
            <div className="flex flex-col items-center gap-0.5 shrink-0">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR"
                  className="h-16 w-16 border border-slate-200 rounded-lg p-1 bg-white"
                />
              ) : (
                <div className="h-16 w-16 border border-dashed border-slate-300 rounded-lg flex items-center justify-center text-slate-300">
                  <QrCode className="h-5 w-5" />
                </div>
              )}
              <span className="text-[10px] font-black text-slate-900">{isAr ? 'للنظام' : 'ERP'}</span>
            </div>

            {/* 3 Dedicated Airy Signature Blocks */}
            <div className="flex items-end gap-2.5 text-center text-xs flex-1 max-w-[420px]">
              {/* 1. Recipient Signature */}
              <div className="flex-1 border border-slate-200 rounded-xl p-2 bg-slate-50/30 flex flex-col justify-between h-20">
                <div className="font-bold text-slate-700 text-[11px]">
                  {isAr ? 'المستلم' : 'Recipient'}
                </div>
                <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-400">
                  {isAr ? 'التوقيع' : 'Signature'}
                </div>
              </div>

              {/* 2. Vault Custodian */}
              <div className="flex-1 border border-slate-200 rounded-xl p-2 bg-slate-50/30 flex flex-col justify-between h-20">
                <div className="font-bold text-slate-700 text-[11px]">
                  {isAr ? 'الخزينة' : 'Cashier'}
                </div>
                <div className="text-[10px] font-bold text-emerald-700 truncate">
                  {liveVoucher.issuedByName || ''}
                </div>
                <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-400">
                  {isAr ? 'التوقيع' : 'Signature'}
                </div>
              </div>

              {/* 3. Authorized Approval */}
              <div className="flex-1 border border-slate-200 rounded-xl p-2 bg-slate-50/30 flex flex-col justify-between h-20">
                <div className="font-bold text-slate-700 text-[11px]">
                  {isAr ? 'الاعتماد' : 'Approval'}
                </div>
                <div className="text-[10px] font-bold text-blue-700 truncate">
                  {liveVoucher.approvedByName || ''}
                </div>
                <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-400">
                  {isAr ? 'التوقيع' : 'Approval'}
                </div>
              </div>
            </div>
          </div>

          {/* Footer Notice */}
          <div className="mt-2 pt-1 border-t border-slate-200 text-end text-[10px] text-slate-400">
            <span>{isAr ? '1 / 1' : '1 / 1'}</span>
          </div>
        </div>
      </div>
    </div>

      {/* Interactive Recipient ID Frame Capture Modal */}
      <ChequeFrameCaptureModal
        isOpen={Boolean(captureModalKind)}
        captureKind={captureModalKind || 'recipient_id_front'}
        onClose={() => setCaptureModalKind('')}
        onCaptured={handleFrameCaptured}
        isSaving={isAttachingCopy}
        isAr={isAr}
      />

      {/* Preview-Only Reader for Archived Printed Versions */}
      <AttachmentViewerModal
        attachment={previewPrintedAtt}
        recordAttachments={liveVoucher?.attachments || []}
        isOpen={Boolean(previewPrintedAtt)}
        onClose={() => setPreviewPrintedAtt(null)}
      />
    </div>,
    document.body
  );
}
