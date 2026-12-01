import React, { useState, useEffect, useMemo } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  X,
  Printer,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Languages,
  EyeOff,
  Paperclip,
  Split,
  ShieldAlert,
  RefreshCw,
  FileCheck2,
  Pencil,
} from 'lucide-react';
import { db, functions, openBase64Document } from '../../firebase';
import { openOrArchiveEtaPdf } from '../../utils/etaPdfArchiveClient';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import {
  DOC_TYPES,
  buildInvoiceDocumentModel,
  detectSerialSkipWarning,
  isValidSplitLoadShare,
} from '../../utils/salesInvoicingEngine';
import {
  renderInvoiceDocumentHtml,
  openInvoicePrintWindow,
} from '../../utils/invoicePrintBuilder';

/**
 * Stacked A4 Invoice & Delivery Note Preview / Commit Modal.
 * Enforces:
 *  - Save-First workflow: Print & Save-as-PDF unlock strictly after server-side commit.
 *  - Cash Sales (`بيع نقدي`) guard when client Tax Card is blank on Tawoos/PL Tax Invoices.
 *  - Live Bilingual AR / EN switching & Delivery Note `Hide Bonus` toggle.
 *  - Non-printed internal notes & order PO/buyer attachment quick-strip.
 */
export default function InvoicePreviewModal({
  isOpen,
  onClose,
  order = null,
  docType = DOC_TYPES.TAWOOS,
  serialNo = '',
  serialPlaceholder = '',
  invoiceDate = '',
  isSplitLoad = false,
  isRevisionMode = false,
  editMetadataMode = false,
  existingCommittedDoc = null,
  internalTransformContext = null,
  onRequestSplitTransform = null,
  client = null,
  productsMap = {},
  allActiveDocs = [],
  currentUser = {},
  isAr = true,
  onCommitted = null,
  zIndexClass = 'z-[75]',
}) {
  const { companyProfile } = useCompanyProfile();

  const [previewLang, setPreviewLang] = useState(isAr ? 'ar' : 'en');
  const [hideBonus, setHideBonus] = useState(false);
  const [cashSales, setCashSales] = useState(false);
  const [splitLoadFlag, setSplitLoadFlag] = useState(Boolean(isSplitLoad));
  const [revisionReason, setRevisionReason] = useState('');
  const [customNotes, setCustomNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [justCommittedDoc, setJustCommittedDoc] = useState(null);
  const [draftSerialInput, setDraftSerialInput] = useState(serialNo || '');
  const [draftDateInput, setDraftDateInput] = useState(invoiceDate || '');
  const [localPrintCount, setLocalPrintCount] = useState(0);
  const [barcodeSelections, setBarcodeSelections] = useState({});
  const [confirmDateSync, setConfirmDateSync] = useState(false);
  const [confirmSerialSkip, setConfirmSerialSkip] = useState(false);
  const [isEditingMetadata, setIsEditingMetadata] = useState(false);

  const effectiveCommittedDoc = justCommittedDoc || (!isRevisionMode ? existingCommittedDoc : null);
  const committedEtaStatusLower = String(effectiveCommittedDoc?.etaStatus || '').toLowerCase();
  const isCommittedEtaValid =
    committedEtaStatusLower === 'valid' || committedEtaStatusLower === 'external_valid';
  const isCommittedVoided =
    String(effectiveCommittedDoc?.status || '').toLowerCase() === 'voided';
  const canEditCommittedMetadata = Boolean(
    effectiveCommittedDoc &&
      !isRevisionMode &&
      !isCommittedVoided &&
      !isCommittedEtaValid &&
      !effectiveCommittedDoc?.glPosted
  );
  const isCommittedAndLocked = Boolean(
    effectiveCommittedDoc && !isRevisionMode && !isEditingMetadata
  );

  // Sync state when opened for a new order/docType
  useEffect(() => {
    if (!isOpen) return;
    setJustCommittedDoc(null);
    setCommitError('');
    setIsSaving(false);
    const initialEtaLower = String(existingCommittedDoc?.etaStatus || '').toLowerCase();
    const initialEtaValid = initialEtaLower === 'valid' || initialEtaLower === 'external_valid';
    const initialVoided = String(existingCommittedDoc?.status || '').toLowerCase() === 'voided';
    setIsEditingMetadata(
      Boolean(
        editMetadataMode &&
          existingCommittedDoc &&
          !isRevisionMode &&
          !initialEtaValid &&
          !initialVoided &&
          !existingCommittedDoc?.glPosted
      )
    );
    setDraftSerialInput(existingCommittedDoc?.serialNo || serialNo || '');
    setDraftDateInput(
      String(
        existingCommittedDoc?.invoiceDate ||
          invoiceDate ||
          order?.invoiceDate ||
          order?.loadingDate ||
          ''
      ).slice(0, 10)
    );
    setLocalPrintCount(Number(existingCommittedDoc?.printCount || 0));
    setConfirmDateSync(false);
    setConfirmSerialSkip(false);

    // Hydrate prior dual-barcode choices when viewing or revising a previously committed doc
    const initialSelections = {};
    const prevLines = existingCommittedDoc?.modelSnapshot?.lines;
    if (Array.isArray(prevLines)) {
      prevLines.forEach((l, idx) => {
        if (l?.selectedBarcodeLevel === 'large' || l?.selectedBarcodeLevel === 'small') {
          initialSelections[String(l.lineKey || l.productId || idx)] = l.selectedBarcodeLevel;
        }
      });
    }
    setBarcodeSelections(initialSelections);

    if (existingCommittedDoc && !isRevisionMode) {
      setPreviewLang(existingCommittedDoc.lang || (isAr ? 'ar' : 'en'));
      setHideBonus(Boolean(existingCommittedDoc.hideBonus));
      setCashSales(Boolean(existingCommittedDoc.cashSales));
      setSplitLoadFlag(Boolean(existingCommittedDoc.isSplitLoad));
      setCustomNotes(existingCommittedDoc.modelSnapshot?.notes || order?.externalComments || '');
      setRevisionReason(existingCommittedDoc.revisionReason || '');
    } else {
      setPreviewLang(isAr ? 'ar' : 'en');
      setHideBonus(Boolean(existingCommittedDoc?.hideBonus));
      setCashSales(
        internalTransformContext?.cashSales !== undefined
          ? Boolean(internalTransformContext.cashSales)
          : Boolean(existingCommittedDoc?.cashSales)
      );
      setSplitLoadFlag(Boolean(isSplitLoad || existingCommittedDoc?.isSplitLoad));
      setCustomNotes(order?.externalComments || '');
      setRevisionReason(
        isRevisionMode
          ? isAr
            ? 'تحديث الفاتورة بعد تعديل بيانات أو كميات الطلب'
            : 'Revised invoice after post-dispatch order update'
          : ''
      );
    }
  }, [isOpen, order?.id, docType, serialNo, isRevisionMode, editMetadataMode, existingCommittedDoc?.id]);

  // Escape key closes modal cleanly
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isSaving) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  const effectiveSerial = isCommittedAndLocked
    ? effectiveCommittedDoc?.serialNo
    : draftSerialInput;
  const effectiveDate = isCommittedAndLocked
    ? effectiveCommittedDoc?.invoiceDate || invoiceDate || order?.invoiceDate || order?.loadingDate || ''
    : draftDateInput || invoiceDate || order?.invoiceDate || order?.loadingDate || '';
  const originalOrderInvoiceDate = String(order?.invoiceDate || '').slice(0, 10);
  const isOrderDateChanged =
    !isCommittedAndLocked &&
    Boolean(effectiveDate && effectiveDate !== originalOrderInvoiceDate);

  const editingDocId = isEditingMetadata
    ? effectiveCommittedDoc?.docId || effectiveCommittedDoc?.id || ''
    : '';
  const isSerialChangedInEdit =
    isEditingMetadata &&
    String(effectiveSerial || '').trim() !== String(effectiveCommittedDoc?.serialNo || '').trim();

  const serialSkipCheck = useMemo(() => {
    if (isCommittedAndLocked || isRevisionMode || !effectiveSerial) {
      return { isSkipping: false, fillsExistingGap: false };
    }
    if (isEditingMetadata && !isSerialChangedInEdit) {
      return { isSkipping: false, fillsExistingGap: false };
    }
    return detectSerialSkipWarning({
      docType,
      serialNo: effectiveSerial,
      activeDocs: allActiveDocs,
      companyProfile,
    });
  }, [
    isCommittedAndLocked,
    isRevisionMode,
    isEditingMetadata,
    isSerialChangedInEdit,
    effectiveSerial,
    docType,
    allActiveDocs,
    companyProfile,
  ]);

  const serialValidation = useMemo(() => {
    if (isCommittedAndLocked) {
      return {
        allowed: true,
        isRevision: false,
        nextVersion: Number(effectiveCommittedDoc?.version || 1),
        isSplitLoadShare: Boolean(effectiveCommittedDoc?.isSplitLoad),
      };
    }
    return isValidSplitLoadShare(
      {
        docType,
        serialNo: effectiveSerial,
        orderId: order?.id || '',
        clientId: order?.clientId || '',
        invoiceDate: effectiveDate,
        isSplitLoad: splitLoadFlag,
        sliceIndex: internalTransformContext?.sliceIndex ?? existingCommittedDoc?.sliceIndex ?? null,
        excludeDocId: editingDocId,
      },
      allActiveDocs
    );
  }, [
    isCommittedAndLocked,
    effectiveCommittedDoc,
    docType,
    effectiveSerial,
    order?.id,
    order?.clientId,
    effectiveDate,
    splitLoadFlag,
    internalTransformContext?.sliceIndex,
    editingDocId,
    allActiveDocs,
  ]);

  const liveModel = useMemo(() => {
    if (!order) return null;
    // Viewing frozen snapshot (or updating its serial/date in place while preserving lines/totals)
    if ((isCommittedAndLocked || isEditingMetadata) && effectiveCommittedDoc?.modelSnapshot) {
      return {
        ...effectiveCommittedDoc.modelSnapshot,
        serialNo: effectiveSerial || effectiveCommittedDoc.modelSnapshot.serialNo,
        invoiceDate: effectiveDate || effectiveCommittedDoc.modelSnapshot.invoiceDate,
        isSplitLoad: isEditingMetadata
          ? splitLoadFlag
          : Boolean(effectiveCommittedDoc.modelSnapshot.isSplitLoad),
        status: effectiveCommittedDoc.status,
        lang: previewLang,
        hideBonus: docType === DOC_TYPES.DELIVERY_NOTE ? hideBonus : false,
      };
    }

    return buildInvoiceDocumentModel({
      order,
      docType,
      serialNo: effectiveSerial,
      invoiceDate: effectiveDate,
      client,
      productsMap,
      companyProfile,
      options: {
        lang: previewLang,
        hideBonus: docType === DOC_TYPES.DELIVERY_NOTE ? hideBonus : false,
        cashSales,
        isSplitLoad: splitLoadFlag,
        version: serialValidation.nextVersion || (existingCommittedDoc ? Number(existingCommittedDoc.version || 1) + 1 : 1),
        revisionReason,
        notes: customNotes,
        vatModeOverride: internalTransformContext?.vatModeOverride || null,
        endorsedLineOverrides: internalTransformContext?.endorsedLineOverrides || null,
        sliceIndex: internalTransformContext?.sliceIndex ?? existingCommittedDoc?.sliceIndex ?? null,
        sliceTotal: internalTransformContext?.sliceTotal ?? existingCommittedDoc?.sliceTotal ?? null,
        isInternalTaxTransformation: Boolean(
          internalTransformContext?.isInternalTaxTransformation ||
            existingCommittedDoc?.isInternalTaxTransformation
        ),
        transformationMode:
          internalTransformContext?.transformationMode ||
          existingCommittedDoc?.transformationMode ||
          null,
        barcodeSelections,
      },
    });
  }, [
    order,
    isCommittedAndLocked,
    effectiveCommittedDoc,
    docType,
    effectiveSerial,
    effectiveDate,
    client,
    productsMap,
    companyProfile,
    previewLang,
    hideBonus,
    cashSales,
    splitLoadFlag,
    serialValidation.nextVersion,
    existingCommittedDoc,
    revisionReason,
    customNotes,
    internalTransformContext,
    barcodeSelections,
  ]);

  const previewHtml = useMemo(() => {
    if (!liveModel) return '';
    return renderInvoiceDocumentHtml(liveModel, companyProfile, {
      lang: previewLang,
      hideBonus,
      isVoided: String(effectiveCommittedDoc?.status || '').toLowerCase() === 'voided',
    });
  }, [liveModel, companyProfile, previewLang, hideBonus, effectiveCommittedDoc?.status]);

  if (!isOpen || !order || !liveModel) return null;

  const isDN = docType === DOC_TYPES.DELIVERY_NOTE;
  const isPL = docType === DOC_TYPES.PL;
  const needsCashGuard = Boolean(liveModel.requiresCashSalesGuard);
  const cashGuardBlocking = !isCommittedAndLocked && !isEditingMetadata && needsCashGuard && !cashSales;
  const etaCapBlocking = !isCommittedAndLocked && !isEditingMetadata && Boolean(liveModel.exceedsEtaCashSalesCap);
  const missingBarcodeBlocking =
    !isCommittedAndLocked && !isEditingMetadata && !isDN && Boolean(liveModel.hasMissingTaxBarcodes);
  const dualBarcodeBlocking =
    !isCommittedAndLocked && !isEditingMetadata && !isDN && Boolean(liveModel.hasUnselectedDualBarcodes);
  const dateSyncUnconfirmed = isOrderDateChanged && !confirmDateSync;
  const serialSkipUnconfirmed = !isCommittedAndLocked && serialSkipCheck.isSkipping && !confirmSerialSkip;
  const canCommit =
    !isCommittedAndLocked &&
    !isSaving &&
    serialValidation.allowed &&
    !cashGuardBlocking &&
    !etaCapBlocking &&
    !missingBarcodeBlocking &&
    !dualBarcodeBlocking &&
    !dateSyncUnconfirmed &&
    !serialSkipUnconfirmed;

  const attachments = [
    ...(Array.isArray(order.poAttachments) ? order.poAttachments : []),
    ...(Array.isArray(order.retailBuyerAttachments) ? order.retailBuyerAttachments : []),
  ];

  const handleSaveMetadataOnly = async () => {
    if (!canCommit || !isEditingMetadata || !effectiveCommittedDoc) return;
    setCommitError('');
    setIsSaving(true);
    try {
      const updateFn = httpsCallable(functions, 'salesUpdateInvoiceSerialAndDate');
      const targetDocId = effectiveCommittedDoc.docId || effectiveCommittedDoc.id;
      const res = await updateFn({
        docId: targetDocId,
        serialNo: effectiveSerial,
        invoiceDate: effectiveDate,
        isSplitLoad: splitLoadFlag,
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.nameAr || currentUser?.name || '',
        },
      });
      const payload = res?.data || {};
      const updated = {
        ...effectiveCommittedDoc,
        serialNo: payload.serialNo || effectiveSerial,
        invoiceDate: payload.invoiceDate || effectiveDate,
        isSplitLoad: payload.isSplitLoad !== undefined ? payload.isSplitLoad : splitLoadFlag,
        etaStatus: payload.etaStatus || effectiveCommittedDoc.etaStatus,
        modelSnapshot: payload.modelSnapshot || liveModel,
      };
      setJustCommittedDoc(updated);
      setIsEditingMetadata(false);
      onCommitted?.(updated);
    } catch (err) {
      console.error('Update serial/date failed:', err);
      setCommitError(
        err?.message ||
          (isAr ? 'تعذر تحديث المسلسل وتاريخ الفاتورة.' : 'Failed to update serial number and date.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleCommitInvoice = async () => {
    if (!canCommit) return;
    setCommitError('');
    setIsSaving(true);
    try {
      const commitFn = httpsCallable(functions, 'salesCommitInvoiceDocument');
      const res = await commitFn({
        orderId: order.id,
        docType,
        serialNo: effectiveSerial,
        invoiceDate: effectiveDate,
        isSplitLoad: splitLoadFlag,
        cashSales,
        hideBonus: isDN ? hideBonus : false,
        lang: previewLang,
        revisionReason,
        sourceOrderFingerprint: liveModel.sourceOrderFingerprint,
        sliceIndex: liveModel.sliceIndex,
        sliceTotal: liveModel.sliceTotal,
        isInternalTaxTransformation: liveModel.isInternalTaxTransformation,
        transformationMode: liveModel.transformationMode,
        transformationReason: internalTransformContext?.transformationReason || '',
        modelSnapshot: liveModel,
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.nameAr || currentUser?.name || '',
        },
      });
      const payload = res?.data || {};
      const committed = {
        id: payload.docId,
        docId: payload.docId,
        orderId: order.id,
        docType,
        serialNo: payload.serialNo || effectiveSerial,
        version: payload.version || liveModel.version,
        invoiceDate: effectiveDate,
        isSplitLoad: splitLoadFlag,
        cashSales,
        hideBonus: isDN ? hideBonus : false,
        lang: previewLang,
        status: 'issued',
        modelSnapshot: {
          ...liveModel,
          version: payload.version || liveModel.version,
          serialNo: payload.serialNo || effectiveSerial,
        },
      };
      setJustCommittedDoc(committed);
      if (typeof onCommitted === 'function') {
        onCommitted(committed);
      }
    } catch (err) {
      console.error('Failed to commit invoice:', err);
      setCommitError(
        err?.message ||
          (isAr ? 'تعذر حفظ واعتماد المستند على الخادم.' : 'Failed to commit invoice document.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrintDocument = () => {
    if (!isCommittedAndLocked || !previewHtml) return;
    const clientLabel = String(
      effectiveCommittedDoc?.clientName || client?.tradeNameAr || client?.name || order?.clientName || ''
    ).trim();
    const docTitle = [effectiveSerial ? `#${effectiveSerial}` : '', clientLabel]
      .filter(Boolean)
      .join(' - ');

    openInvoicePrintWindow(previewHtml, { documentTitle: docTitle });
    setLocalPrintCount((c) => c + 1);

    const targetDocId = effectiveCommittedDoc?.docId || effectiveCommittedDoc?.id;
    if (targetDocId) {
      const recordFn = httpsCallable(functions, 'salesRecordInvoiceOutputEvent');
      recordFn({
        docId: targetDocId,
        outputType: 'print',
        lang: previewLang,
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.nameAr || currentUser?.name || '',
        },
      }).catch((err) => {
        console.warn('Could not record print output event:', err?.message);
      });
    }
  };

  const docTypeLabel = isDN
    ? isAr
      ? 'إذن تسليم'
      : 'Delivery Note'
    : isPL
      ? isAr
        ? 'فاتورة ضريبية (علامة خاصة)'
        : 'Tax Invoice (Private Label)'
      : isAr
        ? 'فاتورة ضريبية (طاووس)'
        : 'Tax Invoice (Tawoos)';

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4`}
      onClick={() => !isSaving && onClose?.()}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[92vh] flex flex-col overflow-hidden"
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black border ${
                isDN
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : isPL
                    ? 'bg-purple-100 text-purple-900 border-purple-300'
                    : 'bg-blue-100 text-blue-900 border-blue-300'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>{docTypeLabel}</span>
            </span>
            {!isCommittedAndLocked ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  dir="ltr"
                  value={draftSerialInput}
                  onChange={(e) => {
                    setDraftSerialInput(e.target.value);
                    setConfirmSerialSkip(false);
                  }}
                  placeholder={serialPlaceholder || (isAr ? 'أدخل المسلسل...' : 'Enter serial #...')}
                  className={`font-mono font-black text-sm px-2.5 py-1 rounded-lg border w-40 sm:w-48 bg-white focus:outline-none focus:ring-2 ${
                    !effectiveSerial
                      ? 'border-amber-300 text-slate-900 focus:ring-amber-300 placeholder:text-slate-400 placeholder:font-semibold'
                      : !serialValidation.allowed
                        ? 'border-rose-400 bg-rose-50 text-rose-900 focus:ring-rose-300'
                        : serialSkipCheck.isSkipping
                          ? 'border-amber-400 bg-amber-50 text-amber-950 focus:ring-amber-300'
                          : 'border-slate-300 text-slate-900 focus:ring-indigo-300'
                  }`}
                />
                <input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => {
                    setDraftDateInput(e.target.value);
                    setConfirmDateSync(false);
                  }}
                  title={isAr ? 'تاريخ الفاتورة / المستند' : 'Invoice / Document Date'}
                  className={`px-2 py-1 rounded-lg border font-mono text-xs bg-white ${
                    isOrderDateChanged
                      ? 'border-amber-400 bg-amber-50 text-amber-950 font-bold'
                      : 'border-slate-300 text-slate-800'
                  }`}
                />
                {isEditingMetadata && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      setDraftSerialInput(effectiveCommittedDoc?.serialNo || '');
                      setDraftDateInput(String(effectiveCommittedDoc?.invoiceDate || '').slice(0, 10));
                      setConfirmDateSync(false);
                      setConfirmSerialSkip(false);
                      setCommitError('');
                      setIsEditingMetadata(false);
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="font-mono font-black text-base text-slate-900 bg-white px-2.5 py-0.5 rounded-lg border border-slate-300">
                  #{effectiveSerial || '—'}
                </span>
                <span className="font-mono text-xs font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                  {effectiveDate || '—'}
                </span>
                {canEditCommittedMetadata && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftSerialInput(effectiveCommittedDoc?.serialNo || '');
                      setDraftDateInput(String(effectiveCommittedDoc?.invoiceDate || '').slice(0, 10));
                      setCommitError('');
                      setIsEditingMetadata(true);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-black cursor-pointer"
                    title={
                      isAr
                        ? 'تعديل المسلسل وتاريخ الإصدار (متاح طالما لم تُعتمد الفاتورة بـ ETA)'
                        : 'Edit serial and issue date (unlocked until ETA Valid)'
                    }
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{isAr ? 'تعديل المسلسل / التاريخ' : 'Edit Serial / Date'}</span>
                  </button>
                )}
              </div>
            )}
            {Number(liveModel.version || 1) > 1 && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">
                v{liveModel.version}
              </span>
            )}
            {isCommittedAndLocked && localPrintCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900">
                <Printer className="w-3 h-3" />
                <span>
                  {isAr ? `طباعة: ${localPrintCount}` : `Printed: ${localPrintCount}`}
                </span>
              </span>
            )}
            {isCommittedAndLocked ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                <Lock className="w-3 h-3" />
                <span>{isAr ? 'معتمد ومحفوظ' : 'Committed & Locked'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                <AlertTriangle className="w-3 h-3" />
                <span>
                  {isRevisionMode
                    ? isAr
                      ? `مراجعة جديدة (v${liveModel.version})`
                      : `New Revision (v${liveModel.version})`
                    : isAr
                      ? 'مسودة — احفظ أولاً للطباعة'
                      : 'Draft — Commit First to Print'}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Language Toggle */}
            <button
              type="button"
              onClick={() => setPreviewLang((p) => (p === 'ar' ? 'en' : 'ar'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              title={isAr ? 'تبديل لغة المستند المطبوع' : 'Toggle print document language'}
            >
              <Languages className="w-3.5 h-3.5 text-indigo-600" />
              <span>{previewLang === 'ar' ? 'العربية (RTL)' : 'English (LTR)'}</span>
            </button>

            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Interactive Controls, Cash Sales Guard, Split-Load & Internal Reference Strip */}
        <div className="px-4 py-2.5 bg-white border-b border-slate-200 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {/* Hide Bonus Toggle (Delivery Note Only) */}
            {isDN && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideBonus}
                  onChange={(e) => setHideBonus(e.target.checked)}
                  className="accent-amber-600"
                />
                <EyeOff className="w-3.5 h-3.5" />
                <span>{isAr ? 'إخفاء البونص في الإذن' : 'Hide Bonus on DN'}</span>
              </label>
            )}

            {/* Split-Load Share Toggle (hidden unless already shared or exact Client+Date+Type conflict exists) */}
            {!isCommittedAndLocked && (splitLoadFlag || serialValidation.canShareAsSplitLoad) && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={splitLoadFlag}
                  onChange={(e) => setSplitLoadFlag(e.target.checked)}
                  className="accent-sky-600"
                />
                <Split className="w-3.5 h-3.5" />
                <span>
                  {serialValidation.conflictingDoc
                    ? isAr
                      ? `مشاركة المسلسل مع أمر #${serialValidation.conflictingDoc.orderNo || serialValidation.conflictingDoc.orderId}`
                      : `Share serial with Order #${serialValidation.conflictingDoc.orderNo || serialValidation.conflictingDoc.orderId}`
                    : isAr
                      ? 'مشاركة مسلسل (تحميل مجزأ)'
                      : 'Split-Load Serial Share'}
                </span>
              </label>
            )}

            {/* Print Note / Comment */}
            {!isCommittedAndLocked && (
              <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                <span className="text-slate-500 font-bold shrink-0">
                  {isAr ? 'ملاحظات المطبوع:' : 'Doc Note:'}
                </span>
                <input
                  type="text"
                  value={customNotes}
                  onChange={(e) => setCustomNotes(e.target.value)}
                  placeholder={isAr ? 'ملاحظة اختيارية تظهر أسفل الفاتورة...' : 'Optional footer note...'}
                  className="w-full px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-medium text-slate-800"
                />
              </div>
            )}

            {isRevisionMode && !isCommittedAndLocked && (
              <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
                <span className="text-amber-700 font-bold shrink-0">
                  {isAr ? 'سبب المراجعة:' : 'Revision Reason:'}
                </span>
                <input
                  type="text"
                  value={revisionReason}
                  onChange={(e) => setRevisionReason(e.target.value)}
                  className="w-full px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50/50 text-xs font-medium text-slate-800"
                />
              </div>
            )}
          </div>

          {/* Cash Sales Guard Banner */}
          {needsCashGuard && !isCommittedAndLocked && (
            <div
              className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                cashSales
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? 'البطاقة الضريبية للعميل غير مسجلة: يلزم تفعيل خيار "بيع نقدي" لحجب بيانات المشتري وحفظ الفاتورة الضريبية.'
                    : 'Buyer Tax Card is blank: confirm "Cash Sales" to mask buyer details before saving this Tax Invoice.'}
                </span>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-current font-black cursor-pointer">
                <input
                  type="checkbox"
                  checked={cashSales}
                  onChange={(e) => setCashSales(e.target.checked)}
                  className="accent-emerald-600"
                />
                <span>{isAr ? 'تأكيد بيع نقدي (Cash Sales)' : 'Confirm Cash Sales'}</span>
              </label>
            </div>
          )}

          {/* Serial Validation Error Banner */}
          {!serialValidation.allowed && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{isAr ? serialValidation.reasonAr : serialValidation.reason}</span>
            </div>
          )}

          {/* Skipped Serial Alert + Explicit Confirmation */}
          {!isCommittedAndLocked && serialValidation.allowed && serialSkipCheck.isSkipping && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {isAr
                    ? `تخطي مسلسل #${effectiveSerial} (يتخطى ${serialSkipCheck.skippedRangeLabel} — التالي #${serialSkipCheck.expectedNextFormatted})`
                    : `Skipped serial #${effectiveSerial} (skips ${serialSkipCheck.skippedRangeLabel} ahead of #${serialSkipCheck.expectedNextFormatted})`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftSerialInput(serialSkipCheck.expectedNextFormatted || String(serialSkipCheck.expectedNextSerial || ''));
                    setConfirmSerialSkip(false);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 font-black text-[11px] cursor-pointer"
                >
                  {isAr
                    ? `استخدام #${serialSkipCheck.expectedNextFormatted}`
                    : `Use #${serialSkipCheck.expectedNextFormatted}`}
                </button>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-400 font-black text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmSerialSkip}
                    onChange={(e) => setConfirmSerialSkip(e.target.checked)}
                    className="accent-amber-600"
                  />
                  <span>{isAr ? 'أؤكد تخطي المسلسل' : 'Confirm Serial Skip'}</span>
                </label>
              </div>
            </div>
          )}

          {/* Order Invoice Date Change Alert + Sync Confirmation */}
          {isOrderDateChanged && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {isAr
                    ? `تعديل التاريخ إلى ${effectiveDate} سيُحدّث أمر البيع (كان ${originalOrderInvoiceDate || '—'})`
                    : `Changing date to ${effectiveDate} updates Sales Order date (was ${originalOrderInvoiceDate || 'unset'})`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {originalOrderInvoiceDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftDateInput(originalOrderInvoiceDate);
                      setConfirmDateSync(false);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 font-black text-[11px] cursor-pointer"
                  >
                    {isAr ? `إرجاع لـ ${originalOrderInvoiceDate}` : `Revert to ${originalOrderInvoiceDate}`}
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-400 font-black text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmDateSync}
                    onChange={(e) => setConfirmDateSync(e.target.checked)}
                    className="accent-amber-600"
                  />
                  <span>{isAr ? 'موافق على تعديل تاريخ الأمر' : 'Confirm Order Date Update'}</span>
                </label>
              </div>
            </div>
          )}

          {/* ETA 25k Cash Sales Cap Exceeded Guard Banner */}
          {etaCapBlocking && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {isAr
                    ? `الإجمالي (${Number(liveModel.totals?.grandTotal || 0).toLocaleString()} ج.م) يتجاوز حد الفاتورة النقدية ETA (${Number(liveModel.etaCashSalesCap || 25000).toLocaleString()} ج.م)`
                    : `Total (${Number(liveModel.totals?.grandTotal || 0).toLocaleString()} EGP) exceeds ETA Cash Cap (${Number(liveModel.etaCashSalesCap || 25000).toLocaleString()} EGP)`}
                </span>
              </div>
              {typeof onRequestSplitTransform === 'function' && (
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onRequestSplitTransform(order);
                  }}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] cursor-pointer"
                >
                  {isAr ? 'فتح التقسيم / الاعتماد الجزئي ≤ 25k' : 'Open ≤ 25k Split / Partial'}
                </button>
              )}
            </div>
          )}

          {/* Server Commit Error */}
          {commitError && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{commitError}</span>
            </div>
          )}

          {/* Missing Product Barcodes Blocker (Tax Invoices Only) */}
          {missingBarcodeBlocking && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {isAr
                    ? 'مطلوب كود ETA أو باركود للفاتورة الضريبية:'
                    : 'ETA Code or Barcode required for Tax Invoice:'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 ps-6">
                {liveModel.missingBarcodeLines.map((mb) => (
                  <span
                    key={mb.lineKey}
                    className="px-2 py-0.5 rounded bg-white border border-rose-200 text-rose-800 text-[11px]"
                  >
                    {isAr ? mb.nameAr : mb.nameEn}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Dual Barcode Selector (Large Unit vs Small Unit Barcode for Tax Invoices) */}
          {!isCommittedAndLocked && !isDN && liveModel.dualBarcodeLines?.length > 0 && (
            <div
              className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                dualBarcodeBlocking
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-sky-50 border-sky-200 text-sky-950'
              }`}
            >
              <div
                className="font-black"
                title={
                  isAr
                    ? 'اختر الباركود المعتمد للفاتورة ومنظومة الضرائب لكل صنف يحتوي على باركود وحدة كبرى ووحدة صغرى'
                    : 'Select Barcode to use on Invoice & ETA for products with both Large & Small Unit barcodes'
                }
              >
                {isAr ? 'تحديد الباركود المعتمد للفاتورة:' : 'Select Invoice & ETA Barcode:'}
              </div>
              <div className="space-y-1.5">
                {liveModel.dualBarcodeLines.map((dl) => {
                  const sel = barcodeSelections?.[dl.lineKey] || dl.selectedLevel || '';
                  return (
                    <div
                      key={dl.lineKey}
                      className="flex flex-wrap items-center justify-between gap-2 bg-white/90 px-2.5 py-1.5 rounded-lg border border-slate-200"
                    >
                      <span className="font-bold text-slate-800">
                        {isAr ? dl.nameAr : dl.nameEn}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setBarcodeSelections((prev) => ({ ...prev, [dl.lineKey]: 'large' }))
                          }
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                            sel === 'large'
                              ? 'bg-indigo-600 text-white border-indigo-700'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {isAr ? `الوحدة الكبرى (${dl.largeBarcode})` : `Large Unit (${dl.largeBarcode})`}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBarcodeSelections((prev) => ({ ...prev, [dl.lineKey]: 'small' }))
                          }
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                            sel === 'small'
                              ? 'bg-indigo-600 text-white border-indigo-700'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {isAr ? `الوحدة الصغرى (${dl.smallBarcode})` : `Small Unit (${dl.smallBarcode})`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Non-printed Internal Notes & Attachments Strip */}
          {(order.internalComments || order.retailSettlementNotes || attachments.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
              {order.internalComments && (
                <span className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200 text-amber-900 px-2 py-0.5 rounded font-semibold">
                  <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                  <span>{order.internalComments}</span>
                </span>
              )}
              {order.retailSettlementNotes && (
                <span className="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200 text-indigo-900 px-2 py-0.5 rounded font-semibold">
                  <span>{isAr ? 'ملاحظة تسوية:' : 'Settlement:'} {order.retailSettlementNotes}</span>
                </span>
              )}
              {attachments.map((att, idx) => (
                <button
                  key={att.id || idx}
                  type="button"
                  onClick={() => att.url && openBase64Document(att.url, att.name || 'attachment')}
                  className="inline-flex items-center gap-1 bg-white hover:bg-indigo-50 border border-slate-300 px-2 py-0.5 rounded font-bold text-slate-700 hover:text-indigo-700 cursor-pointer"
                  title={att.poLabel || att.name}
                >
                  <Paperclip className="w-3 h-3" />
                  <span className="truncate max-w-[140px]">{att.poLabel || att.name || `#${idx + 1}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Live A4 Preview Iframe */}
        <div className="flex-1 bg-slate-200/70 p-2 sm:p-4 overflow-hidden">
          <iframe
            title="invoice-a4-preview"
            srcDoc={previewHtml}
            className="w-full h-full rounded-xl border border-slate-300 bg-white shadow-inner"
          />
        </div>

        {/* Modal Footer (Save-First -> Unlock Print / Save PDF) */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-bold text-slate-600 flex items-center gap-2">
            {isCommittedAndLocked ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {isAr
                    ? `تم اعتماد المستند #${effectiveSerial}${Number(liveModel.version || 1) > 1 ? ` (v${liveModel.version})` : ''} — الطباعة متاحة الآن.`
                    : `Document #${effectiveSerial}${Number(liveModel.version || 1) > 1 ? ` (v${liveModel.version})` : ''} committed — Print unlocked.`}
                </span>
              </span>
            ) : (
              <span>
                {isAr
                  ? 'سيتم تجميد نسخة المستند داخل النظام وربطها بأمر البيع فور الاعتماد.'
                  : 'Document snapshot will be frozen in Firestore and linked to the sales order upon commit.'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>

            {!isCommittedAndLocked && (
              <button
                type="button"
                disabled={!canCommit}
                onClick={isEditingMetadata ? handleSaveMetadataOnly : handleCommitInvoice}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                  canCommit
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                {isSaving ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isEditingMetadata
                    ? isAr
                      ? 'حفظ المسلسل والتاريخ'
                      : 'Save Serial & Date'
                    : isRevisionMode
                      ? isAr
                        ? `اعتماد وحفظ المراجعة (v${liveModel.version})`
                        : `Commit Revision (v${liveModel.version})`
                      : isAr
                        ? 'اعتماد وحفظ المستند'
                        : 'Commit & Lock Invoice'}
                </span>
              </button>
            )}

            {isCommittedAndLocked && (effectiveCommittedDoc?.etaPdfArchived || effectiveCommittedDoc?.etaUuid) && (
              <button
                type="button"
                onClick={() =>
                  openOrArchiveEtaPdf({
                    db,
                    functions,
                    docItem: effectiveCommittedDoc,
                    currentUser,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 cursor-pointer"
                title={
                  effectiveCommittedDoc?.etaPdfArchived
                    ? isAr
                      ? 'فتح نسخة PDF الضريبي المحفوظة بالنظام'
                      : 'Open archived official ETA PDF'
                    : isAr
                      ? 'تحميل وحفظ نسخة PDF الضريبي من بوابة ETA'
                      : 'Fetch & archive official ETA PDF permanently'
                }
              >
                <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  {effectiveCommittedDoc?.etaPdfArchived
                    ? isAr
                      ? 'ETA PDF محفوظ ✓'
                      : 'Saved ETA PDF ✓'
                    : isAr
                      ? 'حفظ ETA PDF'
                      : 'Archive ETA PDF'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={!isCommittedAndLocked}
              onClick={handlePrintDocument}
              title={
                isCommittedAndLocked
                  ? isAr
                    ? 'طباعة المستند (أو حفظ كـ PDF من نافذة الطباعة)'
                    : 'Print Document (or Save as PDF via Print dialog)'
                  : isAr
                    ? 'قم باعتماد المستند أولاً لفتح الطباعة'
                    : 'Commit invoice first to unlock printing'
              }
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black transition ${
                isCommittedAndLocked
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm cursor-pointer'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isAr ? 'طباعة' : 'Print'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
