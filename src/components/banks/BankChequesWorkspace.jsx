import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RowActionMenu from '../RowActionMenu';
import HairlineEmptyState from '../HairlineEmptyState';
import {
  Printer,
  Plus,
  BookOpen,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  Ban,
  Search,
  RotateCcw,
  Save,
  Eye,
  EyeOff,
  Sparkles,
  X,
  FileText,
  Settings,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Move,
  ZoomIn,
  ExternalLink,
  Upload,
  Paperclip,
  QrCode,
  Camera,
  Copy,
} from 'lucide-react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, fileToDataUrl } from '../../firebase';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';
import { generateQRCodeDataURL } from '../../utils/qrCodeGenerator';
import { inferBankGroup, getAccountDisplayName } from '../../utils/bankEngine';
import { round2 } from '../../utils/numberUtils';
import {
  CHEQUE_DATE_FORMATS,
  DEFAULT_CHEQUE_PRINT_TEMPLATES,
  resolveChequePrintTemplate,
  formatChequeDate,
  formatChequeNumericAmount,
  formatChequeArabicWords,
  buildBookSerialGrid,
} from '../../utils/chequePrintEngine';
import AdaptiveSelect from './AdaptiveSelect';
import BankGroupAvatar from './BankGroupAvatar';
import AttachmentViewerModal from '../AttachmentViewerModal';
import SupplierPaymentPrintSlip from '../SupplierPaymentPrintSlip';
import FilterToggleButton from '../FilterToggleButton';
import { partitionRecordAttachments } from '../../utils/printedReceiptArchiveHelpers';
import { compressAttachmentFile } from '../../utils/salesOrderUtils';
import FolderTabs from '../FolderTabs';

const STATUS_BADGE = {
  not_yet: {
    ar: 'بانتظار الصرف',
    en: 'Pending',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  expected: {
    ar: 'متوقع الصرف',
    en: 'Expected',
    cls: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  done: {
    ar: 'تم الصرف',
    en: 'Cleared',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  bounced: {
    ar: 'مرتد',
    en: 'Bounced',
    cls: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  cancelled: {
    ar: 'ملغي',
    en: 'Cancelled',
    cls: 'bg-slate-100 text-slate-600 border-slate-300',
  },
};

const FIELD_META = {
  crossing: { ar: 'التسطير (//)', en: 'Crossing (//)', defaultW: 0.85 },
  date: { ar: 'التاريخ', en: 'Date', defaultW: 1.8 },
  firstBeneficiary: { ar: 'المستفيد الأول', en: 'First Beneficiary', defaultW: 2.5 },
  payee: { ar: 'اسم المستفيد', en: 'Payee Name', defaultW: 5.0 },
  amountNum: { ar: 'المبلغ بالأرقام', en: 'Numeric Amount', defaultW: 1.35 },
  amountWords: { ar: 'المبلغ بالحروف (تفقيط)', en: 'Amount in Words', defaultW: 3.2 },
};

const DUMMY_CHEQUE = {
  id: '__DUMMY__',
  isDummy: true,
  bankGroup: 'QNB',
  currency: 'EGP',
  chequeSerial: '000000',
  chequeDueDate: '2027-02-02',
  postingDate: '2026-12-12',
  credit: 223472.37,
  partnerName: 'مترو تريد للتجارة - فتحي عبد الغني حامد و شركاه',
  payeeDisplayName: 'مترو تريد للتجارة - فتحي عبد الغني حامد و شركاه',
  isCrossed: true,
  firstBeneficiaryOnly: true,
  isUndated: false,
  tafqeetOverride: '',
};

const round1 = (n) => Math.round(Number(n) * 10) / 10;

export default function BankChequesWorkspace({
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  suppliersList = [],
  currentUser = {},
  canCreateBankTx = true,
  canEditBankTx = true,
  canPrintCheque = true,
  canUploadChequeCopy = true,
  canCalibrateChequeTemplates = false,
  canManageChequeBooks = false,
  canConfigureBanks = false,
  viewMode: controlledViewMode,
  onViewModeChange,
  onOpenConfigChequeBooks = () => {},
  onOpenTxInJournal = () => {},
  isAr = true,
}) {
  const canEditBooks = Boolean(canManageChequeBooks || canConfigureBanks);
  const canCalibrate = Boolean(canCalibrateChequeTemplates || canConfigureBanks);
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [previewRecordAttachments, setPreviewRecordAttachments] = useState([]);
  const [printVoucherCheque, setPrintVoucherCheque] = useState(null);
  const [uploadingChequeTxId, setUploadingChequeTxId] = useState('');
  const [localViewMode, setLocalViewMode] = useState('register'); // 'register' | 'books' | 'studio'
  const viewMode = controlledViewMode !== undefined ? controlledViewMode : localViewMode;
  const setViewMode = onViewModeChange || setLocalViewMode;
  const [accountFilter, setAccountFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [printFilter, setPrintFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Mobile Deep-Link State (declared before effects to avoid TDZ in minified builds)
  const [mobileUploadTxId, setMobileUploadTxId] = useState(() => {
    if (typeof window === 'undefined') return '';
    if (window.__appMobileUploadChequeTxId) {
      const id = window.__appMobileUploadChequeTxId;
      delete window.__appMobileUploadChequeTxId;
      return id;
    }
    const hp = getScopedHashParams(['banks']);
    if (hp.get('mobileUpload') === '1' || hp.get('mobileUpload') === 'true') {
      return hp.get('recordId') || hp.get('id') || '';
    }
    return '';
  });
  const [qrModalChequeId, setQrModalChequeId] = useState('');
  const [qrModalDataUrl, setQrModalDataUrl] = useState('');
  const [qrLinkCopied, setQrLinkCopied] = useState(false);
  const [directMobileTx, setDirectMobileTx] = useState(null);
  const [directMobileTxState, setDirectMobileTxState] = useState('idle'); // 'idle' | 'loading' | 'ready' | 'not_found' | 'error'

  useEffect(() => {
    if (!mobileUploadTxId) {
      setDirectMobileTx(null);
      setDirectMobileTxState('idle');
      return undefined;
    }
    setDirectMobileTxState('loading');
    const unsub = onSnapshot(
      doc(db, 'bank_transactions', mobileUploadTxId),
      (snap) => {
        if (snap.exists()) {
          setDirectMobileTx({ id: snap.id, ...snap.data() });
          setDirectMobileTxState('ready');
        } else {
          setDirectMobileTx(null);
          setDirectMobileTxState('not_found');
        }
      },
      (err) => {
        console.error('Direct cheque doc load failed:', err);
        setDirectMobileTxState('error');
      }
    );
    return () => unsub();
  }, [mobileUploadTxId]);

  const buildChequeMobileUploadUrl = (txId) => {
    if (typeof window === 'undefined' || !txId) return '';
    return `${window.location.origin}/#banks?module=finance&subTab=cheques&subSubTab=register&recordId=${encodeURIComponent(txId)}&mobileUpload=1`;
  };

  useEffect(() => {
    const syncMobileUploadFromHash = () => {
      const hp = getScopedHashParams(['banks']);
      if (hp.get('mobileUpload') === '1' || hp.get('mobileUpload') === 'true') {
        const rid = hp.get('recordId') || hp.get('id') || '';
        if (rid) setMobileUploadTxId(rid);
      }
    };
    const onMobileUploadEvent = (e) => {
      if (e?.detail?.txId) setMobileUploadTxId(e.detail.txId);
    };
    window.addEventListener('hashchange', syncMobileUploadFromHash);
    window.addEventListener('app_mobile_upload_cheque', onMobileUploadEvent);
    return () => {
      window.removeEventListener('hashchange', syncMobileUploadFromHash);
      window.removeEventListener('app_mobile_upload_cheque', onMobileUploadEvent);
    };
  }, []);

  useEffect(() => {
    if (!qrModalChequeId) {
      setQrModalDataUrl('');
      return undefined;
    }
    let cancelled = false;
    const url = buildChequeMobileUploadUrl(qrModalChequeId);
    generateQRCodeDataURL(url, { width: 220, margin: 1, errorCorrectionLevel: 'M' }).then((d) => {
      if (!cancelled) setQrModalDataUrl(d || '');
    });
    return () => {
      cancelled = true;
    };
  }, [qrModalChequeId]);

  const closeMobileUploadModal = () => {
    setMobileUploadTxId('');
    syncTabHashParams(['banks'], 'finance', (params) => {
      params.delete('mobileUpload');
      params.delete('recordId');
    });
  };

  // Issue Modal State
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [isSubmittingIssue, setIsSubmittingIssue] = useState(false);
  const [issueForm, setIssueForm] = useState({
    bankAccountId: '',
    chequeBookId: '',
    chequeSerial: '',
    partnerId: '',
    partnerName: '',
    payeeDisplayName: '',
    credit: '',
    postingDate: new Date().toISOString().slice(0, 10),
    chequeDueDate: new Date().toISOString().slice(0, 10),
    isUndated: false,
    isCrossed: true,
    firstBeneficiaryOnly: true,
    description: '',
  });

  // Void Leaf Modal State
  const [voidTarget, setVoidTarget] = useState(null); // { book, serial }
  const [voidReason, setVoidReason] = useState('');
  const [isSavingVoid, setIsSavingVoid] = useState(false);

  // Print & Calibration Studio State
  const [selectedChequeId, setSelectedChequeId] = useState('__DUMMY__');
  const [studioBankGroup, setStudioBankGroup] = useState('QNB');
  const [showCalibration, setShowCalibration] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [previewZoom, setPreviewZoom] = useState(1.2); // Screen preview scale only
  const [selectedFieldKey, setSelectedFieldKey] = useState('payee');
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [studioOverrides, setStudioOverrides] = useState({
    isCrossed: true,
    firstBeneficiaryOnly: true,
    isUndated: false,
    payeeDisplayName: DUMMY_CHEQUE.payeeDisplayName,
    tafqeetOverride: '',
  });

  // Mouse interaction ref/state for drag & resize on canvas
  const sheetRef = useRef(null);
  const dragSessionRef = useRef(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3200);
  };

  const chequeBookRanges = useMemo(
    () => (Array.isArray(bankConfig.chequeBookRanges) ? bankConfig.chequeBookRanges : []),
    [bankConfig.chequeBookRanges]
  );

  const savedTemplates = useMemo(
    () =>
      bankConfig.chequePrintTemplates && typeof bankConfig.chequePrintTemplates === 'object'
        ? bankConfig.chequePrintTemplates
        : {},
    [bankConfig.chequePrintTemplates]
  );

  const banksMap = useMemo(() => {
    const map = {};
    (banksList || []).forEach((b) => {
      if (b?.id) map[b.id] = b;
    });
    return map;
  }, [banksList]);

  // SSOT Outgoing Cheques from `bank_transactions`
  const outgoingCheques = useMemo(() => {
    return bankTransactions
      .filter((tx) => tx && !tx.isDeleted && tx.tranxType === 'cheque_out')
      .sort((a, b) => {
        const dA = a.chequeDueDate || a.postingDate || '';
        const dB = b.chequeDueDate || b.postingDate || '';
        return dB.localeCompare(dA);
      });
  }, [bankTransactions]);

  const filteredCheques = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return outgoingCheques.filter((tx) => {
      if (accountFilter !== 'all' && tx.bankAccountId !== accountFilter) return false;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      const isPrinted = Number(tx.printCount || 0) > 0 || Boolean(tx.printedAt);
      if (printFilter === 'printed' && !isPrinted) return false;
      if (printFilter === 'unprinted' && isPrinted) return false;
      if (q) {
        const hay = [
          tx.chequeSerial,
          tx.refNumber,
          tx.partnerName,
          tx.payeeDisplayName,
          tx.description,
          tx.bankAccountNameAr,
          tx.bankAccountNameEn,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [outgoingCheques, accountFilter, statusFilter, printFilter, searchTerm]);

  const kpis = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    let pendingCount = 0;
    let pendingTotal = 0;
    let dueSoonCount = 0;
    let dueSoonTotal = 0;
    let clearedCount = 0;
    let printedCount = 0;
    let unprintedCount = 0;

    outgoingCheques.forEach((tx) => {
      const amt = Number(tx.credit || 0);
      if (tx.status === 'not_yet' || tx.status === 'expected') {
        pendingCount += 1;
        pendingTotal += amt;
        const due = tx.chequeDueDate || '';
        if (due && due >= today && due <= in7 && !tx.isUndated) {
          dueSoonCount += 1;
          dueSoonTotal += amt;
        }
      } else if (tx.status === 'done') {
        clearedCount += 1;
      }
      if (Number(tx.printCount || 0) > 0 || tx.printedAt) {
        printedCount += 1;
      } else if (tx.status !== 'cancelled') {
        unprintedCount += 1;
      }
    });

    return {
      pendingCount,
      pendingTotal,
      dueSoonCount,
      dueSoonTotal,
      clearedCount,
      printedCount,
      unprintedCount,
    };
  }, [outgoingCheques]);

  // AdaptiveSelect Option Arrays
  const filterAccountOptions = useMemo(
    () => [
      { value: 'all', label: isAr ? 'كل الحسابات البنكية' : 'All Bank Accounts' },
      ...banksList.map((b) => ({
        value: b.id,
        label: getAccountDisplayName(b, isAr),
      })),
    ],
    [banksList, isAr]
  );

  const issueAccountOptions = useMemo(
    () => [
      { value: '', label: isAr ? '-- اختر الحساب --' : '-- Select Account --' },
      ...banksList.map((b) => ({
        value: b.id,
        label: getAccountDisplayName(b, isAr),
      })),
    ],
    [banksList, isAr]
  );

  const statusFilterOptions = useMemo(
    () => [
      { value: 'all', label: isAr ? 'كل الحالات' : 'All Statuses' },
      { value: 'not_yet', label: isAr ? 'بانتظار الصرف' : 'Pending' },
      { value: 'expected', label: isAr ? 'متوقع الصرف' : 'Expected' },
      { value: 'done', label: isAr ? 'تم الصرف' : 'Cleared' },
      { value: 'bounced', label: isAr ? 'مرتد' : 'Bounced' },
      { value: 'cancelled', label: isAr ? 'ملغي' : 'Cancelled' },
    ],
    [isAr]
  );

  const printFilterOptions = useMemo(
    () => [
      { value: 'all', label: isAr ? 'الكل (الطباعة)' : 'All Print States' },
      { value: 'unprinted', label: isAr ? 'غير مطبوع' : 'Not Printed' },
      { value: 'printed', label: isAr ? 'مطبوع' : 'Printed' },
    ],
    [isAr]
  );

  const supplierOptions = useMemo(
    () => [
      { value: '', label: isAr ? '— مستفيد حر —' : '— Free-text Payee —' },
      ...suppliersList.map((s) => ({
        value: s.id,
        label: s.nameAr || s.name || s.id,
      })),
    ],
    [suppliersList, isAr]
  );

  const studioChequeOptions = useMemo(
    () => [
      {
        value: '__DUMMY__',
        label: isAr ? '★ شيك تجريبي للمحاذاة (بدون استهلاك)' : '★ Dummy Alignment Cheque',
      },
      ...outgoingCheques.map((c) => ({
        value: c.id,
        label: `#${c.chequeSerial || c.refNumber || c.id} — ${c.payeeDisplayName || c.partnerName} (${Number(c.credit || 0).toLocaleString('en-US')})`,
      })),
    ],
    [outgoingCheques, isAr]
  );

  const templateOptions = useMemo(
    () =>
      Object.keys(DEFAULT_CHEQUE_PRINT_TEMPLATES).map((grp) => ({
        value: grp,
        label: `${grp} — ${isAr ? DEFAULT_CHEQUE_PRINT_TEMPLATES[grp].labelAr : DEFAULT_CHEQUE_PRINT_TEMPLATES[grp].labelEn}`,
      })),
    [isAr]
  );

  const dateFormatOptions = useMemo(
    () =>
      CHEQUE_DATE_FORMATS.map((df) => ({
        value: df.id,
        label: isAr ? df.labelAr : df.labelEn,
      })),
    [isAr]
  );

  // Books enriched with visual grid data
  const booksWithGrids = useMemo(() => {
    return chequeBookRanges.map((book) => {
      const acc = banksList.find((b) => b.id === book.accountId) || null;
      const grid = buildBookSerialGrid(book, outgoingCheques);
      return { book, acc, grid };
    });
  }, [chequeBookRanges, banksList, outgoingCheques]);

  // Active template state for Calibration Editor
  const [templateDraft, setTemplateDraft] = useState(() =>
    resolveChequePrintTemplate('QNB', savedTemplates)
  );

  useEffect(() => {
    setTemplateDraft(resolveChequePrintTemplate(studioBankGroup, savedTemplates));
  }, [studioBankGroup, savedTemplates]);

  // Pointer drag / resize listeners for canvas mouse interaction
  useEffect(() => {
    const handlePointerMove = (e) => {
      const sess = dragSessionRef.current;
      if (!sess || !sheetRef.current) return;

      const rect = sheetRef.current.getBoundingClientRect();
      const pageW = Number(sess.pageWidthIn) || 6.435;
      const pageH = Number(sess.pageHeightIn) || 3.12;
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxIn = ((e.clientX - sess.startClientX) / rect.width) * pageW;
      const dyIn = ((e.clientY - sess.startClientY) / rect.height) * pageH;

      setTemplateDraft((prev) => {
        const curField = prev.fields?.[sess.fieldKey] || {};
        const nextField = { ...curField };

        if (sess.mode === 'move') {
          nextField.xIn = round2(Math.max(0, Math.min(pageW - 0.3, sess.origX + dxIn)));
          nextField.yIn = round2(Math.max(0, Math.min(pageH - 0.15, sess.origY + dyIn)));
        } else if (sess.mode === 'resize-right') {
          nextField.widthIn = round2(Math.max(0.4, Math.min(pageW - sess.origX, sess.origW + dxIn)));
        } else if (sess.mode === 'resize-left') {
          const clampedDx = Math.min(sess.origW - 0.4, Math.max(-sess.origX, dxIn));
          nextField.xIn = round2(sess.origX + clampedDx);
          nextField.widthIn = round2(sess.origW - clampedDx);
        } else if (sess.mode === 'scale-font') {
          const deltaPt = (e.clientY - sess.startClientY) * 0.35 + (e.clientX - sess.startClientX) * 0.15;
          nextField.fontSizePt = round1(Math.max(7, Math.min(120, sess.origFontPt + deltaPt)));
        }

        return {
          ...prev,
          fields: {
            ...prev.fields,
            [sess.fieldKey]: nextField,
          },
        };
      });
    };

    const handlePointerUp = () => {
      dragSessionRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const startFieldInteraction = (e, fieldKey, mode) => {
    if (!canCalibrate) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    setSelectedFieldKey(fieldKey);
    const f = templateDraft.fields?.[fieldKey] || {};
    dragSessionRef.current = {
      fieldKey,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: Number(f.xIn) || 0,
      origY: Number(f.yIn) || 0,
      origW: Number(f.widthIn) || FIELD_META[fieldKey]?.defaultW || 1.5,
      origFontPt: Number(f.fontSizePt) || 12,
      pageWidthIn: templateDraft.pageWidthIn || 6.435,
      pageHeightIn: templateDraft.pageHeightIn || 3.12,
    };
  };

  const activeStudioCheque = useMemo(() => {
    if (selectedChequeId === '__DUMMY__') {
      return { ...DUMMY_CHEQUE, bankGroup: studioBankGroup };
    }
    return (
      outgoingCheques.find((c) => c.id === selectedChequeId) || {
        ...DUMMY_CHEQUE,
        bankGroup: studioBankGroup,
      }
    );
  }, [selectedChequeId, outgoingCheques, studioBankGroup]);

  const resolveSupplierOfficialName = (supplierId, fallbackName = '') => {
    const sup = suppliersList.find((s) => s.id === supplierId);
    const legal = String(sup?.taxpayerLegalName || '').trim();
    if (legal) return legal;
    return String(fallbackName || sup?.nameAr || sup?.name || '').trim();
  };

  const openPrintStudioForCheque = (tx) => {
    const acc = banksList.find((b) => b.id === tx.bankAccountId);
    const grp = String(tx.bankGroup || (acc ? inferBankGroup(acc) : 'QNB')).toUpperCase();
    const hasSupplierMatch = tx.partnerId && suppliersList.some((s) => s.id === tx.partnerId);
    const officialPayee =
      tx.partnerType === 'supplier' || hasSupplierMatch
        ? resolveSupplierOfficialName(tx.partnerId, tx.payeeDisplayName || tx.partnerName)
        : tx.payeeDisplayName || tx.partnerName || '';
    setSelectedChequeId(tx.id);
    setStudioBankGroup(DEFAULT_CHEQUE_PRINT_TEMPLATES[grp] ? grp : 'QNB');
    setStudioOverrides({
      isCrossed: tx.isCrossed !== false,
      firstBeneficiaryOnly: tx.firstBeneficiaryOnly !== false,
      isUndated: Boolean(tx.isUndated),
      payeeDisplayName: officialPayee,
      tafqeetOverride: tx.tafqeetOverride || '',
    });
    setViewMode('studio');
  };

  const openIssueModal = ({ presetAccountId = '', presetBookId = '', presetSerial = '' } = {}) => {
    const defaultAccId =
      presetAccountId ||
      (accountFilter !== 'all' ? accountFilter : '') ||
      chequeBookRanges.find((b) => b.isActive)?.accountId ||
      banksList[0]?.id ||
      '';

    let chosenBookId = presetBookId;
    let chosenSerial = presetSerial;
    if (!chosenBookId && defaultAccId) {
      const match = booksWithGrids.find(
        (bg) => bg.book.accountId === defaultAccId && bg.book.isActive && bg.grid.nextAvailableSerial
      );
      if (match) {
        chosenBookId = match.book.id;
        chosenSerial = chosenSerial || match.grid.nextAvailableSerial;
      }
    }

    setIssueForm({
      bankAccountId: defaultAccId,
      chequeBookId: chosenBookId,
      chequeSerial: chosenSerial || '',
      partnerId: '',
      partnerName: '',
      payeeDisplayName: '',
      credit: '',
      postingDate: new Date().toISOString().slice(0, 10),
      chequeDueDate: new Date().toISOString().slice(0, 10),
      isUndated: false,
      isCrossed: true,
      firstBeneficiaryOnly: true,
      description: '',
    });
    setErrorMsg('');
    setIssueModalOpen(true);
  };

  const handleIssueAccountChange = (nextAccountId) => {
    const match = booksWithGrids.find(
      (bg) => bg.book.accountId === nextAccountId && bg.book.isActive && bg.grid.nextAvailableSerial
    );
    setIssueForm((prev) => ({
      ...prev,
      bankAccountId: nextAccountId,
      chequeBookId: match ? match.book.id : '',
      chequeSerial: match ? match.grid.nextAvailableSerial : '',
    }));
  };

  const handleIssueSubmit = async (e) => {
    e.preventDefault();
    if (!canCreateBankTx) return;
    const amt = Number(issueForm.credit);
    if (!issueForm.bankAccountId || !Number.isFinite(amt) || amt <= 0) {
      setErrorMsg(
        isAr
          ? 'يرجى اختيار الحساب البنكي وإدخال مبلغ صحيح أكبر من صفر'
          : 'Select bank account and enter amount > 0'
      );
      return;
    }
    const payee = (issueForm.payeeDisplayName || issueForm.partnerName || '').trim();
    if (!payee) {
      setErrorMsg(isAr ? 'يرجى إدخال اسم المستفيد' : 'Payee name is required');
      return;
    }

    setIsSubmittingIssue(true);
    setErrorMsg('');
    try {
      const postFn = httpsCallable(functions, 'financePostBankTransaction');
      const acc = banksList.find((b) => b.id === issueForm.bankAccountId);
      const res = await postFn({
        currentUser,
        transaction: {
          bankAccountId: issueForm.bankAccountId,
          bankGroup: acc ? inferBankGroup(acc) : '',
          tranxType: 'cheque_out',
          tranxTypeLabelAr: 'شيك صادر',
          tranxTypeLabelEn: 'Outgoing Cheque',
          status: 'not_yet',
          credit: amt,
          debit: 0,
          postingDate: issueForm.postingDate,
          documentDate: issueForm.isUndated ? '' : issueForm.chequeDueDate,
          chequeDueDate: issueForm.isUndated ? '' : issueForm.chequeDueDate,
          expectedValueDate: issueForm.isUndated ? issueForm.postingDate : issueForm.chequeDueDate,
          chequeBookId: issueForm.chequeBookId,
          chequeSerial: issueForm.chequeSerial.trim(),
          refNumber: issueForm.chequeSerial.trim(),
          partnerType: issueForm.partnerId ? 'supplier' : '',
          partnerId: issueForm.partnerId,
          counterAccountCode: issueForm.partnerId ? '1020407' : '',
          partnerName: issueForm.partnerName.trim() || payee,
          payeeDisplayName: payee,
          isCrossed: issueForm.isCrossed,
          firstBeneficiaryOnly: issueForm.firstBeneficiaryOnly,
          isUndated: issueForm.isUndated,
          description:
            issueForm.description.trim() ||
            `شيك صادر رقم ${issueForm.chequeSerial || '—'} لصالح ${payee}`,
        },
      });
      const createdTx = res?.data?.transaction;
      setIssueModalOpen(false);
      showToast(
        isAr
          ? 'تم إصدار الشيك وحفظه في سجل الحركات البنكية ✓'
          : 'Cheque issued & synced to Bank Journal ✓'
      );
      if (createdTx?.id) {
        openPrintStudioForCheque(createdTx);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to issue cheque');
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  const handleUploadSignedChequeCopy = async (tx, file) => {
    if (!tx?.id || !file || !canUploadChequeCopy) return;
    setUploadingChequeTxId(tx.id);
    setErrorMsg('');
    try {
      let attachmentDataUrl = '';
      let attachmentMime = file.type || 'application/octet-stream';
      let attachmentSize = file.size;
      const isImageFile =
        attachmentMime.startsWith('image/') ||
        /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');

      if (isImageFile) {
        try {
          let compressedUrl = await compressAttachmentFile(file, 1400, 1400, 0.72);
          if (compressedUrl && compressedUrl.length > 780 * 1024) {
            compressedUrl = await compressAttachmentFile(file, 1100, 1100, 0.58);
          }
          if (compressedUrl) {
            attachmentDataUrl = compressedUrl;
            attachmentMime = 'image/jpeg';
            attachmentSize = Math.round((compressedUrl.length * 3) / 4);
          }
        } catch (compErr) {
          console.warn('Image compression fallback to raw:', compErr);
        }
      }

      if (!attachmentDataUrl) {
        const converted = await fileToDataUrl(file);
        if (!converted?.dataUrl) {
          throw new Error(isAr ? 'تعذر قراءة الملف المختار' : 'Failed to process file');
        }
        attachmentDataUrl = converted.dataUrl;
        attachmentMime = converted.type || attachmentMime;
        attachmentSize = converted.size || attachmentSize;
      }

      const fn = httpsCallable(functions, 'financeAttachChequeCopy');
      await fn({
        txId: tx.id,
        attachment: {
          name: file.name || `cheque-${tx.chequeSerial || tx.id}.jpg`,
          mimeType: attachmentMime,
          dataUrl: attachmentDataUrl,
          size: attachmentSize,
        },
        currentUser,
      });
      showToast(
        isAr
          ? `تم إرفاق نسخة الشيك على الحركة ${tx.id} (متاحة أيضاً في سجل الحركات) ✓`
          : `Signed cheque copy attached to ${tx.id} (accessible in Journal too) ✓`
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Failed uploading cheque copy');
    } finally {
      setUploadingChequeTxId('');
    }
  };

  const handleMarkVoidLeaf = async () => {
    if (!voidTarget || !canEditBooks) return;
    setIsSavingVoid(true);
    try {
      const nextBooks = chequeBookRanges.map((b) => {
        if (b.id !== voidTarget.book.id) return b;
        const existingVoided = Array.isArray(b.voidedSerials) ? b.voidedSerials : [];
        const filtered = existingVoided.filter(
          (v) => String(typeof v === 'object' ? v.serial : v) !== String(voidTarget.serial)
        );
        return {
          ...b,
          voidedSerials: [
            ...filtered,
            {
              serial: String(voidTarget.serial),
              reason: voidReason.trim() || (isAr ? 'ورقة تالفة / ملغاة' : 'Damaged / Voided leaf'),
              voidedAt: new Date().toISOString(),
              voidedBy: currentUser?.name || currentUser?.id || 'user',
            },
          ],
        };
      });
      await setDoc(
        doc(db, 'system_config', 'bank_configuration'),
        {
          chequeBookRanges: nextBooks,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.id || 'user',
        },
        { merge: true }
      );
      setVoidTarget(null);
      setVoidReason('');
      showToast(isAr ? 'تم تسجيل الورقة كتالفة / ملغاة ✓' : 'Cheque leaf marked voided ✓');
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to void serial');
    } finally {
      setIsSavingVoid(false);
    }
  };

  const handleRestoreVoidLeaf = async (book, serial) => {
    if (!canEditBooks) return;
    try {
      const nextBooks = chequeBookRanges.map((b) => {
        if (b.id !== book.id) return b;
        const existingVoided = Array.isArray(b.voidedSerials) ? b.voidedSerials : [];
        return {
          ...b,
          voidedSerials: existingVoided.filter(
            (v) => String(typeof v === 'object' ? v.serial : v) !== String(serial)
          ),
        };
      });
      await setDoc(
        doc(db, 'system_config', 'bank_configuration'),
        {
          chequeBookRanges: nextBooks,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.id || 'user',
        },
        { merge: true }
      );
      showToast(isAr ? 'تم استعادة الورقة كمتاحة ✓' : 'Cheque leaf restored ✓');
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to restore serial');
    }
  };

  const handleSaveTemplateCalibration = async () => {
    if (!canCalibrate) return;
    setIsSavingTemplate(true);
    try {
      const nextTemplates = {
        ...savedTemplates,
        [templateDraft.bankGroup]: {
          ...templateDraft,
          templateVersion: 2,
        },
      };
      await setDoc(
        doc(db, 'system_config', 'bank_configuration'),
        {
          chequePrintTemplates: nextTemplates,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.id || 'user',
        },
        { merge: true }
      );
      showToast(
        isAr
          ? `تم حفظ معايرة قالب الطباعة لبنك ${templateDraft.bankGroup} ✓`
          : `Saved print calibration for ${templateDraft.bankGroup} ✓`
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Failed saving print template');
    } finally {
      setIsSavingTemplate(false);
    }
  };

  const handleResetTemplate = () => {
    const base = resolveChequePrintTemplate(studioBankGroup, {});
    setTemplateDraft(base);
    showToast(isAr ? 'تم استعادة إعدادات الشيت الافتراضية (RTL)' : 'Reset to RTL spreadsheet default');
  };

  const handlePrintChequeLeaf = async () => {
    if (!canPrintCheque) return;
    window.print();
    if (!activeStudioCheque.isDummy && activeStudioCheque.id) {
      try {
        const stampFn = httpsCallable(functions, 'financeRecordChequePrint');
        await stampFn({
          currentUser,
          txId: activeStudioCheque.id,
          isCrossed: studioOverrides.isCrossed,
          firstBeneficiaryOnly: studioOverrides.firstBeneficiaryOnly,
          isUndated: studioOverrides.isUndated,
          payeeDisplayName: studioOverrides.payeeDisplayName,
          tafqeetOverride: studioOverrides.tafqeetOverride,
        });
      } catch {
        // Non-blocking: print dialog already launched
      }
    }
  };

  const updateTemplateField = (fieldKey, prop, rawVal) => {
    const isStringProp = prop === 'fontWeight' || prop === 'align' || prop === 'dir';
    const val = isStringProp ? rawVal : Number(rawVal);
    setTemplateDraft((prev) => ({
      ...prev,
      fields: {
        ...prev.fields,
        [fieldKey]: {
          ...prev.fields[fieldKey],
          [prop]: !isStringProp && Number.isNaN(val) ? prev.fields[fieldKey]?.[prop] : val,
        },
      },
    }));
  };

  // Studio Rendered Values
  const effectiveDateObj = formatChequeDate(
    activeStudioCheque.chequeDueDate || activeStudioCheque.postingDate,
    templateDraft.dateFormat,
    studioOverrides.isUndated
  );
  const effectivePayee =
    studioOverrides.payeeDisplayName ||
    resolveSupplierOfficialName(
      activeStudioCheque.partnerId,
      activeStudioCheque.payeeDisplayName || activeStudioCheque.partnerName
    ) ||
    '';
  const effectiveNumericAmt = formatChequeNumericAmount(activeStudioCheque.credit, '');
  const effectiveWordsAmt = formatChequeArabicWords(
    activeStudioCheque.credit,
    activeStudioCheque.currency || 'EGP',
    studioOverrides.tafqeetOverride
  );

  const selectedField = templateDraft.fields?.[selectedFieldKey] || {};

  // Helper to render each interactive field on the 1:1 cheque canvas (and zero-chrome print portal)
  const renderInteractiveField = (fieldKey, visible, contentNode, forPrint = false) => {
    if (!visible) return null;
    const f = templateDraft.fields?.[fieldKey];
    if (!f) return null;
    const isSelected = !forPrint && selectedFieldKey === fieldKey;
    const wIn = f.widthIn || FIELD_META[fieldKey]?.defaultW || 1.5;

    return (
      <div
        key={fieldKey}
        dir={f.dir || 'rtl'}
        onPointerDown={forPrint ? undefined : (e) => startFieldInteraction(e, fieldKey, 'move')}
        style={{
          position: 'absolute',
          left: `${f.xIn}in`,
          top: `${f.yIn}in`,
          width: `${wIn}in`,
          fontSize: `${f.fontSizePt}pt`,
          fontWeight: f.fontWeight || '700',
          textAlign: f.align || (f.dir === 'ltr' ? 'center' : 'right'),
          color: '#000',
          cursor: !forPrint && canCalibrate ? 'move' : 'default',
          userSelect: 'none',
          lineHeight: fieldKey === 'crossing' ? 0.85 : fieldKey === 'amountWords' ? 1.35 : 1.15,
          letterSpacing:
            fieldKey === 'crossing'
              ? '-0.08em'
              : f.letterSpacingPx
              ? `${f.letterSpacingPx}px`
              : undefined,
        }}
        className={
          forPrint
            ? 'z-10'
            : `group transition-shadow ${
                canCalibrate && isSelected
                  ? 'cheque-field-selected ring-2 ring-indigo-600 bg-indigo-50/15 z-20'
                  : canCalibrate
                  ? 'cheque-field-hover hover:ring-1 hover:ring-indigo-400/70 z-10'
                  : 'z-10'
              }`
        }
      >
        {contentNode}

        {/* Mouse handles (only on interactive canvas) */}
        {!forPrint && canCalibrate && isSelected && (
          <>
            {/* Left width handle */}
            <div
              onPointerDown={(e) => startFieldInteraction(e, fieldKey, 'resize-left')}
              title={isAr ? 'سحب لتغيير العرض' : 'Drag to resize width'}
              className="no-print-guide absolute top-1/2 -translate-y-1/2 -left-1.5 w-2.5 h-5 rounded bg-indigo-600 border border-white shadow cursor-ew-resize"
            />
            {/* Right width handle */}
            <div
              onPointerDown={(e) => startFieldInteraction(e, fieldKey, 'resize-right')}
              title={isAr ? 'سحب لتغيير العرض' : 'Drag to resize width'}
              className="no-print-guide absolute top-1/2 -translate-y-1/2 -right-1.5 w-2.5 h-5 rounded bg-indigo-600 border border-white shadow cursor-ew-resize"
            />
            {/* Bottom-right font size scale handle */}
            <div
              onPointerDown={(e) => startFieldInteraction(e, fieldKey, 'scale-font')}
              title={isAr ? 'سحب لتكبير/تصغير حجم الخط' : 'Drag to scale font size (pt)'}
              className="no-print-guide absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-full bg-amber-500 border border-white shadow cursor-nwse-resize"
            />
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Print Isolation Stylesheet (body portal guarantees exactly 1 page & zero clipping) */}
      {viewMode === 'studio' && (
        <style>{`
        .cheque-print-portal {
          display: none;
        }
        @media print {
          @page {
            size: ${templateDraft.pageWidthIn}in ${templateDraft.pageHeightIn}in;
            margin: 0;
          }
          html,
          body {
            width: ${templateDraft.pageWidthIn}in !important;
            height: ${templateDraft.pageHeightIn}in !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: hidden !important;
            background: transparent !important;
          }
          body > *:not(.cheque-print-portal) {
            display: none !important;
          }
          .cheque-print-portal {
            display: block !important;
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: ${templateDraft.pageWidthIn}in !important;
            height: ${templateDraft.pageHeightIn}in !important;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: transparent !important;
            overflow: hidden !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
            transform-origin: top left !important;
            transform: translate(${templateDraft.offsetXMm || 0}mm, ${templateDraft.offsetYMm || 0}mm) scale(${
        (templateDraft.scalePercent || 100) / 100
      }) !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>
      )}

      {/* Isolated 1-Page Cheque Print Portal (direct child of document.body) */}
      {typeof document !== 'undefined' &&
        viewMode === 'studio' &&
        createPortal(
          <div
            dir="ltr"
            className="cheque-print-portal"
            aria-hidden="true"
            style={{
              width: `${templateDraft.pageWidthIn}in`,
              height: `${templateDraft.pageHeightIn}in`,
              fontFamily: "'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif",
            }}
          >
            {renderInteractiveField(
              'crossing',
              studioOverrides.isCrossed,
              <span>{templateDraft.crossingText || '//'}</span>,
              true
            )}
            {renderInteractiveField(
              'date',
              !studioOverrides.isUndated,
              templateDraft.dateFormat === 'cib_digit_boxes' &&
                effectiveDateObj.digits.length === 8 ? (
                <div className="inline-flex items-center" dir="ltr">
                  {effectiveDateObj.digits.map((dg, idx) => (
                    <span
                      key={idx}
                      style={{
                        display: 'inline-block',
                        marginRight:
                          idx === 1 || idx === 3
                            ? `${templateDraft.fields?.date?.groupGapPx ?? 9}px`
                            : `${templateDraft.fields?.date?.boxGapPx ?? 5}px`,
                      }}
                    >
                      {dg}
                    </span>
                  ))}
                </div>
              ) : (
                <span>{effectiveDateObj.text}</span>
              ),
              true
            )}
            {renderInteractiveField(
              'firstBeneficiary',
              studioOverrides.firstBeneficiaryOnly,
              <span>{templateDraft.firstBeneficiaryText || 'يصرف للمستفيد الأول'}</span>,
              true
            )}
            {renderInteractiveField('payee', true, <span>{effectivePayee}</span>, true)}
            {renderInteractiveField(
              'amountNum',
              true,
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{effectiveNumericAmt}</span>,
              true
            )}
            {renderInteractiveField('amountWords', true, <span>{effectiveWordsAmt}</span>, true)}
          </div>,
          document.body
        )}

      {/* Toast / Error Banners */}
      {toastMsg && (
        <div className="no-print bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between">
          <span>{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="no-print bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Level-2 Folder-Style Cheques Subtabs & Merged Content Card */}
      <div>
        <div className="no-print">
          <FolderTabs
            size="sm"
            ariaLabel={isAr ? 'أقسام الشيكات وطباعتها' : 'Cheques Sub-Views'}
            activeId={viewMode}
            onChange={setViewMode}
            tabs={[
              {
                id: 'register',
                icon: FileText,
                label: isAr ? 'سجل الشيكات الصادرة' : 'Outgoing Cheques Register',
                count: outgoingCheques.length,
              },
              {
                id: 'books',
                icon: BookOpen,
                label: isAr ? 'دفاتر الشيكات والمسلسلات' : 'Cheque Books & Serials',
                count: chequeBookRanges.length,
              },
              {
                id: 'studio',
                icon: Printer,
                label: isAr ? 'استوديو الطباعة والمعايرة (1:1)' : 'Print & Calibration Studio (1:1)',
              },
            ]}
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 relative z-10">
          {canCreateBankTx && (
            <div className="no-print flex items-center justify-end pb-2 border-b border-slate-100">
              <button
                type="button"
                onClick={() => openIssueModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-brand-600 hover:bg-brand-700 text-white transition cursor-pointer shadow-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isAr ? 'إصدار وطباعة شيك جديد' : 'Issue & Print Cheque'}</span>
              </button>
            </div>
          )}

      {/* VIEW 1: OUTGOING CHEQUES REGISTER */}
      {viewMode === 'register' && (
        <div className="space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'شيكات صادرة معلقة' : 'Pending Outgoing Cheques'}
              </span>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-lg font-black font-mono text-amber-700">
                  {kpis.pendingTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                </span>
                <span className="text-xs font-bold text-slate-500">
                  {kpis.pendingCount} {isAr ? 'شيك' : 'chq'}
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'تستحق خلال 7 أيام' : 'Due Within 7 Days'}
              </span>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-lg font-black font-mono text-rose-600">
                  {kpis.dueSoonTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                </span>
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap">
                  {kpis.dueSoonCount} {isAr ? 'شيك' : 'chq'}
                </span>
              </div>
              {kpis.dueSoonCount > 0 && (
                <span className="mt-0.5 block text-[10px] font-bold text-rose-500/90">
                  {isAr ? 'تأكد من الرصيد' : 'Verify funds'}
                </span>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'شيكات تم صرفها' : 'Cleared Cheques'}
              </span>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-lg font-black font-mono text-emerald-700">{kpis.clearedCount}</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'حالة الطباعة' : 'Print Status'}
              </span>
              <div className="mt-1 flex items-center gap-2 text-xs font-bold">
                <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 font-mono">
                  {kpis.printedCount} {isAr ? 'مطبوع' : 'printed'}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 font-mono">
                  {kpis.unprintedCount} {isAr ? 'لم يطبع' : 'unprinted'}
                </span>
              </div>
            </div>
          </div>

          {/* Collapsible Register Filter Bar */}
          {(() => {
            const chequesFilterCount = [
              searchTerm.trim() !== '',
              accountFilter !== 'all',
              statusFilter !== 'all',
              printFilter !== 'all',
            ].filter(Boolean).length;

            return (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-700">
                    {isAr ? `سجل الشيكات الصادرة (${filteredCheques.length})` : `Outgoing Cheques Register (${filteredCheques.length})`}
                  </span>
                  <div className="flex items-center gap-2 ms-auto">
                    {chequesFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchTerm('');
                          setAccountFilter('all');
                          setStatusFilter('all');
                          setPrintFilter('all');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{isAr ? 'ضبط' : 'Reset'}</span>
                      </button>
                    )}
                    <FilterToggleButton
                      isOpen={isFiltersOpen}
                      onClick={() => setIsFiltersOpen((prev) => !prev)}
                      activeCount={chequesFilterCount}
                      isAr={isAr}
                    />
                  </div>
                </div>

                {isFiltersOpen && (
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2.5 animate-in fade-in duration-150">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder={isAr ? 'بحث برقم الشيك أو المستفيد أو البيان...' : 'Search serial, payee, notes...'}
                        className="w-full ps-8 pe-3 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="min-w-[200px]">
                      <AdaptiveSelect
                        options={filterAccountOptions}
                        value={accountFilter}
                        onChange={(val) => setAccountFilter(val || 'all')}
                        isAr={isAr}
                      />
                    </div>

                    <div className="min-w-[155px]">
                      <AdaptiveSelect
                        options={statusFilterOptions}
                        value={statusFilter}
                        onChange={(val) => setStatusFilter(val || 'all')}
                        isAr={isAr}
                      />
                    </div>

                    <div className="min-w-[155px]">
                      <AdaptiveSelect
                        options={printFilterOptions}
                        value={printFilter}
                        onChange={(val) => setPrintFilter(val || 'all')}
                        isAr={isAr}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Register Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-start px-3 py-2.5 font-extrabold">{isAr ? 'مسلسل الشيك' : 'Serial #'}</th>
                    <th className="text-start px-3 py-2.5 font-extrabold">{isAr ? 'الحساب البنكي' : 'Bank Account'}</th>
                    <th className="text-start px-3 py-2.5 font-extrabold">{isAr ? 'المستفيد' : 'Payee'}</th>
                    <th className="text-start px-3 py-2.5 font-extrabold">{isAr ? 'تاريخ الاستحقاق' : 'Due Date'}</th>
                    <th className="text-end px-3 py-2.5 font-extrabold">{isAr ? 'المبلغ' : 'Amount'}</th>
                    <th className="text-center px-3 py-2.5 font-extrabold">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="text-center px-3 py-2.5 font-extrabold">{isAr ? 'الطباعة' : 'Print'}</th>
                    <th className="text-end px-3 py-2.5 font-extrabold">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCheques.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد شيكات صادرة مطابقة للبحث.' : 'No outgoing cheques match the current filters.'}
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredCheques.map((tx) => {
                      const st = STATUS_BADGE[tx.status] || STATUS_BADGE.not_yet;
                      const isPrinted = Number(tx.printCount || 0) > 0 || Boolean(tx.printedAt);
                      const bankObj = banksMap[tx.bankAccountId] || null;
                      const resolvedBankGroup = tx.bankGroup || (bankObj ? inferBankGroup(bankObj) : '');
                      const resolvedBankName = bankObj
                        ? getAccountDisplayName(bankObj, isAr)
                        : (isAr
                            ? tx.bankAccountNameAr || tx.bankAccountNameEn
                            : tx.bankAccountNameEn || tx.bankAccountNameAr) || tx.bankAccountId;
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-mono font-extrabold text-slate-900">
                            {tx.chequeSerial || tx.refNumber || '—'}
                            <div className="text-[10px] text-slate-400 font-normal">{tx.id}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <BankGroupAvatar bankGroup={resolvedBankGroup} size="xs" />
                              <span className="font-bold text-slate-700">{resolvedBankName}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-bold text-slate-800">
                            {tx.payeeDisplayName || tx.partnerName || '—'}
                            {tx.description && (
                              <div className="text-[10px] text-slate-400 font-normal truncate max-w-[220px]">
                                {tx.description}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700">
                            {tx.isUndated ? (
                              <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 text-[10px] font-bold">
                                {isAr ? 'بدون تاريخ (ضمان)' : 'Undated'}
                              </span>
                            ) : (
                              tx.chequeDueDate || tx.postingDate || '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-end font-mono font-black text-slate-900">
                            {Number(tx.credit || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${st.cls}`}>
                              {isAr ? st.ar : st.en}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {isPrinted ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                                <Printer className="h-3 w-3" />
                                {tx.printCount || 1}x
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 font-bold">
                                {isAr ? 'لم يطبع' : 'Pending'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-end">
                            <div className="inline-flex items-center justify-end gap-1">
                              <RowActionMenu
                                isAr={isAr}
                                items={[
                                  {
                                    key: 'print_cheque',
                                    label: isAr ? 'طباعة الشيك' : 'Print Cheque',
                                    icon: Printer,
                                    tone: 'primary',
                                    hidden: !canPrintCheque,
                                    onClick: () => openPrintStudioForCheque(tx),
                                  },
                                  {
                                    key: 'print_voucher',
                                    label: isAr ? 'طباعة سند سداد المورد' : 'Print Payment Voucher',
                                    icon: Printer,
                                    tone: 'info',
                                    hidden: !(tx.partnerType === 'supplier' || (Number(tx.credit) || 0) > 0),
                                    onClick: () => setPrintVoucherCheque(tx),
                                  },
                                  {
                                    key: 'upload_copy',
                                    label: uploadingChequeTxId === tx.id
                                      ? (isAr ? 'جاري الرفع...' : 'Uploading...')
                                      : (isAr ? 'رفع صورة / PDF الشيك' : 'Upload Cheque Copy'),
                                    icon: Upload,
                                    disabled: uploadingChequeTxId === tx.id,
                                    hidden: !canUploadChequeCopy,
                                    accept: 'image/*,application/pdf',
                                    onFileSelect: (f) => handleUploadSignedChequeCopy(tx, f),
                                  },
                                  {
                                    key: 'mobile_qr',
                                    label: isAr ? 'QR تصوير من الموبايل' : 'Mobile QR (Upload Photo)',
                                    icon: QrCode,
                                    tone: 'info',
                                    hidden: !canUploadChequeCopy,
                                    onClick: () => setQrModalChequeId(tx.id),
                                  },
                                  ...(() => {
                                    if (!Array.isArray(tx.attachments) || tx.attachments.length === 0) return [];
                                    const { standaloneMedia, printedReceipts } = partitionRecordAttachments(tx.attachments);
                                    const items = [];
                                    if (standaloneMedia.length > 0) {
                                      const copy =
                                        standaloneMedia.find((a) => a.kind === 'cheque_copy') ||
                                        standaloneMedia[0];
                                      items.push({
                                        key: 'view_attachments',
                                        label: isAr
                                          ? `معاينة المرفقات (${standaloneMedia.length})`
                                          : `View Attachments (${standaloneMedia.length})`,
                                        icon: Paperclip,
                                        tone: 'success',
                                        dividerBefore: true,
                                        onClick: () => {
                                          setPreviewRecordAttachments(tx.attachments);
                                          setPreviewAttachment(copy);
                                        },
                                      });
                                    }
                                    printedReceipts.forEach((prn) => {
                                      items.push({
                                        key: `receipt_v${prn.version}`,
                                        label: isAr
                                          ? `إيصال مطبوع v${prn.version}`
                                          : `Printed Receipt v${prn.version}`,
                                        icon: Printer,
                                        tone: 'purple',
                                        onClick: () => {
                                          setPreviewRecordAttachments(tx.attachments);
                                          setPreviewAttachment(prn);
                                        },
                                      });
                                    });
                                    return items;
                                  })(),
                                  {
                                    key: 'open_journal',
                                    label: isAr ? 'فتح في سجل الحركات' : 'Open in Journal',
                                    icon: ExternalLink,
                                    dividerBefore: true,
                                    onClick: () => onOpenTxInJournal(tx.id),
                                  },
                                ]}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: VISUAL CHEQUE BOOKS & SERIALS GRID */}
      {viewMode === 'books' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-emerald-500 inline-block" />
                {isAr ? 'التالي المتاح' : 'Next Available'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-slate-100 border border-slate-300 inline-block" />
                {isAr ? 'متاح' : 'Available'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-blue-100 border border-blue-300 inline-block" />
                {isAr ? 'صادر' : 'Issued'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-rose-100 border border-rose-300 inline-block" />
                {isAr ? 'ملغي / تالف' : 'Voided / Damaged'}
              </span>
            </div>

            {canEditBooks && (
              <button
                type="button"
                onClick={onOpenConfigChequeBooks}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{isAr ? 'إدارة نطاقات الدفاتر في الإعدادات' : 'Manage Books in Config'}</span>
              </button>
            )}
          </div>

          {booksWithGrids.length === 0 ? (
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد دفاتر شيكات مسجلة بعد.' : 'No cheque books configured yet.'}
              subtitle={isAr ? 'أضف نطاقات دفاتر الشيكات من إعدادات البنوك.' : 'Add ranges in Bank Configuration.'}
            />
          ) : (
            booksWithGrids.map(({ book, acc, grid }) => (
              <div key={book.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <BankGroupAvatar bankGroup={book.bankGroup || (acc ? inferBankGroup(acc) : '')} size="sm" />
                    <div>
                      <div className="text-sm font-black text-slate-900">
                        {acc ? getAccountDisplayName(acc, isAr) : book.accountLabel || book.accountId}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {isAr ? 'نطاق المسلسل:' : 'Range:'} {book.fromSerial} — {book.toSerial}
                        {book.notes ? ` • ${book.notes}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-mono">
                      {isAr ? 'التالي:' : 'Next:'} {grid.nextAvailableSerial || '—'}
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono">
                      {grid.availableCount} {isAr ? 'متاح' : 'avail'}
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 font-mono">
                      {grid.issuedCount} {isAr ? 'صادر' : 'issued'}
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-rose-50 text-rose-700 font-mono">
                      {grid.voidedCount} {isAr ? 'تالف' : 'void'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12 gap-1.5">
                  {grid.leaves.map((leaf) => {
                    if (leaf.status === 'issued') {
                      return (
                        <button
                          key={leaf.serial}
                          type="button"
                          onClick={() => canPrintCheque && openPrintStudioForCheque(leaf.tx)}
                          title={`${leaf.tx.payeeDisplayName || leaf.tx.partnerName || ''} — ${Number(leaf.tx.credit || 0).toLocaleString('en-US')}`}
                          className={`p-1.5 rounded-lg border border-blue-200 bg-blue-50 text-center transition ${
                            canPrintCheque ? 'hover:bg-blue-100 cursor-pointer' : 'cursor-default'
                          }`}
                        >
                          <div className="text-[11px] font-mono font-black text-blue-900">{leaf.serial}</div>
                          <div className="text-[10px] font-bold text-blue-700 truncate">
                            {Number(leaf.tx.credit || 0).toLocaleString('en-US')}
                          </div>
                        </button>
                      );
                    }
                    if (leaf.status === 'voided') {
                      return (
                        <button
                          key={leaf.serial}
                          type="button"
                          onClick={() => canEditBooks && handleRestoreVoidLeaf(book, leaf.serial)}
                          title={leaf.voidInfo?.reason || (isAr ? 'ملغي / تالف' : 'Voided')}
                          className={`p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-center transition opacity-80 ${
                            canEditBooks ? 'hover:opacity-100 cursor-pointer' : 'cursor-default'
                          }`}
                        >
                          <div className="text-[11px] font-mono font-bold text-rose-700 line-through">
                            {leaf.serial}
                          </div>
                          <div className="text-[10px] font-bold text-rose-600">{isAr ? 'تالف' : 'VOID'}</div>
                        </button>
                      );
                    }
                    const isNext = leaf.status === 'next';
                    return (
                      <div
                        key={leaf.serial}
                        className={`p-1.5 rounded-lg border text-center transition flex flex-col items-center justify-between ${
                          isNext
                            ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-200'
                            : 'border-slate-200 bg-slate-50 hover:bg-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            canCreateBankTx &&
                            openIssueModal({
                              presetAccountId: book.accountId,
                              presetBookId: book.id,
                              presetSerial: leaf.serial,
                            })
                          }
                          className={`w-full ${canCreateBankTx ? 'cursor-pointer' : 'cursor-default'}`}
                          title={isAr ? 'إصدار وطباعة هذا الشيك' : 'Issue & Print this serial'}
                        >
                          <div
                            className={`text-[11px] font-mono font-black ${
                              isNext ? 'text-emerald-800' : 'text-slate-700'
                            }`}
                          >
                            {leaf.serial}
                          </div>
                        </button>
                        {canEditBooks && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget({ book, serial: leaf.serial });
                              setVoidReason('');
                            }}
                            className="text-[10px] text-slate-400 hover:text-rose-600 cursor-pointer mt-0.5"
                            title={isAr ? 'تسجيل الورقة كتالفة' : 'Mark leaf damaged/void'}
                          >
                            <Ban className="h-2.5 w-2.5 inline" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* VIEW 3: 1:1 PRINT & MOUSE-INTERACTIVE CALIBRATION STUDIO */}
      {viewMode === 'studio' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Controls & Calibration Panel */}
          <div className="no-print xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Printer className="h-4 w-4 text-indigo-600" />
                <span>{isAr ? 'إعدادات الطباعة (6.435" × 3.12")' : 'Print Studio (6.435" × 3.12")'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowGuides((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
              >
                {showGuides ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>{isAr ? 'شبكة المحاذاة' : 'Grid'}</span>
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الشيك المستهدف' : 'Target Cheque'}
                </label>
                <AdaptiveSelect
                  options={studioChequeOptions}
                  value={selectedChequeId}
                  onChange={(val) => {
                    const id = val || '__DUMMY__';
                    if (id === '__DUMMY__') {
                      setSelectedChequeId('__DUMMY__');
                      setStudioOverrides({
                        isCrossed: true,
                        firstBeneficiaryOnly: true,
                        isUndated: false,
                        payeeDisplayName: DUMMY_CHEQUE.payeeDisplayName,
                        tafqeetOverride: '',
                      });
                    } else {
                      const found = outgoingCheques.find((c) => c.id === id);
                      if (found) openPrintStudioForCheque(found);
                    }
                  }}
                  isAr={isAr}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'قالب البنك' : 'Bank Template'}
                </label>
                <AdaptiveSelect
                  options={templateOptions}
                  value={studioBankGroup}
                  onChange={(val) => setStudioBankGroup(val || 'QNB')}
                  isAr={isAr}
                />
              </div>
            </div>

            {/* Print Options */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={studioOverrides.isCrossed}
                  onChange={(e) => setStudioOverrides((p) => ({ ...p, isCrossed: e.target.checked }))}
                />
                <span>{isAr ? 'تسطير (//)' : 'Crossed (//)'}</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={studioOverrides.firstBeneficiaryOnly}
                  onChange={(e) =>
                    setStudioOverrides((p) => ({ ...p, firstBeneficiaryOnly: e.target.checked }))
                  }
                />
                <span>{isAr ? 'يصرف للمستفيد الأول' : 'First Beneficiary Only'}</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={studioOverrides.isUndated}
                  onChange={(e) => setStudioOverrides((p) => ({ ...p, isUndated: e.target.checked }))}
                />
                <span>{isAr ? 'بدون تاريخ (ضمان)' : 'Undated'}</span>
              </label>
            </div>

            <div className="space-y-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'اسم المستفيد المطبوع' : 'Printed Payee Name'}
                </label>
                <input
                  type="text"
                  value={studioOverrides.payeeDisplayName}
                  onChange={(e) =>
                    setStudioOverrides((p) => ({ ...p, payeeDisplayName: e.target.value }))
                  }
                  placeholder={activeStudioCheque.partnerName || ''}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تعديل التفقيط (اختياري — التلقائي مفعّل)' : 'Arabic Tafqeet Override (Optional)'}
                </label>
                <input
                  type="text"
                  value={studioOverrides.tafqeetOverride}
                  onChange={(e) =>
                    setStudioOverrides((p) => ({ ...p, tafqeetOverride: e.target.value }))
                  }
                  placeholder={formatChequeArabicWords(
                    activeStudioCheque.credit,
                    activeStudioCheque.currency || 'EGP'
                  )}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 font-bold"
                />
              </div>
            </div>

            {/* Printer & Window Setup Notes (persisted per bank in system_config/bank_configuration) */}
            {(canCalibrate || String(templateDraft.setupNotes || '').trim()) && (
              <div className="space-y-1">
                <label className="flex items-center justify-between text-[10px] font-bold text-slate-500">
                  <span>
                    {isAr
                      ? `ملاحظات إعداد نافذة الطباعة (${templateDraft.bankGroup})`
                      : `Print Window Setup Notes (${templateDraft.bankGroup})`}
                  </span>
                  {canCalibrate && (
                    <span className="text-[10px] font-normal text-slate-400">
                      {isAr ? 'تُحفظ مع زر «حفظ»' : 'Saved with “Save”'}
                    </span>
                  )}
                </label>
                {canCalibrate ? (
                  <textarea
                    rows={2}
                    value={templateDraft.setupNotes || ''}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({ ...p, setupNotes: e.target.value }))
                    }
                    placeholder={
                      isAr
                        ? 'مثال: الطابعة • الدرج • اتجاه الورقة (Landscape) • الهوامش (None) • المقياس (100%)'
                        : 'e.g. Printer name • Tray • Orientation (Landscape) • Margins (None) • Scale (100%)'
                    }
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white focus:border-indigo-400 focus:outline-none resize-y text-slate-700"
                  />
                ) : (
                  <div className="w-full text-xs border border-amber-200 bg-amber-50/70 rounded-xl px-3 py-2 text-amber-900 whitespace-pre-wrap leading-relaxed">
                    {templateDraft.setupNotes}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {canPrintCheque && (
                <button
                  type="button"
                  onClick={handlePrintChequeLeaf}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer shadow-xs"
                >
                  <Printer className="h-4 w-4" />
                  <span>{isAr ? 'طباعة ورقة الشيك الآن' : 'Print Cheque Leaf'}</span>
                </button>
              )}

              {canUploadChequeCopy && !activeStudioCheque.isDummy && activeStudioCheque.id && (
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer ${
                    uploadingChequeTxId === activeStudioCheque.id ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{isAr ? 'رفع نسخة موقعة' : 'Upload Copy'}</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadSignedChequeCopy(activeStudioCheque, f);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}

              {canCalibrate && (
                <>
                  <button
                    type="button"
                    disabled={isSavingTemplate}
                    onClick={handleSaveTemplateCalibration}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    title={isAr ? 'حفظ تعديلات الماوس والقالب للبنك' : 'Save template & mouse layout'}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{isAr ? 'حفظ' : 'Save'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCalibration((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                      showCalibration
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    <span>{isAr ? 'دقيق' : 'Fine'}</span>
                  </button>
                </>
              )}
            </div>

            {/* Calibration Drawer */}
            {canCalibrate && showCalibration && (
              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Offset X (mm)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={templateDraft.offsetXMm ? templateDraft.offsetXMm : ''}
                      placeholder="0"
                      onChange={(e) =>
                        setTemplateDraft((p) => ({ ...p, offsetXMm: e.target.value === '' ? 0 : Number(e.target.value) }))
                      }
                      className="w-full text-xs font-mono border border-slate-200 rounded-lg px-2 py-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Offset Y (mm)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={templateDraft.offsetYMm ? templateDraft.offsetYMm : ''}
                      placeholder="0"
                      onChange={(e) =>
                        setTemplateDraft((p) => ({ ...p, offsetYMm: e.target.value === '' ? 0 : Number(e.target.value) }))
                      }
                      className="w-full text-xs font-mono border border-slate-200 rounded-lg px-2 py-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Scale (%)</label>
                    <input
                      type="number"
                      placeholder="0"
                      step="1"
                      value={templateDraft.scalePercent ?? 100}
                      onChange={(e) =>
                        setTemplateDraft((p) => ({ ...p, scalePercent: Number(e.target.value) || 100 }))
                      }
                      className="w-full text-xs font-mono border border-slate-200 rounded-lg px-2 py-1"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {isAr ? 'تنسيق التاريخ' : 'Date Format'}
                  </label>
                  <AdaptiveSelect
                    options={dateFormatOptions}
                    value={templateDraft.dateFormat}
                    onChange={(val) => setTemplateDraft((p) => ({ ...p, dateFormat: val || 'iso_slash' }))}
                    isAr={isAr}
                  />
                </div>

                <div className="space-y-1.5 max-h-56 overflow-y-auto pe-1">
                  {Object.entries(FIELD_META).map(([fKey, meta]) => {
                    const f = templateDraft.fields?.[fKey] || {};
                    return (
                      <div
                        key={fKey}
                        onClick={() => setSelectedFieldKey(fKey)}
                        className={`grid grid-cols-12 gap-1 items-center text-[10px] p-1 rounded-lg cursor-pointer ${
                          selectedFieldKey === fKey ? 'bg-indigo-50 ring-1 ring-indigo-300' : ''
                        }`}
                      >
                        <span className="col-span-3 font-bold text-slate-700 truncate">
                          {isAr ? meta.ar : meta.en}
                        </span>
                        <input
                          type="number"
                          step="0.02"
                          value={f.xIn ? f.xIn : ''}
                          placeholder="0"
                          onChange={(e) => updateTemplateField(fKey, 'xIn', e.target.value)}
                          title="X (in)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1 py-1 bg-white"
                        />
                        <input
                          type="number"
                          placeholder="0"
                          step="0.02"
                          value={f.yIn ?? 0}
                          onChange={(e) => updateTemplateField(fKey, 'yIn', e.target.value)}
                          title="Y (in)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1 py-1 bg-white"
                        />
                        <input
                          type="number"
                          placeholder="0"
                          step="0.05"
                          value={f.widthIn ?? meta.defaultW}
                          onChange={(e) => updateTemplateField(fKey, 'widthIn', e.target.value)}
                          title="Width (in)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1 py-1 bg-white"
                        />
                        <input
                          type="number"
                          placeholder="0"
                          step="0.5"
                          value={f.fontSizePt ?? 12}
                          onChange={(e) => updateTemplateField(fKey, 'fontSizePt', e.target.value)}
                          title="Font (pt)"
                          className="col-span-3 font-mono border border-slate-200 rounded px-1 py-1 bg-white"
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleResetTemplate}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isAr ? 'استعادة الافتراضي (RTL)' : 'Reset to RTL Default'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 1:1 Interactive Cheque Canvas Column */}
          <div className="xl:col-span-8 bg-slate-100 border border-slate-200 rounded-2xl p-4 space-y-3 overflow-x-auto">
            {/* Selected Field Floating Toolbar */}
            {canCalibrate && (
              <div className="no-print bg-white border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-black text-indigo-700">
                  <Move className="h-3.5 w-3.5" />
                  <span>
                    {isAr
                      ? FIELD_META[selectedFieldKey]?.ar
                      : FIELD_META[selectedFieldKey]?.en}
                  </span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  X:{selectedField.xIn}" Y:{selectedField.yIn}" W:{selectedField.widthIn || '—'}" {selectedField.fontSizePt}pt
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Align controls */}
                <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
                  {[
                    ['right', AlignRight],
                    ['center', AlignCenter],
                    ['left', AlignLeft],
                  ].map(([al, IconComp]) => (
                    <button
                      key={al}
                      type="button"
                      onClick={() => updateTemplateField(selectedFieldKey, 'align', al)}
                      className={`p-1.5 cursor-pointer ${
                        (selectedField.align || 'right') === al
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                      title={`Align ${al}`}
                    >
                      <IconComp className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>

                {/* RTL/LTR dir toggle */}
                <button
                  type="button"
                  onClick={() =>
                    updateTemplateField(
                      selectedFieldKey,
                      'dir',
                      (selectedField.dir || 'rtl') === 'rtl' ? 'ltr' : 'rtl'
                    )
                  }
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-[11px] font-bold cursor-pointer"
                >
                  {(selectedField.dir || 'rtl').toUpperCase()}
                </button>

                {/* Font size -/+ */}
                <div className="inline-flex items-center gap-1 border border-slate-200 rounded-lg px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateTemplateField(
                        selectedFieldKey,
                        'fontSizePt',
                        Math.max(7, (Number(selectedField.fontSizePt) || 12) - 1)
                      )
                    }
                    className="px-1.5 font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="font-mono text-[11px] font-bold">{selectedField.fontSizePt}pt</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateTemplateField(
                        selectedFieldKey,
                        'fontSizePt',
                        Math.min(120, (Number(selectedField.fontSizePt) || 12) + 1)
                      )
                    }
                    className="px-1.5 font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                {/* Zoom preview toggle (screen only) */}
                <div className="inline-flex items-center gap-1 border border-slate-200 rounded-lg px-2 py-1 bg-slate-50 text-[11px] font-bold">
                  <ZoomIn className="h-3 w-3 text-slate-500" />
                  {[1, 1.2, 1.4].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setPreviewZoom(z)}
                      className={`px-1 rounded cursor-pointer ${
                        previewZoom === z ? 'bg-indigo-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      {Math.round(z * 100)}%
                    </button>
                  ))}
                </div>
              </div>
              </div>
            )}

            <div className="no-print text-[11px] font-bold text-slate-500 flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                {canCalibrate
                  ? (isAr
                    ? 'اسحب أي عنصر بالماوس لتحريكه • اسحب الحواف الجانبية لتغيير العرض • اسحب الدائرة البرتقالية لتكبير/تصغير الخط'
                    : 'Drag any element to reposition • Drag side handles for width • Drag amber corner handle to resize font')
                  : (isAr
                    ? 'وضع المعاينة والطباعة الفورية (1:1) — القالب محمي من التعديل حسب الصلاحيات'
                    : '1:1 Print Preview Mode — Template positions locked by RBAC')}
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                {templateDraft.pageWidthIn}" × {templateDraft.pageHeightIn}"
              </span>
            </div>

            {/* Interactive Print Canvas (dir="ltr" coordinates, RTL/LTR inside fields) */}
            <div className="flex justify-center py-2">
              <div
                ref={sheetRef}
                dir="ltr"
                className="cheque-print-sheet relative bg-white border-2 border-dashed border-slate-300 shadow-sm overflow-hidden select-none"
                style={{
                  width: `${templateDraft.pageWidthIn}in`,
                  height: `${templateDraft.pageHeightIn}in`,
                  zoom: previewZoom,
                  fontFamily: "'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif",
                }}
              >
                {/* Alignment Grid (hidden on print) */}
                {showGuides && (
                  <div
                    className="no-print-guide absolute inset-0 pointer-events-none"
                    style={{
                      backgroundImage:
                        'linear-gradient(to right, rgba(1,78,168,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(1,78,168,0.08) 1px, transparent 1px)',
                      backgroundSize: '0.4in 0.312in',
                    }}
                  />
                )}

                {renderInteractiveField(
                  'crossing',
                  studioOverrides.isCrossed,
                  <span>{templateDraft.crossingText || '//'}</span>
                )}

                {renderInteractiveField(
                  'date',
                  !studioOverrides.isUndated,
                  templateDraft.dateFormat === 'cib_digit_boxes' &&
                    effectiveDateObj.digits.length === 8 ? (
                    <div className="inline-flex items-center" dir="ltr">
                      {effectiveDateObj.digits.map((dg, idx) => (
                        <span
                          key={idx}
                          style={{
                            display: 'inline-block',
                            marginRight:
                              idx === 1 || idx === 3
                                ? `${templateDraft.fields?.date?.groupGapPx ?? 9}px`
                                : `${templateDraft.fields?.date?.boxGapPx ?? 5}px`,
                          }}
                        >
                          {dg}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span>{effectiveDateObj.text}</span>
                  )
                )}

                {renderInteractiveField(
                  'firstBeneficiary',
                  studioOverrides.firstBeneficiaryOnly,
                  <span>{templateDraft.firstBeneficiaryText || 'يصرف للمستفيد الأول'}</span>
                )}

                {renderInteractiveField('payee', true, <span>{effectivePayee}</span>)}

                {renderInteractiveField(
                  'amountNum',
                  true,
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{effectiveNumericAmt}</span>
                )}

                {renderInteractiveField('amountWords', true, <span>{effectiveWordsAmt}</span>)}
              </div>
            </div>
          </div>
        </div>
      )}
        </div>
      </div>

      {/* ISSUE & PRINT CHEQUE MODAL */}
      {issueModalOpen && (
        <div role="dialog" aria-modal="true" className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? 'إصدار وطباعة شيك صادر جديد' : 'Issue & Print New Outgoing Cheque'}
              </h3>
              <button
                type="button"
                onClick={() => setIssueModalOpen(false)}
                className="cursor-pointer text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleIssueSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'الحساب البنكي *' : 'Bank Account *'}
                  </label>
                  <AdaptiveSelect
                    options={issueAccountOptions}
                    value={issueForm.bankAccountId}
                    onChange={(val) => handleIssueAccountChange(val || '')}
                    isAr={isAr}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'رقم الشيك (تلقائي من الدفتر)' : 'Cheque Serial #'}
                  </label>
                  <input
                    type="text"
                    value={issueForm.chequeSerial}
                    onChange={(e) => setIssueForm((p) => ({ ...p, chequeSerial: e.target.value }))}
                    placeholder="000101"
                    className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'ربط بمورد (اختياري)' : 'Supplier (Optional)'}
                  </label>
                  <AdaptiveSelect
                    options={supplierOptions}
                    value={issueForm.partnerId}
                    onChange={(supId) => {
                      const sup = suppliersList.find((s) => s.id === supId);
                      setIssueForm((p) => ({
                        ...p,
                        partnerId: supId || '',
                        partnerName: sup ? sup.nameAr || sup.name || '' : p.partnerName,
                        payeeDisplayName: sup
                          ? resolveSupplierOfficialName(supId, sup.nameAr || sup.name || '')
                          : p.payeeDisplayName,
                      }));
                    }}
                    isAr={isAr}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'اسم المستفيد على الشيك *' : 'Payee Name on Cheque *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={issueForm.payeeDisplayName}
                    onChange={(e) =>
                      setIssueForm((p) => ({ ...p, payeeDisplayName: e.target.value }))
                    }
                    className="w-full text-xs font-bold border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'المبلغ *' : 'Amount *'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    step="0.01"
                    min="0.01"
                    required
                    value={issueForm.credit}
                    onChange={(e) => setIssueForm((p) => ({ ...p, credit: e.target.value }))}
                    className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'تاريخ الإصدار' : 'Issue Date'}
                  </label>
                  <input
                    type="date"
                    value={issueForm.postingDate}
                    onChange={(e) => setIssueForm((p) => ({ ...p, postingDate: e.target.value }))}
                    className="w-full text-xs font-mono border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'تاريخ الاستحقاق' : 'Due Date'}
                  </label>
                  <input
                    type="date"
                    disabled={issueForm.isUndated}
                    value={issueForm.chequeDueDate}
                    onChange={(e) =>
                      setIssueForm((p) => ({ ...p, chequeDueDate: e.target.value }))
                    }
                    className="w-full text-xs font-mono border border-slate-200 rounded-xl px-3 py-2 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-slate-700 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={issueForm.isCrossed}
                    onChange={(e) => setIssueForm((p) => ({ ...p, isCrossed: e.target.checked }))}
                  />
                  <span>{isAr ? 'شيك مسطر (//)' : 'Crossed (//)'}</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={issueForm.firstBeneficiaryOnly}
                    onChange={(e) =>
                      setIssueForm((p) => ({ ...p, firstBeneficiaryOnly: e.target.checked }))
                    }
                  />
                  <span>{isAr ? 'يصرف للمستفيد الأول' : 'First Beneficiary'}</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={issueForm.isUndated}
                    onChange={(e) => setIssueForm((p) => ({ ...p, isUndated: e.target.checked }))}
                  />
                  <span>{isAr ? 'بدون تاريخ (ضمان)' : 'Undated Guarantee'}</span>
                </label>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'البيان / ملاحظات' : 'Description / Notes'}
                </label>
                <input
                  type="text"
                  value={issueForm.description}
                  onChange={(e) => setIssueForm((p) => ({ ...p, description: e.target.value }))}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIssueModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingIssue}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{isAr ? 'حفظ وفتح للطباعة' : 'Save & Open Print Studio'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VOID DAMAGED LEAF MODAL */}
      {voidTarget && (
        <div role="dialog" aria-modal="true" className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              {isAr
                ? `تسجيل الورقة #${voidTarget.serial} كتالفة / ملغاة`
                : `Mark Leaf #${voidTarget.serial} Void / Damaged`}
            </h3>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder={
                isAr ? 'السبب (مثال: حشر الطابعة / خطأ كتابة)...' : 'Reason (e.g. Printer jam / Spoiled)...'
              }
              className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isSavingVoid}
                onClick={handleMarkVoidLeaf}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {isAr ? 'تأكيد الإلغاء' : 'Confirm Void'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Attachment Viewer for Signed Cheque Copy & Archived Printouts */}
      <AttachmentViewerModal
        attachment={previewAttachment}
        recordAttachments={previewRecordAttachments}
        isOpen={Boolean(previewAttachment)}
        onClose={() => {
          setPreviewAttachment(null);
          setPreviewRecordAttachments([]);
        }}
      />

      {/* Supplier Cheque Receipt & Acknowledgment Voucher Printout */}
      {printVoucherCheque && (() => {
        const bObj = banksList.find((b) => b.id === printVoucherCheque.bankAccountId) || {};
        const supObj = suppliersList.find((s) => s.id === printVoucherCheque.partnerId) || null;
        return (
          <SupplierPaymentPrintSlip
            isOpen={Boolean(printVoucherCheque)}
            onClose={() => setPrintVoucherCheque(null)}
            originTab="banks"
            voucherTarget={{
              sourceType: 'bank_tx',
              sourceId: printVoucherCheque.id,
              bankTxId: printVoucherCheque.id,
              duesBatchId: printVoucherCheque.duesBatchId || '',
              channel: 'bank_cheque',
              tranxType: printVoucherCheque.tranxType || 'cheque_out',
              amount: Number(printVoucherCheque.credit) || 0,
              currency: printVoucherCheque.currency || 'EGP',
              paymentDate: printVoucherCheque.postingDate || '',
              dueDate: printVoucherCheque.chequeDueDate || printVoucherCheque.expectedValueDate || '',
              refNumber: printVoucherCheque.chequeSerial || printVoucherCheque.refNumber || '',
              accountLabel: bObj.id ? getAccountDisplayName(bObj, isAr) : (printVoucherCheque.bankAccountNameAr || printVoucherCheque.bankAccountId),
              supplierId: printVoucherCheque.partnerId || '',
              supplierName: printVoucherCheque.partnerName || printVoucherCheque.payeeDisplayName || '',
              notes: printVoucherCheque.description || '',
              attachments: printVoucherCheque.attachments || [],
              allocatedItems: printVoucherCheque.duesItems || [],
            }}
            supplier={supObj}
            currentUser={currentUser}
            isAr={isAr}
          />
        );
      })()}

      {/* DESKTOP QR DEEP-LINK MODAL (Syncs live from mobile uploads via onSnapshot) */}
      {qrModalChequeId && typeof document !== 'undefined' && (() => {
        const qrTx = outgoingCheques.find((c) => c.id === qrModalChequeId);
        const targetUrl = buildChequeMobileUploadUrl(qrModalChequeId);
        const { standaloneMedia } = partitionRecordAttachments(qrTx?.attachments || []);
        return createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setQrModalChequeId('')}
            className="no-print fixed inset-0 z-[95] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
                    <QrCode className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">
                      {isAr ? 'رفع صورة الشيك من الموبايل' : 'Upload Cheque Photo from Mobile'}
                    </h3>
                    <p className="text-[11px] font-mono text-slate-500">
                      {qrTx?.chequeSerial ? `#${qrTx.chequeSerial}` : qrModalChequeId}
                      {qrTx?.partnerName || qrTx?.payeeDisplayName ? ` • ${resolveSupplierOfficialName(qrTx.partnerId, qrTx.payeeDisplayName || qrTx.partnerName)}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQrModalChequeId('')}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col items-center gap-3 py-2">
                {qrModalDataUrl ? (
                  <img
                    src={qrModalDataUrl}
                    alt="Cheque Upload QR"
                    className="w-52 h-52 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs"
                  />
                ) : (
                  <div className="w-52 h-52 bg-slate-50 rounded-2xl border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400">
                    {isAr ? 'جاري التوليد...' : 'Generating...'}
                  </div>
                )}

                <p className="text-xs text-center text-slate-600 leading-relaxed max-w-xs">
                  {isAr
                    ? 'امسح الكود بكاميرا هاتفك لفتح هذا الشيك مباشرة والتقاط صورته. تظهر الصورة هنا تلقائياً فوراً.'
                    : 'Scan with your phone camera to open this exact cheque and capture its photo. Uploaded photos sync live here automatically.'}
                </p>

                <div className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                  <span>
                    {isAr
                      ? `الصور / المرفقات الحالية: ${standaloneMedia.length}`
                      : `Attached photos / files: ${standaloneMedia.length}`}
                  </span>
                  {standaloneMedia.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewRecordAttachments(qrTx.attachments);
                        setPreviewAttachment(standaloneMedia[standaloneMedia.length - 1]);
                      }}
                      className="text-emerald-700 underline cursor-pointer"
                    >
                      {isAr ? 'معاينة' : 'Preview'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                <span className="font-mono text-[10px] text-slate-400 truncate flex-1" dir="ltr">
                  {targetUrl}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(targetUrl);
                    setQrLinkCopied(true);
                    setTimeout(() => setQrLinkCopied(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{qrLinkCopied ? (isAr ? 'تم النسخ ✓' : 'Copied ✓') : (isAr ? 'نسخ الرابط' : 'Copy Link')}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* MOBILE DEEP-LINK CAPTURE & UPLOAD MODAL */}
      {mobileUploadTxId && typeof document !== 'undefined' && (() => {
        const mobTx =
          (directMobileTx && directMobileTx.id === mobileUploadTxId ? directMobileTx : null) ||
          bankTransactions.find((c) => c.id === mobileUploadTxId) ||
          outgoingCheques.find((c) => c.id === mobileUploadTxId) ||
          null;
        const { standaloneMedia } = partitionRecordAttachments(mobTx?.attachments || []);
        const isUploadingThis = uploadingChequeTxId === mobileUploadTxId;
        return createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="no-print fixed inset-0 z-[96] bg-slate-900/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4 max-h-[92vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">
                      {isAr ? 'تصوير ورفع نسخة الشيك' : 'Capture & Upload Cheque Photo'}
                    </h3>
                    <p className="text-[11px] font-mono text-slate-500">
                      {mobTx?.chequeSerial ? `#${mobTx.chequeSerial}` : mobileUploadTxId}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeMobileUploadModal}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!mobTx ? (
                <div className="py-8 text-center text-xs font-bold text-slate-500">
                  {directMobileTxState === 'not_found'
                    ? (isAr ? 'لم يتم العثور على هذا الشيك في قاعدة البيانات.' : 'Cheque record was not found.')
                    : directMobileTxState === 'error'
                      ? (isAr ? 'تعذر تحميل بيانات الشيك. تأكد من الاتصال والصلاحيات.' : 'Failed to load cheque record. Check connection/permissions.')
                      : (isAr ? 'جاري تحميل بيانات الشيك...' : 'Loading cheque record...')}
                </div>
              ) : (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">{isAr ? 'المستفيد:' : 'Payee:'}</span>
                      <span className="font-bold text-slate-900 truncate">
                        {resolveSupplierOfficialName(mobTx.partnerId, mobTx.payeeDisplayName || mobTx.partnerName) || '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">{isAr ? 'المبلغ:' : 'Amount:'}</span>
                      <span className="font-mono font-black text-indigo-700">
                        {Number(mobTx.credit || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} {mobTx.currency || 'EGP'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">{isAr ? 'الاستحقاق:' : 'Due Date:'}</span>
                      <span className="font-mono font-bold text-slate-700">
                        {mobTx.chequeDueDate || mobTx.postingDate || '—'}
                      </span>
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                      {errorMsg}
                    </div>
                  )}

                  {canUploadChequeCopy ? (
                    <div className="space-y-2.5">
                      <label
                        className={`w-full flex items-center justify-center gap-2 py-3.5 px-4 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-black shadow-sm cursor-pointer transition ${
                          isUploadingThis ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        <Camera className="w-5 h-5" />
                        <span>
                          {isUploadingThis
                            ? (isAr ? 'جاري رفع الصورة...' : 'Uploading photo...')
                            : (isAr ? 'التقاط صورة بالكاميرا' : 'Take Photo with Camera')}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) handleUploadSignedChequeCopy(mobTx, f);
                          }}
                        />
                      </label>

                      <label
                        className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold cursor-pointer transition ${
                          isUploadingThis ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        <Upload className="w-4 h-4" />
                        <span>{isAr ? 'اختيار صورة أو PDF من الهاتف' : 'Choose Photo or PDF'}</span>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) handleUploadSignedChequeCopy(mobTx, f);
                          }}
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold text-center">
                      {isAr ? 'ليس لديك صلاحية رفع صور الشيكات.' : 'You do not have permission to upload cheque copies.'}
                    </div>
                  )}

                  {standaloneMedia.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <p className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {isAr
                            ? `تم رفع ${standaloneMedia.length} مرفق — متاح الآن على الكمبيوتر`
                            : `${standaloneMedia.length} attachment(s) uploaded — synced live`}
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {standaloneMedia.map((att, idx) => (
                          <button
                            key={att.id || idx}
                            type="button"
                            onClick={() => {
                              setPreviewRecordAttachments(mobTx.attachments);
                              setPreviewAttachment(att);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span className="max-w-[160px] truncate">{att.name || (isAr ? `صورة ${idx + 1}` : `Photo ${idx + 1}`)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body
        );
      })()}
    </div>
  );
}
