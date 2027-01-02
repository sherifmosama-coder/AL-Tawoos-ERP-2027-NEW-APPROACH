import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getScopedHashParams, syncTabHashParams } from '../../utils/urlRouting';
import HairlineEmptyState from '../HairlineEmptyState';
import {
  Plus,
  Sparkles,
  Search,
  Calendar,
  Landmark,
  Scale,
  History,
  Edit2,
  MoreVertical,
  Lock,
  Unlock,
  RotateCcw,
  Maximize2,
  Paperclip,
  ArrowLeftRight,
  ArrowDownLeft,
  ArrowUpRight,
  Receipt,
  Printer,
  AlertCircle,
  X
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../firebase';
import {
  BANK_JOURNAL_TRANX_TYPES,
  BANK_TX_STATUS_MAP,
  inferBankGroup,
  resolveBankGroupBrand,
  resolveBankInstitutionLabel,
  getAccountDisplayName,
  resolveBankTxTargetDisplay,
  stripTargetFromBankDescription,
  resolveBankTxDirectionAndShortType
} from '../../utils/bankEngine';
import {
  isSupplierBankPayment,
  isClientBankReceipt,
  resolveTxUnallocatedAmount,
} from '../../utils/duesSyncHelpers';
import BankGroupAvatar from './BankGroupAvatar';
import BankJournalInlineRow from './BankJournalInlineRow';
import BankTransactionModal from './BankTransactionModal';
import BankSmartChipPopover from './BankSmartChipPopover';
import BankTxAuditModal from './BankTxAuditModal';
import AttachmentViewerModal from '../AttachmentViewerModal';
import SearchableSelect from '../SearchableSelect';
import AdaptiveSelect from './AdaptiveSelect';
import BankStatusIcon from './BankStatusIcon';
import BankStatusSelect from './BankStatusSelect';
import FilterToggleButton from '../FilterToggleButton';
import SupplierPaymentPrintSlip from '../SupplierPaymentPrintSlip';
import { canAccessAction } from '../../config/appArchitecture';
import { RowCommentButton } from '../comments';
import { useRecordDeepLinkTarget } from '../../hooks/useRecordDeepLinkTarget';
import { useNotification } from '../../context/NotificationContext';

export default function BankTransactionsJournal({
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  accountsList = [],
  clientsList = [],
  suppliersList = [],
  cashSafesList = [],
  costCentersList = [],
  accountingLinks = {},
  currentUser = {},
  permissions = {},
  initialAccountFilter = 'all',
  onClearInitialAccount = () => {},
  initialFilterSeed = null,
  onClearInitialFilterSeed = () => {},
  reconciliationContext = null, // { bankAccountId, periodStart, periodEnd, addTriggerSeq }
  isAr = true,
}) {
  const { showToast } = useNotification();
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const canCreateBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canCreateBankTx', currentUser);
  const canEditBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canEditBankTx', currentUser);
  const canMarkRevised = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canMarkRevised', currentUser);
  const canReverseOrCancelBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canReverseOrCancelBankTx', currentUser);
  const canViewBankAudit = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canViewBankAudit', currentUser);

  // Filters
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [accountFilter, setAccountFilter] = useState(initialAccountFilter || 'all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'pending' | 'done' | 'cancelled_rejected'
  const [typeFilter, setTypeFilter] = useState('all');
  const [revisedFilter, setRevisedFilter] = useState('all'); // 'all' | 'revised' | 'unrevised'
  const [dateField, setDateField] = useState('postingDate'); // 'postingDate' | 'expectedValueDate' | 'valueDate'
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  useEffect(() => {
    if (initialAccountFilter && initialAccountFilter !== 'all') {
      setAccountFilter(initialAccountFilter);
      onClearInitialAccount();
    }
  }, [initialAccountFilter, onClearInitialAccount]);

  useEffect(() => {
    if (!initialFilterSeed) return;
    if (initialFilterSeed.accountId) setAccountFilter(initialFilterSeed.accountId);
    if (initialFilterSeed.dateField) setDateField(initialFilterSeed.dateField);
    if (initialFilterSeed.startDate !== undefined) setStartDate(initialFilterSeed.startDate || '');
    if (initialFilterSeed.endDate !== undefined) setEndDate(initialFilterSeed.endDate || '');
    if (initialFilterSeed.statusFilter) setStatusFilter(initialFilterSeed.statusFilter);
    onClearInitialFilterSeed();
  }, [initialFilterSeed, onClearInitialFilterSeed]);

  // Inline / Modal / Popover / Audit States (declared above all useEffects to avoid TDZ)
  const [isAddingInline, setIsAddingInline] = useState(false);
  const [editingInlineId, setEditingInlineId] = useState(null);
  const [fullModalState, setFullModalState] = useState({ isOpen: false, mode: 'create', seed: null });
  const [activePopover, setActivePopover] = useState({ anchorRect: null, chipType: null, txId: null });
  const [auditModalTxId, setAuditModalTxId] = useState(null);
  const [overflowMenu, setOverflowMenu] = useState({ txId: null, rect: null });
  const [reverseModal, setReverseModal] = useState({ tx: null, targetStatus: 'cancelled', reason: '' });
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [previewRecordAttachments, setPreviewRecordAttachments] = useState([]);
  const [printVoucherTx, setPrintVoucherTx] = useState(null);
  const [pendingPrintTxId, setPendingPrintTxId] = useState(() => {
    if (typeof window !== 'undefined' && window.__appPrintBankTxId) {
      const id = window.__appPrintBankTxId;
      delete window.__appPrintBankTxId;
      return id;
    }
    const hp = getScopedHashParams(['banks']);
    const pv = hp.get('printVoucher');
    return pv === '1' || pv === 'true' ? (hp.get('recordId') || '') : '';
  });
  const [highlightedTxId, setHighlightedTxId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const rowRefs = useRef({});
  const menuRef = useRef(null);

  useRecordDeepLinkTarget({
    routeTabId: 'banks',
    extraIdParams: ['id'],
    loading: false,
    hasRecord: (id) => bankTransactions.some((t) => t.id === id),
    onRevealRecord: (id) => {
      const hadFilters = Boolean(
        accountFilter !== 'all' ||
          groupFilter !== 'all' ||
          statusFilter !== 'all' ||
          typeFilter !== 'all' ||
          revisedFilter !== 'all' ||
          startDate ||
          endDate ||
          searchTerm.trim()
      );
      setAccountFilter('all');
      setGroupFilter('all');
      setStatusFilter('all');
      setTypeFilter('all');
      setRevisedFilter('all');
      setStartDate('');
      setEndDate('');
      setSearchTerm('');
      setHighlightedTxId(id);
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار الحركة البنكية' : 'Filters cleared to show the target bank transaction', 'info');
      }
    },
    onNotFound: (id) => {
      showToast?.(
        isAr ? `الحركة البنكية (${id}) غير موجودة` : `Bank transaction (${id}) was not found`,
        'warning'
      );
    },
  });

  useEffect(() => {
    const focusTx = (targetId) => {
      if (!targetId) return;
      setAccountFilter('all');
      setGroupFilter('all');
      setStatusFilter('all');
      setTypeFilter('all');
      setSearchTerm('');
      setHighlightedTxId(targetId);
      setTimeout(() => {
        rowRefs.current[targetId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    };
    if (typeof window !== 'undefined' && window.__appFocusBankTxId) {
      const id = window.__appFocusBankTxId;
      delete window.__appFocusBankTxId;
      focusTx(id);
    }
    const handler = (evt) => {
      const id = evt?.detail?.txId;
      if (id) {
        if (typeof window !== 'undefined') delete window.__appFocusBankTxId;
        focusTx(id);
        if (evt?.detail?.printVoucher) {
          setPendingPrintTxId(id);
        }
      }
    };
    window.addEventListener('app_focus_bank_tx', handler);
    return () => window.removeEventListener('app_focus_bank_tx', handler);
  }, []);

  useEffect(() => {
    if (!pendingPrintTxId || !Array.isArray(bankTransactions) || bankTransactions.length === 0) return;
    const found = bankTransactions.find((t) => t.id === pendingPrintTxId);
    if (!found) return;
    setPrintVoucherTx(found);
    setPendingPrintTxId('');
  }, [pendingPrintTxId, bankTransactions]);

  useEffect(() => {
    if (!reconciliationContext?.bankAccountId) return;
    setAccountFilter(reconciliationContext.bankAccountId);
    setGroupFilter('all');
  }, [reconciliationContext?.bankAccountId]);

  const lastHandledAddSeqRef = useRef(0);
  useEffect(() => {
    const seq = Number(reconciliationContext?.addTriggerSeq || 0);
    if (!seq || seq === lastHandledAddSeqRef.current) return;
    lastHandledAddSeqRef.current = seq;
    setIsAddingInline(false);
    setEditingInlineId(null);
    setFullModalState({
      isOpen: true,
      mode: 'create',
      seed: {
        bankAccountId: reconciliationContext.bankAccountId || '',
        postingDate: reconciliationContext.periodEnd || new Date().toISOString().slice(0, 10),
        expectedValueDate: reconciliationContext.periodEnd || new Date().toISOString().slice(0, 10),
        valueDate: reconciliationContext.periodEnd || new Date().toISOString().slice(0, 10),
        status: 'done',
      },
    });
  }, [
    reconciliationContext?.addTriggerSeq,
    reconciliationContext?.bankAccountId,
    reconciliationContext?.periodEnd,
  ]);

  useEffect(() => {
    if (!overflowMenu.txId) return undefined;
    const closeMenu = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOverflowMenu({ txId: null, rect: null });
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOverflowMenu({ txId: null, rect: null });
    };
    document.addEventListener('mousedown', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [overflowMenu.txId]);

  const showFeedback = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback({ type: '', text: '' }), 4500);
  };

  const banksMap = useMemo(() => {
    const m = new Map();
    banksList.forEach((b) => m.set(b.id, b));
    return m;
  }, [banksList]);

  const cashSafesMap = useMemo(() => {
    const m = new Map();
    (cashSafesList || []).forEach((s) => {
      if (s?.id) m.set(s.id, s);
    });
    return m;
  }, [cashSafesList]);

  const accountsByCode = useMemo(() => {
    const m = new Map();
    (accountsList || []).forEach((a) => {
      const code = String(a?.code || a?.id || '').trim();
      if (code) m.set(code, a);
    });
    return m;
  }, [accountsList]);

  const bankGroups = useMemo(() => {
    return Array.from(new Set(banksList.map((b) => inferBankGroup(b)))).sort();
  }, [banksList]);

  const accountSelectOptions = useMemo(() => {
    return [
      { value: 'all', label: isAr ? 'كل الحسابات البنكية' : 'All Bank Accounts', sublabel: `${banksList.length}` },
      ...banksList.map((b) => ({
        value: b.id,
        label: getAccountDisplayName(b, isAr),
        sublabel: `${resolveBankInstitutionLabel(inferBankGroup(b), bankConfig, isAr)} • ${b.currency || 'EGP'}`,
      })),
    ];
  }, [banksList, isAr]);

  const filteredTxs = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return (bankTransactions || []).filter((tx) => {
      if (!tx || tx.isDeleted) return false;
      if (accountFilter !== 'all' && tx.bankAccountId !== accountFilter) return false;
      if (groupFilter !== 'all') {
        const bObj = banksMap.get(tx.bankAccountId);
        const grp = inferBankGroup(bObj || { bankGroup: tx.bankGroup });
        if (grp !== groupFilter) return false;
      }
      if (statusFilter === 'pending' && !['not_yet', 'expected'].includes(tx.status)) return false;
      if (statusFilter === 'cancelled_rejected' && !['cancelled', 'rejected'].includes(tx.status)) return false;
      if (
        ['draft', 'not_yet', 'expected', 'done', 'cancelled', 'rejected'].includes(statusFilter) &&
        tx.status !== statusFilter
      ) {
        return false;
      }
      if (typeFilter !== 'all' && tx.tranxType !== typeFilter) return false;
      if (revisedFilter === 'revised' && !tx.isRevised) return false;
      if (revisedFilter === 'unrevised' && tx.isRevised) return false;

      if (startDate || endDate) {
        const targetDate = String(tx[dateField] || tx.postingDate || '');
        if (startDate && targetDate < startDate) return false;
        if (endDate && targetDate > endDate) return false;
      }

      if (q) {
        const hay = `${tx.id || ''} ${tx.description || ''} ${tx.refNumber || ''} ${tx.chequeSerial || ''} ${tx.bankAccountNameAr || ''} ${tx.bankAccountNameEn || ''} ${tx.counterpartyBankCode || ''} ${tx.partnerName || ''} ${tx.counterAccountCode || ''} ${tx.counterAccountNameAr || ''} ${tx.toOwnAccountNameAr || ''} ${tx.linkedSafeNameAr || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    bankTransactions,
    accountFilter,
    groupFilter,
    statusFilter,
    typeFilter,
    revisedFilter,
    dateField,
    startDate,
    endDate,
    searchTerm,
    banksMap,
  ]);

  const draftCount = useMemo(() => {
    return (bankTransactions || []).filter((tx) => {
      if (!tx || tx.isDeleted) return false;
      if (tx.status !== 'draft') return false;
      if (accountFilter !== 'all' && tx.bankAccountId !== accountFilter) return false;
      if (groupFilter !== 'all') {
        const bObj = banksMap.get(tx.bankAccountId);
        if (inferBankGroup(bObj || { bankGroup: tx.bankGroup }) !== groupFilter) return false;
      }
      return true;
    }).length;
  }, [bankTransactions, accountFilter, groupFilter, banksMap]);

  const kpis = useMemo(() => {
    let clearedIn = 0;
    let clearedOut = 0;
    let pendingIn = 0;
    let pendingOut = 0;
    let feesTotal = 0;

    filteredTxs.forEach((tx) => {
      const deb = Number(tx.debit) || 0;
      const cred = Number(tx.credit) || 0;
      if (tx.status === 'done') {
        clearedIn += deb;
        clearedOut += cred;
      } else if (tx.status === 'not_yet' || tx.status === 'expected') {
        pendingIn += deb;
        pendingOut += cred;
      }
      if (tx.linkKind === 'fee' || tx.tranxType === 'fees') {
        feesTotal += cred;
      }
    });

    return {
      clearedIn,
      clearedOut,
      clearedNet: clearedIn - clearedOut,
      pendingNet: pendingIn - pendingOut,
      feesTotal,
    };
  }, [filteredTxs]);

  const formatMoney = (n) =>
    Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const handleCreateTx = async (payload, opts = {}) => {
    setIsSaving(true);
    try {
      const fn = httpsCallable(functions, 'financePostBankTransaction');
      const res = await fn({ transaction: payload, currentUser });
      const newTxId = res.data?.txId;
      setIsAddingInline(false);
      setFullModalState({ isOpen: false, mode: 'create', seed: null });
      showFeedback('success', isAr ? `تم ترحيل الحركة البنكية (${newTxId}) بنجاح ✓` : `Posted bank transaction (${newTxId}) ✓`);
      if (opts?.openPrintAfterSave && newTxId) {
        setPrintVoucherTx({
          ...payload,
          id: newTxId,
          status: res.data?.status || payload.status,
        });
      }
    } catch (err) {
      console.error('Create bank tx error:', err);
      showFeedback('error', err.message || 'Failed to post bank transaction');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdateTx = async (txId, patch, reason = '', opts = {}) => {
    setIsSaving(true);
    try {
      const fn = httpsCallable(functions, 'financeUpdateBankTransaction');
      await fn({ txId, patch, reason, currentUser });
      setEditingInlineId(null);
      setFullModalState({ isOpen: false, mode: 'create', seed: null });
      setActivePopover({ anchorRect: null, chipType: null, txId: null });
      showFeedback('success', isAr ? `تم تحديث الحركة (${txId}) وتسجيل التعديل ✓` : `Updated ${txId} with audit log ✓`);
      if (opts?.openPrintAfterSave && txId) {
        const existing = bankTransactions.find((t) => t.id === txId) || {};
        setPrintVoucherTx({ ...existing, ...patch, id: txId });
      }
    } catch (err) {
      console.error('Update bank tx error:', err);
      showFeedback('error', err.message || 'Failed to update bank transaction');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleRevised = async (tx) => {
    if (!canMarkRevised) return;
    setIsSaving(true);
    try {
      const fn = httpsCallable(functions, 'financeToggleBankTxRevised');
      await fn({ txId: tx.id, isRevised: !tx.isRevised, currentUser });
    } catch (err) {
      showFeedback('error', err.message || 'Failed to toggle revised');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReverse = async (e) => {
    e.preventDefault();
    if (!reverseModal.tx || !reverseModal.reason.trim()) return;
    setIsSaving(true);
    try {
      const fn = httpsCallable(functions, 'financeReverseBankTransaction');
      await fn({
        txId: reverseModal.tx.id,
        targetStatus: reverseModal.targetStatus,
        reason: reverseModal.reason.trim(),
        currentUser,
      });
      setReverseModal({ tx: null, targetStatus: 'cancelled', reason: '' });
      showFeedback('success', isAr ? 'تم إلغاء وعكس الحركة البنكية بنجاح ✓' : 'Transaction cancelled & reversed ✓');
    } catch (err) {
      showFeedback('error', err.message || 'Failed to reverse transaction');
    } finally {
      setIsSaving(false);
    }
  };

  const handleJumpToTx = (targetId) => {
    if (!targetId) return;
    setHighlightedTxId(targetId);
    const el = rowRefs.current[targetId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setTimeout(() => setHighlightedTxId(null), 3500);
  };

  const activePopoverTx = useMemo(
    () => bankTransactions.find((t) => t.id === activePopover.txId) || null,
    [bankTransactions, activePopover.txId]
  );

  const auditModalTx = useMemo(
    () => bankTransactions.find((t) => t.id === auditModalTxId) || null,
    [bankTransactions, auditModalTxId]
  );

  const overflowTx = useMemo(
    () => bankTransactions.find((t) => t.id === overflowMenu.txId) || null,
    [bankTransactions, overflowMenu.txId]
  );

  return (
    <div className="space-y-4">
      {feedback.text && (
        <div
          className={`px-4 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback({ type: '', text: '' })} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact Summary Strip (hidden in compact reconciliation panel) */}
      {!reconciliationContext && (
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs">
          <span className="text-[10px] font-bold text-slate-500 block">{isAr ? 'الوارد المنفذ (Done)' : 'Cleared Inflows'}</span>
          <span className="font-mono font-black text-sm text-emerald-700">+{formatMoney(kpis.clearedIn)}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs">
          <span className="text-[10px] font-bold text-slate-500 block">{isAr ? 'الصادر المنفذ (Done)' : 'Cleared Outflows'}</span>
          <span className="font-mono font-black text-sm text-rose-700">-{formatMoney(kpis.clearedOut)}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs">
          <span className="text-[10px] font-bold text-slate-500 block">{isAr ? 'صافي المنفذ' : 'Cleared Net'}</span>
          <span className={`font-mono font-black text-sm ${kpis.clearedNet >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
            {formatMoney(kpis.clearedNet)}
          </span>
        </div>
        <div className="bg-white border border-amber-200/80 rounded-2xl p-3 shadow-2xs">
          <span className="text-[10px] font-bold text-amber-700 block">{isAr ? 'صافي المعلق / المتوقع' : 'Pending / Expected Net'}</span>
          <span className="font-mono font-black text-sm text-amber-800">{formatMoney(kpis.pendingNet)}</span>
        </div>
        <div className="bg-white border border-purple-200/80 rounded-2xl p-3 shadow-2xs">
          <span className="text-[10px] font-bold text-purple-700 block">{isAr ? 'إجمالي العمولات البنكية' : 'Bank Fees Total'}</span>
          <span className="font-mono font-black text-sm text-purple-800">{formatMoney(kpis.feesTotal)}</span>
        </div>
      </div>
      )}

      {/* Action & Collapsible Filter Ribbon */}
      {(() => {
        const journalFilterCount = [
          searchTerm.trim() !== '',
          accountFilter !== 'all',
          groupFilter !== 'all',
          statusFilter !== 'all',
          typeFilter !== 'all',
          revisedFilter !== 'all',
          Boolean(startDate || endDate),
        ].filter(Boolean).length;

        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {draftCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter((prev) => (prev === 'draft' ? 'all' : 'draft'))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-black transition cursor-pointer ${
                      statusFilter === 'draft'
                        ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                        : 'bg-violet-50 hover:bg-violet-100 text-violet-800 border-violet-300 border-dashed'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
                    <span>
                      {isAr
                        ? `${draftCount} مسودة بانتظار المراجعة`
                        : `${draftCount} Draft${draftCount > 1 ? 's' : ''} Needs Review`}
                    </span>
                  </button>
                )}

                {journalFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      if (!reconciliationContext) {
                        setAccountFilter('all');
                        setGroupFilter('all');
                      }
                      setStatusFilter('all');
                      setTypeFilter('all');
                      setRevisedFilter('all');
                      setStartDate('');
                      setEndDate('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ms-auto">
                <FilterToggleButton
                  isOpen={isFiltersOpen}
                  onClick={() => setIsFiltersOpen((prev) => !prev)}
                  activeCount={journalFilterCount}
                  isAr={isAr}
                />

                {canCreateBankTx && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingInlineId(null);
                        setIsAddingInline(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-extrabold transition cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isAr ? '+ سطر سريع' : '+ Quick Row'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullModalState({ isOpen: true, mode: 'create', seed: null })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isAr ? '+ قيد بنكي كامل' : '+ Full Entry'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {isFiltersOpen && (
              <div className="pt-2.5 border-t border-slate-100 space-y-2.5 animate-in fade-in duration-150">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder={isAr ? 'بحث بالرقم، البيان، الشيك، الطرف...' : 'Search ID, memo, cheque #, partner...'}
                      className="w-full ps-8 pe-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>

                  {!reconciliationContext && (
                    <>
                      <div className="w-56 text-xs">
                        <SearchableSelect
                          options={accountSelectOptions}
                          value={accountFilter}
                          onChange={(val) => setAccountFilter(val || 'all')}
                          placeholder={isAr ? 'كل الحسابات' : 'All Accounts'}
                          isAr={isAr}
                        />
                      </div>

                      <div className="min-w-[120px]">
                        <AdaptiveSelect
                          options={[
                            { value: 'all', label: isAr ? 'كل البنوك' : 'All Banks' },
                            ...bankGroups.map((g) => ({ value: g, label: resolveBankInstitutionLabel(g, bankConfig, isAr) })),
                          ]}
                          value={groupFilter}
                          onChange={(val) => setGroupFilter(val || 'all')}
                          placeholder={isAr ? 'كل البنوك' : 'All Banks'}
                          isAr={isAr}
                          className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
                        />
                      </div>
                    </>
                  )}

                  <BankStatusSelect
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val || 'all')}
                    includeFilterOptions
                    isAr={isAr}
                    compact
                  />

                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
                  >
                    <option value="all">{isAr ? 'كل الأنواع' : 'All Types'}</option>
                    {BANK_JOURNAL_TRANX_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
                    ))}
                  </select>
                </div>

                {/* Date & Revised sub-filter bar */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
                  <span className="font-bold text-slate-500">{isAr ? 'تصفية حسب تاريخ:' : 'Date Basis:'}</span>
                  <select
                    value={dateField}
                    onChange={(e) => setDateField(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-700"
                  >
                    <option value="postingDate">{isAr ? 'تاريخ التسجيل (Posting)' : 'Posting Date'}</option>
                    <option value="expectedValueDate">{isAr ? 'تاريخ القيمة المتوقع (Expected)' : 'Expected Value Date'}</option>
                    <option value="valueDate">{isAr ? 'تاريخ القيمة الفعلي (Value)' : 'Actual Value Date'}</option>
                  </select>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                  />
                  <span className="text-slate-400">→</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                  />
                  <select
                    value={revisedFilter}
                    onChange={(e) => setRevisedFilter(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-700 ms-auto"
                  >
                    <option value="all">{isAr ? 'المراجعة: الكل' : 'Revised: All'}</option>
                    <option value="revised">{isAr ? 'مراجع ومعتمد فقط ✓' : 'Revised Only ✓'}</option>
                    <option value="unrevised">{isAr ? 'بانتظار المراجعة' : 'Unrevised Only'}</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 6-Column Compact Table */}
      <div className="bg-white border border-slate-200 rounded-3xl shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-600">
                <th className="px-3 py-3 text-start">{isAr ? 'الطرف المستهدف والحالة' : 'Target & Status'}</th>
                <th className="px-3 py-3 text-start">{isAr ? 'الحساب البنكي والنوع' : 'Account & Type'}</th>
                <th className="px-3 py-3 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                <th className="px-3 py-3 text-start">{isAr ? 'البيان والوصف' : 'Description'}</th>
                <th className="px-3 py-3 text-start">{isAr ? 'الرقائق الذكية' : 'Smart Chips'}</th>
                <th className="px-3 py-3 text-center">{isAr ? 'الإجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isAddingInline && (
                <BankJournalInlineRow
                  mode="create"
                  defaultBankId={accountFilter !== 'all' ? accountFilter : ''}
                  banksList={banksList}
                  bankConfig={bankConfig}
                  accountsList={accountsList}
                  isSaving={isSaving}
                  onSave={handleCreateTx}
                  onCancel={() => setIsAddingInline(false)}
                  onExpandFullModal={(draft) => {
                    setIsAddingInline(false);
                    setFullModalState({
                      isOpen: true,
                      mode: 'create',
                      seed: {
                        ...draft,
                        debit: draft.direction === 'in' ? Number(draft.amount) || 0 : 0,
                        credit: draft.direction === 'out' ? Number(draft.amount) || 0 : 0,
                      },
                    });
                  }}
                  isAr={isAr}
                />
              )}

              {filteredTxs.length === 0 && !isAddingInline ? (
                <tr>
                  <td colSpan={6} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد حركات بنكية مطابقة' : 'No matching bank transactions'}
                      subtitle={
                        isAr
                          ? 'لا توجد حركات بنكية مسجلة مطابقة للفلاتر الحالية. اضغط "+ سطر سريع" أو "+ قيد بنكي كامل" للبدء.'
                          : 'No bank transactions match the active filters. Click "+ Quick Row" or "+ Full Entry" to record one.'
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredTxs.map((tx) => {
                  if (editingInlineId === tx.id) {
                    return (
                      <BankJournalInlineRow
                        key={tx.id}
                        mode="edit"
                        initialSeed={tx}
                        banksList={banksList}
                        bankConfig={bankConfig}
                        accountsList={accountsList}
                        isSaving={isSaving}
                        onSave={(patch) => handleUpdateTx(tx.id, patch)}
                        onCancel={() => setEditingInlineId(null)}
                        onExpandFullModal={(draft) => {
                          setEditingInlineId(null);
                          setFullModalState({
                            isOpen: true,
                            mode: 'edit',
                            seed: {
                              ...tx,
                              ...draft,
                              debit: draft.direction === 'in' ? Number(draft.amount) || 0 : 0,
                              credit: draft.direction === 'out' ? Number(draft.amount) || 0 : 0,
                            },
                          });
                        }}
                        isAr={isAr}
                      />
                    );
                  }

                  const bObj = banksMap.get(tx.bankAccountId) || {};
                  const bankGroup = inferBankGroup(bObj.id ? bObj : { bankGroup: tx.bankGroup });
                  const brand = resolveBankGroupBrand(bankGroup, bankConfig);
                  const statusMeta = BANK_TX_STATUS_MAP[tx.status] || BANK_TX_STATUS_MAP.not_yet;
                  const { direction, shortLabel } = resolveBankTxDirectionAndShortType(tx, isAr);
                  const { targetName } = resolveBankTxTargetDisplay(tx, {
                    accountsByCode,
                    banksMap,
                    cashSafesMap,
                    isAr,
                  });
                  const cleanDesc = stripTargetFromBankDescription(tx.description, targetName);
                  const isMirror = tx.linkKind === 'own_mirror';
                  const isFeeRow = tx.linkKind === 'fee';
                  const activeDate = tx.status === 'done' ? (tx.valueDate || tx.postingDate) : (tx.expectedValueDate || tx.postingDate);
                  const debitVal = Number(tx.debit) || 0;
                  const creditVal = Number(tx.credit) || 0;
                  const isHighlighted = highlightedTxId === tx.id;
                  const effDate = String(activeDate || '').slice(0, 10);
                  const hasPeriodCtx = Boolean(
                    reconciliationContext?.periodStart && reconciliationContext?.periodEnd
                  );
                  const isInTargetPeriod =
                    !hasPeriodCtx ||
                    Boolean(
                      effDate &&
                        effDate >= reconciliationContext.periodStart &&
                        effDate <= reconciliationContext.periodEnd
                    );

                  const isClientReceiptTx =
                    isClientBankReceipt(tx) &&
                    (tx.clientAllocation?.clientId || tx.partnerId) &&
                    debitVal > 0 &&
                    tx.status === 'done';
                  const isSupplierPayTx =
                    isSupplierBankPayment(tx) &&
                    tx.partnerId &&
                    creditVal > 0 &&
                    tx.status === 'done';
                  const voucherTotal = Math.max(debitVal, creditVal);
                  const voucherAllocAmt = Number(tx.allocatedAmount) || 0;
                  const voucherUnallocAmt = resolveTxUnallocatedAmount(tx, voucherTotal);
                  const hasVoucherChip = Boolean(
                    tx.duesBatchId ||
                      (Array.isArray(tx.clientAllocation?.allocations) && tx.clientAllocation.allocations.length > 0) ||
                      (Array.isArray(tx.duesItems) && tx.duesItems.length > 0) ||
                      isClientReceiptTx ||
                      isSupplierPayTx
                  );
                  const statusTooltip = isAr ? statusMeta.labelAr : statusMeta.labelEn;

                  return (
                    <tr
                      key={tx.id}
                      id={`row-${tx.id}`}
                      data-row-id={tx.id}
                      data-comment-doc={tx.id}
                      data-highlight-id={tx.id}
                      data-comment-tab="banks"
                      data-comment-module="finance"
                      ref={(el) => {
                        if (el) rowRefs.current[tx.id] = el;
                      }}
                      className={`transition ${
                        isHighlighted
                          ? 'bg-amber-50 ring-2 ring-amber-400'
                          : hasPeriodCtx && !isInTargetPeriod
                          ? 'bg-slate-50/40 opacity-50 hover:opacity-100'
                          : hasPeriodCtx && isInTargetPeriod
                          ? 'bg-blue-50/35 hover:bg-blue-50/60 border-s-4 border-s-blue-600'
                          : statusMeta.rowGradientClass || 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Col 1: Target Party/Account + Status Icon & Record ID Pill */}
                      <td className="px-3 py-2.5 align-middle">
                        <div className="min-w-[165px] max-w-[215px] space-y-1">
                          <span
                            className="font-extrabold text-xs text-slate-900 block truncate"
                            title={targetName}
                          >
                            {targetName}
                          </span>
                          <div className="flex items-center gap-1 flex-wrap">
                            <span
                              title={statusTooltip}
                              className={`inline-flex items-center gap-1 ps-1 pe-2 py-0.5 rounded-full border text-[10px] font-extrabold ${statusMeta.badgeClass}`}
                            >
                              <button
                                type="button"
                                onClick={(e) =>
                                  setActivePopover({
                                    anchorRect: e.currentTarget.getBoundingClientRect(),
                                    chipType: 'status',
                                    txId: tx.id,
                                  })
                                }
                                title={statusTooltip}
                                className="inline-flex items-center justify-center rounded-full p-0.5 hover:bg-black/10 transition cursor-pointer"
                              >
                                <BankStatusIcon status={tx.status} className="h-3.5 w-3.5 shrink-0" />
                              </button>
                              <span className="font-mono font-black tracking-tight">{tx.id}</span>
                              {tx.isRevised && (
                                <Lock
                                  className="h-2.5 w-2.5 text-emerald-700 shrink-0 ms-0.5"
                                  title={isAr ? 'مراجع ومقفل' : 'Revised & Locked'}
                                />
                              )}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Col 2: Account Name & Directional Type */}
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center gap-2 min-w-[145px]">
                          <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="sm" />
                          <div className="min-w-0">
                            <span className="font-extrabold text-[11px] text-slate-900 block truncate max-w-[155px]">
                              {bObj.id ? getAccountDisplayName(bObj, isAr) : (tx.bankAccountNameAr || tx.bankAccountId)}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 mt-0.5">
                              {direction === 'in' ? (
                                <ArrowDownLeft className="h-3 w-3 text-emerald-600 shrink-0" />
                              ) : (
                                <ArrowUpRight className="h-3 w-3 text-rose-600 shrink-0" />
                              )}
                              <span className="truncate">{shortLabel}</span>
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Col 3: Amount (Debit / Credit) */}
                      <td className="px-3 py-2.5 align-middle text-end whitespace-nowrap">
                        {debitVal > 0 ? (
                          <span className="font-mono font-black text-xs text-emerald-700">
                            +{formatMoney(debitVal)}
                          </span>
                        ) : (
                          <span className="font-mono font-black text-xs text-rose-700">
                            -{formatMoney(creditVal)}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-400 block">{tx.currency || 'EGP'}</span>
                      </td>

                      {/* Col 4: Description (excluding target) */}
                      <td className="px-3 py-2.5 align-middle max-w-[235px]">
                        <p className="text-[11px] text-slate-700 line-clamp-2" title={tx.description || ''}>
                          {cleanDesc || <span className="text-slate-300">—</span>}
                        </p>
                        {(isFeeRow || isMirror) && (
                          <div className="flex flex-wrap items-center gap-1 mt-0.5">
                            {isFeeRow && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-purple-100 text-purple-800">
                                {isAr ? 'عمولة .2' : 'Fee .2'}
                              </span>
                            )}
                            {isMirror && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-cyan-100 text-cyan-800">
                                {isAr ? 'مقابل .3' : 'Mirror .3'}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Col 5: Clickable Smart Chips (without status chip) */}
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {/* Chip 1: Date only */}
                          <button
                            type="button"
                            onClick={(e) =>
                              setActivePopover({
                                anchorRect: e.currentTarget.getBoundingClientRect(),
                                chipType: 'dates',
                                txId: tx.id,
                              })
                            }
                            title={isAr ? 'دورة التواريخ الثلاثة' : '3-Date Lifecycle'}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-extrabold border bg-white/85 text-slate-700 border-slate-200 hover:ring-2 hover:ring-blue-300 transition cursor-pointer"
                          >
                            <Calendar className="h-3 w-3 text-slate-500 shrink-0" />
                            <span className="font-mono">{activeDate || '—'}</span>
                          </button>

                          {/* Chip 2: Counterparty / Ref / Mirror */}
                          {(tx.counterpartyBankCode || tx.refNumber || tx.chequeSerial || tx.toOwnAccountId || tx.linkedSafeId) && (
                            <button
                              type="button"
                              onClick={(e) =>
                                setActivePopover({
                                  anchorRect: e.currentTarget.getBoundingClientRect(),
                                  chipType: 'counterparty',
                                  txId: tx.id,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold bg-sky-50 text-sky-900 border border-sky-200 hover:ring-2 hover:ring-sky-300 transition cursor-pointer"
                            >
                              {tx.toOwnAccountId ? <ArrowLeftRight className="h-3 w-3 shrink-0" /> : <Landmark className="h-3 w-3 shrink-0" />}
                              <span className="font-mono">
                                {tx.toOwnAccountId
                                  ? (isAr ? 'حسابنا' : 'Own')
                                  : tx.linkedSafeId
                                  ? (isAr ? 'خزينة' : 'Safe')
                                  : tx.counterpartyBankCode || (isAr ? 'مرجع' : 'Ref')}
                              </span>
                              {(tx.refNumber || tx.chequeSerial) && (
                                <span className="font-mono text-sky-700">#{tx.refNumber || tx.chequeSerial}</span>
                              )}
                            </button>
                          )}

                          {/* Chip 3: GL / Fee / Docs */}
                          <button
                            type="button"
                            onClick={(e) =>
                              setActivePopover({
                                anchorRect: e.currentTarget.getBoundingClientRect(),
                                chipType: 'accounting',
                                txId: tx.id,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 hover:ring-2 hover:ring-violet-300 transition cursor-pointer"
                          >
                            <Scale className="h-3 w-3 text-violet-600 shrink-0" />
                            <span className="font-mono">{tx.counterAccountCode || 'GL'}</span>
                            {Number(tx.feeAmount) > 0 && (
                              <span className="text-purple-700 font-mono">+{Number(tx.feeAmount).toFixed(0)}</span>
                            )}
                            {Array.isArray(tx.attachments) && tx.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-blue-700">
                                <Paperclip className="h-2.5 w-2.5" />
                                {tx.attachments.length}
                              </span>
                            )}
                          </button>

                          {/* Chip 4: Payment / Collection Voucher Breakdown */}
                          {hasVoucherChip && (
                            <button
                              type="button"
                              onClick={(e) =>
                                setActivePopover({
                                  anchorRect: e.currentTarget.getBoundingClientRect(),
                                  chipType: 'voucher',
                                  txId: tx.id,
                                })
                              }
                              title={isAr ? 'عرض تفصيل الحافظة / الانتقال للمستحقات' : 'View GRN/Invoice breakdown or open #dues_tracking'}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-extrabold border hover:ring-2 hover:ring-amber-300 transition cursor-pointer ${
                                voucherUnallocAmt > 0.01 && (isClientReceiptTx || isSupplierPayTx)
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : voucherAllocAmt > 0.01 && (isClientReceiptTx || isSupplierPayTx)
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              <Receipt className="h-3 w-3 shrink-0" />
                              <span className="font-mono">
                                {voucherUnallocAmt > 0.01 && (isClientReceiptTx || isSupplierPayTx)
                                  ? isAr
                                    ? `غير مخصص: ${voucherUnallocAmt.toLocaleString()}`
                                    : `Unalloc: ${voucherUnallocAmt.toLocaleString()}`
                                  : tx.duesBatchId
                                  ? tx.duesBatchId
                                  : voucherAllocAmt > 0.01
                                  ? isAr
                                    ? 'مخصص ✓'
                                    : 'Settled ✓'
                                  : isAr
                                  ? 'تفصيل المستحقات'
                                  : 'Voucher'}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Col 6: Always-visible Comments Icon + 3-Dots Context Menu */}
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          <RowCommentButton
                            docId={tx.id}
                            docNumber={tx.id}
                            tab="banks"
                            subTab="journal"
                            module="finance"
                          />

                          <button
                            type="button"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setOverflowMenu((prev) => (prev.txId === tx.id ? { txId: null, rect: null } : { txId: tx.id, rect }));
                            }}
                            title={isAr ? 'المزيد من الإجراءات' : 'More Actions'}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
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

      {/* Portal Overflow Menu */}
      {overflowMenu.txId && overflowMenu.rect && overflowTx && createPortal(
        <div
          ref={menuRef}
          dir={isAr ? 'rtl' : 'ltr'}
          style={{
            position: 'fixed',
            top: `${Math.min((typeof window !== 'undefined' ? window.innerHeight : 800) - 210, overflowMenu.rect.bottom + 4)}px`,
            left: `${Math.max(12, Math.min((typeof window !== 'undefined' ? window.innerWidth : 1200) - 220, overflowMenu.rect.left - 160))}px`,
            zIndex: 96,
          }}
          className="w-52 bg-white rounded-2xl shadow-2xl border border-slate-200 py-1.5 text-xs font-bold text-slate-800 animate-in fade-in zoom-in-95 duration-100"
        >
          {canEditBankTx && overflowTx.linkKind !== 'own_mirror' && (!overflowTx.isRevised || isGeneralAdmin) && overflowTx.status !== 'cancelled' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const targetId = overflowTx.id;
                  setOverflowMenu({ txId: null, rect: null });
                  setIsAddingInline(false);
                  setEditingInlineId(targetId);
                }}
                className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 text-start cursor-pointer"
              >
                <Edit2 className="h-3.5 w-3.5 text-sky-600" />
                <span>{isAr ? 'تعديل سريع بالصف' : 'Inline Quick Edit'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowMenu({ txId: null, rect: null });
                  setFullModalState({ isOpen: true, mode: 'edit', seed: overflowTx });
                }}
                className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 text-start cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5 text-blue-600" />
                <span>{isAr ? 'فتح في النموذج الكامل' : 'Open Full Editor'}</span>
              </button>
            </>
          )}

          {canViewBankAudit && (
            <button
              type="button"
              onClick={() => {
                const targetId = overflowTx.id;
                setOverflowMenu({ txId: null, rect: null });
                setAuditModalTxId(targetId);
              }}
              className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 text-start cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <History className="h-3.5 w-3.5 text-indigo-600" />
                <span>{isAr ? 'سجل التدقيق الكامل' : 'Audit Trail Timeline'}</span>
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600">
                {Array.isArray(overflowTx.auditTrail) ? overflowTx.auditTrail.length : 0}
              </span>
            </button>
          )}

          {canMarkRevised && (
            <button
              type="button"
              onClick={() => {
                const t = overflowTx;
                setOverflowMenu({ txId: null, rect: null });
                handleToggleRevised(t);
              }}
              className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 text-start cursor-pointer"
            >
              {overflowTx.isRevised ? <Unlock className="h-3.5 w-3.5 text-amber-600" /> : <Lock className="h-3.5 w-3.5 text-emerald-600" />}
              <span>{overflowTx.isRevised ? (isAr ? 'فك قفل المراجعة' : 'Unlock Revised') : (isAr ? 'اعتماد المراجعة' : 'Mark Revised')}</span>
            </button>
          )}

          {(((Number(overflowTx.credit) || 0) > 0 &&
            overflowTx.linkKind !== 'own_mirror' &&
            overflowTx.linkKind !== 'fee' &&
            !['cancelled', 'rejected'].includes(overflowTx.status)) ||
            overflowTx.partnerType === 'supplier') && (
            <button
              type="button"
              onClick={() => {
                const t = overflowTx;
                setOverflowMenu({ txId: null, rect: null });
                setPrintVoucherTx(t);
              }}
              className="w-full px-3.5 py-2 hover:bg-blue-50 text-blue-800 flex items-center gap-2 text-start cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-blue-600" />
              <span>
                {overflowTx.partnerType === 'supplier'
                  ? (isAr ? 'طباعة سند سداد / استلام مورد' : 'Print Supplier Voucher')
                  : (isAr ? 'طباعة سند الصرف البنكي' : 'Print Payment Voucher')}
              </span>
            </button>
          )}

          {canReverseOrCancelBankTx && overflowTx.linkKind !== 'own_mirror' && overflowTx.status !== 'cancelled' && overflowTx.status !== 'rejected' && (
            <button
              type="button"
              onClick={() => {
                const t = overflowTx;
                setOverflowMenu({ txId: null, rect: null });
                setReverseModal({ tx: t, targetStatus: 'cancelled', reason: '' });
              }}
              className="w-full px-3.5 py-2 hover:bg-rose-50 text-rose-700 flex items-center gap-2 text-start border-t border-slate-100 mt-1 pt-2 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isAr ? 'إلغاء / عكس الحركة' : 'Cancel / Reverse Entry'}</span>
            </button>
          )}
        </div>,
        document.body
      )}

      {/* Smart Chip Portal Popover */}
      <BankSmartChipPopover
        anchorRect={activePopover.anchorRect}
        chipType={activePopover.chipType}
        tx={activePopoverTx}
        account={activePopoverTx ? banksMap.get(activePopoverTx.bankAccountId) : null}
        accountingLinks={accountingLinks}
        accountsList={accountsList}
        canEdit={canEditBankTx}
        canReverse={canReverseOrCancelBankTx}
        isGeneralAdmin={isGeneralAdmin}
        isSaving={isSaving}
        onClose={() => setActivePopover({ anchorRect: null, chipType: null, txId: null })}
        onQuickTransition={(tx, nextStatus, nextValueDate, extraPatch) =>
          handleUpdateTx(tx.id, { status: nextStatus, valueDate: nextValueDate, ...(extraPatch || {}) })
        }
        onJumpToTx={handleJumpToTx}
        onOpenAttachment={(att, recAtts = []) => {
          setPreviewRecordAttachments(Array.isArray(recAtts) ? recAtts : []);
          setPreviewAttachment(att);
        }}
        onRequestReverse={(tx) => setReverseModal({ tx, targetStatus: 'cancelled', reason: '' })}
        isAr={isAr}
      />

      {/* Full Modal */}
      <BankTransactionModal
        isOpen={fullModalState.isOpen}
        mode={fullModalState.mode}
        initialSeed={fullModalState.seed}
        defaultBankId={accountFilter !== 'all' ? accountFilter : ''}
        banksList={banksList}
        bankConfig={bankConfig}
        bankTransactions={bankTransactions}
        accountsList={accountsList}
        clientsList={clientsList}
        suppliersList={suppliersList}
        cashSafesList={cashSafesList}
        costCentersList={costCentersList}
        accountingLinks={accountingLinks}
        currentUser={currentUser}
        isSaving={isSaving}
        onSave={(payload, opts) => {
          if (fullModalState.mode === 'edit' && fullModalState.seed?.id) {
            handleUpdateTx(fullModalState.seed.id, payload, '', opts);
          } else {
            handleCreateTx(payload, opts);
          }
        }}
        onClose={() => setFullModalState({ isOpen: false, mode: 'create', seed: null })}
        onPreviewAttachment={(att) => setPreviewAttachment(att)}
        isAr={isAr}
      />

      {/* Audit Trail Modal */}
      <BankTxAuditModal
        isOpen={Boolean(auditModalTx)}
        tx={auditModalTx}
        onClose={() => setAuditModalTxId(null)}
        isAr={isAr}
      />

      {/* Cancel / Reverse Reason Modal */}
      {reverseModal.tx && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs">
          <form
            dir={isAr ? 'rtl' : 'ltr'}
            onSubmit={handleConfirmReverse}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center gap-2.5 text-rose-700">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <h4 className="font-black text-sm">
                {isAr ? `إلغاء / عكس الحركة (${reverseModal.tx.id})` : `Cancel / Reverse (${reverseModal.tx.id})`}
              </h4>
            </div>
            <p className="text-xs text-slate-600">
              {reverseModal.tx.status === 'done'
                ? (isAr
                    ? 'تنبيه: هذه الحركة منفذة (Done). سيقوم النظام بعكس أثرها على رصيد البنك وإنشاء قيد عكسي JE-REV-BNK تلقائياً.'
                    : 'This transaction is Done. Confirming will reverse its bank balance impact and post JE-REV-BNK.')
                : (isAr
                    ? 'سيتم تغيير حالة الحركة (والسطور المرتبطة .2 / .3) وتوثيق السبب في سجل التدقيق.'
                    : 'Status will be updated across linked .2 / .3 rows and logged in the audit trail.')}
            </p>
            <div className="flex items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 cursor-pointer px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 font-bold">
                <input
                  type="radio"
                  name="revStatus"
                  checked={reverseModal.targetStatus === 'cancelled'}
                  onChange={() => setReverseModal((p) => ({ ...p, targetStatus: 'cancelled' }))}
                />
                <span>{isAr ? 'ملغي (Cancelled)' : 'Cancelled'}</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 font-bold text-rose-800">
                <input
                  type="radio"
                  name="revStatus"
                  checked={reverseModal.targetStatus === 'rejected'}
                  onChange={() => setReverseModal((p) => ({ ...p, targetStatus: 'rejected' }))}
                />
                <span>{isAr ? 'مرتد / مرفوض (Rejected)' : 'Rejected / Bounced'}</span>
              </label>
            </div>
            <textarea
              required
              rows={2}
              value={reverseModal.reason}
              onChange={(e) => setReverseModal((p) => ({ ...p, reason: e.target.value }))}
              placeholder={isAr ? 'اكتب سبب الإلغاء أو الارتداد (إلزامي)...' : 'Required reason for cancellation/rejection...'}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseModal({ tx: null, targetStatus: 'cancelled', reason: '' })}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold cursor-pointer"
              >
                {isAr ? 'تراجع' : 'Back'}
              </button>
              <button
                type="submit"
                disabled={isSaving || !reverseModal.reason.trim()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {isAr ? 'تأكيد الإلغاء والعكس' : 'Confirm Reversal'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Attachment Viewer */}
      <AttachmentViewerModal
        attachment={previewAttachment}
        recordAttachments={previewRecordAttachments}
        isOpen={Boolean(previewAttachment)}
        onClose={() => {
          setPreviewAttachment(null);
          setPreviewRecordAttachments([]);
        }}
      />

      {/* Supplier Payment Receipt Voucher Print Slip */}
      {printVoucherTx && (() => {
        const bObj = banksMap.get(printVoucherTx.bankAccountId) || {};
        const supObj = suppliersList.find((s) => s.id === printVoucherTx.partnerId) || null;
        return (
          <SupplierPaymentPrintSlip
            isOpen={Boolean(printVoucherTx)}
            onClose={() => {
              setPrintVoucherTx(null);
              syncTabHashParams(['banks'], 'finance', (params) => {
                params.delete('printVoucher');
              });
            }}
            originTab="banks"
            voucherTarget={{
              sourceType: 'bank_tx',
              sourceId: printVoucherTx.id,
              bankTxId: printVoucherTx.id,
              duesBatchId: printVoucherTx.duesBatchId || '',
              channel: String(printVoucherTx.tranxType || '').includes('cheque')
                ? 'bank_cheque'
                : 'bank_transfer',
              tranxType: printVoucherTx.tranxType || '',
              amount: Math.max(Number(printVoucherTx.credit) || 0, Number(printVoucherTx.debit) || 0),
              currency: printVoucherTx.currency || 'EGP',
              paymentDate: printVoucherTx.postingDate || '',
              dueDate: printVoucherTx.chequeDueDate || printVoucherTx.expectedValueDate || '',
              refNumber: printVoucherTx.chequeSerial || printVoucherTx.refNumber || '',
              accountLabel: bObj.id ? getAccountDisplayName(bObj, isAr) : (printVoucherTx.bankAccountNameAr || printVoucherTx.bankAccountId),
              supplierId: printVoucherTx.partnerId || '',
              payeeType: printVoucherTx.partnerType || (supObj ? 'supplier' : 'general'),
              supplierName: printVoucherTx.partnerName || printVoucherTx.counterAccountNameAr || '',
              notes: printVoucherTx.description || '',
              attachments: printVoucherTx.attachments || [],
              allocatedItems: printVoucherTx.duesItems || [],
            }}
            supplier={supObj}
            currentUser={currentUser}
            isAr={isAr}
          />
        );
      })()}
    </div>
  );
}
