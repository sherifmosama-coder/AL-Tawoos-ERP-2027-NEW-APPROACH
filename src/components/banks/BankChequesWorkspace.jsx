import React, { useEffect, useMemo, useState } from 'react';
import {
  Printer,
  Plus,
  BookOpen,
  Sliders,
  CheckCircle2,
  Clock,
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
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import { inferBankGroup, getAccountDisplayName } from '../../utils/bankEngine';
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

const DUMMY_CHEQUE = {
  id: '__DUMMY__',
  isDummy: true,
  bankGroup: 'QNB',
  currency: 'EGP',
  chequeSerial: '000000',
  chequeDueDate: '2027-02-02',
  postingDate: '2026-12-12',
  credit: 223472.37,
  partnerName: 'شركة الطاووس للتجارة والتوريدات',
  payeeDisplayName: 'شركة الطاووس للتجارة والتوريدات',
  isCrossed: true,
  firstBeneficiaryOnly: true,
  isUndated: false,
  tafqeetOverride: '',
};

export default function BankChequesWorkspace({
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  suppliersList = [],
  currentUser = {},
  canCreateBankTx = true,
  canEditBankTx = true,
  canConfigureBanks = false,
  onOpenConfigChequeBooks = () => {},
  isAr = true,
}) {
  const [viewMode, setViewMode] = useState('register'); // 'register' | 'books' | 'studio'
  const [accountFilter, setAccountFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [printFilter, setPrintFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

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
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [studioOverrides, setStudioOverrides] = useState({
    isCrossed: true,
    firstBeneficiaryOnly: true,
    isUndated: false,
    payeeDisplayName: '',
    tafqeetOverride: '',
  });

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3200);
  };

  const chequeBookRanges = useMemo(
    () => (Array.isArray(bankConfig.chequeBookRanges) ? bankConfig.chequeBookRanges : []),
    [bankConfig.chequeBookRanges]
  );

  const savedTemplates = useMemo(
    () => (bankConfig.chequePrintTemplates && typeof bankConfig.chequePrintTemplates === 'object'
      ? bankConfig.chequePrintTemplates
      : {}),
    [bankConfig.chequePrintTemplates]
  );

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
      clearedCount,
      printedCount,
      unprintedCount,
    };
  }, [outgoingCheques]);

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

  const activeStudioCheque = useMemo(() => {
    if (selectedChequeId === '__DUMMY__') {
      return { ...DUMMY_CHEQUE, bankGroup: studioBankGroup };
    }
    return outgoingCheques.find((c) => c.id === selectedChequeId) || {
      ...DUMMY_CHEQUE,
      bankGroup: studioBankGroup,
    };
  }, [selectedChequeId, outgoingCheques, studioBankGroup]);

  const openPrintStudioForCheque = (tx) => {
    const acc = banksList.find((b) => b.id === tx.bankAccountId);
    const grp = String(tx.bankGroup || (acc ? inferBankGroup(acc) : 'QNB')).toUpperCase();
    setSelectedChequeId(tx.id);
    setStudioBankGroup(DEFAULT_CHEQUE_PRINT_TEMPLATES[grp] ? grp : 'QNB');
    setStudioOverrides({
      isCrossed: tx.isCrossed !== false,
      firstBeneficiaryOnly: tx.firstBeneficiaryOnly !== false,
      isUndated: Boolean(tx.isUndated),
      payeeDisplayName: tx.payeeDisplayName || tx.partnerName || '',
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
      setErrorMsg(isAr ? 'يرجى اختيار الحساب البنكي وإدخال مبلغ صحيح أكبر من صفر' : 'Select bank account and enter amount > 0');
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
          partnerName: issueForm.partnerName.trim() || payee,
          payeeDisplayName: payee,
          isCrossed: issueForm.isCrossed,
          firstBeneficiaryOnly: issueForm.firstBeneficiaryOnly,
          isUndated: issueForm.isUndated,
          description: issueForm.description.trim() || `شيك صادر رقم ${issueForm.chequeSerial || '—'} لصالح ${payee}`,
        },
      });
      const createdTx = res?.data?.transaction;
      setIssueModalOpen(false);
      showToast(isAr ? 'تم إصدار الشيك وحفظه في سجل الحركات البنكية ✓' : 'Cheque issued & synced to Bank Journal ✓');
      if (createdTx?.id) {
        openPrintStudioForCheque(createdTx);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to issue cheque');
    } finally {
      setIsSubmittingIssue(false);
    }
  };

  const handleUpdateChequeStatus = async (tx, nextStatus) => {
    if (!canEditBankTx) return;
    try {
      const updateFn = httpsCallable(functions, 'financeUpdateBankTransaction');
      const today = new Date().toISOString().slice(0, 10);
      await updateFn({
        currentUser,
        txId: tx.id,
        patch: {
          status: nextStatus,
          valueDate: nextStatus === 'done' ? (tx.valueDate || tx.chequeDueDate || today) : '',
        },
      });
      showToast(isAr ? 'تم تحديث حالة الشيك ✓' : 'Cheque status updated ✓');
    } catch (err) {
      setErrorMsg(err?.message || 'Failed updating cheque status');
    }
  };

  const handleMarkVoidLeaf = async () => {
    if (!voidTarget || !canConfigureBanks) return;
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
    if (!canConfigureBanks) return;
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
    if (!canConfigureBanks) return;
    setIsSavingTemplate(true);
    try {
      const nextTemplates = {
        ...savedTemplates,
        [templateDraft.bankGroup]: templateDraft,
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
    showToast(isAr ? 'تم استعادة إعدادات الشيت الافتراضية' : 'Reset to spreadsheet default');
  };

  const handlePrintChequeLeaf = async () => {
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
    const val = prop === 'fontWeight' ? rawVal : Number(rawVal);
    setTemplateDraft((prev) => ({
      ...prev,
      fields: {
        ...prev.fields,
        [fieldKey]: {
          ...prev.fields[fieldKey],
          [prop]: Number.isNaN(val) ? rawVal : val,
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
    activeStudioCheque.payeeDisplayName ||
    activeStudioCheque.partnerName ||
    '';
  const effectiveNumericAmt = formatChequeNumericAmount(
    activeStudioCheque.credit,
    templateDraft.frameChar ?? '#'
  );
  const effectiveWordsAmt = formatChequeArabicWords(
    activeStudioCheque.credit,
    activeStudioCheque.currency || 'EGP',
    studioOverrides.tafqeetOverride
  );

  return (
    <div className="space-y-4">
      {/* Print Isolation Stylesheet */}
      <style>{`
        @media print {
          @page {
            size: ${templateDraft.pageWidthIn}in ${templateDraft.pageHeightIn}in;
            margin: 0;
          }
          body * {
            visibility: hidden !important;
          }
          .cheque-print-sheet,
          .cheque-print-sheet * {
            visibility: visible !important;
          }
          .cheque-print-sheet {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: transparent !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .no-print-guide {
            display: none !important;
          }
        }
      `}</style>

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

      {/* Top Segmented Bar */}
      <div className="no-print bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('register')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              viewMode === 'register'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{isAr ? 'سجل الشيكات الصادرة' : 'Outgoing Cheques Register'}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-white/20">
              {outgoingCheques.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode('books')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              viewMode === 'books'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>{isAr ? 'دفاتر الشيكات والمسلسلات' : 'Cheque Books & Serials'}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-white/20">
              {chequeBookRanges.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode('studio')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              viewMode === 'studio'
                ? 'bg-indigo-600 text-white'
                : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
            }`}
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{isAr ? 'استوديو الطباعة والمعايرة (1:1)' : 'Print & Calibration Studio (1:1)'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {canCreateBankTx && (
            <button
              type="button"
              onClick={() => openIssueModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer shadow-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isAr ? 'إصدار وطباعة شيك جديد' : 'Issue & Print Cheque'}</span>
            </button>
          )}
        </div>
      </div>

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
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-lg font-black font-mono text-rose-600">{kpis.dueSoonCount}</span>
                <span className="text-[11px] font-bold text-slate-400">
                  {isAr ? 'تأكد من الرصيد' : 'Verify funds'}
                </span>
              </div>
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

          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-2.5">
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

            <AdaptiveSelect
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white font-bold"
            >
              <option value="all">{isAr ? 'كل الحسابات البنكية' : 'All Bank Accounts'}</option>
              {banksList.map((b) => (
                <option key={b.id} value={b.id}>
                  {getAccountDisplayName(b, isAr)}
                </option>
              ))}
            </AdaptiveSelect>

            <AdaptiveSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white font-bold"
            >
              <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="not_yet">{isAr ? 'بانتظار الصرف' : 'Pending'}</option>
              <option value="expected">{isAr ? 'متوقع الصرف' : 'Expected'}</option>
              <option value="done">{isAr ? 'تم الصرف' : 'Cleared'}</option>
              <option value="bounced">{isAr ? 'مرتد' : 'Bounced'}</option>
              <option value="cancelled">{isAr ? 'ملغي' : 'Cancelled'}</option>
            </AdaptiveSelect>

            <AdaptiveSelect
              value={printFilter}
              onChange={(e) => setPrintFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white font-bold"
            >
              <option value="all">{isAr ? 'الكل (الطباعة)' : 'All Print States'}</option>
              <option value="unprinted">{isAr ? 'غير مطبوع' : 'Not Printed'}</option>
              <option value="printed">{isAr ? 'مطبوع' : 'Printed'}</option>
            </AdaptiveSelect>
          </div>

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
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-400 font-bold">
                        {isAr ? 'لا توجد شيكات صادرة مطابقة للبحث.' : 'No outgoing cheques match the current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCheques.map((tx) => {
                      const st = STATUS_BADGE[tx.status] || STATUS_BADGE.not_yet;
                      const isPrinted = Number(tx.printCount || 0) > 0 || Boolean(tx.printedAt);
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-mono font-extrabold text-slate-900">
                            {tx.chequeSerial || tx.refNumber || '—'}
                            <div className="text-[10px] text-slate-400 font-normal">{tx.id}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <BankGroupAvatar bankGroup={tx.bankGroup} size="xs" />
                              <span className="font-bold text-slate-700">
                                {isAr ? tx.bankAccountNameAr : tx.bankAccountNameEn || tx.bankAccountId}
                              </span>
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
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openPrintStudioForCheque(tx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                                title={isAr ? 'طباعة الشيك' : 'Print Cheque'}
                              >
                                <Printer className="h-3 w-3" />
                                <span>{isAr ? 'طباعة' : 'Print'}</span>
                              </button>
                              {canEditBankTx && (tx.status === 'not_yet' || tx.status === 'expected') && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateChequeStatus(tx, 'done')}
                                    className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                                    title={isAr ? 'تأكيد الصرف' : 'Mark Cleared'}
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateChequeStatus(tx, 'bounced')}
                                    className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                                    title={isAr ? 'تسجيل مرتد' : 'Mark Bounced'}
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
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

            {canConfigureBanks && (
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
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-bold text-slate-500">
              {isAr
                ? 'لا توجد دفاتر شيكات مسجلة بعد. أضف نطاقات دفاتر الشيكات من إعدادات البنوك.'
                : 'No cheque books configured yet. Add ranges in Bank Configuration.'}
            </div>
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
                          onClick={() => openPrintStudioForCheque(leaf.tx)}
                          title={`${leaf.tx.payeeDisplayName || leaf.tx.partnerName || ''} — ${Number(leaf.tx.credit || 0).toLocaleString('en-US')}`}
                          className="p-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-center cursor-pointer transition"
                        >
                          <div className="text-[11px] font-mono font-black text-blue-900">{leaf.serial}</div>
                          <div className="text-[9px] font-bold text-blue-700 truncate">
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
                          onClick={() => canConfigureBanks && handleRestoreVoidLeaf(book, leaf.serial)}
                          title={leaf.voidInfo?.reason || (isAr ? 'ملغي / تالف' : 'Voided')}
                          className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-center cursor-pointer transition opacity-80 hover:opacity-100"
                        >
                          <div className="text-[11px] font-mono font-bold text-rose-700 line-through">
                            {leaf.serial}
                          </div>
                          <div className="text-[9px] font-bold text-rose-600">{isAr ? 'تالف' : 'VOID'}</div>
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
                          className="w-full cursor-pointer"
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
                        {canConfigureBanks && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget({ book, serial: leaf.serial });
                              setVoidReason('');
                            }}
                            className="text-[9px] text-slate-400 hover:text-rose-600 cursor-pointer mt-0.5"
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

      {/* VIEW 3: 1:1 PRINT & CALIBRATION STUDIO */}
      {viewMode === 'studio' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Controls & Calibration Panel */}
          <div className="no-print xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Printer className="h-4 w-4 text-indigo-600" />
                <span>{isAr ? 'إعدادات الطباعة الفورية (6.435" × 3.12")' : 'Print Studio (6.435" × 3.12")'}</span>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الشيك المستهدف' : 'Target Cheque'}
                </label>
                <AdaptiveSelect
                  value={selectedChequeId}
                  onChange={(e) => {
                    const id = e.target.value;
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
                  className="w-full text-xs border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold"
                >
                  <option value="__DUMMY__">
                    {isAr ? '★ شيك تجريبي للمحاذاة (بدون استهلاك)' : '★ Dummy Alignment Cheque'}
                  </option>
                  {outgoingCheques.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.chequeSerial || c.refNumber || c.id} — {c.payeeDisplayName || c.partnerName} (
                      {Number(c.credit || 0).toLocaleString('en-US')})
                    </option>
                  ))}
                </AdaptiveSelect>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'قالب البنك' : 'Bank Template'}
                </label>
                <AdaptiveSelect
                  value={studioBankGroup}
                  onChange={(e) => setStudioBankGroup(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold"
                >
                  {Object.keys(DEFAULT_CHEQUE_PRINT_TEMPLATES).map((grp) => (
                    <option key={grp} value={grp}>
                      {grp} — {isAr ? DEFAULT_CHEQUE_PRINT_TEMPLATES[grp].labelAr : DEFAULT_CHEQUE_PRINT_TEMPLATES[grp].labelEn}
                    </option>
                  ))}
                </AdaptiveSelect>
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

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handlePrintChequeLeaf}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer shadow-xs"
              >
                <Printer className="h-4 w-4" />
                <span>{isAr ? 'طباعة ورقة الشيك الآن' : 'Print Cheque Leaf'}</span>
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
                <span>{isAr ? 'معايرة الإحداثيات' : 'Calibrate'}</span>
              </button>
            </div>

            {/* Calibration Drawer */}
            {showCalibration && (
              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Offset X (mm)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={templateDraft.offsetXMm ?? 0}
                      onChange={(e) =>
                        setTemplateDraft((p) => ({ ...p, offsetXMm: Number(e.target.value) || 0 }))
                      }
                      className="w-full text-xs font-mono border border-slate-200 rounded-lg px-2 py-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Offset Y (mm)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={templateDraft.offsetYMm ?? 0}
                      onChange={(e) =>
                        setTemplateDraft((p) => ({ ...p, offsetYMm: Number(e.target.value) || 0 }))
                      }
                      className="w-full text-xs font-mono border border-slate-200 rounded-lg px-2 py-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Scale (%)</label>
                    <input
                      type="number"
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
                    value={templateDraft.dateFormat}
                    onChange={(e) => setTemplateDraft((p) => ({ ...p, dateFormat: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white font-bold"
                  >
                    {CHEQUE_DATE_FORMATS.map((df) => (
                      <option key={df.id} value={df.id}>
                        {isAr ? df.labelAr : df.labelEn}
                      </option>
                    ))}
                  </AdaptiveSelect>
                </div>

                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {[
                    ['date', isAr ? 'التاريخ' : 'Date'],
                    ['crossing', isAr ? 'التسطير //' : 'Crossing //'],
                    ['firstBeneficiary', isAr ? 'المستفيد الأول' : 'First Benef.'],
                    ['payee', isAr ? 'اسم المستفيد' : 'Payee'],
                    ['amountNum', isAr ? 'المبلغ بالأرقام' : 'Numeric Amt'],
                    ['amountWords', isAr ? 'التفقيط' : 'Arabic Words'],
                  ].map(([fKey, fLabel]) => {
                    const f = templateDraft.fields?.[fKey] || {};
                    return (
                      <div key={fKey} className="grid grid-cols-12 gap-1.5 items-center text-[10px]">
                        <span className="col-span-4 font-bold text-slate-700 truncate">{fLabel}</span>
                        <input
                          type="number"
                          step="0.05"
                          value={f.xIn ?? 0}
                          onChange={(e) => updateTemplateField(fKey, 'xIn', e.target.value)}
                          title="X (in)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1.5 py-1"
                        />
                        <input
                          type="number"
                          step="0.05"
                          value={f.yIn ?? 0}
                          onChange={(e) => updateTemplateField(fKey, 'yIn', e.target.value)}
                          title="Y (in)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1.5 py-1"
                        />
                        <input
                          type="number"
                          step="0.5"
                          value={f.fontSizePt ?? 10}
                          onChange={(e) => updateTemplateField(fKey, 'fontSizePt', e.target.value)}
                          title="Font (pt)"
                          className="col-span-2 font-mono border border-slate-200 rounded px-1.5 py-1"
                        />
                        <span className="col-span-2 text-slate-400 font-mono">in/pt</span>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  {canConfigureBanks && (
                    <button
                      type="button"
                      disabled={isSavingTemplate}
                      onClick={handleSaveTemplateCalibration}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{isAr ? 'حفظ المعايرة' : 'Save Calibration'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetTemplate}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isAr ? 'افتراضي' : 'Reset'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 1:1 Physical Cheque Canvas */}
          <div className="xl:col-span-7 bg-slate-100 border border-slate-200 rounded-2xl p-4 overflow-x-auto flex flex-col items-center justify-center">
            <div className="no-print mb-2 text-[11px] font-bold text-slate-500 flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
              <span>
                {isAr
                  ? `معاينة حقيقية 1:1 — ${templateDraft.pageWidthIn}" × ${templateDraft.pageHeightIn}" (Landscape)`
                  : `1:1 Physical Preview — ${templateDraft.pageWidthIn}" × ${templateDraft.pageHeightIn}" (Landscape)`}
              </span>
            </div>

            <div
              dir="ltr"
              className="cheque-print-sheet relative bg-white border-2 border-dashed border-slate-300 shadow-sm overflow-hidden"
              style={{
                width: `${templateDraft.pageWidthIn}in`,
                height: `${templateDraft.pageHeightIn}in`,
                transform: `translate(${templateDraft.offsetXMm || 0}mm, ${templateDraft.offsetYMm || 0}mm) scale(${
                  (templateDraft.scalePercent || 100) / 100
                })`,
                transformOrigin: 'top left',
                fontFamily: "'Cairo', 'Segoe UI', Tahoma, sans-serif",
              }}
            >
              {/* Alignment Grid (hidden on print) */}
              {showGuides && (
                <div
                  className="no-print-guide absolute inset-0 pointer-events-none"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(99,102,241,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(99,102,241,0.08) 1px, transparent 1px)',
                    backgroundSize: '0.4in 0.312in',
                  }}
                />
              )}

              {/* Crossing // */}
              {studioOverrides.isCrossed && templateDraft.fields?.crossing && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.crossing.xIn}in`,
                    top: `${templateDraft.fields.crossing.yIn}in`,
                    fontSize: `${templateDraft.fields.crossing.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.crossing.fontWeight || '700',
                    color: '#000',
                  }}
                >
                  {templateDraft.crossingText || '//'}
                </div>
              )}

              {/* Date (normal or CIB digit boxes) */}
              {!studioOverrides.isUndated && templateDraft.fields?.date && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.date.xIn}in`,
                    top: `${templateDraft.fields.date.yIn}in`,
                    fontSize: `${templateDraft.fields.date.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.date.fontWeight || '700',
                    color: '#000',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {templateDraft.dateFormat === 'cib_digit_boxes' && effectiveDateObj.digits.length === 8 ? (
                    <div className="inline-flex items-center">
                      {effectiveDateObj.digits.map((dg, idx) => (
                        <span
                          key={idx}
                          style={{
                            display: 'inline-block',
                            marginRight:
                              idx === 1 || idx === 3
                                ? `${templateDraft.fields.date.groupGapPx ?? 10}px`
                                : `${templateDraft.fields.date.boxGapPx ?? 6}px`,
                          }}
                        >
                          {dg}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span style={{ letterSpacing: `${templateDraft.fields.date.letterSpacingPx || 0}px` }}>
                      {effectiveDateObj.text}
                    </span>
                  )}
                </div>
              )}

              {/* First Beneficiary Only */}
              {studioOverrides.firstBeneficiaryOnly && templateDraft.fields?.firstBeneficiary && (
                <div
                  dir="rtl"
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.firstBeneficiary.xIn}in`,
                    top: `${templateDraft.fields.firstBeneficiary.yIn}in`,
                    fontSize: `${templateDraft.fields.firstBeneficiary.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.firstBeneficiary.fontWeight || '700',
                    color: '#000',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {templateDraft.firstBeneficiaryText || 'يصرف للمستفيد الأول'}
                </div>
              )}

              {/* Payee Name */}
              {templateDraft.fields?.payee && (
                <div
                  dir="auto"
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.payee.xIn}in`,
                    top: `${templateDraft.fields.payee.yIn}in`,
                    width: `${templateDraft.fields.payee.widthIn || 3.8}in`,
                    fontSize: `${templateDraft.fields.payee.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.payee.fontWeight || '700',
                    color: '#000',
                    textAlign: 'center',
                  }}
                >
                  {effectivePayee}
                </div>
              )}

              {/* Numeric Amount (#223,472.37#) */}
              {templateDraft.fields?.amountNum && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.amountNum.xIn}in`,
                    top: `${templateDraft.fields.amountNum.yIn}in`,
                    width: `${templateDraft.fields.amountNum.widthIn || 1.45}in`,
                    fontSize: `${templateDraft.fields.amountNum.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.amountNum.fontWeight || '700',
                    color: '#000',
                    textAlign: 'center',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {effectiveNumericAmt}
                </div>
              )}

              {/* Arabic Tafqeet */}
              {templateDraft.fields?.amountWords && (
                <div
                  dir="rtl"
                  style={{
                    position: 'absolute',
                    left: `${templateDraft.fields.amountWords.xIn}in`,
                    top: `${templateDraft.fields.amountWords.yIn}in`,
                    width: `${templateDraft.fields.amountWords.widthIn || 3.85}in`,
                    fontSize: `${templateDraft.fields.amountWords.fontSizePt}pt`,
                    fontWeight: templateDraft.fields.amountWords.fontWeight || '600',
                    color: '#000',
                    lineHeight: 1.35,
                  }}
                >
                  {effectiveWordsAmt}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ISSUE & PRINT CHEQUE MODAL */}
      {issueModalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? 'إصدار وطباعة شيك صادر جديد' : 'Issue & Print New Outgoing Cheque'}
              </h3>
              <button type="button" onClick={() => setIssueModalOpen(false)} className="cursor-pointer text-slate-400">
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
                    value={issueForm.bankAccountId}
                    onChange={(e) => handleIssueAccountChange(e.target.value)}
                    className="w-full text-xs border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold"
                  >
                    <option value="">{isAr ? 'اختر الحساب...' : 'Select Account...'}</option>
                    {banksList.map((b) => (
                      <option key={b.id} value={b.id}>
                        {getAccountDisplayName(b, isAr)}
                      </option>
                    ))}
                  </AdaptiveSelect>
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
                    value={issueForm.partnerId}
                    onChange={(e) => {
                      const sup = suppliersList.find((s) => s.id === e.target.value);
                      setIssueForm((p) => ({
                        ...p,
                        partnerId: e.target.value,
                        partnerName: sup ? (sup.nameAr || sup.name || '') : p.partnerName,
                        payeeDisplayName: sup ? (sup.nameAr || sup.name || '') : p.payeeDisplayName,
                      }));
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold"
                  >
                    <option value="">{isAr ? '— مستفيد حر —' : '— Free-text Payee —'}</option>
                    {suppliersList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nameAr || s.name || s.id}
                      </option>
                    ))}
                  </AdaptiveSelect>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isAr ? 'اسم المستفيد على الشيك *' : 'Payee Name on Cheque *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={issueForm.payeeDisplayName}
                    onChange={(e) => setIssueForm((p) => ({ ...p, payeeDisplayName: e.target.value }))}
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
                    onChange={(e) => setIssueForm((p) => ({ ...p, chequeDueDate: e.target.value }))}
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
                    onChange={(e) => setIssueForm((p) => ({ ...p, firstBeneficiaryOnly: e.target.checked }))}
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
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              {isAr ? `تسجيل الورقة #${voidTarget.serial} كتالفة / ملغاة` : `Mark Leaf #${voidTarget.serial} Void / Damaged`}
            </h3>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder={isAr ? 'السبب (مثال: حشر الطابعة / خطأ كتابة)...' : 'Reason (e.g. Printer jam / Spoiled)...'}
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
    </div>
  );
}
