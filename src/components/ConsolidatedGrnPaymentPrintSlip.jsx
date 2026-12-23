import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  X,
  Camera,
  FileText,
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Scissors,
  Columns2,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import { tafqeetArabic } from '../utils/tafqeet';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import ChequeFrameCaptureModal from './banks/ChequeFrameCaptureModal';
import MobileDeepLinkQrButton from './MobileDeepLinkQrButton';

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
  initialDate = '',
  currentUser = null,
  isAr = true,
}) {
  const { companyProfile } = useCompanyProfile();
  const [selectedDate, setSelectedDate] = useState(() => {
    if (initialDate && dateGroups.some((g) => g.paymentDate === initialDate)) {
      return initialDate;
    }
    return dateGroups[0]?.paymentDate || '';
  });
  const [slipLang, setSlipLang] = useState(isAr ? 'ar' : 'en');
  const [layoutMode, setLayoutMode] = useState('full'); // 'full' | '2:1' | '1:1'
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [captureTarget, setCaptureTarget] = useState(null); // { kind, bankTxId, batchId, cashVoucherId, label }
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachMsg, setAttachMsg] = useState({ type: '', text: '' });
  const [localChequeImages, setLocalChequeImages] = useState({}); // { [paymentKey]: dataUrl }
  const [localIdFrontUrl, setLocalIdFrontUrl] = useState('');
  const [localIdBackUrl, setLocalIdBackUrl] = useState('');
  const [liveBankDocs, setLiveBankDocs] = useState({});
  const [liveCashDocs, setLiveCashDocs] = useState({});
  const [liveBatchDocs, setLiveBatchDocs] = useState({});

  const slipIsAr = slipLang === 'ar';
  const isFullPage = layoutMode === 'full';
  const isTwoToOne = layoutMode === '2:1';
  const printerUserName =
    (slipIsAr
      ? currentUser?.nameAr || currentUser?.name || currentUser?.displayName
      : currentUser?.name || currentUser?.nameAr || currentUser?.displayName) || '';

  useEffect(() => {
    setSlipLang(isAr ? 'ar' : 'en');
  }, [isAr]);

  useEffect(() => {
    if (initialDate && dateGroups.some((g) => g.paymentDate === initialDate)) {
      setSelectedDate(initialDate);
    }
  }, [initialDate, dateGroups]);

  useEffect(() => {
    if (dateGroups.length > 0 && !dateGroups.some((g) => g.paymentDate === selectedDate)) {
      setSelectedDate(
        initialDate && dateGroups.some((g) => g.paymentDate === initialDate)
          ? initialDate
          : dateGroups[0].paymentDate
      );
    }
  }, [dateGroups, selectedDate, initialDate]);

  const activeGroup = useMemo(
    () => dateGroups.find((g) => g.paymentDate === selectedDate) || dateGroups[0] || { paymentDate: '', payments: [] },
    [dateGroups, selectedDate]
  );

  // Live Firestore listeners so photos uploaded from mobile sync immediately onto desktop
  const bankTxIdsKey = useMemo(
    () => Array.from(new Set((activeGroup.payments || []).map((p) => p.bankTxId).filter(Boolean))).sort().join(','),
    [activeGroup.payments]
  );
  const cashVoucherIdsKey = useMemo(
    () => Array.from(new Set((activeGroup.payments || []).map((p) => p.cashVoucherId).filter(Boolean))).sort().join(','),
    [activeGroup.payments]
  );
  const batchIdsKey = useMemo(
    () => Array.from(new Set((activeGroup.payments || []).map((p) => p.batchId).filter(Boolean))).sort().join(','),
    [activeGroup.payments]
  );

  useEffect(() => {
    if (!isOpen) return undefined;
    const unsubs = [];

    if (bankTxIdsKey) {
      bankTxIdsKey.split(',').forEach((id) => {
        unsubs.push(
          onSnapshot(
            doc(db, 'bank_transactions', id),
            (snap) => {
              if (snap.exists()) {
                setLiveBankDocs((prev) => ({ ...prev, [id]: { ...snap.data(), id: snap.id } }));
              }
            },
            () => {}
          )
        );
      });
    }

    if (cashVoucherIdsKey) {
      cashVoucherIdsKey.split(',').forEach((id) => {
        unsubs.push(
          onSnapshot(
            doc(db, 'cash_transactions', id),
            (snap) => {
              if (snap.exists()) {
                setLiveCashDocs((prev) => ({ ...prev, [id]: { ...snap.data(), id: snap.id } }));
              }
            },
            () => {}
          )
        );
      });
    }

    if (batchIdsKey) {
      batchIdsKey.split(',').forEach((id) => {
        unsubs.push(
          onSnapshot(
            doc(db, 'dues_batches', id),
            (snap) => {
              if (snap.exists()) {
                setLiveBatchDocs((prev) => ({ ...prev, [id]: { ...snap.data(), id: snap.id } }));
              }
            },
            () => {}
          )
        );
      });
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [isOpen, bankTxIdsKey, cashVoucherIdsKey, batchIdsKey]);

  const mobileQrTargetUrl = useMemo(() => {
    if (!grnId) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
    const datePart =
      activeGroup?.paymentDate && activeGroup.paymentDate !== '—'
        ? `&printConsolidatedDate=${encodeURIComponent(activeGroup.paymentDate)}`
        : '';
    return `${origin}/#dues_tracking?module=finance&subTab=suppliers&printConsolidatedGrn=${encodeURIComponent(grnId)}${datePart}`;
  }, [grnId, activeGroup?.paymentDate]);

  useEffect(() => {
    if (!isOpen || !mobileQrTargetUrl) return;
    generateQRCodeDataURL(mobileQrTargetUrl, { width: 120, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
  }, [isOpen, mobileQrTargetUrl]);

  const payments = useMemo(() => {
    return (activeGroup.payments || []).map((p) => {
      const liveBank = p.bankTxId ? liveBankDocs[p.bankTxId] : null;
      const liveCash = p.cashVoucherId ? liveCashDocs[p.cashVoucherId] : null;
      const liveBatch = p.batchId ? liveBatchDocs[p.batchId] : null;
      const mergedAtts = [
        ...(Array.isArray(liveBank?.attachments) ? liveBank.attachments : []),
        ...(Array.isArray(liveCash?.attachments) ? liveCash.attachments : []),
        ...(Array.isArray(liveBatch?.attachments) ? liveBatch.attachments : []),
        ...(Array.isArray(p.attachments) ? p.attachments : []),
      ];
      const chequeAtt = mergedAtts.find(
        (a) =>
          a?.kind === 'cheque_copy' ||
          (String(a?.fileType || a?.type || '').startsWith('image/') &&
            !String(a?.kind || '').startsWith('recipient_id'))
      );
      return {
        ...p,
        attachments: mergedAtts,
        chequeImageUrl: getAttachmentDataUrl(chequeAtt) || p.chequeImageUrl || '',
      };
    });
  }, [activeGroup.payments, liveBankDocs, liveCashDocs, liveBatchDocs]);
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
          .consolidated-split-sheet {
            background-color: #ffffff;
            width: 210mm;
            min-width: 210mm;
            height: 286mm;
            padding: 5mm 7mm;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.3);
            border-radius: 10px;
            box-sizing: border-box;
            flex-shrink: 0;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
        }

        @media print {
          @page {
            size: A4 portrait;
            margin: ${isFullPage ? '8mm 10mm' : '0'};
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
          .consolidated-split-sheet {
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            width: 210mm !important;
            height: 286mm !important;
            max-height: 286mm !important;
            padding: 5mm 7mm !important;
            margin: 0 auto !important;
            overflow: hidden !important;
            page-break-inside: avoid !important;
            page-break-after: avoid !important;
            break-inside: avoid !important;
            break-after: avoid !important;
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
      <div className="fixed top-3 right-4 left-4 z-50 max-w-[230mm] mx-auto px-3.5 py-2 bg-slate-900/95 text-white rounded-2xl shadow-xl backdrop-blur-md no-print flex flex-wrap items-center justify-between gap-2">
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

          <MobileDeepLinkQrButton
            targetUrl={mobileQrTargetUrl}
            isAr={slipIsAr}
            variant="dark"
            buttonClassName="!px-2.5 !py-1 !text-[10px]"
          />

          <div
            className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-lg p-0.5 text-[10px] font-bold"
            title={slipIsAr ? 'تخطيط الطباعة (2:1 / 1:1 / صفحتان)' : 'Print Layout (2:1 / 1:1 / Full Page)'}
          >
            <Columns2 className="h-3 w-3 text-slate-400 mx-1" />
            <button
              type="button"
              onClick={() => setLayoutMode('2:1')}
              className={`px-2 py-0.5 rounded transition cursor-pointer ${
                isTwoToOne ? 'bg-white text-slate-900 font-black' : 'text-slate-300 hover:text-white'
              }`}
            >
              2:1
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('1:1')}
              className={`px-2 py-0.5 rounded transition cursor-pointer ${
                layoutMode === '1:1' ? 'bg-white text-slate-900 font-black' : 'text-slate-300 hover:text-white'
              }`}
            >
              1:1
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('full')}
              className={`px-2 py-0.5 rounded transition cursor-pointer whitespace-nowrap ${
                isFullPage ? 'bg-white text-slate-900 font-black' : 'text-slate-300 hover:text-white'
              }`}
            >
              {slipIsAr ? 'صفحتان' : 'Full Page'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>
              {isFullPage
                ? slipIsAr
                  ? 'طباعة (صفحتان)'
                  : 'Print (2 Pages)'
                : slipIsAr
                ? 'طباعة (ورقة A4)'
                : 'Print (1 A4)'}
            </span>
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

      {isFullPage ? (
        <>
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
                <span className="text-slate-600 font-bold block">{slipIsAr ? 'المُسَلِّم' : 'Handed By'}</span>
                {printerUserName && (
                  <span className="block text-[10.5px] font-bold text-slate-900 mt-1 truncate">{printerUserName}</span>
                )}
                <div className={`border-b border-dotted border-slate-400 w-3/4 mx-auto ${printerUserName ? 'mt-5' : 'mt-10'}`} />
              </div>
            </div>
          </div>
        </>
      ) : (
        /* SINGLE-SHEET SPLIT LAYOUT (2:1 or 1:1) */
        <div
          dir={slipIsAr ? 'rtl' : 'ltr'}
          className={`consolidated-split-sheet text-slate-900 font-sans ${slipIsAr ? 'text-right' : 'text-left'}`}
        >
          {/* TOP: COMPANY ARCHIVE COPY (flex: 2 or flex: 1) */}
          <div
            style={{ flex: isTwoToOne ? 2 : 1 }}
            className="min-h-0 flex flex-col justify-between border-2 border-slate-800 rounded-xl px-3.5 py-2 overflow-hidden"
          >
            <div className="min-h-0 overflow-hidden space-y-1.5">
              {renderHeader(slipIsAr ? 'نسخة الشركة للأرشيف' : 'Company Archive Copy', true)}
              {renderMetaStrip()}
              {renderPaymentsTable(true)}

              {/* Compact Cheque Photos Grid */}
              {chequePayments.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {chequePayments.map((p, idx) => {
                    const key = p.paymentKey || p.bankTxId || p.batchId || String(idx);
                    const imgSrc = localChequeImages[key] || p.chequeImageUrl || '';
                    return (
                      <div
                        key={key}
                        className="border border-slate-300 rounded-lg p-1 bg-slate-50/40 flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between text-[8px] font-mono font-bold text-slate-700 gap-1">
                          <span dir="ltr">#{p.chequeSerial || p.bankTxId || p.batchId}</span>
                          <span dir="ltr" className="text-slate-950">{formatMoney(p.amount)}</span>
                        </div>
                        {imgSrc ? (
                          <div className="relative bg-white border border-slate-200 rounded overflow-hidden flex items-center justify-center">
                            <img
                              src={imgSrc}
                              alt={`Cheque ${p.chequeSerial || ''}`}
                              className={`w-full ${isTwoToOne ? 'h-24' : 'h-14'} object-contain`}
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
                              className="no-print absolute bottom-0.5 end-0.5 p-1 rounded bg-slate-900/80 text-white cursor-pointer hover:bg-slate-900"
                              title={slipIsAr ? 'إعادة تصوير' : 'Retake'}
                            >
                              <Camera className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ) : (
                          <div className={`${isTwoToOne ? 'h-16' : 'h-10'} rounded border border-dashed border-slate-300 bg-white flex items-center justify-center no-print`}>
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
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[9px] font-bold cursor-pointer"
                            >
                              <Camera className="h-3 w-3" />
                              <span>{slipIsAr ? 'تصوير' : 'Capture'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Compact Recipient National ID */}
              {(resolvedIdFrontUrl || resolvedIdBackUrl) && (
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  {resolvedIdFrontUrl && (
                    <div className="border border-slate-300 rounded p-0.5 bg-white text-center">
                      <img
                        src={resolvedIdFrontUrl}
                        alt="ID Front"
                        className={`${isTwoToOne ? 'h-16' : 'h-11'} w-auto object-contain`}
                      />
                    </div>
                  )}
                  {resolvedIdBackUrl && (
                    <div className="border border-slate-300 rounded p-0.5 bg-white text-center">
                      <img
                        src={resolvedIdBackUrl}
                        alt="ID Back"
                        className={`${isTwoToOne ? 'h-16' : 'h-11'} w-auto object-contain`}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="pt-1.5 border-t border-slate-300 grid grid-cols-2 gap-8 text-center text-[10px] shrink-0">
              <div>
                <span className="text-slate-900 font-black block">{slipIsAr ? 'توقيع المستلم' : 'Recipient Signature'}</span>
                <div className="border-b border-dotted border-slate-500 w-3/4 mx-auto mt-4" />
              </div>
              <div>
                <span className="text-slate-600 font-bold block">{slipIsAr ? 'المُسَلِّم' : 'Handed By'}</span>
                {printerUserName && (
                  <span className="block text-[9.5px] font-bold text-slate-900 truncate">{printerUserName}</span>
                )}
                <div className={`border-b border-dotted border-slate-400 w-3/4 mx-auto ${printerUserName ? 'mt-1.5' : 'mt-4'}`} />
              </div>
            </div>
          </div>

          {/* Dashed Scissors Cut Line */}
          <div className="flex items-center gap-2.5 py-0.5 my-0.5 text-slate-400 shrink-0">
            <div className="flex-1 border-b border-dashed border-slate-400" />
            <Scissors className="h-3.5 w-3.5 shrink-0" />
            <div className="flex-1 border-b border-dashed border-slate-400" />
          </div>

          {/* BOTTOM: SUPPLIER COPY (flex: 1) */}
          <div
            style={{ flex: 1 }}
            className="min-h-0 flex flex-col justify-between border-2 border-slate-800 rounded-xl px-3.5 py-2 overflow-hidden"
          >
            <div className="min-h-0 overflow-hidden space-y-1">
              {renderHeader(slipIsAr ? 'نسخة المورد' : 'Supplier Copy', true)}
              {renderMetaStrip()}
              {renderPaymentsTable(true)}
              {!isTwoToOne && (
                <div className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-[9.5px] truncate">
                  <span className="font-black text-slate-900">
                    {slipIsAr ? `فقط وقدره ${tafqeetText} لا غير.` : `${formatMoney(totalAmount)} EGP Only.`}
                  </span>
                </div>
              )}
            </div>

            <div className="pt-1 border-t border-slate-300 grid grid-cols-2 gap-8 text-center text-[10px] shrink-0">
              <div>
                <span className="text-slate-600 font-bold block">{slipIsAr ? 'المحاسب' : 'Accountant'}</span>
                <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto mt-3.5" />
              </div>
              <div>
                <span className="text-slate-600 font-bold block">{slipIsAr ? 'الاعتماد' : 'Approved By'}</span>
                <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto mt-3.5" />
              </div>
            </div>
          </div>
        </div>
      )}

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
