import React, { useState, useMemo, useEffect, useRef } from 'react';
import SplitUploadQrButton from '../SplitUploadQrButton';
import { createPortal } from 'react-dom';
import {
  X,
  Landmark,
  Save,
  Paperclip,
  Trash2,
  Eye,
  RotateCcw,
  ShieldCheck,
  ArrowLeftRight,
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Calendar,
  BookOpen,
  Info,
  Lock,
  FileText,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Printer,
  Users
} from 'lucide-react';
import PayrollChipsPickerModal from '../hr/PayrollChipsPickerModal';
import {
  BANK_BASE_TRANX_CATEGORIES,
  BANK_BASE_CATEGORY_MAP,
  BANK_TRANX_TYPE_MAP,
  BANK_NATURE_MAP,
  BANK_TX_STATUSES,
  inferBankGroup,
  resolveBankGroupBrand,
  resolveTranxTypeFromBaseAndDirection,
  sortBankAccountsCurrentNonCpsFirst,
  resolveTransactionRuleDefaults,
  resolveBankAccountGlCode,
  getAccountDisplayName,
  getAccountBookBalance,
  isFutureDoneValueDate,
  resolveDefaultDoneValueDate,
  resolveAutoUseNotesTransit
} from '../../utils/bankEngine';
import { SUSPENSE_GL_CODE } from '../../utils/glRoutingHelpers';
import { useNotification } from '../../context/NotificationContext';
import PeacockLoader from '../PeacockLoader';
import { getCairoTodayDateKey } from '../../utils/cairoTime';
import { buildInitialDraft } from './BankJournalInlineRow';
import BankStatusSelect from './BankStatusSelect';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, fileToDataUrl } from '../../firebase';
import BankGroupAvatar from './BankGroupAvatar';
import SearchableSelect from '../SearchableSelect';
import AdaptiveSelect from './AdaptiveSelect';

function DateInfoLabel({ label, tooltip }) {
  return (
    <div className="flex items-center justify-between gap-1 mb-1">
      <span className="text-[10px] font-extrabold text-slate-700">{label}</span>
      <span className="group relative inline-flex items-center cursor-help">
        <Info className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-600 transition" />
        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full mb-1.5 start-1/2 -translate-x-1/2 w-56 p-2 rounded-xl bg-slate-900 text-white text-[10px] font-medium leading-relaxed shadow-xl z-50">
          {tooltip}
        </span>
      </span>
    </div>
  );
}

export default function BankTransactionModal({
  isOpen = false,
  mode = 'create', // 'create' | 'edit'
  initialSeed = null,
  defaultBankId = '',
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  accountsList = [],
  clientsList = [],
  suppliersList = [],
  cashSafesList = [],
  costCentersList = [],
  accountingLinks = {},
  currentUser = null,
  isSaving = false,
  onSave = () => {},
  onClose = () => {},
  onPreviewAttachment = () => {},
  isAr = true,
}) {
  const [form, setForm] = useState(() => buildInitialDraft(initialSeed, banksList, defaultBankId));
  const [uploadError, setUploadError] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [purposeMode, setPurposeMode] = useState('other_gl'); // 'supplier' | 'client' | 'own_transfer' | 'cash_safe' | 'other_gl'
  const { showToast } = useNotification();
  const [showGlOverride, setShowGlOverride] = useState(false);
  const [showOtherGlRouting, setShowOtherGlRouting] = useState(false);
  const [bankAccountingMonth, setBankAccountingMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [showJePreview, setShowJePreview] = useState(false);
  const [preparedVouchers, setPreparedVouchers] = useState([]);
  const [selectedPreparedBatchId, setSelectedPreparedBatchId] = useState('');
  const [payrollChipsOpen, setPayrollChipsOpen] = useState(false);
  const submitIntentRef = useRef('save');

  useEffect(() => {
    if (isOpen) {
      const next = buildInitialDraft(initialSeed, banksList, defaultBankId);
      setForm(next);
      setUploadError('');
      setSelectedPreparedBatchId('');
      const initialPurpose = next.isOwnTransfer
        ? 'own_transfer'
        : next.linkedSafeId
          ? 'cash_safe'
          : next.partnerType === 'supplier'
            ? 'supplier'
            : next.partnerType === 'client'
              ? 'client'
              : 'other_gl';
      setPurposeMode(initialPurpose);
      setShowGlOverride(false);
      setShowJePreview(false);
    }
  }, [isOpen, initialSeed, defaultBankId, banksList]);

  useEffect(() => {
    if (!isOpen || mode !== 'create') return;
    const q = query(collection(db, 'dues_batches'), where('executionStatus', '==', 'prepared_for_treasury'));
    const unsub = onSnapshot(q, (snap) => {
      setPreparedVouchers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [isOpen, mode]);

  const activeSortedBanks = useMemo(() => {
    return sortBankAccountsCurrentNonCpsFirst(
      (banksList || []).filter((b) => b.isActive !== false)
    );
  }, [banksList]);

  const bankGroups = useMemo(() => {
    return Array.from(new Set(activeSortedBanks.map((b) => inferBankGroup(b)))).sort();
  }, [activeSortedBanks]);

  const groupFilteredAccounts = useMemo(() => {
    if (!form.selectedBankGroup || form.selectedBankGroup === 'ALL') {
      return activeSortedBanks;
    }
    const list = activeSortedBanks.filter((b) => inferBankGroup(b) === form.selectedBankGroup);
    return sortBankAccountsCurrentNonCpsFirst(list);
  }, [activeSortedBanks, form.selectedBankGroup]);

  const activeBank = useMemo(
    () => activeSortedBanks.find((b) => b.id === form.bankAccountId) || {},
    [activeSortedBanks, form.bankAccountId]
  );

  const baseCat = BANK_BASE_CATEGORY_MAP[form.baseType] || BANK_BASE_CATEGORY_MAP.cheque;
  const resolvedTranxType = resolveTranxTypeFromBaseAndDirection(form.baseType, form.direction);
  const typeMeta = BANK_TRANX_TYPE_MAP[resolvedTranxType] || BANK_TRANX_TYPE_MAP.cheque_in;

  const ownTargetAccounts = useMemo(() => {
    const others = activeSortedBanks.filter((b) => b.id !== form.bankAccountId);
    if (!form.toOwnBankGroup) return others;
    return sortBankAccountsCurrentNonCpsFirst(
      others.filter((b) => inferBankGroup(b) === form.toOwnBankGroup)
    );
  }, [activeSortedBanks, form.bankAccountId, form.toOwnBankGroup]);

  const counterpartyOptions = useMemo(() => {
    const raw = Array.isArray(bankConfig?.counterpartyBanks) ? bankConfig.counterpartyBanks : [];
    return raw.filter((c) => c.isActive !== false);
  }, [bankConfig?.counterpartyBanks]);

  const accountChequeBooks = useMemo(() => {
    return (bankConfig?.chequeBookRanges || []).filter(
      (b) => b.isActive !== false && b.accountId === form.bankAccountId
    );
  }, [bankConfig?.chequeBookRanges, form.bankAccountId]);

  const availableChequeSerials = useMemo(() => {
    if (!form.chequeBookId) return [];
    const book = accountChequeBooks.find((b) => b.id === form.chequeBookId);
    if (!book) return [];
    const from = Number(book.fromSerial) || 0;
    const to = Number(book.toSerial) || 0;
    if (!from || to < from || to - from > 500) return [];
    const usedSet = new Set(
      (bankTransactions || [])
        .filter((t) => !t.isDeleted && t.status !== 'cancelled' && t.id !== form.id && t.chequeSerial)
        .map((t) => String(t.chequeSerial).trim())
    );
    const list = [];
    for (let s = from; s <= to; s += 1) {
      const str = String(s);
      list.push({ serial: str, used: usedSet.has(str) });
    }
    return list;
  }, [form.chequeBookId, form.id, accountChequeBooks, bankTransactions]);

  const rulePreview = useMemo(() => {
    if (!activeBank?.id) return null;
    if (!['cheque_in', 'cheque_out', 'transfer_in', 'transfer_out', 'cash_deposit', 'cash_withdrawal'].includes(resolvedTranxType)) {
      return null;
    }
    return resolveTransactionRuleDefaults({
      account: activeBank,
      bankConfig,
      tranxType: resolvedTranxType,
      amount: Number(form.amount) || 0,
      counterpartyBankCode: form.isOwnTransfer ? form.toOwnBankGroup : form.counterpartyBankCode,
      postingDate: form.postingDate,
      chequeDueDate: form.baseType === 'cheque' ? (form.documentDate || form.chequeDueDate) : '',
    });
  }, [
    activeBank,
    bankConfig,
    resolvedTranxType,
    form.baseType,
    form.amount,
    form.isOwnTransfer,
    form.toOwnBankGroup,
    form.counterpartyBankCode,
    form.postingDate,
    form.documentDate,
    form.chequeDueDate,
  ]);

  useEffect(() => {
    if (!rulePreview) return;
    setForm((prev) => {
      const next = { ...prev };
      let changed = false;
      if (!prev.feeManuallyEdited && String(rulePreview.feeAmount) !== String(prev.feeAmount)) {
        next.feeAmount = String(rulePreview.feeAmount);
        next.feeRuleSource = rulePreview.ruleSource;
        changed = true;
      }
      if (!prev.expectedManuallyEdited && rulePreview.expectedValueDate && rulePreview.expectedValueDate !== prev.expectedValueDate) {
        next.expectedValueDate = rulePreview.expectedValueDate;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [rulePreview]);

  const resolvedBankGlCode = useMemo(() => {
    return resolveBankAccountGlCode(
      activeBank,
      accountingLinks,
      accountsList,
      form.valueDate || form.postingDate
    );
  }, [activeBank, accountingLinks, accountsList, form.valueDate, form.postingDate]);

  const accountsByCode = useMemo(() => {
    const map = new Map();
    (accountsList || []).forEach((a) => {
      const code = String(a.code || a.id || '').trim();
      if (code) map.set(code, a);
    });
    return map;
  }, [accountsList]);

  const leafGlOptions = useMemo(() => {
    const parentSet = new Set();
    (accountsList || []).forEach((a) => {
      const pc = String(a.parentCode || a.parentAccountId || '').trim();
      if (pc) parentSet.add(pc);
    });
    return (accountsList || [])
      .filter((a) => {
        const code = String(a.code || a.id || '').trim();
        if (!code) return false;
        if (parentSet.has(code)) return false;
        if (a.type === 'main' && Number(a.level) <= 2) return false;
        return true;
      })
      .map((a) => {
        const code = String(a.code || a.id || '').trim();
        const parent = accountsByCode.get(String(a.parentCode || a.parentAccountId || '').trim());
        const parentLabel = parent
          ? (isAr ? (parent.nameAr || parent.nameEn) : (parent.nameEn || parent.nameAr))
          : '';
        return {
          value: code,
          label: `${code} — ${isAr ? (a.nameAr || a.nameEn) : (a.nameEn || a.nameAr)}`,
          sublabel: parentLabel || a.type || 'sub',
        };
      });
  }, [accountsList, accountsByCode, isAr]);

  const partnerOptions = useMemo(() => {
    if (form.partnerType === 'client') {
      return clientsList
        .filter((c) => !c.isDeleted)
        .map((c) => ({
          value: c.id,
          label: isAr ? (c.tradeNameAr || c.nameAr || c.name || c.id) : (c.tradeNameEn || c.tradeNameAr || c.name || c.id),
          sublabel: c.id,
        }));
    }
    if (form.partnerType === 'supplier') {
      return suppliersList
        .filter((s) => !s.isDeleted)
        .map((s) => ({
          value: s.id,
          label: isAr ? (s.name || s.nameAr || s.id) : (s.nameEn || s.name || s.id),
          sublabel: s.id,
        }));
    }
    return [];
  }, [form.partnerType, clientsList, suppliersList, isAr]);

  const costCenterOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'بدون مركز تكلفة' : 'None', sublabel: '' },
      ...costCentersList.map((cc) => ({
        value: cc.id,
        label: isAr ? (cc.nameAr || cc.name || cc.id) : (cc.nameEn || cc.nameAr || cc.id),
        sublabel: cc.id,
      })),
    ];
  }, [costCentersList, isAr]);

  const isCheque = form.baseType === 'cheque';
  const isCashType = form.baseType === 'cash';
  const supportsOwnTransfer = ['cheque', 'transfer', 'cash'].includes(form.baseType);
  const formatMoney = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const jePreviewData = useMemo(() => {
    const amt = Math.max(0, Number(form.amount) || 0);
    const fee = Math.max(0, Number(form.feeAmount) || 0);
    const bankName = activeBank?.id
      ? getAccountDisplayName(activeBank, isAr)
      : (isAr ? 'حساب البنك' : 'Bank Account');
    const isIn = form.direction === 'in';
    const accName = (code, fallback) => {
      const found = accountsByCode.get(String(code || '').trim());
      return found ? (isAr ? (found.nameAr || found.nameEn) : (found.nameEn || found.nameAr)) : fallback;
    };
    const partnerObj = partnerOptions.find((o) => o.value === form.partnerId);
    const partnerSubLabel = partnerObj?.label || form.partnerName || '';

    let counterCode = String(form.counterAccountCode || '').trim();
    let counterSub = '';
    if (purposeMode === 'own_transfer' && form.toOwnAccountId) {
      const targetBank = activeSortedBanks.find((b) => b.id === form.toOwnAccountId) || {};
      counterCode = resolveBankAccountGlCode(targetBank, accountingLinks, accountsList, form.valueDate || form.postingDate);
      counterSub = getAccountDisplayName(targetBank, isAr);
    } else if (purposeMode === 'cash_safe' && form.linkedSafeId) {
      counterCode = accountingLinks?.cashSafesAccount?.primaryCode || '1020101';
      const safeObj = cashSafesList.find((s) => s.id === form.linkedSafeId);
      counterSub = safeObj ? (safeObj.nameAr || safeObj.id) : form.linkedSafeId;
    } else if (purposeMode === 'supplier') {
      counterCode = counterCode || accountingLinks?.suppliersAccount?.primaryCode || '2020101';
      counterSub = partnerSubLabel;
    } else if (purposeMode === 'client') {
      counterCode = counterCode || accountingLinks?.clientsAccount?.primaryCode || '1020301';
      counterSub = partnerSubLabel;
    } else {
      counterCode =
        counterCode ||
        (resolvedTranxType === 'fees'
          ? '3020301'
          : resolvedTranxType === 'interest'
            ? (isIn ? '4010202' : '3020302')
            : resolvedTranxType === 'installment'
              ? (accountingLinks?.shortTermLoansAccount?.primaryCode || '2020402')
              : (isIn ? '4010204' : '3020209'));
    }

    const bankLeg = (dr, cr) => ({
      code: resolvedBankGlCode,
      name: accName(resolvedBankGlCode, isAr ? 'النقدية بالبنوك' : 'Cash at Banks'),
      sub: bankName,
      dr,
      cr,
    });
    const counterLeg = (code, sub, dr, cr) => ({
      code,
      name: accName(code, code),
      sub,
      dr,
      cr,
    });

    const transitRef = form.chequeSerial || form.refNumber || (isAr ? 'شيك' : 'Chq');
    const usingTransit = resolveAutoUseNotesTransit({
      tranxType: resolvedTranxType,
      status: form.status,
      toOwnAccountId: purposeMode === 'own_transfer' ? form.toOwnAccountId : '',
      linkedSafeId: purposeMode === 'cash_safe' ? form.linkedSafeId : '',
      prevStatus: mode === 'edit' ? initialSeed?.status || '' : '',
      prevUseNotesTransit: mode === 'edit' ? Boolean(initialSeed?.useNotesTransit) : false,
    });
    const notesGl = isIn ? '1020302' : '2020103';
    const isZeroGlStatus = ['draft', 'expected', 'cancelled', 'rejected'].includes(form.status);

    const stages = [];
    if (isZeroGlStatus) {
      // Zero GL impact in Draft, Expected (non-binding forecast), Cancelled, Rejected
    } else if (usingTransit) {
      stages.push({
        key: 'transit',
        title: isAr
          ? 'مرحلة ١ — قيد أوراق القبض/الدفع (تلقائي عند حالة معلق Not Yet)'
          : 'Stage 1 — Auto Notes Transit JE (on Not Yet)',
        lines: isIn
          ? [counterLeg(notesGl, `#${transitRef}`, amt, 0), counterLeg(counterCode, counterSub, 0, amt)]
          : [counterLeg(counterCode, counterSub, amt, 0), counterLeg(notesGl, `#${transitRef}`, 0, amt)],
      });
      stages.push({
        key: 'cleared',
        title: isAr
          ? 'مرحلة ٢ — قيد التحصيل/الصرف الفعلي بالبنك (DONE)'
          : 'Stage 2 — Cleared Bank JE (when Done)',
        lines: isIn
          ? [bankLeg(amt, 0), counterLeg(notesGl, `#${transitRef}`, 0, amt)]
          : [counterLeg(notesGl, `#${transitRef}`, amt, 0), bankLeg(0, amt)],
      });
    } else if (purposeMode === 'cash_safe' && form.linkedSafeId) {
      stages.push({
        key: 'safe_voucher',
        title: isAr ? 'سند الخزينة الموحد (الخزينة ↔ البنك عند Done)' : 'Unified Safe–Bank Cash Voucher (on Done)',
        lines: isIn
          ? [bankLeg(amt, 0), counterLeg(counterCode, counterSub, 0, amt)]
          : [counterLeg(counterCode, counterSub, amt, 0), bankLeg(0, amt)],
      });
    } else if (form.status === 'done') {
      stages.push({
        key: 'cleared',
        title: isAr ? 'القيد المحاسبي المباشر (عند Done)' : 'Direct Bank Settlement JE (on Done)',
        lines: isIn
          ? [bankLeg(amt, 0), counterLeg(counterCode, counterSub, 0, amt)]
          : [counterLeg(counterCode, counterSub, amt, 0), bankLeg(0, amt)],
      });
    }

    if (!isZeroGlStatus && fee > 0 && form.baseType !== 'fees' && form.status === 'done') {
      stages.push({
        key: 'fee',
        title: isAr ? 'عمولة بنكية تلقائية (.2)' : 'Auto Bank Fee Child (.2)',
        lines: [
          counterLeg('3020301', bankName, fee, 0),
          bankLeg(0, fee),
        ],
      });
    }

    return { amt, fee, stages, status: form.status, usingTransit };
  }, [
    form.amount,
    form.feeAmount,
    form.direction,
    form.baseType,
    form.status,
    form.chequeSerial,
    form.refNumber,
    form.counterAccountCode,
    form.toOwnAccountId,
    form.linkedSafeId,
    form.partnerId,
    form.partnerName,
    form.valueDate,
    form.postingDate,
    purposeMode,
    resolvedTranxType,
    resolvedBankGlCode,
    activeBank,
    accountsByCode,
    accountingLinks,
    accountsList,
    activeSortedBanks,
    cashSafesList,
    partnerOptions,
    mode,
    initialSeed,
    isAr,
  ]);

  const matchingPreparedVouchers = useMemo(() => {
    if (mode !== 'create' || !form.partnerId) return [];
    if (purposeMode === 'supplier' && form.direction === 'out') {
      return preparedVouchers.filter(
        (b) => b.voucherKind !== 'client_collection' && b.supplierId === form.partnerId
      );
    }
    if (purposeMode === 'client' && form.direction === 'in') {
      return preparedVouchers.filter(
        (b) => b.voucherKind === 'client_collection' && b.clientId === form.partnerId
      );
    }
    return [];
  }, [mode, preparedVouchers, purposeMode, form.partnerId, form.direction]);

  const activePreparedBatch = useMemo(
    () => matchingPreparedVouchers.find((b) => b.id === selectedPreparedBatchId) || null,
    [matchingPreparedVouchers, selectedPreparedBatchId]
  );

  if (!isOpen) return null;

  const handleSelectBankGroup = (nextGroup) => {
    const matching =
      nextGroup === 'ALL'
        ? activeSortedBanks
        : sortBankAccountsCurrentNonCpsFirst(
            activeSortedBanks.filter((b) => inferBankGroup(b) === nextGroup)
          );
    const currentStillValid = matching.some((b) => b.id === form.bankAccountId);
    setForm((p) => ({
      ...p,
      selectedBankGroup: nextGroup,
      bankAccountId: currentStillValid ? p.bankAccountId : '',
      chequeBookId: currentStillValid ? p.chequeBookId : '',
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
    }));
  };

  const handleSelectPurposeMode = (nextMode) => {
    setPurposeMode(nextMode);
    setShowGlOverride(false);
    setSelectedPreparedBatchId('');
    const defaultSupAdvCode =
      accountingLinks?.supplierAdvancesAccount?.primaryCode ||
      accountingLinks?.supplierAdvancesAccount?.code ||
      '1020407';
    const defaultCliAdvCode =
      accountingLinks?.customerAdvancesAccount?.primaryCode ||
      accountingLinks?.customerAdvancesAccount?.code ||
      '2020205';
    const firstOwn = activeSortedBanks.find((b) => b.id !== form.bankAccountId);
    const firstSafe = cashSafesList.find((s) => !s.isDeleted);

    setForm((p) => {
      if (nextMode === 'own_transfer') {
        return {
          ...p,
          isOwnTransfer: true,
          toOwnBankGroup: p.toOwnBankGroup || (firstOwn ? inferBankGroup(firstOwn) : ''),
          toOwnAccountId: p.toOwnAccountId || firstOwn?.id || '',
          linkedSafeId: '',
          partnerType: '',
          partnerId: '',
          partnerName: '',
          counterAccountCode: '',
        };
      }
      if (nextMode === 'cash_safe') {
        return {
          ...p,
          isOwnTransfer: false,
          toOwnAccountId: '',
          toOwnBankGroup: '',
          linkedSafeId: p.linkedSafeId || firstSafe?.id || '',
          partnerType: '',
          partnerId: '',
          partnerName: '',
          counterAccountCode: '',
        };
      }
      if (nextMode === 'supplier') {
        return {
          ...p,
          isOwnTransfer: false,
          toOwnAccountId: '',
          toOwnBankGroup: '',
          linkedSafeId: '',
          partnerType: 'supplier',
          partnerId: p.partnerType === 'supplier' ? p.partnerId : '',
          partnerName: p.partnerType === 'supplier' ? p.partnerName : '',
          counterAccountCode:
            p.partnerType === 'supplier' && p.counterAccountCode ? p.counterAccountCode : defaultSupAdvCode,
        };
      }
      if (nextMode === 'client') {
        return {
          ...p,
          isOwnTransfer: false,
          toOwnAccountId: '',
          toOwnBankGroup: '',
          linkedSafeId: '',
          partnerType: 'client',
          partnerId: p.partnerType === 'client' ? p.partnerId : '',
          partnerName: p.partnerType === 'client' ? p.partnerName : '',
          counterAccountCode:
            p.partnerType === 'client' && p.counterAccountCode ? p.counterAccountCode : defaultCliAdvCode,
        };
      }
      return {
        ...p,
        isOwnTransfer: false,
        toOwnAccountId: '',
        toOwnBankGroup: '',
        linkedSafeId: '',
        partnerType: '',
        partnerId: '',
        partnerName: '',
        counterAccountCode: (p.partnerType || p.isOwnTransfer || p.linkedSafeId) ? '' : p.counterAccountCode,
      };
    });
  };

  const handleBaseTypeChange = (nextBase) => {
    const cat = BANK_BASE_CATEGORY_MAP[nextBase] || BANK_BASE_CATEGORY_MAP.cheque;
    const nextDir = cat.allowDirectionToggle ? form.direction : cat.defaultDirection;
    const nextType = resolveTranxTypeFromBaseAndDirection(nextBase, nextDir);
    const nextMeta = BANK_TRANX_TYPE_MAP[nextType];
    const disableOwn = ['fees', 'installment', 'hold'].includes(nextBase);
    if (disableOwn && purposeMode === 'own_transfer') {
      setPurposeMode('other_gl');
    } else if (nextBase !== 'cash' && purposeMode === 'cash_safe') {
      setPurposeMode('other_gl');
    }
    setForm((p) => ({
      ...p,
      baseType: nextBase,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
      linkedSafeId: nextBase === 'cash' ? p.linkedSafeId : '',
      isOwnTransfer: disableOwn ? false : p.isOwnTransfer,
      toOwnAccountId: disableOwn ? '' : p.toOwnAccountId,
      counterAccountCode:
        nextBase === 'fees'
          ? '3020301'
          : nextBase === 'interest'
            ? (nextDir === 'in' ? '4010202' : '3020302')
            : nextBase === 'installment'
              ? (accountingLinks?.shortTermLoansAccount?.primaryCode || '2020402')
              : p.counterAccountCode || nextMeta?.defaultCounterGl || '',
    }));
  };

  const handleDirectionChange = (nextDir) => {
    if (!baseCat.allowDirectionToggle) return;
    const nextType = resolveTranxTypeFromBaseAndDirection(form.baseType, nextDir);
    setForm((p) => ({
      ...p,
      direction: nextDir,
      tranxType: nextType,
      feeManuallyEdited: false,
      expectedManuallyEdited: false,
    }));
  };

  const handleUploadFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setIsUploading(true);
    setUploadError('');
    try {
      const converted = [];
      for (const f of files) {
        const res = await fileToDataUrl(f);
        if (res) converted.push(res);
      }
      setForm((prev) => ({
        ...prev,
        attachments: [...(prev.attachments || []), ...converted],
      }));
    } catch (err) {
      setUploadError(err.message || 'Attachment upload failed');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleSelectPreparedBatch = (batchId) => {
    const defaultSupCode =
      accountingLinks?.suppliersAccount?.primaryCode || accountingLinks?.suppliersAccount?.code || '2020101';
    const defaultSupAdvCode =
      accountingLinks?.supplierAdvancesAccount?.primaryCode || accountingLinks?.supplierAdvancesAccount?.code || '1020407';
    const defaultCliCode =
      accountingLinks?.clientsAccount?.primaryCode || accountingLinks?.clientsAccount?.code || '1020301';
    const defaultCliAdvCode =
      accountingLinks?.customerAdvancesAccount?.primaryCode || accountingLinks?.customerAdvancesAccount?.code || '2020205';

    if (!batchId) {
      setSelectedPreparedBatchId('');
      setForm((p) => ({
        ...p,
        counterAccountCode: purposeMode === 'supplier' ? defaultSupAdvCode : defaultCliAdvCode,
        feeManuallyEdited: false,
      }));
      return;
    }
    const batch = matchingPreparedVouchers.find((b) => b.id === batchId);
    if (!batch) return;
    setSelectedPreparedBatchId(batch.id);
    setForm((p) => ({
      ...p,
      amount: String(Number(batch.netReleaseAmount) || 0),
      counterAccountCode: purposeMode === 'supplier' ? defaultSupCode : defaultCliCode,
      isTaxOfficial: Boolean(batch.isTaxOfficial),
      description: p.description || batch.notes || `${isAr ? 'تنفيذ إذن مُجهز' : 'Prepared Voucher'} (${batch.id})`,
      feeManuallyEdited: false,
    }));
  };

  const cairoToday = getCairoTodayDateKey();
  const hasFutureDoneValueDate = isFutureDoneValueDate(form.status, form.valueDate, cairoToday);
  const isPromotingToBinding =
    mode === 'edit' &&
    (initialSeed?.status === 'draft' || initialSeed?.status === 'expected') &&
    ['not_yet', 'done'].includes(form.status);
  const needsRefForPromotion =
    isPromotingToBinding &&
    !String(form.refNumber || '').trim() &&
    !String(form.chequeSerial || '').trim();

  const handleSubmit = (e) => {
    e.preventDefault();
    const openPrintAfterSave = submitIntentRef.current === 'save_and_print';
    submitIntentRef.current = 'save';
    const numAmount = Math.max(0, Number(form.amount) || 0);
    if (!form.bankAccountId || numAmount <= 0 || isSaving) return;
    if (needsRefForPromotion) return;
    if (form.isOwnTransfer && !form.toOwnAccountId) return;
    if (form.status === 'done' && (!form.valueDate || hasFutureDoneValueDate)) return;
    if (resolvedTranxType !== 'fees' && String(form.description || '').trim().length < 3) {
      showToast(
        isAr ? 'يرجى إدخال بيان ووصف واضح للحركة البنكية (3 أحرف على الأقل).' : 'Please enter a clear bank transaction statement (at least 3 characters).',
        'warning'
      );
      return;
    }

    const isInflow = form.direction === 'in';
    const effectiveCounterCode =
      String(form.counterAccountCode || '').trim() ||
      (purposeMode === 'other_gl' ? SUSPENSE_GL_CODE : '');
    const selectedGl = accountsList.find((a) => String(a.code || a.id) === String(effectiveCounterCode));
    const selectedPartner = partnerOptions.find((p) => p.value === form.partnerId);

    onSave({
      ...form,
      counterAccountCode: effectiveCounterCode,
      accountingMonth: form.accountingMonth || bankAccountingMonth,
      preparedDuesBatchId: selectedPreparedBatchId || '',
      tranxType: resolvedTranxType,
      tranxTypeLabelAr: typeMeta?.labelAr || '',
      tranxTypeLabelEn: typeMeta?.labelEn || '',
      chequeDueDate: form.baseType === 'cheque' ? (form.documentDate || form.chequeDueDate) : '',
      toOwnAccountId: form.isOwnTransfer ? form.toOwnAccountId : '',
      counterpartyBankCode: form.isOwnTransfer ? '' : form.counterpartyBankCode,
      debit: isInflow ? numAmount : 0,
      credit: isInflow ? 0 : numAmount,
      feeAmount: Math.max(0, Number(form.feeAmount) || 0),
      counterAccountNameAr: selectedGl
        ? (selectedGl.nameAr || selectedGl.nameEn)
        : (effectiveCounterCode === SUSPENSE_GL_CODE ? 'حساب معلق — بانتظار التوجيه المحاسبي' : form.counterAccountNameAr),
      partnerName: selectedPartner ? selectedPartner.label : form.partnerName,
    }, { openPrintAfterSave });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[80] flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? (isAr ? 'تعديل الحركة البنكية' : 'Edit Bank Transaction') : (isAr ? 'تسجيل قيد وحركة بنكية' : 'Record Corporate Bank Transaction')}
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[93vh] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-500/20 border border-blue-400/30 text-blue-300">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base">
                {mode === 'edit'
                  ? (isAr ? `تعديل الحركة البنكية (${form.id})` : `Edit Bank Transaction (${form.id})`)
                  : (isAr ? 'تسجيل قيد وحركة بنكية' : 'Record Corporate Bank Transaction')}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isAr
                  ? '١) البنك والحساب والنوع والاتجاه  •  ٢) بيانات المستند والتواريخ والمبلغ  •  ٣) المرفقات والملاحظات والتوجيه'
                  : '1) Bank, Account, Type & Direction  •  2) Document, Dates & Amount  •  3) Attachments, Notes & Accounting'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {mode !== 'edit' && (
              <button
                type="button"
                onClick={() => setPayrollChipsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-300/40 text-indigo-50 text-xs font-bold transition cursor-pointer"
                title={isAr ? 'صرف شرائح الرواتب المعتمدة (GL 2020301)' : 'Disburse Approved Payroll Chips (GL 2020301)'}
              >
                <Users className="h-3.5 w-3.5" />
                <span>{isAr ? 'شرائح الرواتب' : 'Payroll Chips'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden text-xs">
          <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50/50">
            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 1: BANK GROUP -> ACCOUNT -> TYPE -> SMART DIRECTION     */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-6 w-6 rounded-full bg-slate-900 text-white text-[11px] font-black flex items-center justify-center">
                    1
                  </span>
                  <h4 className="font-black text-xs sm:text-sm text-slate-900">
                    {isAr ? 'البنك والحساب ونوع واتجاه الحركة' : 'Bank, Account, Transaction Type & Direction'}
                  </h4>
                </div>
                {activeBank?.id && (
                  <span className="text-[11px] font-mono font-bold text-slate-500">
                    {isAr ? 'الرصيد:' : 'Bal:'}{' '}
                    <span className="text-slate-900 font-black">
                      {formatMoney(getAccountBookBalance(activeBank))} {activeBank.currency || 'EGP'}
                    </span>
                  </span>
                )}
              </div>

              {/* 1A: Branded Bank Name / Group Selector */}
              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                  {isAr ? 'المؤسسة المصرفية (البنك):' : 'Bank Institution (Group):'} *
                </label>
                {bankGroups.length <= 8 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {bankGroups.map((g) => {
                      const brand = resolveBankGroupBrand(g, bankConfig);
                      const isSelected = form.selectedBankGroup === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => handleSelectBankGroup(g)}
                          style={
                            isSelected
                              ? {
                                  backgroundColor: brand.secondaryColor,
                                  borderColor: brand.primaryColor,
                                  color: brand.textColor,
                                }
                              : undefined
                          }
                          className={`inline-flex items-center gap-2 ps-1.5 pe-3 py-1.5 rounded-2xl border text-xs font-extrabold transition cursor-pointer ${
                            isSelected
                              ? 'shadow-xs ring-2 ring-offset-1 ring-slate-900/15'
                              : 'bg-slate-50 hover:bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <BankGroupAvatar bankGroup={g} brandOverride={brand} size="xs" />
                          <span>{isAr ? brand.nameAr : brand.nameEn}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleSelectBankGroup('ALL')}
                      className={`px-3 py-1.5 rounded-2xl border text-[11px] font-bold transition cursor-pointer ${
                        form.selectedBankGroup === 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {isAr ? 'الكل' : 'All'}
                    </button>
                  </div>
                ) : (
                  <AdaptiveSelect
                    options={[
                      { value: 'ALL', label: isAr ? 'كل البنوك' : 'All Banks' },
                      ...bankGroups.map((g) => {
                        const br = resolveBankGroupBrand(g, bankConfig);
                        return { value: g, label: isAr ? br.nameAr : br.nameEn };
                      }),
                    ]}
                    value={form.selectedBankGroup}
                    onChange={handleSelectBankGroup}
                    placeholder={isAr ? 'اختر البنك...' : 'Select bank...'}
                    isAr={isAr}
                  />
                )}
              </div>

              {/* 1B: Account Selector (Current non-CPS on top) */}
              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                  {isAr ? 'الحساب البنكي (الحسابات الجارية العادية أولاً):' : '2. Bank Account (Current non-CPS prioritized on top):'} *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto pe-1">
                  {groupFilteredAccounts.map((acc) => {
                    const isPicked = form.bankAccountId === acc.id;
                    const natMeta = BANK_NATURE_MAP[acc.accountType || 'current'] || BANK_NATURE_MAP.current;
                    const grp = inferBankGroup(acc);
                    const brand = resolveBankGroupBrand(grp, bankConfig);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            bankAccountId: acc.id,
                            selectedBankGroup: p.selectedBankGroup === 'ALL' ? 'ALL' : grp,
                            chequeBookId: '',
                            feeManuallyEdited: false,
                            expectedManuallyEdited: false,
                          }))
                        }
                        className={`text-start p-2.5 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                          isPicked
                            ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20 shadow-2xs'
                            : 'bg-slate-50/70 hover:bg-white border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              style={{ backgroundColor: brand.primaryColor }}
                              className="h-2 w-2 rounded-full shrink-0"
                            />
                            <span className="font-extrabold text-[11px] text-slate-900 truncate">
                              {getAccountDisplayName(acc, isAr)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${natMeta.badgeClass}`}>
                              {isAr ? natMeta.labelAr : natMeta.labelEn}
                            </span>
                            {acc.isCps && (
                              <span className="text-[10px] font-black px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                CPS
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-slate-600 shrink-0">
                          {acc.currency || 'EGP'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 1C: Type of Transaction Alone + Smart Direction Toggle */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
                <div className="md:col-span-7">
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                    {isAr ? 'نوع الحركة البنكية:' : 'Transaction Type:'} *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {BANK_BASE_TRANX_CATEGORIES.map((cat) => {
                      const active = form.baseType === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleBaseTypeChange(cat.id)}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-slate-50 hover:bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {isAr ? cat.labelAr : cat.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="md:col-span-5">
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                    {isAr ? 'اتجاه التدفق النقدي:' : 'Direction:'}
                  </label>
                  {baseCat.allowDirectionToggle ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleDirectionChange('in')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-black transition cursor-pointer ${
                          form.direction === 'in'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        <ArrowDownLeft className="h-4 w-4" />
                        <span>{isAr ? 'وارد (+)' : 'Incoming (+)'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirectionChange('out')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-black transition cursor-pointer ${
                          form.direction === 'out'
                            ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50'
                        }`}
                      >
                        <ArrowUpRight className="h-4 w-4" />
                        <span>{isAr ? 'صادر (-)' : 'Outgoing (-)'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-black">
                      <Lock className="h-3.5 w-3.5" />
                      <span>{isAr ? 'صادر تلقائياً (-)' : 'Fixed Outflow (-)'}</span>
                    </div>
                  )}
                  <span className="text-[10px] font-bold text-slate-500 block mt-1">
                    {isAr ? typeMeta.labelAr : typeMeta.labelEn}
                  </span>
                </div>
              </div>
            </section>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 2: DOCUMENT DATA, AMOUNT, 3 DATES + DOC DATE & OWN ACCT */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-6 w-6 rounded-full bg-brand-600 text-white text-[11px] font-black flex items-center justify-center">
                    2
                  </span>
                  <h4 className="font-black text-xs sm:text-sm text-slate-900">
                    {isAr ? 'بيانات المستند والمبلغ والتواريخ' : 'Document Details, Amount & Date Schedule'}
                  </h4>
                </div>
                {rulePreview && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        feeAmount: String(rulePreview.feeAmount),
                        feeRuleSource: rulePreview.ruleSource,
                        expectedValueDate: rulePreview.expectedValueDate,
                        feeManuallyEdited: false,
                        expectedManuallyEdited: false,
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>
                      {isAr
                        ? `إعادة الحساب من قاعدة البنك (${rulePreview.ruleSource})`
                        : `Reset from Rule (${rulePreview.ruleSource})`}
                    </span>
                  </button>
                )}
              </div>

              {/* 2A: Amount, Fee, Ref # & Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isAr ? `المبلغ (${activeBank?.currency || 'EGP'}):` : `Amount (${activeBank?.currency || 'EGP'}):`} *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    readOnly={Boolean(activePreparedBatch)}
                    value={form.amount}
                    onChange={(e) => {
                      if (activePreparedBatch) return;
                      setForm((p) => ({ ...p, amount: e.target.value, feeManuallyEdited: false }));
                    }}
                    placeholder="0.00"
                    className={`w-full px-3 py-2 border rounded-xl font-mono font-black text-sm text-end focus:bg-white focus:ring-2 focus:ring-blue-500 ${
                      activePreparedBatch ? 'bg-slate-100 cursor-not-allowed' : 'bg-slate-50'
                    } ${
                      form.direction === 'in' ? 'border-emerald-300 text-emerald-800' : 'border-rose-300 text-rose-800'
                    }`}
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1 text-[11px] font-extrabold text-purple-800 mb-1">
                    <Coins className="h-3.5 w-3.5" />
                    <span>{isAr ? 'العمولة البنكية (.2):' : 'Bank Fee (.2):'}</span>
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="0"
                    step="0.01"
                    value={form.feeAmount}
                    onChange={(e) => setForm((p) => ({ ...p, feeAmount: e.target.value, feeManuallyEdited: true, feeRuleSource: 'manual' }))}
                    className="w-full px-3 py-2 bg-purple-50/60 border border-purple-200 rounded-xl font-mono font-black text-sm text-purple-900 text-end focus:bg-white focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isCheque
                      ? (isAr ? 'رقم الشيك:' : 'Cheque Number:')
                      : (isAr ? 'رقم المرجع / الإشعار:' : 'Document / Transfer Ref #:')}
                  </label>
                  <input
                    type="text"
                    value={form.refNumber}
                    onChange={(e) => setForm((p) => ({ ...p, refNumber: e.target.value, chequeSerial: e.target.value }))}
                    placeholder={isCheque ? 'e.g., 68096944' : 'Ref #'}
                    className={`w-full px-3 py-2 border rounded-xl font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 ${
                      needsRefForPromotion ? 'border-rose-400 bg-rose-50/70' : 'bg-slate-50 border-slate-200'
                    }`}
                  />
                  {needsRefForPromotion && (
                    <span className="text-[10px] font-extrabold text-rose-600 mt-1 block">
                      {isAr ? 'مطلوب إدخال رقم المرجع أو الشيك لتأكيد المسودة' : 'Reference or Cheque Serial # required to finalize Draft'}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    {isAr ? 'حالة التنفيذ:' : 'Clearing Status:'}
                  </label>
                  <BankStatusSelect
                    value={form.status}
                    onChange={(nextStatus) => {
                      setForm((p) => ({
                        ...p,
                        status: nextStatus,
                        valueDate:
                          nextStatus === 'done'
                            ? resolveDefaultDoneValueDate(p, cairoToday)
                            : '',
                      }));
                    }}
                    disabledStatusIds={
                      mode === 'edit' && Boolean(initialSeed?.status) && initialSeed.status !== 'draft'
                        ? ['draft']
                        : []
                    }
                    isAr={isAr}
                  />
                </div>
              </div>

              {/* 2B: Dates with Hover Tooltips */}
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <DateInfoLabel
                      label={isAr ? '١. تاريخ التسجيل (Posting)' : '1. Initiation / Posting Date'}
                      tooltip={
                        isAr
                          ? 'تاريخ تسجيل وإدخال الحركة أو تقديمها للبنك.'
                          : 'Date the transaction was initiated or submitted to the bank.'
                      }
                    />
                    <input
                      type="date"
                      required
                      value={form.postingDate}
                      onChange={(e) => setForm((p) => ({ ...p, postingDate: e.target.value, expectedManuallyEdited: false }))}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-[11px]"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٢. المتوقع (Expected Value)' : '2. Expected Value Date'}
                      tooltip={
                        isAr
                          ? 'تاريخ القيمة المتوقع محسوباً تلقائياً وفق قواعد البنك وأيام العمل (الأحد–الخميس).'
                          : 'Estimated clearing date calculated from bank fee/clearing rules and Egypt Sun–Thu working days.'
                      }
                    />
                    <input
                      type="date"
                      value={form.expectedValueDate}
                      onChange={(e) => setForm((p) => ({ ...p, expectedValueDate: e.target.value, expectedManuallyEdited: true }))}
                      className="w-full px-2.5 py-1.5 bg-amber-50/70 border border-amber-200 rounded-xl font-mono text-[11px] font-bold text-amber-900"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٣. التاريخ على المستند (Doc Date)' : '3. Date on Document'}
                      tooltip={
                        isAr
                          ? 'التاريخ المدون على الشيك أو إيصال التحويل أو الإيداع (ويُستخدم كأساس لحساب الاستحقاق للشيكات المؤجلة).'
                          : 'Date printed on the cheque, transfer slip, or deposit receipt (anchors clearing calculation for post-dated cheques).'
                      }
                    />
                    <input
                      type="date"
                      value={form.documentDate}
                      onChange={(e) => setForm((p) => ({ ...p, documentDate: e.target.value, expectedManuallyEdited: false }))}
                      className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-[11px] font-bold text-indigo-900"
                    />
                  </div>

                  <div>
                    <DateInfoLabel
                      label={isAr ? '٤. تاريخ القيمة الفعلي (Value)' : '4. Actual Value Date'}
                      tooltip={
                        isAr
                          ? 'التاريخ الفعلي لتأكيد وتنفيذ الحركة على كشف حساب البنك (يُفعل عند اختيار Done).'
                          : 'Actual date funds settled on the bank statement (active when Status is Done).'
                      }
                    />
                    <input
                      type="date"
                      disabled={form.status !== 'done'}
                      max={cairoToday}
                      required={form.status === 'done'}
                      value={form.valueDate}
                      onChange={(e) => setForm((p) => ({ ...p, valueDate: e.target.value }))}
                      className={`w-full px-2.5 py-1.5 rounded-xl font-mono text-[11px] font-bold disabled:opacity-45 ${
                        hasFutureDoneValueDate
                          ? 'bg-rose-50 border border-rose-400 text-rose-800'
                          : 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                      }`}
                    />
                    {hasFutureDoneValueDate && (
                      <p className="mt-1 text-[10px] font-extrabold text-rose-600">
                        {isAr
                          ? 'لا يمكن تحديد تاريخ قيمة مستقبلي لحركة منفذة (Done).'
                          : 'Value Date cannot be in the future for a Done transaction.'}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* 2C: Cheque Book Picker / Own-Account Transfer vs External Counterparty / Cash Safe */}
              {isCheque && accountChequeBooks.length > 0 && (
                <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-2xl grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-bold text-blue-900 mb-1">
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>{isAr ? 'دفتر الشيكات (اختياري):' : 'Cheque Book (Optional):'}</span>
                    </label>
                    <AdaptiveSelect
                      options={[
                        { value: '', label: isAr ? 'إدخال يدوي بدون ربط دفتر' : 'Manual serial' },
                        ...accountChequeBooks.map((bk) => ({
                          value: bk.id,
                          label: `${bk.fromSerial} → ${bk.toSerial}`,
                          sublabel: bk.id,
                        })),
                      ]}
                      value={form.chequeBookId}
                      onChange={(val) => setForm((p) => ({ ...p, chequeBookId: val }))}
                      placeholder={isAr ? 'اختر دفتر الشيكات...' : 'Select cheque book...'}
                      isAr={isAr}
                      className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-bold"
                    />
                  </div>
                  {availableChequeSerials.length > 0 && (
                    <div>
                      <label className="block text-[11px] font-bold text-blue-900 mb-1">
                        {isAr ? 'رقم ورقة الشيك المتاحة:' : 'Available Leaf Serial:'}
                      </label>
                      <AdaptiveSelect
                        options={[
                          { value: '', label: isAr ? 'اختر السيريال...' : 'Select serial...' },
                          ...availableChequeSerials.map((item) => ({
                            value: item.serial,
                            label: item.serial,
                            badgeText: item.used ? (isAr ? 'مستخدم' : 'Used') : '',
                            isLinked: item.used,
                            disabled: item.used,
                          })),
                        ]}
                        value={form.chequeSerial}
                        onChange={(val) => setForm((p) => ({ ...p, chequeSerial: val, refNumber: val || p.refNumber }))}
                        placeholder={isAr ? 'ابحث برقم الشيك...' : 'Search cheque serial...'}
                        isAr={isAr}
                        className="w-full px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-mono font-bold"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Unified Purpose / Counterparty & Transit Panel */}
              <div className="p-3.5 bg-cyan-50/40 border border-cyan-200/80 rounded-2xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-cyan-950">
                    <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-700" />
                    <span>{isAr ? 'الطرف المقابل / توجيه الحركة:' : 'Counterparty & Purpose:'}</span>
                  </span>
                  <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold gap-0.5">
                    {[
                      { id: 'supplier', label: isAr ? 'مورد' : 'Supplier', show: true },
                      { id: 'client', label: isAr ? 'عميل' : 'Client', show: true },
                      { id: 'own_transfer', label: isAr ? 'تحويل بين حساباتنا (.3)' : 'Own Bank (.3)', show: supportsOwnTransfer },
                      { id: 'cash_safe', label: isAr ? 'خزينة نقدية' : 'Cash Safe', show: isCashType },
                      { id: 'other_gl', label: isAr ? 'حساب فرعي / مصروف' : 'Leaf GL / Expense', show: true },
                    ]
                      .filter((t) => t.show)
                      .map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleSelectPurposeMode(tab.id)}
                          className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                            purposeMode === tab.id ? 'bg-slate-900 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                  </div>
                </div>

                {purposeMode === 'own_transfer' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-cyan-900 mb-1">
                        {isAr ? 'بنك حسابنا المقابل:' : 'Target / Source Own Bank:'} *
                      </label>
                      <AdaptiveSelect
                        required
                        options={[
                          { value: '', label: isAr ? 'كل بنوك الشركة' : 'All Company Banks' },
                          ...bankGroups.map((g) => ({ value: g, label: g })),
                        ]}
                        value={form.toOwnBankGroup}
                        onChange={(nextGrp) => {
                          const candidates = sortBankAccountsCurrentNonCpsFirst(
                            activeSortedBanks.filter((b) => b.id !== form.bankAccountId && (!nextGrp || inferBankGroup(b) === nextGrp))
                          );
                          setForm((p) => ({
                            ...p,
                            toOwnBankGroup: nextGrp,
                            toOwnAccountId: candidates[0]?.id || '',
                          }));
                        }}
                        placeholder={isAr ? 'اختر البنك...' : 'Select bank...'}
                        isAr={isAr}
                        className="w-full px-3 py-2 bg-white border border-cyan-300 rounded-xl font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-cyan-900 mb-1">
                        {isAr ? 'حسابنا المقابل (يولد سطر .3 تلقائياً):' : 'Own Account (auto-spawns .3 mirror):'} *
                      </label>
                      <AdaptiveSelect
                        required
                        options={[
                          { value: '', label: isAr ? 'اختر الحساب...' : 'Select own account...' },
                          ...ownTargetAccounts.map((b) => ({
                            value: b.id,
                            label: `${getAccountDisplayName(b, isAr)}${b.isCps ? ' [CPS]' : ''}`,
                            sublabel: `${inferBankGroup(b)} • ${b.currency || 'EGP'}`,
                          })),
                        ]}
                        value={form.toOwnAccountId}
                        onChange={(val) => setForm((p) => ({ ...p, toOwnAccountId: val }))}
                        placeholder={isAr ? 'اختر الحساب...' : 'Select own account...'}
                        isAr={isAr}
                        className="w-full px-3 py-2 bg-white border border-cyan-300 rounded-xl font-bold text-slate-900"
                      />
                    </div>
                  </div>
                )}

                {purposeMode === 'cash_safe' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-800 mb-1">
                        {isAr ? 'اختر الخزينة النقدية:' : 'Select Cash Safe:'} *
                      </label>
                      <AdaptiveSelect
                        required
                        options={[
                          { value: '', label: isAr ? 'اختر الخزينة...' : 'Select safe...' },
                          ...cashSafesList.filter((s) => !s.isDeleted).map((s) => ({
                            value: s.id,
                            label: isAr ? (s.nameAr || s.id) : (s.nameEn || s.nameAr || s.id),
                            sublabel: s.id,
                          })),
                        ]}
                        value={form.linkedSafeId}
                        onChange={(val) => setForm((p) => ({ ...p, linkedSafeId: val }))}
                        placeholder={isAr ? 'اختر الخزينة...' : 'Select safe...'}
                        isAr={isAr}
                        className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-xl font-bold text-slate-800"
                      />
                    </div>
                    <div className="flex items-end">
                      <div className="w-full px-3 py-2 bg-white/80 border border-emerald-200 rounded-xl text-[11px] font-bold text-emerald-900">
                        {isAr ? 'الحساب التلقائي:' : 'Auto GL:'}{' '}
                        <span className="font-mono">{accountingLinks?.cashSafesAccount?.primaryCode || '1020101'}</span> ↔{' '}
                        <span className="font-mono">{resolvedBankGlCode}</span>
                      </div>
                    </div>
                  </div>
                )}

                {(purposeMode === 'supplier' || purposeMode === 'client') && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-1">
                          {purposeMode === 'client' ? (isAr ? 'اختر العميل (حساب تحليلي):' : 'Select Client (Sub-Ledger):') : (isAr ? 'اختر المورد (حساب تحليلي):' : 'Select Supplier (Sub-Ledger):')} *
                        </label>
                        <SearchableSelect
                          options={partnerOptions}
                          value={form.partnerId}
                          onChange={(val) => {
                            const found = partnerOptions.find((o) => o.value === val);
                            setSelectedPreparedBatchId('');
                            let nextCounterCode = form.counterAccountCode;
                            if (mode === 'create') {
                              if (purposeMode === 'supplier') {
                                nextCounterCode =
                                  accountingLinks?.supplierAdvancesAccount?.primaryCode ||
                                  accountingLinks?.supplierAdvancesAccount?.code ||
                                  '1020407';
                              } else {
                                nextCounterCode =
                                  accountingLinks?.customerAdvancesAccount?.primaryCode ||
                                  accountingLinks?.customerAdvancesAccount?.code ||
                                  '2020205';
                              }
                            }
                            setForm((p) => ({
                              ...p,
                              partnerId: val || '',
                              partnerName: found?.label || '',
                              counterAccountCode: nextCounterCode,
                            }));
                          }}
                          placeholder={isAr ? 'ابحث بالاسم أو الكود...' : 'Search partner...'}
                          isAr={isAr}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'البنك المقابل (لتطبيق قواعد العمولات والمقاصة):' : 'Counterparty Bank (Fee Rules):'}
                        </label>
                        <AdaptiveSelect
                          options={[
                            { value: '', label: isAr ? 'نفس البنك / غير محدد' : 'Same Bank / None' },
                            ...counterpartyOptions.map((c) => ({
                              value: c.code,
                              label: isAr ? (c.nameAr || c.nameEn || c.code) : (c.nameEn || c.nameAr || c.code),
                              sublabel: c.code,
                            })),
                          ]}
                          value={form.counterpartyBankCode}
                          onChange={(val) => setForm((p) => ({ ...p, counterpartyBankCode: val, feeManuallyEdited: false, expectedManuallyEdited: false }))}
                          placeholder={isAr ? 'ابحث عن البنك المقابل...' : 'Search counterparty bank...'}
                          isAr={isAr}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-800"
                        />
                      </div>
                    </div>

                    {mode === 'create' && form.partnerId && (
                      <div className="bg-indigo-50/75 border border-indigo-200 rounded-xl p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                          <span>
                            {purposeMode === 'supplier'
                              ? isAr
                                ? `ربط بإذن سداد مُجهز من متابعة المستحقات (${matchingPreparedVouchers.length}):`
                                : `Link Prepared Payment Voucher (${matchingPreparedVouchers.length}):`
                              : isAr
                                ? `ربط بإذن تحصيل مُجهز من متابعة المستحقات (${matchingPreparedVouchers.length}):`
                                : `Link Prepared Collection Voucher (${matchingPreparedVouchers.length}):`}
                          </span>
                          {selectedPreparedBatchId && (
                            <button
                              type="button"
                              onClick={() => handleSelectPreparedBatch('')}
                              className="text-rose-700 hover:underline font-bold cursor-pointer"
                            >
                              {isAr ? 'فك الارتباط' : 'Unlink'}
                            </button>
                          )}
                        </div>
                        {matchingPreparedVouchers.length > 0 ? (
                          <select
                            value={selectedPreparedBatchId}
                            onChange={(e) => handleSelectPreparedBatch(e.target.value)}
                            className="w-full p-2 border border-indigo-300 rounded-lg text-xs font-bold bg-white"
                          >
                            <option value="">
                              {purposeMode === 'supplier'
                                ? isAr
                                  ? '-- بدون إذن مُجهز (يُرحّل كدفعة مقدمة 1020407) --'
                                  : '-- None (Record In-Advance on 1020407) --'
                                : isAr
                                  ? '-- بدون إذن مُجهز (يُرحّل كدفعة مقدمة 2020205) --'
                                  : '-- None (Record In-Advance on 2020205) --'}
                            </option>
                            {matchingPreparedVouchers.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.id} — {Number(b.netReleaseAmount || 0).toLocaleString()} EGP ({b.paymentDate})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="text-[10px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                            {purposeMode === 'supplier'
                              ? isAr
                                ? 'لا توجد أذون سداد مُجهزة لهذا المورد — ستُسجل كدفعة مقدمة (1020407) لحين ربطها بالاستلام المخزني من #dues_tracking.'
                                : 'No prepared vouchers — recorded as Supplier Advance (1020407) until linked to GRN in #dues_tracking.'
                              : isAr
                                ? 'لا توجد أذون تحصيل مُجهزة لهذا العميل — ستُسجل كدفعة مقدمة (2020205) لحين ربطها بالفواتير من #dues_tracking.'
                                : 'No prepared vouchers — recorded as Client Advance (2020205) until linked to invoices in #dues_tracking.'}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white/90 border border-slate-200 rounded-xl text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500 font-bold">{isAr ? 'حساب المراقبة المقابل:' : 'Control GL:'}</span>
                        <span className="font-mono font-black text-blue-800">{form.counterAccountCode || 'AUTO'}</span>
                        <span className="text-slate-600 font-bold truncate max-w-[220px]">
                          {(() => {
                            const acc = accountsByCode.get(String(form.counterAccountCode || '').trim());
                            return acc ? `— ${isAr ? (acc.nameAr || acc.nameEn) : (acc.nameEn || acc.nameAr)}` : '';
                          })()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowGlOverride((v) => !v)}
                        className="inline-flex items-center gap-1 text-indigo-700 hover:underline font-bold cursor-pointer"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        <span>{showGlOverride ? (isAr ? 'إخفاء التعديل' : 'Hide Override') : (isAr ? 'تغيير الحساب يدوياً' : 'Override GL')}</span>
                      </button>
                    </div>

                    {showGlOverride && (
                      <div>
                        <SearchableSelect
                          options={leafGlOptions}
                          value={form.counterAccountCode}
                          onChange={(val) => setForm((p) => ({ ...p, counterAccountCode: val || '' }))}
                          placeholder={isAr ? 'اختر حساباً فرعياً فقط...' : 'Select leaf GL sub-account...'}
                          isAr={isAr}
                        />
                      </div>
                    )}
                  </div>
                )}

                {purposeMode === 'other_gl' && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowOtherGlRouting((v) => !v)}
                      className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <span>
                        {isAr
                          ? 'التوجيه المحاسبي وشهر الاستحقاق (اختياري — يُرحّل تلقائياً إلى 1020499 للمحاسبين)'
                          : 'Accounting & Period Routing (Optional — defaults to 1020499 Pending GL)'}
                      </span>
                      <ChevronDown className={`w-4 h-4 transition ${showOtherGlRouting ? 'rotate-180' : ''}`} />
                    </button>
                    {showOtherGlRouting && (
                      <div className="p-3 border-t border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-700 mb-1">
                            {isAr ? 'الحساب المحاسبي الفرعي المقابل:' : 'Counter Leaf GL Sub-Account:'}
                          </label>
                          <SearchableSelect
                            options={leafGlOptions}
                            value={form.counterAccountCode}
                            onChange={(val) => setForm((p) => ({ ...p, counterAccountCode: val || '' }))}
                            placeholder={isAr ? 'معلق (1020499)' : 'Pending (1020499)'}
                            isAr={isAr}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? 'مركز التكلفة (اختياري):' : 'Cost Center (Optional):'}
                          </label>
                          <SearchableSelect
                            options={costCenterOptions}
                            value={form.costCenterId}
                            onChange={(val) => setForm((p) => ({ ...p, costCenterId: val || '' }))}
                            placeholder={isAr ? 'اختر مركز التكلفة...' : 'Select cost center...'}
                            isAr={isAr}
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? 'شهر الاستحقاق المحاسبي (P&L):' : 'Accounting Month (P&L):'}
                          </label>
                          <input
                            type="month"
                            value={form.accountingMonth || bankAccountingMonth}
                            onChange={(e) => {
                              setBankAccountingMonth(e.target.value);
                              setForm((p) => ({ ...p, accountingMonth: e.target.value }));
                            }}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* SECTION 3: ATTACHMENTS, NOTES & OTHER ACCOUNTING FIELDS         */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                <span className="h-6 w-6 rounded-full bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center">
                  3
                </span>
                <h4 className="font-black text-xs sm:text-sm text-slate-900">
                  {isAr ? 'المرفقات والملاحظات والحقول المحاسبية' : 'Attachments, Notes & Accounting Details'}
                </h4>
              </div>

              {/* Notes + Attachments */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-7">
                  <label className="flex items-center gap-1 text-[11px] font-extrabold text-slate-700 mb-1">
                    <FileText className="h-3.5 w-3.5 text-slate-400" />
                    <span>{isAr ? 'الملاحظات والبيان التفصيلي (إلزامي) *:' : 'Notes & Description (Mandatory) *:'}</span>
                  </label>
                  <textarea
                    rows={3}
                    required={resolvedTranxType !== 'fees'}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder={isAr ? 'اكتب تفاصيل الحركة، المستفيد، أو أرقام الفواتير...' : 'Enter transaction memo, payee details, or invoice references...'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="md:col-span-5 flex flex-col justify-between space-y-2">
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-extrabold text-slate-700 mb-1">
                      <Paperclip className="h-3.5 w-3.5 text-blue-600" />
                      <span>{isAr ? 'المستندات والمرفقات (صور / PDF):' : 'Supporting Attachments (Image / PDF):'}</span>
                    </label>
                    <SplitUploadQrButton
                      isAr={isAr}
                      multiple
                      accept="image/*,.pdf"
                      isUploading={isUploading}
                      label={isAr ? 'إرفاق صورة الشيك أو الإشعار' : 'Attach Cheque / Bank Slip'}
                      sessionLabel={isAr ? 'مرفقات الحركة البنكية' : 'Bank Transaction Attachments'}
                      currentUser={currentUser}
                      onFilesSelect={(files) => handleUploadFiles({ target: { files, value: '' } })}
                      className="w-full"
                    />
                    {uploadError && <p className="text-[11px] font-bold text-rose-600 mt-1">{uploadError}</p>}
                  </div>

                  {form.attachments?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {form.attachments.map((att, idx) => (
                        <div
                          key={idx}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-200 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() => onPreviewAttachment(att)}
                            className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline cursor-pointer"
                          >
                            <Eye className="h-3 w-3" />
                            <span className="max-w-[120px] truncate">{att.name || `File ${idx + 1}`}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setForm((p) => ({
                                ...p,
                                attachments: p.attachments.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-rose-500 hover:text-rose-700 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl">
                  <input
                    type="checkbox"
                    checked={form.isTaxOfficial}
                    onChange={(e) => setForm((p) => ({ ...p, isTaxOfficial: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span className="text-[11px] font-bold text-slate-800">
                    {isAr ? 'قيد قياسي (Standard)' : 'Standard Ledger Entry'}
                  </span>
                </label>
              </div>
            </section>

            {/* Collapsible Compact 2-Line Live JE Preview Bar (default collapsed) */}
            {jePreviewData.amt > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => setShowJePreview((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-50/80 hover:bg-slate-100/80 transition cursor-pointer text-[11px]"
                >
                  <div className="flex items-center gap-2 font-extrabold text-slate-800">
                    <BookOpen className="h-3.5 w-3.5 text-blue-600" />
                    <span>{isAr ? 'معاينة القيد المحاسبي التلقائي (DR / CR)' : 'Live Double-Entry JE Preview (DR / CR)'}</span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-800 font-mono text-[10px]">
                      {jePreviewData.stages.length} {isAr ? 'قيود' : 'JE(s)'} • {formatMoney(jePreviewData.amt)}
                    </span>
                  </div>
                  {showJePreview ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
                </button>
                {showJePreview && (
                  <div className="p-3 space-y-2.5 border-t border-slate-200 bg-white">
                    {jePreviewData.stages.length === 0 ? (
                      <div className={`px-3 py-2.5 rounded-xl border text-[11px] font-bold ${
                        form.status === 'expected'
                          ? 'bg-sky-50 border-sky-200 text-sky-900'
                          : form.status === 'draft'
                          ? 'bg-purple-50 border-purple-200 text-purple-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}>
                        {form.status === 'expected'
                          ? (isAr
                              ? 'حالة «متوقع» هي تخطيط تقديري غير ملزم: 0 قيود محاسبية و0 أثر على الرصيد الفعلي (تظهر في توقعات التدفق فقط).'
                              : 'Expected (Non-Binding Forecast): 0 GL entries and 0 actual balance impact (planning forecast only).')
                          : form.status === 'draft'
                          ? (isAr
                              ? 'حالة «مسودة»: لا يتم إنشاء قيود محاسبية حتى اعتماد الحركة إلى «معلق Not Yet» أو «منفذ Done».'
                              : 'Draft: No GL entries are posted until promoted to Not Yet (Notes) or Done (Bank Settlement).')
                          : (isAr
                              ? 'لا يُنشأ قيد محاسبي لهذه الحالة أو النوع حتى التنفيذ الفعلي (Done).'
                              : 'No immediate GL entry generated until cleared to Done.')}
                      </div>
                    ) : jePreviewData.stages.map((st) => (
                      <div key={st.key} className="space-y-1">
                        <div className="text-[10px] font-extrabold text-slate-500">{st.title}</div>
                        <div className="border border-slate-200 rounded-xl overflow-hidden text-[11px]">
                          {st.lines.map((ln, idx) => (
                            <div
                              key={idx}
                              className={`px-3 py-1.5 flex items-center justify-between gap-2 ${idx > 0 ? 'border-t border-slate-100' : ''}`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${ln.dr > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-indigo-50 text-indigo-700'}`}>
                                  {ln.dr > 0 ? 'DR' : 'CR'}
                                </span>
                                <span className="font-mono font-bold text-slate-900">{ln.code}</span>
                                <span className="font-bold text-slate-700 truncate">{ln.name}</span>
                                {ln.sub && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-[10px] truncate max-w-[160px]">
                                    {ln.sub}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono font-black text-slate-900 shrink-0">
                                {formatMoney(ln.dr > 0 ? ln.dr : ln.cr)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <span className="text-[11px] font-bold text-slate-500 hidden sm:inline">
              {activeBank?.id ? `${inferBankGroup(activeBank)} • ${getAccountDisplayName(activeBank, isAr)}` : ''}
            </span>
            <div className="flex flex-wrap items-center gap-2 ms-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              {form.direction === 'out' && !form.isOwnTransfer && (
                <button
                  type="submit"
                  onClick={() => {
                    submitIntentRef.current = 'save_and_print';
                  }}
                  disabled={
                    isSaving ||
                    isUploading ||
                    !form.bankAccountId ||
                    !(Number(form.amount) > 0) ||
                    needsRefForPromotion ||
                    (form.status === 'done' && (!form.valueDate || hasFutureDoneValueDate))
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 border-2 border-slate-800 font-extrabold text-xs shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Printer className="h-4 w-4 text-blue-600" />
                  <span>{isAr ? 'حفظ وطباعة السند' : 'Save & Print Voucher'}</span>
                </button>
              )}
              {(() => {
                let blockReason = '';
                if (!form.bankAccountId) blockReason = isAr ? 'اختر الحساب البنكي أولاً' : 'Select a bank account';
                else if (!(Number(form.amount) > 0)) blockReason = isAr ? 'أدخل مبلغاً أكبر من صفر' : 'Enter amount > 0';
                else if (needsRefForPromotion) blockReason = isAr ? 'أدخل رقم المرجع / الشيك' : 'Add reference / cheque #';
                else if (form.isOwnTransfer && !form.toOwnAccountId) blockReason = isAr ? 'اختر الحساب المحوّل إليه' : 'Select target own account';
                else if (form.status === 'done' && !form.valueDate) blockReason = isAr ? 'حدد تاريخ الاستحقاق الفعلي' : 'Set value date for Done';
                else if (form.status === 'done' && hasFutureDoneValueDate) blockReason = isAr ? 'تاريخ التنفيذ الفعلي لا يكون مستقبلياً' : 'Value date cannot be in future';
                return blockReason ? (
                  <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                    {blockReason}
                  </span>
                ) : null;
              })()}
              <button
                type="submit"
                onClick={() => {
                  submitIntentRef.current = 'save';
                }}
                disabled={
                  isSaving ||
                  isUploading ||
                  !form.bankAccountId ||
                  !(Number(form.amount) > 0) ||
                  needsRefForPromotion ||
                  (form.isOwnTransfer && !form.toOwnAccountId) ||
                  (form.status === 'done' && (!form.valueDate || hasFutureDoneValueDate))
                }
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-extrabold text-xs shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="h-4 w-4" />}
                <span>{mode === 'edit' ? (isAr ? 'حفظ التعديلات' : 'Save Changes') : (isAr ? 'ترحيل الحركة' : 'Post Transaction')}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
      {payrollChipsOpen && (
        <PayrollChipsPickerModal
          isOpen={payrollChipsOpen}
          onClose={() => setPayrollChipsOpen(false)}
          mode="disburse"
          initialChannel="bank"
          initialBankAccountId={form.bankAccountId || ''}
          lockChannel={true}
          bankAccounts={banksList || []}
          onSuccess={() => {
            setPayrollChipsOpen(false);
            onClose();
          }}
        />
      )}
    </div>,
    document.body
  );
}
