import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import HairlineEmptyState from './HairlineEmptyState';
import { getScopedHashParams, parseHashLocation, syncTabHashParams } from '../utils/urlRouting';
import {
  Vault,
  Wallet,
  Coins,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeftRight,
  Scale,
  Settings,
  PlusCircle,
  Printer,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RotateCcw,
  Receipt,
  FileText,
  UserCheck,
  ShieldCheck,
  ExternalLink,
  X,
  MoreVertical,
  Copy,
  Check,
  FileQuestion,
  FileImage,
  Paperclip,
  Eye,
  Edit,
  MessageSquare
} from 'lucide-react';
import { useRecordComments } from '../context/CommentContext.jsx';
import FolderTabs from './FolderTabs';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import {
  collection,
  onSnapshot,
  query,
  where,
  orderBy,
  doc,
  getDoc,
  updateDoc
} from 'firebase/firestore';
import { db } from '../firebase.js';
import { canAccessAction, isTabReadOnly } from '../config/appArchitecture';
import {
  EGP_DENOMINATIONS,
  CASH_TRANSACTION_TYPES,
  MAIN_GL_ACCOUNTS,
  seedInitialSafesIfEmpty,
  reverseCashVoucher,
  finalizeCashDraft,
  calculateBanknoteTotal,
  checkSufficientBanknotes,
  confirmInterSafeTransfer,
  rejectInterSafeTransfer,
  canAuthorizeCashVoucher
} from '../utils/cashLedgerEngine.js';
import CashVoucherModal from './CashVoucherModal.jsx';
import { RowCommentButton } from './comments';
import CashChangeModal from './CashChangeModal.jsx';
import CashCountAuditModal from './CashCountAuditModal.jsx';
import CashVoucherPrintSlip from './CashVoucherPrintSlip.jsx';
import CustodiesAdvancesMaster from './CustodiesAdvancesMaster.jsx';
import DynamicSafeSettingsModal from './DynamicSafeSettingsModal.jsx';
import InterSafeTransferModal from './InterSafeTransferModal.jsx';
import VoucherAuditLogModal from './VoucherAuditLogModal.jsx';
import EditCashVoucherModal from './EditCashVoucherModal.jsx';
import AttachmentViewerModal from './AttachmentViewerModal.jsx';
import CashVoucherApprovalModal from './CashVoucherApprovalModal.jsx';
import SafeAvatar from './SafeAvatar.jsx';
import {
  isVirtualSafe,
  getSafeTypeLabel,
  getWalletProviderLabel,
  computeVirtualSafeLimitUsage,
  round2,
} from '../utils/virtualSafeHelpers.js';
import { getCairoTodayDateKey } from '../utils/cairoTime.js';
import { PRINTED_RECEIPT_KIND } from '../utils/printedReceiptArchiveHelpers.js';
import { highlightTargetRow } from '../utils/notificationEngine.js';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import {
  isClientCashReceipt,
  isSupplierCashPayment,
  resolveTxUnallocatedAmount,
} from '../utils/duesSyncHelpers.js';
import { useNotification } from '../context/NotificationContext';

/**
 * Visual Theme definitions for individual Safes to guarantee prominent, distinct aesthetics
 */
export const SAFE_THEMES = {
  blue: {
    colorKey: 'blue',
    tabActive: 'bg-gradient-to-r from-blue-700 via-blue-800 to-indigo-950 text-white shadow-lg shadow-blue-900/40 border-blue-400 ring-2 ring-blue-400/50',
    tabInactive: 'bg-blue-50/70 text-blue-900 hover:bg-blue-100/80 border-blue-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-blue-200/60 text-blue-950',
    dot: 'bg-blue-400 ring-2 ring-blue-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 border-blue-700/60 shadow-2xl shadow-blue-950/60',
    heroOrb: 'from-blue-500/20 to-indigo-600/10',
    watermarkColor: 'text-blue-500/10',
    accentText: 'text-blue-400',
    tagBadge: 'bg-blue-500/20 text-blue-300 border-blue-400/30',
    progressBar: 'bg-blue-500',
    breakdownIcon: 'text-blue-600',
    breakdownHeader: 'bg-blue-50/60 border-blue-200/80 text-blue-950',
    breakdownCardActive: 'bg-blue-50/50 border-blue-200/80',
    breakdownActiveValue: 'text-blue-700',
    accentRing: 'focus:ring-blue-500',
    safeBadge: 'bg-brand-600 text-white'
  },
  emerald: {
    colorKey: 'emerald',
    tabActive: 'bg-gradient-to-r from-emerald-700 via-teal-800 to-emerald-950 text-white shadow-lg shadow-emerald-900/40 border-emerald-400 ring-2 ring-emerald-400/50',
    tabInactive: 'bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/80 border-emerald-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-emerald-200/60 text-emerald-950',
    dot: 'bg-emerald-400 ring-2 ring-emerald-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-teal-950 to-emerald-950 border-emerald-700/60 shadow-2xl shadow-emerald-950/60',
    heroOrb: 'from-emerald-500/20 to-teal-600/10',
    watermarkColor: 'text-emerald-500/10',
    accentText: 'text-emerald-400',
    tagBadge: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
    progressBar: 'bg-emerald-500',
    breakdownIcon: 'text-emerald-600',
    breakdownHeader: 'bg-emerald-50/60 border-emerald-200/80 text-emerald-950',
    breakdownCardActive: 'bg-emerald-50/50 border-emerald-200/80',
    breakdownActiveValue: 'text-emerald-700',
    accentRing: 'focus:ring-emerald-500',
    safeBadge: 'bg-emerald-600 text-white'
  },
  amber: {
    colorKey: 'amber',
    tabActive: 'bg-gradient-to-r from-amber-600 via-amber-700 to-orange-950 text-white shadow-lg shadow-amber-900/40 border-amber-400 ring-2 ring-amber-400/50',
    tabInactive: 'bg-amber-50/70 text-amber-900 hover:bg-amber-100/80 border-amber-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-amber-200/60 text-amber-950',
    dot: 'bg-amber-400 ring-2 ring-amber-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-amber-950 to-stone-900 border-amber-700/60 shadow-2xl shadow-amber-950/60',
    heroOrb: 'from-amber-500/20 to-orange-600/10',
    watermarkColor: 'text-amber-500/10',
    accentText: 'text-amber-400',
    tagBadge: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
    progressBar: 'bg-amber-500',
    breakdownIcon: 'text-amber-600',
    breakdownHeader: 'bg-amber-50/60 border-amber-200/80 text-amber-950',
    breakdownCardActive: 'bg-amber-50/50 border-amber-200/80',
    breakdownActiveValue: 'text-amber-700',
    accentRing: 'focus:ring-amber-500',
    safeBadge: 'bg-amber-600 text-white'
  },
  purple: {
    colorKey: 'purple',
    tabActive: 'bg-gradient-to-r from-purple-700 via-purple-800 to-indigo-950 text-white shadow-lg shadow-purple-900/40 border-purple-400 ring-2 ring-purple-400/50',
    tabInactive: 'bg-purple-50/70 text-purple-900 hover:bg-purple-100/80 border-purple-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-purple-200/60 text-purple-950',
    dot: 'bg-purple-400 ring-2 ring-purple-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-purple-950 to-slate-900 border-purple-700/60 shadow-2xl shadow-purple-950/60',
    heroOrb: 'from-purple-500/20 to-indigo-600/10',
    watermarkColor: 'text-purple-500/10',
    accentText: 'text-purple-400',
    tagBadge: 'bg-purple-500/20 text-purple-300 border-purple-400/30',
    progressBar: 'bg-purple-500',
    breakdownIcon: 'text-purple-600',
    breakdownHeader: 'bg-purple-50/60 border-purple-200/80 text-purple-950',
    breakdownCardActive: 'bg-purple-50/50 border-purple-200/80',
    breakdownActiveValue: 'text-purple-700',
    accentRing: 'focus:ring-purple-500',
    safeBadge: 'bg-purple-600 text-white'
  },
  rose: {
    colorKey: 'rose',
    tabActive: 'bg-gradient-to-r from-rose-700 via-rose-800 to-slate-950 text-white shadow-lg shadow-rose-900/40 border-rose-400 ring-2 ring-rose-400/50',
    tabInactive: 'bg-rose-50/70 text-rose-900 hover:bg-rose-100/80 border-rose-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-rose-200/60 text-rose-900',
    dot: 'bg-rose-400 ring-2 ring-rose-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-rose-950 to-slate-900 border-rose-700/60 shadow-2xl shadow-rose-950/60',
    heroOrb: 'from-rose-500/20 to-pink-600/10',
    watermarkColor: 'text-rose-500/10',
    accentText: 'text-rose-400',
    tagBadge: 'bg-rose-500/20 text-rose-300 border-rose-400/30',
    progressBar: 'bg-rose-500',
    breakdownIcon: 'text-rose-600',
    breakdownHeader: 'bg-rose-50/60 border-rose-200/80 text-rose-950',
    breakdownCardActive: 'bg-rose-50/50 border-rose-200/80',
    breakdownActiveValue: 'text-rose-700',
    accentRing: 'focus:ring-rose-500',
    safeBadge: 'bg-rose-600 text-white'
  },
  cyan: {
    colorKey: 'cyan',
    tabActive: 'bg-gradient-to-r from-cyan-700 via-teal-800 to-slate-950 text-white shadow-lg shadow-cyan-900/40 border-cyan-400 ring-2 ring-cyan-400/50',
    tabInactive: 'bg-cyan-50/70 text-cyan-900 hover:bg-cyan-100/80 border-cyan-200/90',
    tabBadgeActive: 'bg-white/20 text-white',
    tabBadgeInactive: 'bg-cyan-200/60 text-cyan-950',
    dot: 'bg-cyan-400 ring-2 ring-cyan-300',
    heroGradient: 'bg-gradient-to-br from-slate-950 via-cyan-950 to-slate-900 border-cyan-700/60 shadow-2xl shadow-cyan-950/60',
    heroOrb: 'from-cyan-500/20 to-teal-600/10',
    watermarkColor: 'text-cyan-500/10',
    accentText: 'text-cyan-400',
    tagBadge: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/30',
    progressBar: 'bg-cyan-500',
    breakdownIcon: 'text-cyan-600',
    breakdownHeader: 'bg-cyan-50/60 border-cyan-200/80 text-cyan-950',
    breakdownCardActive: 'bg-cyan-50/50 border-cyan-200/80',
    breakdownActiveValue: 'text-cyan-700',
    accentRing: 'focus:ring-cyan-500',
    safeBadge: 'bg-cyan-600 text-white'
  }
};

export default function CashSafesMaster({
  currentUser,
  usersList = [],
  effectivePermissions = {},
  activeTab = 'cash_safes_hub',
  onSelectTab = () => {}
}) {
  const { showAlert, showToast } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
  const isReadOnlySafes = isTabReadOnly(effectivePermissions, 'cash_safes', currentUser);
  const canCreateCashVoucher = !isReadOnlySafes && (isGeneralAdmin || canAccessAction(effectivePermissions, 'cash_safes', 'canCreateVoucher', currentUser));
  const canExchangeCash = !isReadOnlySafes && (isGeneralAdmin || canAccessAction(effectivePermissions, 'cash_safes', 'canExchangeChange', currentUser));
  const canAuditSafe = !isReadOnlySafes && (isGeneralAdmin || canAccessAction(effectivePermissions, 'cash_safes', 'canAuditCount', currentUser));

  const [safesList, setSafesList] = useState([]);
  const [selectedSafeId, setSelectedSafeId] = useState(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const hp = getScopedHashParams(['cash_safes', 'cash_safes_hub', 'custodies_advances']);
      const sId = hp.get('safeId') || hp.get('safe') || sp.get('safeId') || sp.get('safe');
      if (sId) return sId;
      const sTab = hp.get('subTab') || hp.get('subtab') || sp.get('subTab') || sp.get('subtab');
      if (sTab && !['safes', 'custodies', 'custodies_advances', 'safes_hub'].includes(sTab)) {
        return sTab;
      }
    }
    return 'SAFE-01';
  });

  const [activeMainTab, setActiveMainTab] = useState(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const hp = getScopedHashParams(['cash_safes', 'cash_safes_hub', 'custodies_advances']);
      const sTab = hp.get('subTab') || hp.get('subtab') || sp.get('subTab') || sp.get('subtab');
      if (sTab === 'custodies' || sTab === 'custodies_advances' || activeTab === 'custodies_advances') {
        return 'custodies';
      }
    }
    return activeTab === 'custodies_advances' ? 'custodies' : 'safes';
  });

  useEffect(() => {
    if (activeTab === 'custodies_advances') {
      setActiveMainTab('custodies');
    } else if (activeTab === 'cash_safes_hub' || activeTab === 'safes_hub') {
      setActiveMainTab('safes');
    }
  }, [activeTab]);

  // Sync selectedSafeId and activeMainTab into URL hash query params so refresh / sharing returns to exact safe subtab
  useEffect(() => {
    const targetSubTab = activeMainTab === 'custodies' ? 'custodies' : (selectedSafeId || 'SAFE-01');
    syncTabHashParams(['cash_safes', 'cash_safes_hub', 'custodies_advances'], 'finance', (params) => {
      params.set('subTab', targetSubTab);
      params.delete('subtab');
      if (activeMainTab === 'safes') {
        params.set('safeId', selectedSafeId || 'SAFE-01');
      } else {
        params.delete('safeId');
      }
    });
  }, [activeMainTab, selectedSafeId]);

  const { registerRowActions } = useRecordComments();

  // Live Data Collections
  const [transactionsList, setTransactionsList] = useState([]);
  const [custodyRecords, setCustodyRecords] = useState([]);
  const [suppliersList, setSuppliersList] = useState([]);
  const [workersList, setWorkersList] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [corporateBanks, setCorporateBanks] = useState([]);
  const [accountingLinks, setAccountingLinks] = useState(null);
  const [chartAccounts, setChartAccounts] = useState([]);

  // Modals state
  const [voucherModal, setVoucherModal] = useState({ isOpen: false, initialType: 'disbursement' });
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isChangeModalOpen, setIsChangeModalOpen] = useState(false);
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [selectedVoucherForPrint, setSelectedVoucherForPrint] = useState(null);
  const [selectedVoucherForAudit, setSelectedVoucherForAudit] = useState(null);
  const [selectedVoucherForEdit, setSelectedVoucherForEdit] = useState(null);
  const [selectedAttachmentForView, setSelectedAttachmentForView] = useState(null);
  const [selectedAttachmentRecordList, setSelectedAttachmentRecordList] = useState([]);
  const [hoveredAttachmentInfo, setHoveredAttachmentInfo] = useState(null); // { att, rect, isImg, isPdf, url, name }
  const [treasuryConfig, setTreasuryConfig] = useState(null);
  const [approvalModal, setApprovalModal] = useState({ isOpen: false, voucher: null, initialMode: 'approve' });

  // Viewport-aware position helper for floating attachment preview
  const getTooltipStyle = (rect) => {
    if (!rect) return { display: 'none' };
    const width = 160;
    let left = rect.left + rect.width / 2 - width / 2;
    if (left < 16) left = 16;
    if (left + width > window.innerWidth - 16) {
      left = window.innerWidth - width - 16;
    }

    const spaceAbove = rect.top;
    if (spaceAbove < 170) {
      // Flip below icon
      return {
        top: `${rect.bottom + 8}px`,
        left: `${left}px`,
        width: `${width}px`,
      };
    } else {
      // Show above icon
      return {
        bottom: `${window.innerHeight - rect.top + 8}px`,
        left: `${left}px`,
        width: `${width}px`,
      };
    }
  };

  // Close floating attachment hover popover on scroll or window resize
  useEffect(() => {
    const handleDismissHover = () => {
      if (hoveredAttachmentInfo) {
        setHoveredAttachmentInfo(null);
      }
    };
    window.addEventListener('scroll', handleDismissHover, true);
    window.addEventListener('resize', handleDismissHover);
    return () => {
      window.removeEventListener('scroll', handleDismissHover, true);
      window.removeEventListener('resize', handleDismissHover);
    };
  }, [hoveredAttachmentInfo]);

  // Table row actions & copy state
  const [activeActionsMenuTxId, setActiveActionsMenuTxId] = useState(null);
  const [copiedTxId, setCopiedTxId] = useState(null);

  // Close actions menu on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (!e.target.closest('.actions-menu-container')) {
        setActiveActionsMenuTxId(null);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  const handleCopyTxId = (e, txId) => {
    e.stopPropagation();
    if (!txId) return;
    navigator.clipboard.writeText(txId);
    setCopiedTxId(txId);
    setTimeout(() => {
      setCopiedTxId((curr) => (curr === txId ? null : curr));
    }, 2000);
  };

  // Universal async-aware deep-link target for safes & cash vouchers
  const { highlightedRecordId } = useRecordDeepLinkTarget({
    routeTabId: 'cash_safes',
    acceptedTabs: ['cash_safes_hub', 'custodies_advances'],
    extraIdParams: ['voucherId', 'id'],
    loading: false,
    enabled: activeMainTab === 'safes',
    onSubTabChange: (sub) => {
      if (sub === 'custodies' || sub === 'custodies_advances') {
        setActiveMainTab('custodies');
      } else if (sub === 'safes' || sub === 'safes_hub') {
        setActiveMainTab('safes');
      } else if (sub && safesList.some((s) => s.id === sub)) {
        setActiveMainTab('safes');
        setSelectedSafeId(sub);
      }
    },
    onRevealRecord: async (recId) => {
      if (safesList.some((s) => s.id === recId)) {
        setActiveMainTab('safes');
        setSelectedSafeId(recId);
        return;
      }
      const inCurrent = transactionsList.some((t) => t.id === recId);
      if (inCurrent) {
        const hadFilters = Boolean(searchQuery || filterType !== 'all' || filterAccount !== 'all' || filterStatus !== 'all');
        setSearchQuery('');
        setFilterType('all');
        setFilterAccount('all');
        setFilterStatus('all');
        if (hadFilters) {
          showToast?.(isAr ? 'تم مسح الفلاتر لإظهار السند المطلوب' : 'Filters cleared to show the target voucher', 'info');
        }
        return;
      }
      // Cross-safe lookup: fetch voucher doc to switch to its owning safe automatically
      try {
        const snap = await getDoc(doc(db, 'cash_transactions', recId));
        if (snap.exists()) {
          const data = snap.data() || {};
          const ownerSafe = data.safeId || data.targetSafeId || '';
          if (ownerSafe) {
            setActiveMainTab('safes');
            setSelectedSafeId(ownerSafe);
            setSearchQuery('');
            setFilterType('all');
            setFilterAccount('all');
            setFilterStatus('all');
          }
        }
      } catch (_) {}
    },
  });

  // Table filters
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterAccount, setFilterAccount] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');

  // Reversal dialog state & deep-link print queue & Align Banknotes modal
  const [reversalDialog, setReversalDialog] = useState({ isOpen: false, voucher: null, reason: '' });
  const [isReversing, setIsReversing] = useState(false);
  const [pendingPrintVoucherId, setPendingPrintVoucherId] = useState(null);
  const [alignDraftModal, setAlignDraftModal] = useState({
    isOpen: false,
    voucher: null,
    denominations: {},
    errorMsg: '',
    isSubmitting: false,
  });

  const openAlignDraftModal = (tx) => {
    const emptyDenoms = {};
    EGP_DENOMINATIONS.forEach((d) => {
      emptyDenoms[d] = 0;
    });
    setAlignDraftModal({
      isOpen: true,
      voucher: tx,
      denominations: emptyDenoms,
      errorMsg: '',
      isSubmitting: false,
    });
  };

  // Handle QR code deep link or navigation to focus on a specific transaction
  useEffect(() => {
    const handleFocusTransaction = (e) => {
      const { voucherId, recordId, safeId, subTab, printVoucher } = e.detail || {};
      if (safeId) setSelectedSafeId(safeId);
      if (subTab === 'custodies' || subTab === 'custodies_advances' || recordId) {
        setActiveMainTab('custodies');
      } else if (subTab) {
        setActiveMainTab('safes');
        if (!['safes', 'custodies', 'custodies_advances', 'safes_hub'].includes(subTab) && !safeId) {
          setSelectedSafeId(subTab);
        }
      }
      if (voucherId) {
        setActiveMainTab('safes');
        setSearchQuery(voucherId);
        if (printVoucher === true || printVoucher === '1' || window.__appPrintCashVoucherId === voucherId) {
          setPendingPrintVoucherId(voucherId);
          if (window.__appPrintCashVoucherId === voucherId) window.__appPrintCashVoucherId = '';
        }
        setTimeout(() => highlightTargetRow(voucherId), 500);
      }
    };

    const parseUrlRoute = () => {
      if (typeof window === 'undefined') return;
      const parsed = parseHashLocation();
      if (parsed.tab && !['cash_safes', 'cash_safes_hub', 'custodies_advances'].includes(parsed.tab)) return;
      const sp = new URLSearchParams(window.location.search);
      const hp = parsed.params;
      const vId = hp.get('voucherId') || sp.get('voucherId');
      const rId = hp.get('recordId') || hp.get('id') || sp.get('recordId') || sp.get('id');
      const sId = hp.get('safeId') || hp.get('safe') || sp.get('safeId') || sp.get('safe');
      const sTab = hp.get('subTab') || hp.get('subtab') || sp.get('subTab') || sp.get('subtab');
      const pvFlag = hp.get('printVoucher') || sp.get('printVoucher');

      if (sId) {
        setSelectedSafeId(sId);
      } else if (sTab && !['safes', 'custodies', 'custodies_advances', 'safes_hub'].includes(sTab)) {
        setSelectedSafeId(sTab);
      }

      if (sTab === 'custodies' || sTab === 'custodies_advances' || rId) {
        setActiveMainTab('custodies');
      } else if (sTab || sId || vId) {
        setActiveMainTab('safes');
      }

      if (vId) {
        setSearchQuery(vId);
        if (pvFlag === '1' || pvFlag === 'true' || window.__appPrintCashVoucherId === vId) {
          setPendingPrintVoucherId(vId);
          if (window.__appPrintCashVoucherId === vId) window.__appPrintCashVoucherId = '';
        }
        setTimeout(() => highlightTargetRow(vId), 600);
      }
    };

    parseUrlRoute();
    window.addEventListener('hashchange', parseUrlRoute);
    window.addEventListener('popstate', parseUrlRoute);
    window.addEventListener('app_focus_transaction', handleFocusTransaction);
    return () => {
      window.removeEventListener('hashchange', parseUrlRoute);
      window.removeEventListener('popstate', parseUrlRoute);
      window.removeEventListener('app_focus_transaction', handleFocusTransaction);
    };
  }, []);

  // Auto-open CashVoucherPrintSlip when QR/URL deep-link includes printVoucher=1
  useEffect(() => {
    if (!pendingPrintVoucherId || transactionsList.length === 0) return;
    const target = transactionsList.find((t) => t.id === pendingPrintVoucherId);
    if (target) {
      setSelectedVoucherForPrint(target);
      setPendingPrintVoucherId(null);
      if (typeof window !== 'undefined' && window.__appPrintCashVoucherId === target.id) {
        window.__appPrintCashVoucherId = '';
      }
    }
  }, [pendingPrintVoucherId, transactionsList]);

  // 1. Initial Seeding and Live Safes Subscription
  useEffect(() => {
    seedInitialSafesIfEmpty().catch(() => {});

    const unsubSafes = onSnapshot(collection(db, 'cash_safes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setSafesList(list);
      if (list.length > 0) {
        setSelectedSafeId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          return list[0].id;
        });
      }
    });

    const unsubCustodies = onSnapshot(collection(db, 'custody_ledger'), (snap) => {
      setCustodyRecords(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubSuppliers = onSnapshot(collection(db, 'suppliers'), (snap) => {
      setSuppliersList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubWorkers = onSnapshot(collection(db, 'employees'), (snap) => {
      setWorkersList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubClients = onSnapshot(collection(db, 'clients'), (snap) => {
      setClientsList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubBanks = onSnapshot(collection(db, 'corporate_banks'), (snap) => {
      setCorporateBanks(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubLinks = onSnapshot(doc(db, 'system_config', 'accounting_links'), (snap) => {
      if (snap.exists()) {
        setAccountingLinks(snap.data());
      }
    });

    const unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), (snap) => {
      setChartAccounts(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubTreasury = onSnapshot(doc(db, 'system_config', 'treasury_settings'), (snap) => {
      if (snap.exists()) setTreasuryConfig(snap.data());
    });

    return () => {
      unsubSafes();
      unsubCustodies();
      unsubSuppliers();
      unsubWorkers();
      unsubClients();
      unsubBanks();
      unsubLinks();
      unsubCoa();
      unsubTreasury();
    };
  }, []);

  // 2. Live Transactions Subscription for Active Safe (captures both source & target transfers)
  const [isSafeTxLoaded, setIsSafeTxLoaded] = useState(false);
  useEffect(() => {
    if (!selectedSafeId) return;
    setIsSafeTxLoaded(false);
    let sourceDocs = {};
    let targetDocs = {};
    let sourceReady = false;
    let targetReady = false;

    const mergeAndSet = () => {
      const merged = { ...sourceDocs, ...targetDocs };
      const list = Object.values(merged).sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
      );
      setTransactionsList(list);
      if (sourceReady && targetReady) {
        setIsSafeTxLoaded(true);
      }
    };

    const qSource = query(
      collection(db, 'cash_transactions'),
      where('safeId', '==', selectedSafeId)
    );
    const unsubSource = onSnapshot(qSource, (snap) => {
      sourceDocs = {};
      snap.docs.forEach((d) => {
        sourceDocs[d.id] = { id: d.id, ...d.data() };
      });
      sourceReady = true;
      mergeAndSet();
    });

    const qTarget = query(
      collection(db, 'cash_transactions'),
      where('targetSafeId', '==', selectedSafeId)
    );
    const unsubTarget = onSnapshot(qTarget, (snap) => {
      targetDocs = {};
      snap.docs.forEach((d) => {
        targetDocs[d.id] = { id: d.id, ...d.data() };
      });
      targetReady = true;
      mergeAndSet();
    });

    return () => {
      unsubSource();
      unsubTarget();
    };
  }, [selectedSafeId]);

  // Active Safe Resolver
  const activeSafe = useMemo(() => {
    return safesList.find((s) => s.id === selectedSafeId) || safesList[0];
  }, [safesList, selectedSafeId]);

  // Safe balance & banknote denomination reconciliation is now strictly server-authoritative
  // (`financeRecalculateSafeBalance` Cloud Function in `functions/finance/custodyLedgerEngine.js`).
  // Client-side auto-repair useEffect removed to prevent multi-tab race conditions.

  // Two-Party Transfer Handshake State & Helper Memos
  const [transferHandshakeModal, setTransferHandshakeModal] = useState({
    isOpen: false,
    transfer: null,
    mode: 'confirm', // 'confirm' | 'reject'
    rejectReason: '',
    receiverDenominations: {},
    isSubmitting: false
  });

  const pendingIncomingTransfers = useMemo(() => {
    return transactionsList.filter(
      (tx) =>
        tx.type === 'safe_transfer' &&
        tx.targetSafeId === activeSafe?.id &&
        tx.status === 'pending_receiver_approval'
    );
  }, [transactionsList, activeSafe]);

  const pendingOutgoingTransfers = useMemo(() => {
    return transactionsList.filter(
      (tx) =>
        tx.type === 'safe_transfer' &&
        (tx.sourceSafeId === activeSafe?.id || tx.safeId === activeSafe?.id) &&
        tx.status === 'pending_receiver_approval'
    );
  }, [transactionsList, activeSafe]);

  const canConfirmTransfer = useMemo(() => {
    if (!currentUser || isReadOnlySafes) return false;
    if (currentUser.isGeneralAdmin || currentUser.role === 'general_admin') return true;
    if (activeSafe?.responsibleUserId && activeSafe.responsibleUserId === currentUser.id) return true;
    if (activeSafe?.authorizerUserId && activeSafe.authorizerUserId === currentUser.id) return true;
    return false;
  }, [currentUser, activeSafe, isReadOnlySafes]);

  // Distinct Theme for Selected Safe
  const safeTheme = SAFE_THEMES[activeSafe?.color] || SAFE_THEMES.blue;

  const activeSafeIsVirtual = isVirtualSafe(activeSafe);
  const virtualLimitUsage = useMemo(() => {
    if (!activeSafeIsVirtual || !activeSafe?.id) return { dailyUsed: 0, monthlyUsed: 0 };
    return computeVirtualSafeLimitUsage(transactionsList, activeSafe.id, getCairoTodayDateKey());
  }, [activeSafeIsVirtual, activeSafe?.id, transactionsList]);

  const activeWallet = activeSafe?.balances?.EGP || { currentBalance: 0, denominations: {} };
  const currentSafeBal = Number(activeWallet.currentBalance) || 0;
  const currentSafeDenoms = activeWallet.denominations || {};
  const maxLimit = Number(activeSafe?.maxSafetyLimit) || 100000;
  const limitPercentage = Math.min(100, Math.round((currentSafeBal / maxLimit) * 100));
  const isNearLimit = limitPercentage >= 80;
  const isOverLimit = currentSafeBal > maxLimit;

  // Filtered Transactions
  const filteredTransactions = useMemo(() => {
    return transactionsList.filter((tx) => {
      if (filterType !== 'all' && tx.type !== filterType) return false;
      if (filterAccount !== 'all' && tx.mainAccount !== filterAccount) return false;
      if (filterStatus !== 'all' && tx.status !== filterStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const desc = (tx.description || '').toLowerCase();
        const id = (tx.id || '').toLowerCase();
        const sub = (tx.subAccountName || '').toLowerCase();
        const by = (tx.issuedByName || '').toLowerCase();
        const srcSafe = (tx.sourceSafeNameAr || tx.sourceSafeNameEn || '').toLowerCase();
        const tgtSafe = (tx.targetSafeNameAr || tx.targetSafeNameEn || '').toLowerCase();
        const ref = (tx.transferRef || '').toLowerCase();
        const handle = (tx.counterpartyHandle || '').toLowerCase();
        return desc.includes(q) || id.includes(q) || sub.includes(q) || by.includes(q) || srcSafe.includes(q) || tgtSafe.includes(q) || ref.includes(q) || handle.includes(q);
      }
      return true;
    });
  }, [transactionsList, filterType, filterAccount, filterStatus, searchQuery]);

  // Dynamic accounts present in current transactions list for ledger table filter
  const availableAccountsForFilter = useMemo(() => {
    const accountKeys = new Set();
    transactionsList.forEach((tx) => {
      if (tx.mainAccount) accountKeys.add(String(tx.mainAccount).trim());
    });
    return Array.from(accountKeys).map((code) => {
      const match = chartAccounts.find((a) => String(a.code || a.id).trim() === code);
      const name = match ? (isAr ? match.nameAr : (match.nameEn || match.nameAr)) : code;
      return {
        value: code,
        label: `[${code}] ${name}`
      };
    });
  }, [transactionsList, chartAccounts, isAr]);

  // Handle Transfer Receipt Confirmation
  const handleExecuteConfirmTransfer = async () => {
    const tr = transferHandshakeModal.transfer;
    if (!tr) return;
    const needsDenoms = Boolean(tr.needsReceiverBanknotes && !isVirtualSafe(activeSafe));
    let cleanDenoms = null;
    if (needsDenoms) {
      cleanDenoms = Object.fromEntries(
        Object.entries(transferHandshakeModal.receiverDenominations || {}).map(([k, v]) => [k, Number(v) || 0])
      );
      const total = calculateBanknoteTotal(cleanDenoms);
      if (Math.abs(total - Number(tr.amount || 0)) > 0.005) {
        showAlert({
          message: isAr
            ? `إجمالي الفئات الورقية المستلمة (${total.toLocaleString()}) يجب أن يطابق مبلغ التحويل (${Number(tr.amount || 0).toLocaleString()}).`
            : `Received banknote total (${total.toLocaleString()}) must equal transfer amount (${Number(tr.amount || 0).toLocaleString()}).`,
          variant: 'warning',
        });
        return;
      }
    }
    setTransferHandshakeModal((prev) => ({ ...prev, isSubmitting: true }));
    try {
      await confirmInterSafeTransfer({
        voucherId: tr.id,
        denominations: cleanDenoms,
        currentUser
      });
      setTransferHandshakeModal({ isOpen: false, transfer: null, mode: 'confirm', rejectReason: '', receiverDenominations: {}, isSubmitting: false });
    } catch (err) {
      showAlert({ message: err.message || (isAr ? 'فشل تأكيد الاستلام' : 'Failed to confirm receipt'), variant: 'error' });
      setTransferHandshakeModal((prev) => ({ ...prev, isSubmitting: false }));
    }
  };

  // Handle Transfer Rejection
  const handleExecuteRejectTransfer = async () => {
    const tr = transferHandshakeModal.transfer;
    if (!tr) return;
    if (!transferHandshakeModal.rejectReason.trim()) {
      showAlert({ message: isAr ? 'يرجى كتابة سبب رفض الاستلام' : 'Please provide a reason for rejecting the transfer', variant: 'warning' });
      return;
    }
    setTransferHandshakeModal((prev) => ({ ...prev, isSubmitting: true }));
    try {
      await rejectInterSafeTransfer({
        voucherId: tr.id,
        reason: transferHandshakeModal.rejectReason.trim(),
        currentUser
      });
      setTransferHandshakeModal({ isOpen: false, transfer: null, mode: 'confirm', rejectReason: '', isSubmitting: false });
    } catch (err) {
      showAlert({ message: err.message || (isAr ? 'فشل رفض التحويل' : 'Failed to reject transfer'), variant: 'error' });
      setTransferHandshakeModal((prev) => ({ ...prev, isSubmitting: false }));
    }
  };

  // Handle Align Banknotes & Finalize Cash Draft
  const handleConfirmAlignDraft = async () => {
    const v = alignDraftModal.voucher;
    if (!v) return;
    const cleanDenoms = Object.fromEntries(
      Object.entries(alignDraftModal.denominations || {}).map(([k, val]) => [k, Number(val) || 0])
    );
    const counted = calculateBanknoteTotal(cleanDenoms);
    const expected = Math.abs(Number(v.amount) || 0);
    if ((v.currency || 'EGP') === 'EGP' && Math.abs(counted - expected) > 0.005) {
      setAlignDraftModal((p) => ({
        ...p,
        errorMsg: isAr
          ? `إجمالي الفئات الورقية (${counted.toLocaleString()}) يجب أن يطابق قيمة السند (${expected.toLocaleString()}).`
          : `Banknote total (${counted.toLocaleString()}) must equal voucher amount (${expected.toLocaleString()}).`,
      }));
      return;
    }
    const suf = checkSufficientBanknotes(currentSafeDenoms, cleanDenoms, v.direction === 'out');
    if ((v.currency || 'EGP') === 'EGP' && !suf.isSufficient) {
      setAlignDraftModal((p) => ({
        ...p,
        errorMsg: isAr
          ? 'بعض الفئات الورقية المختارة غير متوفرة حالياً في رصيد الخزينة.'
          : 'Selected banknote denominations are insufficient in this safe right now.',
      }));
      return;
    }

    setAlignDraftModal((p) => ({ ...p, isSubmitting: true, errorMsg: '' }));
    try {
      await finalizeCashDraft({
        voucherId: v.id,
        denominations: cleanDenoms,
        currentUser,
      });
      setAlignDraftModal({ isOpen: false, voucher: null, denominations: {}, errorMsg: '', isSubmitting: false });
    } catch (err) {
      setAlignDraftModal((p) => ({
        ...p,
        isSubmitting: false,
        errorMsg: err?.message || (isAr ? 'تعذر مطابقة واعتماد المسودة' : 'Failed to finalize draft'),
      }));
    }
  };

  // Handle Voucher Reversal
  const handleConfirmReversal = async () => {
    if (!reversalDialog.voucher) return;
    if (!reversalDialog.reason.trim()) {
      showAlert({ message: isAr ? 'يرجى تدوين سبب إلغاء وعكس السند المالي' : 'Please provide a justification for voiding/reversing this voucher.', variant: 'warning' });
      return;
    }
    setIsReversing(true);
    try {
      await reverseCashVoucher({
        voucherId: reversalDialog.voucher.id,
        reason: reversalDialog.reason,
        currentUser
      });
      setReversalDialog({ isOpen: false, voucher: null, reason: '' });
    } catch (err) {
      showAlert({ message: err.message || (isAr ? 'فشل إلغاء السند' : 'Failed to reverse voucher'), variant: 'error' });
    } finally {
      setIsReversing(false);
    }
  };

  const custodianName = useMemo(() => {
    if (!activeSafe) return '';
    const user = usersList.find((u) => u.id === activeSafe.responsibleUserId);
    if (!user) return activeSafe.responsibleUserId || '';
    return isAr ? (user.nameAr || user.name || user.id) : (user.name || user.nameAr || user.id);
  }, [activeSafe, usersList, isAr]);

  return (
    <div className={`space-y-4 font-sans ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Folder-Style Safes & Custodies Subtab Strip + Merged Content Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'الخزائن والعهد' : 'Safes & Custodies'}
          activeId={activeMainTab === 'custodies' ? 'custodies' : selectedSafeId}
          onChange={(tabId) => {
            if (tabId === 'custodies') {
              setActiveMainTab('custodies');
            } else {
              setSelectedSafeId(tabId);
              setActiveMainTab('safes');
            }
          }}
          tabs={[
            ...safesList.map((safe) => {
              const theme = SAFE_THEMES[safe.color] || SAFE_THEMES.blue;
              const safeName = isAr ? safe.nameAr : (safe.nameEn || safe.nameAr);
              const safeBal = (safe.balances?.EGP?.currentBalance || 0).toLocaleString();
              return {
                id: safe.id,
                avatarUrl: safe.logoDataUrl || '',
                dotClass: theme.dot,
                label: safeName,
                title: safeName,
                labelClassName: 'truncate max-w-[160px]',
                count: `${safeBal} ${isAr ? 'ج' : 'EGP'}`,
              };
            }),
            {
              id: 'custodies',
              icon: UserCheck,
              label: isAr ? 'العهد والسلف' : 'Custodies & Advances',
              title: isAr ? 'سجل العهد والسلف' : 'Custodies & Advances Register',
              count: custodyRecords.length,
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 space-y-6 relative z-10">

      {/* VIEW 1: Active Safe Dashboard & Ledger */}
      {activeMainTab === 'safes' && activeSafe && (
        <div className="space-y-6">
          {/* 1. Safe Hero Balance & Quick Actions Bar — Calm White Royal Ledger Surface */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs relative overflow-hidden">
            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              {/* Balance & Safe Identity */}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-slate-500 text-xs mb-1.5 font-medium">
                  <SafeAvatar safe={activeSafe} size="md" />
                  <div className="min-w-0 leading-tight">
                    <div className="font-extrabold text-slate-900 text-sm truncate flex flex-wrap items-center gap-1.5">
                      <span>{isAr ? activeSafe.nameAr : (activeSafe.nameEn || activeSafe.nameAr)}</span>
                      {activeSafeIsVirtual && (
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            activeSafe.safeType === 'instapay'
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {getWalletProviderLabel(activeSafe, isAr) || getSafeTypeLabel(activeSafe, isAr)}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <CopyableCode code={activeSafe.id} />
                      {activeSafeIsVirtual && activeSafe.accountIdentifier && (
                        <CopyableCode code={activeSafe.accountIdentifier} className="text-indigo-700" />
                      )}
                    </div>
                  </div>
                  <span className="text-slate-300">•</span>
                  <span className="text-slate-500">
                    {isAr ? 'أمين الخزينة:' : 'Custodian:'}{' '}
                    <strong className="text-slate-800 font-bold">{custodianName}</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 my-2">
                  <span className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-slate-900">
                    {currentSafeBal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span
                    className="text-sm sm:text-base font-black text-brand-600"
                    title={isAr ? 'جنيه مصري (EGP)' : 'Egyptian Pound (EGP)'}
                  >
                    {isAr ? 'ج.م' : 'EGP'}
                  </span>
                  <RowCommentButton
                    docId={activeSafe.id}
                    docNumber={isAr ? activeSafe.nameAr : (activeSafe.nameEn || activeSafe.nameAr)}
                    tab="cash_safes"
                    module="finance"
                    subTab={selectedSafeId || 'safes'}
                  />
                </div>

                {/* Safety Ceiling Limit Progress Bar */}
                <div className="mt-3.5 max-w-md">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span title={isAr ? 'نسبة الإشغال من حد الأمان الأقصى للخزينة' : 'Percentage utilization of maximum safe safety limit'}>
                      {isAr ? 'حد الأمان:' : 'Safety Limit:'}
                    </span>
                    <span className="font-mono font-bold text-slate-800">
                      {limitPercentage}% ({currentSafeBal.toLocaleString()} / {maxLimit.toLocaleString()} {isAr ? 'ج.م' : 'EGP'})
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200/80">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isOverLimit ? 'bg-rose-500' : isNearLimit ? 'bg-amber-500' : 'bg-brand-600'
                      }`}
                      style={{ width: `${limitPercentage}%` }}
                    />
                  </div>
                  {isOverLimit && (
                    <span
                      className="text-[11px] text-rose-700 font-bold mt-1.5 inline-flex items-center gap-1.5 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200"
                      title={isAr
                        ? 'تنبيه: تجاوزت النقدية بالخزينة حد الأمان الأقصى! يرجى توريد الفائض للبنك.'
                        : 'Warning: Safe balance exceeds max safety limit! Please deposit surplus to bank.'}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                      <span>{isAr ? 'تجاوز حد الأمان' : 'Over Limit'}</span>
                    </span>
                  )}
                </div>

                {/* Virtual Safe Daily / Monthly Outgoing Limit Progress Bars */}
                {activeSafeIsVirtual &&
                  (Number(activeSafe.transactionLimits?.daily) > 0 ||
                    Number(activeSafe.transactionLimits?.monthly) > 0) && (
                    <div className="mt-3 max-w-md grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {Number(activeSafe.transactionLimits?.daily) > 0 && (() => {
                        const lim = Number(activeSafe.transactionLimits.daily);
                        const pct = Math.min(100, Math.round((virtualLimitUsage.dailyUsed / lim) * 100));
                        const over = virtualLimitUsage.dailyUsed > lim;
                        return (
                          <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/80">
                            <div className="flex items-center justify-between text-[10px] mb-1">
                              <span className="font-bold text-slate-600">{isAr ? 'الحد اليومي' : 'Daily Limit'}</span>
                              <span className={`font-mono font-bold ${over ? 'text-rose-600' : 'text-slate-800'}`}>
                                {virtualLimitUsage.dailyUsed.toLocaleString()} / {lim.toLocaleString()}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${over ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-indigo-500'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })()}
                      {Number(activeSafe.transactionLimits?.monthly) > 0 && (() => {
                        const lim = Number(activeSafe.transactionLimits.monthly);
                        const pct = Math.min(100, Math.round((virtualLimitUsage.monthlyUsed / lim) * 100));
                        const over = virtualLimitUsage.monthlyUsed > lim;
                        return (
                          <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/80">
                            <div className="flex items-center justify-between text-[10px] mb-1">
                              <span className="font-bold text-slate-600">{isAr ? 'الحد الشهري' : 'Monthly Limit'}</span>
                              <span className={`font-mono font-bold ${over ? 'text-rose-600' : 'text-slate-800'}`}>
                                {virtualLimitUsage.monthlyUsed.toLocaleString()} / {lim.toLocaleString()}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${over ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-purple-500'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
              </div>

              {/* Action Triggers: Primary Brand Blue & Soft Semantic Operations */}
              {(canCreateCashVoucher || canExchangeCash || canAuditSafe) && (
                <div className="flex flex-col gap-2 shrink-0">
                  {canCreateCashVoucher && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setVoucherModal({ isOpen: true, initialType: 'disbursement' })}
                        className="flex items-center justify-center py-2.5 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl font-black text-xs sm:text-sm transition cursor-pointer gap-2 border border-rose-200 shadow-2xs"
                        title={isAr ? 'إنشاء سند صرف نقدية جديد' : 'Create new cash disbursement voucher'}
                      >
                        <ArrowUpRight className="h-4 w-4 shrink-0" />
                        <span>{isAr ? 'سند صرف' : 'Disbursement'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setVoucherModal({ isOpen: true, initialType: 'collection' })}
                        className="flex items-center justify-center py-2.5 px-4 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-black text-xs sm:text-sm transition cursor-pointer gap-2 border border-brand-600 shadow-xs"
                        title={isAr ? 'إنشاء سند تحصيل نقدية جديد' : 'Create new cash receipt voucher'}
                      >
                        <ArrowDownLeft className="h-4 w-4 shrink-0" />
                        <span>{isAr ? 'سند تحصيل' : 'Cash Receipt'}</span>
                      </button>
                    </div>
                  )}

                  {/* Secondary Internal Operations */}
                  <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100">
                    {canCreateCashVoucher && (
                      <button
                        type="button"
                        onClick={() => setIsTransferModalOpen(true)}
                        className="flex-1 flex items-center justify-center py-1.5 px-2.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl font-bold text-[11px] transition cursor-pointer gap-1.5 border border-slate-200"
                        title={isAr ? 'تحويل إلى خزينة أخرى أو حساب بنكي' : 'Transfer to another safe or bank account'}
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5 text-brand-600 shrink-0" />
                        <span className="truncate">{isAr ? 'تحويل / بنك' : 'Transfer / Bank'}</span>
                      </button>
                    )}

                    {canExchangeCash && !activeSafeIsVirtual && (
                      <button
                        type="button"
                        onClick={() => setIsChangeModalOpen(true)}
                        className="flex-1 flex items-center justify-center py-1.5 px-2.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl font-bold text-[11px] transition cursor-pointer gap-1.5 border border-slate-200"
                        title={isAr ? 'عملية فكة وتظبيط فئات' : 'Change Exchange'}
                      >
                        <Coins className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span className="truncate">{isAr ? 'فكة فئات' : 'Change Notes'}</span>
                      </button>
                    )}

                    {canAuditSafe && (
                      <button
                        type="button"
                        onClick={() => setIsAuditModalOpen(true)}
                        className="flex-1 flex items-center justify-center py-1.5 px-2.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl font-bold text-[11px] transition cursor-pointer gap-1.5 border border-slate-200"
                        title={activeSafeIsVirtual ? (isAr ? 'مطابقة رصيد الحساب مع التطبيق' : 'Reconcile virtual app balance') : (isAr ? 'جرد فعلي وتظبيط رصيد الخزينة' : 'Audit & Reconcile')}
                      >
                        <Scale className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                        <span className="truncate">{activeSafeIsVirtual ? (isAr ? 'مطابقة رصيد' : 'Reconcile') : (isAr ? 'جرد وتظبيط' : 'Reconcile')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Pending Incoming Transfers Handshake Banner */}
          {pendingIncomingTransfers.length > 0 && (
            <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border-2 border-amber-400/80 rounded-2xl p-4 shadow-md space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-amber-500 text-white rounded-xl shadow-xs">
                    <ArrowLeftRight className="h-5 w-5" />
                  </div>
                  <div>
                    <h4
                      className="font-extrabold text-sm text-amber-950 flex items-center gap-2"
                      title={isAr
                        ? 'تم خصم النقدية من الخزينة المصدر وبانتظار عد الفئات وتأكيد الاستلام لإيداعها في رصيد هذه الخزينة'
                        : 'Cash has been dispatched from source vault. Verify note counts and confirm receipt to credit this vault.'}
                    >
                      <span>{isAr ? 'تحويلات واردة معلقة' : 'Pending Transfers'}</span>
                      <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-200/80 text-amber-900 border border-amber-300">
                        {pendingIncomingTransfers.length}
                      </span>
                    </h4>
                  </div>
                </div>
              </div>

              {/* List of Incoming Transfers */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {pendingIncomingTransfers.map((tr) => (
                  <div
                    key={tr.id}
                    id={tr.id}
                    className="bg-white rounded-xl p-3.5 border border-amber-200/90 shadow-xs flex flex-col justify-between gap-3 hover:border-amber-400 transition"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 leading-tight">
                          <h5 className="font-bold text-sm text-slate-900 truncate">
                            {isAr ? `من: ${tr.sourceSafeNameAr || tr.sourceSafeId}` : `From: ${tr.sourceSafeNameEn || tr.sourceSafeId}`}
                          </h5>
                          <CopyableCode code={tr.id} className="mt-0.5" />
                        </div>
                        <div className="text-end">
                          <span className="text-base font-black font-mono text-emerald-700">
                            {Number(tr.amount).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                          </span>
                        </div>
                      </div>

                      {/* Denominations Pill Breakdown */}
                      {tr.denominations && Object.keys(tr.denominations).some((k) => Number(tr.denominations[k]) !== 0) && (
                        <div className="flex flex-wrap gap-1 bg-slate-50 p-2 rounded-lg border border-slate-100 text-[11px] font-mono">
                          {Object.entries(tr.denominations)
                            .filter(([_, count]) => Number(count) !== 0)
                            .map(([denom, count]) => {
                              const numCount = Number(count) || 0;
                              const isNegative = numCount < 0;
                              return (
                                <span
                                  key={denom}
                                  className={`px-1.5 py-0.5 rounded border text-[11px] ${
                                    isNegative
                                      ? 'bg-amber-50 border-amber-300 text-amber-900 font-bold'
                                      : 'bg-white border-slate-200 text-slate-700'
                                  }`}
                                >
                                  {denom}ج × {numCount}{isNegative ? (isAr ? ' (فكة)' : ' (chg)') : ''}
                                </span>
                              );
                            })}
                        </div>
                      )}

                      {tr.description && (
                        <p className="text-xs text-slate-600 line-clamp-2">{tr.description}</p>
                      )}

                      <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1 border-t border-slate-100">
                        <span>{isAr ? 'المرسل:' : 'Sender:'} {tr.initiatedByName || tr.issuedByName || '—'}</span>
                        <span className="font-mono">{tr.createdAt ? tr.createdAt.slice(0, 16).replace('T', ' ') : ''}</span>
                      </div>
                    </div>

                    {/* Confirmation / Rejection Buttons */}
                    <div className="flex items-center gap-2 pt-2 border-t border-amber-100">
                      <button
                        type="button"
                        disabled={!canConfirmTransfer}
                        onClick={() =>
                          setTransferHandshakeModal({
                            isOpen: true,
                            transfer: tr,
                            mode: 'confirm',
                            rejectReason: '',
                            isSubmitting: false
                          })
                        }
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
                        title={isAr ? 'تأكيد واستلام النقدية وإيداعها بالخزينة' : 'Confirm physical receipt and credit this vault'}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>{isAr ? 'تأكيد الاستلام' : 'Confirm Receipt'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canConfirmTransfer}
                        onClick={() =>
                          setTransferHandshakeModal({
                            isOpen: true,
                            transfer: tr,
                            mode: 'reject',
                            rejectReason: '',
                            isSubmitting: false
                          })
                        }
                        className="flex items-center justify-center gap-1 py-2 px-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        title={isAr ? 'رفض وإعادة للخزينة المصدر' : 'Reject & Return'}
                      >
                        <X className="h-4 w-4" />
                        <span>{isAr ? 'رفض' : 'Reject'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pending Outgoing Transfers Status Strip */}
          {pendingOutgoingTransfers.length > 0 && (
            <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3 flex items-center justify-between flex-wrap gap-2 text-xs">
              <div
                className="flex items-center gap-2 text-blue-900 font-bold"
                title={isAr
                  ? `يوجد ${pendingOutgoingTransfers.length} تحويل صادر من هذه الخزينة تم خصمه وبانتظار استلام واعتماد الخزينة المستلمة.`
                  : `${pendingOutgoingTransfers.length} outgoing transfer(s) dispatched and awaiting target custodian confirmation.`}
              >
                <Clock className="h-4 w-4 text-blue-600 shrink-0" />
                <span>
                  {isAr
                    ? `تحويلات صادرة معلقة (${pendingOutgoingTransfers.length})`
                    : `Outgoing Pending (${pendingOutgoingTransfers.length})`}
                </span>
              </div>
              <span className="font-mono font-black text-blue-800">
                {pendingOutgoingTransfers.reduce((sum, t) => sum + (Number(t.amount) || 0), 0).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
              </span>
            </div>
          )}

          {/* 2. Real-Time Banknote Inventory Grid (Physical Safes only) */}
          {!activeSafeIsVirtual && (
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins className={`h-5 w-5 ${safeTheme.breakdownIcon}`} />
                <h4
                  className="font-extrabold text-sm text-slate-800"
                  title={isAr ? 'جرد الفئات النقدية الحالية — تحديث لحظي مع كل حركة' : 'Current banknote breakdown — real-time ledger balance'}
                >
                  {isAr ? 'الفئات النقدية' : 'Banknote Inventory'}
                </h4>
              </div>
            </div>

            <div className="grid grid-cols-4 md:grid-cols-8 gap-2.5">
              {EGP_DENOMINATIONS.map((denom) => {
                const count = Number(currentSafeDenoms[denom]) || 0;
                const totalValue = count * denom;
                return (
                  <div
                    key={denom}
                    className={`rounded-2xl p-3 border text-center transition flex flex-col justify-between ${
                      count > 0 ? safeTheme.breakdownCardActive : 'bg-slate-50/40 border-slate-100 opacity-60'
                    }`}
                  >
                    <div className="text-xs font-black text-slate-700">
                      {denom} {isAr ? 'ج.م' : 'EGP'}
                    </div>
                    <div className="my-1.5">
                      <span className="text-lg font-black font-mono text-slate-900 block leading-none">
                        {count.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-slate-400 font-normal">
                        {isAr ? 'ورقة' : 'Notes'}
                      </span>
                    </div>
                    <div className={`text-[11px] font-mono font-bold ${count > 0 ? safeTheme.breakdownActiveValue : 'text-slate-400'} border-t border-slate-200/60 pt-1`}>
                      {totalValue.toLocaleString()} {isAr ? 'ج' : 'EGP'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )}

          {/* 3. Chronological Transactions Stream Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden space-y-4 p-5">
            {(() => {
              const cashFilterCount = [
                searchQuery.trim() !== '',
                filterType !== 'all',
                filterAccount !== 'all',
                filterStatus !== 'all',
              ].filter(Boolean).length;

              return (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <Receipt className="h-5 w-5 text-slate-700" />
                      <h4
                        className="font-extrabold text-sm text-slate-900"
                        title={isAr ? 'سجل وحركات الخزينة الدفترية' : 'Chronological safe transactions ledger stream'}
                      >
                        {isAr ? 'سجل الحركات' : 'Transactions Ledger'}
                      </h4>
                      <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full font-bold">
                        {filteredTransactions.length} {isAr ? 'حركة' : 'Rows'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 ms-auto">
                      {cashFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setFilterType('all');
                            setFilterAccount('all');
                            setFilterStatus('all');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                          title={isAr ? 'إعادة ضبط البحث والفلاتر' : 'Reset search and filters'}
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isAr ? 'ضبط' : 'Reset'}</span>
                        </button>
                      )}
                      <FilterToggleButton
                        isOpen={isFiltersOpen}
                        onClick={() => setIsFiltersOpen((v) => !v)}
                        activeCount={cashFilterCount}
                        isAr={isAr}
                      />
                    </div>
                  </div>

                  {isFiltersOpen && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 pb-2 animate-in fade-in duration-150">
                      {/* Search Input */}
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className={`h-3.5 w-3.5 absolute ${isAr ? 'right-3' : 'left-3'} top-2.5 text-slate-400`} />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={isAr ? 'بحث بالسند أو البيان...' : 'Search voucher, note...'}
                          title={isAr ? 'بحث برقم السند، البيان، المستفيد...' : 'Search voucher #, payee, note...'}
                          className={`w-full ${isAr ? 'pr-8 pl-3' : 'pl-8 pr-3'} py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-1 focus:ring-slate-900`}
                        />
                      </div>

                      {/* Filter by Type */}
                      <select
                        value={filterType}
                        onChange={(e) => setFilterType(e.target.value)}
                        title={isAr ? 'تصفية حسب نوع الحركة' : 'Filter by transaction type'}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-xl text-xs font-bold bg-white text-slate-700 cursor-pointer"
                      >
                        <option value="all">{isAr ? 'كل الأنواع' : 'All Types'}</option>
                        {CASH_TRANSACTION_TYPES.map((t) => (
                          <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
                        ))}
                      </select>

                      {/* Filter by GL Account */}
                      <select
                        value={filterAccount}
                        onChange={(e) => setFilterAccount(e.target.value)}
                        title={isAr ? 'تصفية حسب حساب الأستاذ العام' : 'Filter by ledger account'}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-xl text-xs font-bold bg-white text-slate-700 cursor-pointer"
                      >
                        <option value="all">{isAr ? 'كل الحسابات' : 'All Accounts'}</option>
                        {availableAccountsForFilter.map((a) => (
                          <option key={a.value} value={a.value}>{a.label}</option>
                        ))}
                      </select>

                      {/* Filter by Status */}
                      <select
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                        title={isAr ? 'تصفية حسب حالة السند' : 'Filter by voucher status'}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-xl text-xs font-bold bg-white text-slate-700 cursor-pointer"
                      >
                        <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                        <option value="posted">{isAr ? 'معتمد' : 'Posted'}</option>
                        <option value="draft_pending_banknotes">{isAr ? 'بانتظار الفئات' : 'Notes Pending'}</option>
                        <option value="draft">{isAr ? 'مسودة' : 'Draft'}</option>
                        <option value="pending_approval">{isAr ? 'بانتظار الاعتماد' : 'Pending Approval'}</option>
                        <option value="cancelled">{isAr ? 'ملغي' : 'Void'}</option>
                      </select>
                    </div>
                  )}
                </>
              );
            })()}

            {/* Drafts Awaiting Banknote Alignment Callout Banner */}
            {(() => {
              const draftVouchers = transactionsList.filter(
                (tx) => tx.status === 'draft' || tx.status === 'draft_pending_banknotes'
              );
              if (draftVouchers.length === 0) return null;
              return (
                <div className="mb-3 p-3.5 bg-gradient-to-r from-purple-50 via-indigo-50/70 to-purple-50 border border-purple-200 rounded-2xl flex items-center justify-between flex-wrap gap-2 text-xs font-bold text-purple-950 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-purple-600 text-white rounded-xl shadow-xs">
                      <Coins className="h-5 w-5" />
                    </div>
                    <div
                      title={isAr
                        ? 'قم بمطابقة الفئات الورقية عند توفرها لإغلاق السند وخصم الأوراق نهائياً.'
                        : 'Align exact banknote denominations when ready to finalize into Posted status.'}
                    >
                      <span className="font-extrabold text-sm text-purple-950 block">
                        {isAr
                          ? `مسودات بانتظار الفئات (${draftVouchers.length})`
                          : `Drafts Awaiting Notes (${draftVouchers.length})`}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAlignDraftModal(draftVouchers[0])}
                    className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl font-black text-xs shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                    title={isAr ? 'مطابقة الفئات الورقية والترحيل النهائي' : 'Align banknote denominations and finalize into Posted status'}
                  >
                    <Coins className="h-4 w-4" />
                    <span>{isAr ? 'مطابقة الفئات' : 'Align Notes'}</span>
                  </button>
                </div>
              );
            })()}

            {/* Pending Approval Callout Banner */}
            {(() => {
              const pendingVouchers = transactionsList.filter((tx) => tx.status === 'pending_approval');
              if (pendingVouchers.length === 0) return null;
              const canAuth = canAuthorizeCashVoucher({ safe: activeSafe, currentUser, treasuryConfig }).canAuthorize;
              return (
                <div className="mb-4 p-3.5 bg-gradient-to-r from-amber-50 via-amber-100/60 to-amber-50 border border-amber-300 rounded-2xl flex items-center justify-between flex-wrap gap-2 text-xs font-bold text-amber-950 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-amber-500 text-white rounded-xl shadow-xs">
                      <Clock className="h-5 w-5" />
                    </div>
                    <div
                      title={isAr
                        ? 'يمكن اعتماد وصرف السند بواسطة معتمد الخزينة أو المعتمدين العموميين أو المسؤول العام.'
                        : 'Can be authorized by safe authorizer, general authorizers, or general admin.'}
                    >
                      <span className="font-extrabold text-sm text-amber-950 block">
                        {isAr
                          ? `سندات بانتظار الاعتماد (${pendingVouchers.length})`
                          : `Pending Approvals (${pendingVouchers.length})`}
                      </span>
                    </div>
                  </div>
                  {canAuth && (
                    <button
                      type="button"
                      onClick={() => setApprovalModal({ isOpen: true, voucher: pendingVouchers[0], initialMode: 'approve' })}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-black text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer"
                      title={isAr ? 'مراجعة واعتماد وصرف السند المالي' : 'Review and authorize pending cash voucher'}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{isAr ? 'مراجعة واعتماد' : 'Review & Approve'}</span>
                    </button>
                  )}
                </div>
              );
            })()}

            {/* Table */}
            <div className="border border-slate-200 rounded-2xl overflow-x-auto min-h-[320px] pb-16">
              <table className={`w-full text-xs ${isAr ? 'text-right' : 'text-left'}`}>
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-bold">
                  <tr>
                    <th className="py-3 px-3" title={isAr ? 'التاريخ ورقم السند والمستند الضريبي' : 'Date, Voucher ID & Tax Document'}>
                      {isAr ? 'التاريخ والسند' : 'Date & Voucher'}
                    </th>
                    <th className="py-3 px-3 text-center">{isAr ? 'النوع' : 'Type'}</th>
                    <th className="py-3 px-3 text-center">{isAr ? 'المبلغ' : 'Amount'}</th>
                    <th className="py-3 px-3" title={isAr ? 'الأستاذ العام والحساب المساعد' : 'GL Main Account & Sub-Account'}>
                      {isAr ? 'الحساب' : 'Account'}
                    </th>
                    <th className="py-3 px-3">{isAr ? 'البيان' : 'Description'}</th>
                    <th className="py-3 px-3 text-center">{isAr ? 'المرفقات' : 'Attachments'}</th>
                    <th className="py-3 px-3 text-center">{isAr ? 'الرصيد بعدها' : 'Balance After'}</th>
                    <th className="py-3 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="py-3 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد حركات مطابقة' : 'No matching transactions'}
                          subtitle={isAr ? 'لا توجد حركات مسجلة تطابق محددات البحث الحالية' : 'No transactions recorded matching the current filter criteria'}
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredTransactions.map((tx) => {
                      const isTransfer = tx.type === 'safe_transfer';
                      const isTargetSafe = isTransfer && (activeSafe?.id === tx.targetSafeId);
                      const isOut = isTransfer ? !isTargetSafe : (tx.direction === 'out');
                      const isIn = isTransfer ? isTargetSafe : (tx.direction === 'in');
                      const isZero = tx.direction === 'zero_sum';

                      let typeLabel = isAr ? (tx.typeAr || tx.type) : (tx.typeEn || tx.typeAr || tx.type);
                      if (isTransfer) {
                        typeLabel = isTargetSafe
                          ? (isAr ? 'تحويل وارد' : 'Transfer In')
                          : (isAr ? 'تحويل صادر' : 'Transfer Out');
                      }

                      let mainAccLabel = isAr ? (tx.mainAccountAr || tx.mainAccount) : (tx.mainAccountEn || tx.mainAccountAr || tx.mainAccount);
                      let subAccLabel = tx.subAccountName;
                      if (isTransfer) {
                        if (isTargetSafe) {
                          mainAccLabel = isAr ? 'تحويل وارد' : 'Transfer In';
                          subAccLabel = tx.sourceSafeNameAr || tx.sourceSafeNameEn || tx.sourceSafeId
                            ? `${isAr ? 'من' : 'From'}: ${tx.sourceSafeNameAr || tx.sourceSafeNameEn || tx.sourceSafeId}`
                            : '';
                        } else {
                          mainAccLabel = isAr ? 'تحويل صادر' : 'Transfer Out';
                          subAccLabel = tx.targetSafeNameAr || tx.targetSafeNameEn || tx.targetSafeId
                            ? `${isAr ? 'إلى' : 'To'}: ${tx.targetSafeNameAr || tx.targetSafeNameEn || tx.targetSafeId}`
                            : '';
                        }
                      }

                      const authCheck = canAuthorizeCashVoucher({ voucher: tx, safe: activeSafe, currentUser, treasuryConfig });

                      // Register row actions for right-click context menu
                      const txRowActions = [
                        ...(tx.status === 'pending_approval' && authCheck.canAuthorize ? [
                          {
                            id: 'approve',
                            label: 'اعتماد السند',
                            labelAr: 'اعتماد السند',
                            labelEn: 'Approve',
                            icon: CheckCircle2,
                            onClick: () => setApprovalModal({ isOpen: true, voucher: tx, initialMode: 'approve' })
                          },
                          {
                            id: 'reject',
                            label: 'رفض السند',
                            labelAr: 'رفض السند',
                            labelEn: 'Reject',
                            icon: X,
                            variant: 'danger',
                            onClick: () => setApprovalModal({ isOpen: true, voucher: tx, initialMode: 'reject' })
                          }
                        ] : []),
                        ...(tx.status === 'pending_receiver_approval' && tx.targetSafeId === activeSafe?.id && canConfirmTransfer ? [
                          {
                            id: 'confirm_transfer',
                            label: 'تأكيد الاستلام',
                            labelAr: 'تأكيد الاستلام',
                            labelEn: 'Confirm Receipt',
                            icon: CheckCircle2,
                            onClick: () => setTransferHandshakeModal({ isOpen: true, transfer: tx, mode: 'confirm', rejectReason: '', isSubmitting: false })
                          },
                          {
                            id: 'reject_transfer',
                            label: 'رفض التحويل',
                            labelAr: 'رفض التحويل',
                            labelEn: 'Reject Transfer',
                            icon: X,
                            variant: 'danger',
                            onClick: () => setTransferHandshakeModal({ isOpen: true, transfer: tx, mode: 'reject', rejectReason: '', isSubmitting: false })
                          }
                        ] : []),
                        ...((tx.status === 'draft' || tx.status === 'draft_pending_banknotes') ? [
                          {
                            id: 'align_draft',
                            label: 'مطابقة الفئات',
                            labelAr: 'مطابقة الفئات',
                            labelEn: 'Align Notes',
                            icon: Coins,
                            onClick: () => openAlignDraftModal(tx)
                          }
                        ] : []),
                        {
                          id: 'print',
                          label: 'طباعة سند',
                          labelAr: 'طباعة سند',
                          labelEn: 'Print Slip',
                          icon: Printer,
                          onClick: () => setSelectedVoucherForPrint(tx)
                        },
                        {
                          id: 'audit',
                          label: 'سجل الرقابة',
                          labelAr: 'سجل الرقابة',
                          labelEn: 'Audit Log',
                          icon: ShieldCheck,
                          onClick: () => setSelectedVoucherForAudit(tx)
                        },
                        {
                          id: 'edit',
                          label: 'تعديل السند',
                          labelAr: 'تعديل السند',
                          labelEn: 'Edit Voucher',
                          icon: Edit,
                          onClick: () => setSelectedVoucherForEdit(tx)
                        },
                        ...((['posted', 'draft', 'draft_pending_banknotes'].includes(tx.status)) && (currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') ? [
                          {
                            id: 'reverse',
                            label: tx.status === 'draft' ? 'إلغاء المسودة' : 'عكس السند',
                            labelAr: tx.status === 'draft' ? 'إلغاء المسودة' : 'عكس السند',
                            labelEn: tx.status === 'draft' ? 'Cancel Draft' : 'Void & Reverse',
                            icon: RotateCcw,
                            variant: 'danger',
                            onClick: () => setReversalDialog({ isOpen: true, voucher: tx, reason: '' })
                          }
                        ] : [])
                      ];
                      registerRowActions(tx.id, txRowActions);

                      return (
                        <tr
                          key={tx.id}
                          id={tx.id}
                          data-row-id={tx.id}
                          data-id={tx.id}
                          data-comment-doc={tx.id}
                          data-comment-number={tx.id}
                          data-comment-tab="cash_safes"
                          data-comment-module="finance"
                          data-comment-type="table_row"
                          className="hover:bg-slate-50/80 transition"
                        >
                          {/* Column 1: Date (Prominent) + Time (Short/Subtle) + Voucher ID (Copyable) + Merged Tax Doc Icon */}
                          <td className="py-3 px-3">
                            <div className="flex items-start gap-2.5">
                              {/* Tax Document Status Icon with Hover Tooltip */}
                              <div className="mt-0.5 shrink-0 relative group">
                                {tx.taxDocumentType === 'taxable' ? (
                                  <span className="p-1.5 rounded-lg bg-purple-100 text-purple-700 border border-purple-200 inline-flex items-center justify-center cursor-help">
                                    <Receipt className="h-3.5 w-3.5" />
                                  </span>
                                ) : tx.taxDocumentType === 'non_taxable' ? (
                                  <span className="p-1.5 rounded-lg bg-blue-100 text-blue-700 border border-blue-200 inline-flex items-center justify-center cursor-help">
                                    <FileText className="h-3.5 w-3.5" />
                                  </span>
                                ) : (
                                  <span className="p-1.5 rounded-lg bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center justify-center cursor-help">
                                    <FileQuestion className="h-3.5 w-3.5" />
                                  </span>
                                )}

                                {/* Hover Tooltip */}
                                <div className="absolute z-30 bottom-full mb-1.5 start-0 hidden group-hover:block w-48 p-2 bg-slate-900 text-white text-[10px] rounded-xl shadow-xl pointer-events-none whitespace-normal">
                                  <div className="font-extrabold">
                                    {tx.taxDocumentType === 'taxable'
                                      ? (isAr ? 'فاتورة' : 'Invoice')
                                      : tx.taxDocumentType === 'non_taxable'
                                      ? (isAr ? 'إيصال استلام' : 'Receipt')
                                      : (isAr ? 'بدون مستند' : 'No Document')}
                                  </div>
                                  {tx.taxDetails?.invoiceNumber && (
                                    <div className="text-slate-300 font-mono mt-0.5">
                                      {isAr ? 'رقم الفاتورة:' : 'Inv #:'} {tx.taxDetails.invoiceNumber}
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Date, Time, Voucher ID */}
                              <div className="space-y-0.5 min-w-0">
                                {/* Date Prominent */}
                                <div className="font-black text-xs text-slate-900 leading-tight">
                                  {tx.createdAt
                                    ? new Date(tx.createdAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US', {
                                        day: '2-digit',
                                        month: 'short',
                                        year: 'numeric'
                                      })
                                    : '—'}
                                </div>

                                {/* Time Short & Subtle */}
                                <div className="text-[10px] text-slate-400 font-medium">
                                  {tx.createdAt
                                    ? new Date(tx.createdAt).toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
                                        hour: '2-digit',
                                        minute: '2-digit'
                                      })
                                    : ''}
                                </div>

                                {/* Trx Number Subtle with Quick 1-Click Copy */}
                                <div className="flex flex-col items-start gap-0.5 mt-0.5">
                                  <CopyableCode code={tx.id} className="max-w-[140px]" />
                                  {tx.taxDetails?.invoiceNumber && (
                                    <CopyableCode
                                      code={tx.taxDetails.invoiceNumber}
                                      prefix={isAr ? 'ف:' : 'INV:'}
                                      className="max-w-[140px]"
                                      title={isAr ? `رقم الفاتورة: ${tx.taxDetails.invoiceNumber}` : `Invoice #: ${tx.taxDetails.invoiceNumber}`}
                                    />
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Type */}
                          <td className="py-3 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-extrabold ${
                              isOut ? 'bg-rose-100 text-rose-800' :
                              isIn ? 'bg-emerald-100 text-emerald-800' :
                              'bg-amber-100 text-amber-800'
                            }`}>
                              {typeLabel}
                            </span>
                          </td>

                          {/* Amount */}
                          <td className="py-3 px-3 text-center font-mono font-black text-sm">
                            <span className={isOut ? 'text-rose-600' : isIn ? 'text-emerald-600' : 'text-slate-700'}>
                              {isOut ? `-${tx.amount.toLocaleString()}` : isIn ? `+${tx.amount.toLocaleString()}` : tx.amount.toLocaleString()}
                            </span>
                            <span className="text-[10px] font-normal text-slate-400 block">{tx.currency || 'EGP'}</span>
                          </td>

                          {/* Accounts */}
                          <td className="py-3 px-3">
                            <div className="font-extrabold text-slate-800">{mainAccLabel}</div>
                            {subAccLabel && (
                              <div className="text-[11px] text-slate-500 font-medium">{subAccLabel}</div>
                            )}
                            {tx.duesBatchId && (
                              <button
                                type="button"
                                onClick={() => {
                                  window.__appFocusDuesTracking = { subTab: 'suppliers' };
                                  window.dispatchEvent(
                                    new CustomEvent('app_focus_dues_tracking', { detail: { subTab: 'suppliers' } })
                                  );
                                  window.dispatchEvent(
                                    new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'dues_tracking' } })
                                  );
                                }}
                                className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 cursor-pointer"
                                title={isAr ? 'فتح دفعة المستحقات' : 'Open Dues Batch'}
                              >
                                <CopyableCode
                                  code={tx.duesBatchId}
                                  prefix={isAr ? 'دفعة:' : 'Batch:'}
                                  className="text-amber-800 hover:text-amber-950 font-bold"
                                />
                              </button>
                            )}
                            {isClientCashReceipt(tx) &&
                              tx.status === 'posted' &&
                              (tx.clientAllocation?.clientId || tx.subAccountId) && (() => {
                                const cid = tx.clientAllocation?.clientId || tx.subAccountId;
                                const gross = Number(tx.amountInEGP ?? tx.amount) || 0;
                                const alloc = Number(tx.allocatedAmount) || 0;
                                const unalloc = resolveTxUnallocatedAmount(tx, gross);
                                return unalloc > 0.01 ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      window.__appFocusDuesTracking = { subTab: 'clients', clientId: cid };
                                      window.dispatchEvent(
                                        new CustomEvent('app_focus_dues_tracking', {
                                          detail: { subTab: 'clients', clientId: cid },
                                        })
                                      );
                                      window.dispatchEvent(
                                        new CustomEvent('navigate_to_tab', {
                                          detail: { module: 'finance', tab: 'dues_tracking' },
                                        })
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-black cursor-pointer"
                                    title={isAr ? 'فتح في متابعة المستحقات لتسوية فواتير العميل' : 'Allocate in Dues Tracking'}
                                  >
                                    <span>
                                      {isAr
                                        ? `تخصيص (${unalloc.toLocaleString()})`
                                        : `Allocate (${unalloc.toLocaleString()})`}
                                    </span>
                                  </button>
                                ) : alloc > 0.01 ? (
                                  <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                                    {isAr ? 'مُخصص بالكامل' : 'Settled'}
                                  </span>
                                ) : null;
                              })()}
                            {isSupplierCashPayment(tx) &&
                              tx.status === 'posted' &&
                              (tx.supplierAllocation?.supplierId || tx.subAccountId) && (() => {
                                const sid = tx.supplierAllocation?.supplierId || tx.subAccountId;
                                const gross = Number(tx.amountInEGP ?? tx.amount) || 0;
                                const alloc = Number(tx.allocatedAmount) || 0;
                                const unalloc = resolveTxUnallocatedAmount(tx, gross);
                                return unalloc > 0.01 ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      window.__appFocusDuesTracking = {
                                        subTab: 'suppliers',
                                        supplierId: sid,
                                        openAllocModal: true,
                                      };
                                      window.dispatchEvent(
                                        new CustomEvent('app_focus_dues_tracking', {
                                          detail: {
                                            subTab: 'suppliers',
                                            supplierId: sid,
                                            openAllocModal: true,
                                          },
                                        })
                                      );
                                      window.dispatchEvent(
                                        new CustomEvent('navigate_to_tab', {
                                          detail: { module: 'finance', tab: 'dues_tracking' },
                                        })
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[10px] font-black cursor-pointer"
                                    title={isAr ? 'فتح في متابعة المستحقات لتخصيص دفعة المورد' : 'Allocate Supplier Payment in Dues Tracking'}
                                  >
                                    <span>
                                      {isAr
                                        ? `تخصيص (${unalloc.toLocaleString()})`
                                        : `Allocate (${unalloc.toLocaleString()})`}
                                    </span>
                                  </button>
                                ) : alloc > 0.01 ? (
                                  <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                                    {isAr ? 'مُخصص للمورد' : 'Allocated'}
                                  </span>
                                ) : null;
                              })()}
                          </td>

                          {/* Description */}
                          <td className="py-3 px-3 max-w-[240px] text-slate-700" title={tx.description}>
                            <div className="truncate">{tx.description || '—'}</div>
                            {(tx.isFeeChild || tx.transferRef || tx.counterpartyHandle) && (
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                {tx.isFeeChild && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                                    {isAr ? 'عمولة (.2)' : 'Fee (.2)'}
                                  </span>
                                )}
                                {tx.transferRef && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-mono font-bold" dir="ltr">
                                    RRN: {tx.transferRef}
                                  </span>
                                )}
                                {tx.counterpartyHandle && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-mono truncate max-w-[140px]" dir="ltr">
                                    {tx.counterpartyHandle}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Column 6: Attachments Column with Thumbnail on Hover & Click to View */}
                          <td className="py-3 px-3 text-center">
                            {(() => {
                              const rawAttachments = Array.isArray(tx.attachments) && tx.attachments.length > 0
                                ? tx.attachments
                                : (tx.attachment ? [tx.attachment] : []);

                              if (rawAttachments.length === 0) {
                                return <span className="text-slate-300 text-xs">—</span>;
                              }

                              return (
                                <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                  {rawAttachments.map((att, attIdx) => {
                                    const isPrintedVer = typeof att === 'object' && att.kind === PRINTED_RECEIPT_KIND;
                                    const url = typeof att === 'string' ? att : (att.url || att.dataUrl || '');
                                    const name = typeof att === 'string' ? `مستند ${attIdx + 1}` : (att.name || `مستند ${attIdx + 1}`);
                                    const type = typeof att === 'object' ? (att.type || att.mimeType || '') : '';
                                    const isImg = !isPrintedVer && (type.startsWith('image/') || url.startsWith('data:image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(url) || /\.(png|jpe?g|webp|gif|svg)$/i.test(name));
                                    const isPdf = !isPrintedVer && (type === 'application/pdf' || url.startsWith('data:application/pdf') || /\.pdf$/i.test(url) || /\.pdf$/i.test(name));

                                    return (
                                      <button
                                        key={att.id || attIdx}
                                        type="button"
                                        onClick={() => {
                                          setHoveredAttachmentInfo(null);
                                          setSelectedAttachmentRecordList(rawAttachments);
                                          setSelectedAttachmentForView(att);
                                        }}
                                        onMouseEnter={(e) => {
                                          if (isPrintedVer) return;
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setHoveredAttachmentInfo({ att, rect, isImg, isPdf, url, name });
                                        }}
                                        onMouseLeave={() => setHoveredAttachmentInfo(null)}
                                        className={`p-1.5 rounded-lg border transition cursor-pointer flex items-center justify-center gap-0.5 ${
                                          isPrintedVer
                                            ? 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100 hover:border-violet-300'
                                            : isImg
                                            ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 hover:border-blue-300'
                                            : isPdf
                                            ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 hover:border-rose-300'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                                        }`}
                                        title={isPrintedVer ? (isAr ? `نسخة مطبوعة v${att.version || 1} — للمعاينة فقط` : `Printed Voucher v${att.version || 1} (Preview Only)`) : name}
                                      >
                                        {isPrintedVer ? (
                                          <>
                                            <Printer className="h-3 w-3" />
                                            <span className="font-mono text-[10px] font-black">v{att.version || 1}</span>
                                          </>
                                        ) : isImg ? (
                                          <FileImage className="h-3.5 w-3.5" />
                                        ) : isPdf ? (
                                          <FileText className="h-3.5 w-3.5" />
                                        ) : (
                                          <Paperclip className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })()}
                          </td>

                          {/* Balance After */}
                          <td className="py-3 px-3 text-center font-mono font-bold text-slate-800">
                            {(() => {
                              const bal = isTargetSafe
                                ? (tx.targetBalanceAfter !== undefined ? tx.targetBalanceAfter : (tx.status === 'pending_receiver_approval' ? undefined : tx.balanceAfter))
                                : tx.balanceAfter;
                              return bal !== undefined ? `${bal.toLocaleString()} ${isAr ? 'ج' : 'EGP'}` : '—';
                            })()}
                          </td>

                          {/* Status */}
                          <td className="py-3 px-3 text-center">
                            {tx.status === 'posted' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                <span>{isAr ? 'معتمد' : 'Posted'}</span>
                              </span>
                            ) : tx.status === 'draft_pending_banknotes' ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200"
                                title={isAr ? 'مُرحّل محاسبياً — بانتظار مطابقة الفئات الورقية' : 'GL-posted — awaiting physical banknote alignment'}
                              >
                                <Coins className="h-3 w-3" />
                                <span>{isAr ? 'بانتظار الفئات' : 'Notes Pending'}</span>
                              </span>
                            ) : tx.status === 'draft' ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200"
                                title={isAr ? 'مسودة مستقبلية غير مُرحّلة' : 'Future draft — not yet posted'}
                              >
                                <Clock className="h-3 w-3" />
                                <span>{isAr ? 'مسودة' : 'Draft'}</span>
                              </span>
                            ) : tx.status === 'pending_receiver_approval' ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200"
                                title={isAr ? 'بانتظار تأكيد استلام الخزينة المستلمة' : 'Awaiting receiving vault confirmation'}
                              >
                                <Clock className="h-3 w-3" />
                                <span>{isAr ? 'بانتظار الاستلام' : 'Pending Receipt'}</span>
                              </span>
                            ) : tx.status === 'pending_approval' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                <Clock className="h-3 w-3" />
                                <span>{isAr ? 'بانتظار الاعتماد' : 'Pending Approval'}</span>
                              </span>
                            ) : tx.status === 'rejected' ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200"
                                title={isAr ? 'تم رفض الاستلام وإعادة النقدية للخزينة المصدر' : 'Transfer rejected and returned to source vault'}
                              >
                                <X className="h-3 w-3" />
                                <span>{isAr ? 'مرفوض' : 'Rejected'}</span>
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-slate-400 line-through">
                                {isAr ? 'ملغي' : 'Void'}
                              </span>
                            )}
                          </td>

                          {/* Actions: Quick Approve Button + 3 Vertical Dots Popover Menu */}
                          <td className="py-3 px-3 text-center">
                            {(() => {
                              const authCheck = canAuthorizeCashVoucher({ voucher: tx, safe: activeSafe, currentUser, treasuryConfig });
                              return (
                                <div className="flex items-center justify-center gap-1">
                                  {/* Quick 1-Click Approve Button if Pending Approval & User Authorized */}
                                  {tx.status === 'pending_approval' && authCheck.canAuthorize && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setApprovalModal({ isOpen: true, voucher: tx, initialMode: 'approve' });
                                      }}
                                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-black text-[11px] shadow-xs transition inline-flex items-center gap-1 cursor-pointer"
                                      title={isAr ? 'اعتماد وصرف السند' : 'Approve Voucher'}
                                    >
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>{isAr ? 'اعتماد' : 'Approve'}</span>
                                    </button>
                                  )}

                                  {/* Quick Row Comment Button */}
                                  <RowCommentButton
                                    docId={tx.id}
                                    docNumber={tx.voucherNumber || tx.id}
                                    tab="cash_safes"
                                    module="finance"
                                    subTab={selectedSafeId || 'safes'}
                                  />

                                  <div className="relative inline-block actions-menu-container">
                                    {/* 3-Dots Trigger Button */}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveActionsMenuTxId((prev) => (prev === tx.id ? null : tx.id));
                                      }}
                                      className={`p-1.5 rounded-xl border transition cursor-pointer ${
                                        activeActionsMenuTxId === tx.id
                                          ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                                          : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border-transparent hover:border-slate-200'
                                      }`}
                                      title={isAr ? 'خيارات السند' : 'Voucher Actions'}
                                    >
                                      <MoreVertical className="h-4 w-4" />
                                    </button>

                                    {/* Dropdown Menu Popover */}
                                    {activeActionsMenuTxId === tx.id && (
                                      <div
                                        className={`absolute z-40 top-full mt-1.5 ${
                                          isAr ? 'left-0' : 'right-0'
                                        } w-48 bg-white border border-slate-200 rounded-2xl shadow-2xl py-1.5 text-xs text-slate-700 animate-fadeIn`}
                                      >
                                        {/* Quick Approval / Rejection if pending approval */}
                                        {tx.status === 'pending_approval' && authCheck.canAuthorize && (
                                          <div className="pb-1 mb-1 border-b border-slate-100">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setActiveActionsMenuTxId(null);
                                                setApprovalModal({ isOpen: true, voucher: tx, initialMode: 'approve' });
                                              }}
                                              className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-emerald-50 transition cursor-pointer font-bold text-emerald-800"
                                            >
                                              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                              <span>{isAr ? 'اعتماد السند' : 'Approve'}</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setActiveActionsMenuTxId(null);
                                                setApprovalModal({ isOpen: true, voucher: tx, initialMode: 'reject' });
                                              }}
                                              className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-rose-50 transition cursor-pointer font-bold text-rose-700"
                                            >
                                              <X className="h-4 w-4 text-rose-600" />
                                              <span>{isAr ? 'رفض السند' : 'Reject'}</span>
                                            </button>
                                          </div>
                                        )}
                                  {/* Quick Receipt Confirmation if pending receiver approval */}
                                  {tx.status === 'pending_receiver_approval' && tx.targetSafeId === activeSafe.id && canConfirmTransfer && (
                                    <div className="pb-1 mb-1 border-b border-slate-100">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveActionsMenuTxId(null);
                                          setTransferHandshakeModal({
                                            isOpen: true,
                                            transfer: tx,
                                            mode: 'confirm',
                                            rejectReason: '',
                                            isSubmitting: false
                                          });
                                        }}
                                        className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-emerald-50 transition cursor-pointer font-bold text-emerald-800"
                                      >
                                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                        <span>{isAr ? 'تأكيد الاستلام' : 'Confirm Receipt'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveActionsMenuTxId(null);
                                          setTransferHandshakeModal({
                                            isOpen: true,
                                            transfer: tx,
                                            mode: 'reject',
                                            rejectReason: '',
                                            isSubmitting: false
                                          });
                                        }}
                                        className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-rose-50 transition cursor-pointer font-bold text-rose-700"
                                      >
                                        <X className="h-4 w-4 text-rose-600" />
                                        <span>{isAr ? 'رفض التحويل' : 'Reject Transfer'}</span>
                                      </button>
                                    </div>
                                  )}

                                  {/* 0. Align Banknotes & Finalize (Draft / Pending Banknotes) */}
                                  {(tx.status === 'draft' || tx.status === 'draft_pending_banknotes') && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveActionsMenuTxId(null);
                                        openAlignDraftModal(tx);
                                      }}
                                      className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-purple-50 transition cursor-pointer font-extrabold text-purple-700 border-b border-slate-100"
                                    >
                                      <Coins className="h-4 w-4 text-purple-600" />
                                      <span>{isAr ? 'مطابقة الفئات' : 'Align Notes'}</span>
                                    </button>
                                  )}

                                  {/* 1. Print Voucher Slip */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveActionsMenuTxId(null);
                                      setSelectedVoucherForPrint(tx);
                                    }}
                                    className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-slate-50 transition cursor-pointer font-bold text-slate-700"
                                  >
                                    <Printer className="h-4 w-4 text-slate-500" />
                                    <span>{isAr ? 'طباعة سند' : 'Print Slip'}</span>
                                  </button>

                                  {/* 2. Audit Trail Log */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveActionsMenuTxId(null);
                                      setSelectedVoucherForAudit(tx);
                                    }}
                                    className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-indigo-50 transition cursor-pointer font-bold text-indigo-700"
                                  >
                                    <ShieldCheck className="h-4 w-4 text-indigo-600" />
                                    <span>{isAr ? 'سجل الرقابة' : 'Audit Log'}</span>
                                  </button>

                                  {/* 3. Edit Voucher (Role-governed) */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveActionsMenuTxId(null);
                                      setSelectedVoucherForEdit(tx);
                                    }}
                                    className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-amber-50 transition cursor-pointer font-bold text-amber-700"
                                  >
                                    <Edit className="h-4 w-4 text-amber-600" />
                                    <span>{isAr ? 'تعديل السند' : 'Edit Voucher'}</span>
                                  </button>

                                  {/* 4. Reversal Trigger (Posted or Draft, General Admin) */}
                                  {['posted', 'draft', 'draft_pending_banknotes'].includes(tx.status) && (currentUser.isGeneralAdmin || currentUser.role === 'general_admin') && (
                                    <div className="pt-1 mt-1 border-t border-slate-100">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveActionsMenuTxId(null);
                                          setReversalDialog({ isOpen: true, voucher: tx, reason: '' });
                                        }}
                                        className="w-full px-3 py-2 text-start flex items-center gap-2 hover:bg-rose-50 transition cursor-pointer font-bold text-rose-600"
                                      >
                                        <RotateCcw className="h-4 w-4 text-rose-500" />
                                        <span>
                                          {tx.status === 'draft'
                                            ? (isAr ? 'إلغاء المسودة' : 'Cancel Draft')
                                            : (isAr ? 'عكس السند' : 'Void & Reverse')}
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}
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

      {/* VIEW 2: Custodies & Advances Hub */}
      {activeMainTab === 'custodies' && (
        <CustodiesAdvancesMaster
          custodyRecords={custodyRecords}
          workersList={workersList}
          allSafes={safesList}
          onOpenCashVoucher={(type) => setVoucherModal({ isOpen: true, initialType: type })}
          currentUser={currentUser}
        />
      )}
        </div>
      </div>

      {/* MODALS */}
      {/* 1. Cash Voucher Creator */}
      {voucherModal.isOpen && (
        <CashVoucherModal
          safe={activeSafe}
          allSafes={safesList}
          suppliersList={suppliersList}
          workersList={workersList}
          clientsList={clientsList}
          accountingLinks={accountingLinks}
          accountsMaster={chartAccounts}
          currentUser={currentUser}
          isOpen={voucherModal.isOpen}
          initialType={voucherModal.initialType}
          limitUsage={virtualLimitUsage}
          onClose={() => setVoucherModal({ isOpen: false, initialType: 'disbursement' })}
          onSuccess={(createdVoucher, opts) => {
            if (opts?.openPrint && createdVoucher) {
              setSelectedVoucherForPrint(createdVoucher);
            }
          }}
        />
      )}

      {/* 2. Independent Inter-Safe & Safe-to-Bank Transfer Modal */}
      {isTransferModalOpen && (
        <InterSafeTransferModal
          sourceSafe={activeSafe}
          allSafes={safesList}
          corporateBanks={corporateBanks}
          limitUsage={virtualLimitUsage}
          currentUser={currentUser}
          isOpen={isTransferModalOpen}
          onClose={() => setIsTransferModalOpen(false)}
          onSuccess={() => {}}
        />
      )}

      {/* 3. Change Exchange Modal */}
      {isChangeModalOpen && (
        <CashChangeModal
          safe={activeSafe}
          currentUser={currentUser}
          isOpen={isChangeModalOpen}
          onClose={() => setIsChangeModalOpen(false)}
          onSuccess={() => {}}
        />
      )}

      {/* 4. Physical Count & Discrepancy Modal */}
      {isAuditModalOpen && (
        <CashCountAuditModal
          safe={activeSafe}
          currentUser={currentUser}
          isOpen={isAuditModalOpen}
          onClose={() => setIsAuditModalOpen(false)}
          onSuccess={() => {}}
        />
      )}

      {/* 5. A4 Printable Slip View */}
      {selectedVoucherForPrint && (
        <CashVoucherPrintSlip
          voucher={selectedVoucherForPrint}
          safe={safesList.find((s) => s.id === (selectedVoucherForPrint.type === 'safe_transfer' && selectedVoucherForPrint.targetSafeId === activeSafe?.id ? activeSafe?.id : selectedVoucherForPrint.safeId)) || activeSafe}
          activeSafeId={activeSafe?.id}
          currentUser={currentUser}
          onClose={() => {
            setSelectedVoucherForPrint(null);
            syncTabHashParams(['cash_safes', 'cash_safes_hub'], 'finance', (params) => {
              params.delete('printVoucher');
            });
          }}
        />
      )}

      {/* 6. Dynamic Safe Settings Modal */}
      {isSettingsModalOpen && (
        <DynamicSafeSettingsModal
          allSafes={safesList}
          usersList={usersList}
          corporateBanks={corporateBanks}
          currentUser={currentUser}
          isOpen={isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          onSuccess={() => {}}
        />
      )}

      {/* 7. Comprehensive Audit Log Modal */}
      {selectedVoucherForAudit && (
        <VoucherAuditLogModal
          voucher={selectedVoucherForAudit}
          safe={safesList.find((s) => s.id === (selectedVoucherForAudit.type === 'safe_transfer' && selectedVoucherForAudit.targetSafeId === activeSafe?.id ? activeSafe?.id : selectedVoucherForAudit.safeId)) || activeSafe}
          activeSafeId={activeSafe?.id}
          isOpen={Boolean(selectedVoucherForAudit)}
          onClose={() => setSelectedVoucherForAudit(null)}
          onViewAttachment={(att) => setSelectedAttachmentForView(att)}
        />
      )}

      {/* 8. Role-Governed Edit Voucher Modal */}
      {selectedVoucherForEdit && (
        <EditCashVoucherModal
          voucher={selectedVoucherForEdit}
          currentUser={currentUser}
          accountsMaster={chartAccounts}
          accountingLinks={accountingLinks}
          suppliersList={suppliersList}
          workersList={workersList}
          clientsList={clientsList}
          allSafes={safesList}
          isOpen={Boolean(selectedVoucherForEdit)}
          onClose={() => setSelectedVoucherForEdit(null)}
          onSuccess={() => {}}
        />
      )}

      {/* 9. Attachment Fullscreen Viewer Modal */}
      {selectedAttachmentForView && (
        <AttachmentViewerModal
          attachment={selectedAttachmentForView}
          recordAttachments={selectedAttachmentRecordList}
          isOpen={Boolean(selectedAttachmentForView)}
          onClose={() => {
            setSelectedAttachmentForView(null);
            setSelectedAttachmentRecordList([]);
          }}
        />
      )}

      {/* 9.5. Inter-Safe Transfer Two-Party Custody Confirmation / Rejection Modal */}
      {transferHandshakeModal.isOpen && transferHandshakeModal.transfer && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            <div className={`px-6 py-4 text-white flex items-center justify-between shrink-0 ${
              transferHandshakeModal.mode === 'confirm'
                ? 'bg-gradient-to-r from-emerald-600 via-teal-700 to-slate-900'
                : 'bg-gradient-to-r from-rose-600 via-rose-700 to-slate-900'
            }`}>
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/10 rounded-xl">
                  {transferHandshakeModal.mode === 'confirm' ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-200" />
                  ) : (
                    <X className="h-5 w-5 text-rose-200" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-extrabold">
                    {transferHandshakeModal.mode === 'confirm'
                      ? (isAr ? 'تأكيد الاستلام' : 'Confirm Receipt')
                      : (isAr ? 'رفض التحويل' : 'Reject Transfer')}
                  </h3>
                  <div className="mt-0.5">
                    <CopyableCode
                      code={transferHandshakeModal.transfer.id}
                      className="text-white/85 hover:text-white [&_button]:text-white/70 [&_button:hover]:text-white [&_button:hover]:bg-white/15"
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferHandshakeModal({ isOpen: false, transfer: null, mode: 'confirm', rejectReason: '', isSubmitting: false })}
                className="text-white/80 hover:text-white p-1.5 hover:bg-white/10 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Transfer Summary */}
              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">{isAr ? 'المصدر:' : 'Source:'}</span>
                  <span className="font-bold text-slate-800">
                    {transferHandshakeModal.transfer.sourceSafeNameAr || transferHandshakeModal.transfer.sourceSafeId}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">{isAr ? 'المستلمة:' : 'Target:'}</span>
                  <span className="font-bold text-slate-800">
                    {activeSafe.nameAr || activeSafe.id}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200">
                  <span className="text-slate-500 font-bold">{isAr ? 'المبلغ:' : 'Amount:'}</span>
                  <span className="text-base font-black font-mono text-emerald-700">
                    {Number(transferHandshakeModal.transfer.amount).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
              </div>

              {/* Denominations Verification Breakdown OR Receiver Banknote Entry (Virtual -> Physical) */}
              {transferHandshakeModal.mode === 'confirm' && transferHandshakeModal.transfer.needsReceiverBanknotes && !activeSafeIsVirtual ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h5 className="text-xs font-extrabold text-slate-800">
                      {isAr ? 'أدخل تفقيط الفئات الورقية المستلمة فعلياً:' : 'Enter received banknote breakdown:'}
                    </h5>
                    <span className="text-[11px] font-mono font-bold text-indigo-700">
                      {calculateBanknoteTotal(transferHandshakeModal.receiverDenominations || {}).toLocaleString()} / {Number(transferHandshakeModal.transfer.amount || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {EGP_DENOMINATIONS.map((denom) => {
                      const cnt = Number(transferHandshakeModal.receiverDenominations?.[denom]) || 0;
                      return (
                        <div key={denom} className="p-2 rounded-xl border border-slate-200 bg-slate-50">
                          <div className="text-[11px] font-bold text-slate-700 mb-1 text-center">{denom} {isAr ? 'ج' : 'EGP'}</div>
                          <input
                            type="number"
                            min="0"
                            placeholder="0"
                            value={cnt || ''}
                            onChange={(e) => {
                              const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                              setTransferHandshakeModal((prev) => ({
                                ...prev,
                                receiverDenominations: { ...(prev.receiverDenominations || {}), [denom]: val },
                              }));
                            }}
                            className="w-full px-2 py-1 text-center font-mono font-bold text-xs bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                !activeSafeIsVirtual &&
                transferHandshakeModal.transfer.denominations &&
                Object.keys(transferHandshakeModal.transfer.denominations).some((k) => Number(transferHandshakeModal.transfer.denominations[k]) !== 0) && (
                <div className="space-y-2">
                  <h5
                    className="text-xs font-extrabold text-slate-700"
                    title={isAr ? 'تفقيط الفئات الورقية المطلوب مطابقتها فعلياً' : 'Banknotes to physically verify'}
                  >
                    {isAr ? 'الفئات الورقية:' : 'Banknotes:'}
                  </h5>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {Object.entries(transferHandshakeModal.transfer.denominations)
                      .filter(([_, count]) => Number(count) !== 0)
                      .map(([denom, count]) => {
                        const numCount = Number(count) || 0;
                        const isNegative = numCount < 0;
                        return (
                          <div
                            key={denom}
                            className={`flex items-center justify-between p-2 rounded-xl border font-mono ${
                              isNegative ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-slate-100/70 border-slate-200'
                            }`}
                          >
                            <span className="font-bold">{denom} {isAr ? 'ج' : 'EGP'}</span>
                            <span className={`font-extrabold ${isNegative ? 'text-amber-800' : 'text-slate-600'}`}>
                              {numCount} ورقات ({(Number(denom) * numCount).toLocaleString()} ج){isNegative ? (isAr ? ' (فكة)' : ' (chg)') : ''}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                </div>
                )
              )}

              {/* Rejection reason if in reject mode */}
              {transferHandshakeModal.mode === 'reject' && (
                <div className="space-y-1.5">
                  <label
                    className="text-xs font-extrabold text-slate-700"
                    title={isAr ? 'سبب الرفض إلزامي لتوثيق إرجاع التحويل' : 'Rejection reason is required for return audit'}
                  >
                    {isAr ? 'سبب الرفض:' : 'Rejection Reason:'}
                  </label>
                  <textarea
                    rows={3}
                    value={transferHandshakeModal.rejectReason}
                    onChange={(e) => setTransferHandshakeModal((prev) => ({ ...prev, rejectReason: e.target.value }))}
                    placeholder={isAr ? 'مثال: نقص في فئة معينة، عدم وصول المندوب، إلخ...' : 'e.g., Shortage in notes, delivery did not arrive...'}
                    className="w-full p-3 rounded-xl border border-rose-300 focus:ring-2 focus:ring-rose-500 focus:outline-hidden text-xs"
                  />
                </div>
              )}

              <p
                className="text-xs text-slate-600 font-medium"
                title={transferHandshakeModal.mode === 'confirm'
                  ? (isAr
                      ? 'بالضغط على تأكيد الاستلام، سيتم إيداع المبلغ والفئات فوراً في رصيد هذه الخزينة واعتماد السند وإغلاق المهمة المطلوبة.'
                      : 'By confirming, funds and banknotes will be credited to this vault immediately and the required action completed.')
                  : (isAr
                      ? 'بالضغط على رفض، سيتم إعادة المبلغ والفئات فوراً إلى رصيد الخزينة المصدر وتسجيل سبب الرفض.'
                      : 'By rejecting, funds and banknotes will be refunded back to the source vault immediately.')}
              >
                {transferHandshakeModal.mode === 'confirm'
                  ? (isAr ? 'تُودع الفئات فوراً' : 'Credited immediately')
                  : (isAr ? 'تُرد للخزينة المصدر' : 'Refunded to source')}
              </p>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 p-4 bg-slate-50 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setTransferHandshakeModal({ isOpen: false, transfer: null, mode: 'confirm', rejectReason: '', isSubmitting: false })}
                className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-bold transition text-xs cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              {transferHandshakeModal.mode === 'confirm' ? (
                <button
                  type="button"
                  disabled={transferHandshakeModal.isSubmitting}
                  onClick={handleExecuteConfirmTransfer}
                  className="px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-extrabold text-xs shadow-md transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{transferHandshakeModal.isSubmitting ? (isAr ? 'جاري التأكيد...' : 'Confirming...') : (isAr ? 'تأكيد الاستلام' : 'Confirm Receipt')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={transferHandshakeModal.isSubmitting}
                  onClick={handleExecuteRejectTransfer}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-extrabold text-xs shadow-md transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <X className="h-4 w-4" />
                  <span>{transferHandshakeModal.isSubmitting ? (isAr ? 'جاري الرفض...' : 'Rejecting...') : (isAr ? 'تأكيد الرفض' : 'Confirm Rejection')}</span>
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 11. Align Banknotes & Finalize Cash Draft Modal */}
      {alignDraftModal.isOpen && alignDraftModal.voucher && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            <div className="bg-slate-900 px-6 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <Coins className="h-5 w-5 text-purple-300" />
                <div>
                  <h3
                    className="text-sm font-extrabold"
                    title={isAr ? 'مطابقة الفئات الورقية والترحيل النهائي للسند' : 'Align banknote denominations & finalize voucher'}
                  >
                    {isAr ? 'مطابقة الفئات' : 'Align Banknotes'}
                  </h3>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-300 font-mono mt-0.5">
                    <CopyableCode
                      code={alignDraftModal.voucher.id}
                      className="text-slate-300 hover:text-white [&_button]:text-slate-300 [&_button:hover]:text-white [&_button:hover]:bg-white/15"
                    />
                    <span>•</span>
                    <span>{Number(alignDraftModal.voucher.amount || 0).toLocaleString()} {alignDraftModal.voucher.currency || 'EGP'}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAlignDraftModal({ isOpen: false, voucher: null, denominations: {}, errorMsg: '', isSubmitting: false })}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
              <div
                className={`p-3 rounded-xl border ${
                  alignDraftModal.voucher.status === 'draft_pending_banknotes'
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                    : 'bg-purple-50 border-purple-200 text-purple-950'
                }`}
                title={alignDraftModal.voucher.status === 'draft_pending_banknotes'
                  ? (isAr
                      ? 'هذا السند مُرحّل محاسبياً ومخصوم من الرصيد الرقمي للخزينة بالفعل — سيتم خصم الفئات الورقية أدناه فقط واعتماد السند (Posted).'
                      : 'Already GL-posted and deducted from numeric safe balance — confirming below will deduct the physical banknotes only and mark it Posted.')
                  : (isAr
                      ? 'هذا السند مسودة مستقبلية — تأكيده سيخصم الرصيد والفئات الورقية ويرحّل القيد المحاسبي فوراً (Posted).'
                      : 'This is a future draft — confirming below will post GL, deduct safe balance, and deduct the exact banknotes into Posted status.')}
              >
                <p className="font-bold">
                  {alignDraftModal.voucher.status === 'draft_pending_banknotes'
                    ? (isAr ? 'خصم الفئات فقط' : 'Deduct Notes Only')
                    : (isAr ? 'ترحيل وخصم نهائي' : 'Post & Deduct')}
                </p>
              </div>

              {alignDraftModal.errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 font-bold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  <span>{alignDraftModal.errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-between">
                <span
                  className="font-bold text-slate-700"
                  title={isAr ? 'أدخل تفقيط الفئات الورقية المنصرفة' : 'Enter paid banknote denominations'}
                >
                  {isAr ? 'الفئات الورقية:' : 'Banknotes:'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    let rem = Number(alignDraftModal.voucher.amount) || 0;
                    const optimal = {};
                    EGP_DENOMINATIONS.forEach((d) => { optimal[d] = 0; });
                    for (const d of EGP_DENOMINATIONS) {
                      if (rem < d) continue;
                      const avail = Number(currentSafeDenoms[d]) || 0;
                      const take = Math.min(Math.floor(rem / d), avail);
                      if (take > 0) {
                        optimal[d] = take;
                        rem = Math.round((rem - take * d) * 100) / 100;
                      }
                    }
                    setAlignDraftModal((p) => ({ ...p, denominations: optimal, errorMsg: '' }));
                  }}
                  className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
                  title={isAr ? 'تعبئة تلقائية من الفئات المتاحة بالخزينة' : 'Auto-fill from available vault denominations'}
                >
                  {isAr ? 'تعبئة تلقائية' : 'Auto-fill'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {EGP_DENOMINATIONS.map((denom) => {
                  const avail = Number(currentSafeDenoms[denom]) || 0;
                  const count = Number(alignDraftModal.denominations?.[denom]) || 0;
                  const overAvail = count > avail;
                  return (
                    <div
                      key={denom}
                      className={`p-2 rounded-xl border ${
                        overAvail ? 'border-rose-400 bg-rose-50/50' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <strong className="text-slate-900">{denom} {isAr ? 'ج' : 'EGP'}</strong>
                        <span className="text-slate-400 font-mono">({avail})</span>
                      </div>
                      <input
                        type="number"
                        placeholder="0"
                        min="0"
                        value={count}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                          setAlignDraftModal((p) => ({
                            ...p,
                            denominations: { ...p.denominations, [denom]: val },
                            errorMsg: '',
                          }));
                        }}
                        className="w-full px-2 py-1 border border-slate-300 rounded-lg font-mono font-bold text-center bg-white"
                      />
                    </div>
                  );
                })}
              </div>

              {(() => {
                const counted = calculateBanknoteTotal(alignDraftModal.denominations || {});
                const expected = Math.abs(Number(alignDraftModal.voucher.amount) || 0);
                const diff = Math.round((expected - counted) * 100) / 100;
                return (
                  <div className={`p-3 rounded-xl border flex items-center justify-between font-bold ${
                    Math.abs(diff) < 0.005 ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}>
                    <span>{isAr ? 'الإجمالي المختار:' : 'Selected Total:'}</span>
                    <span className="font-mono">
                      {counted.toLocaleString()} / {expected.toLocaleString()} {alignDraftModal.voucher.currency || 'EGP'}
                    </span>
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center justify-end gap-2 p-4 bg-slate-50 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setAlignDraftModal({ isOpen: false, voucher: null, denominations: {}, errorMsg: '', isSubmitting: false })}
                className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl font-bold text-xs cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={alignDraftModal.isSubmitting}
                onClick={handleConfirmAlignDraft}
                className="px-5 py-2.5 bg-purple-700 hover:bg-purple-800 text-white rounded-xl font-extrabold text-xs shadow-md transition cursor-pointer disabled:opacity-50"
                title={isAr ? 'اعتماد الفئات وتحويل السند إلى نهائي (Posted)' : 'Confirm banknotes and finalize voucher into Posted status'}
              >
                {alignDraftModal.isSubmitting
                  ? (isAr ? 'جاري الترحيل...' : 'Finalizing...')
                  : (isAr ? 'اعتماد وترحيل' : 'Confirm & Finalize')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 10. Voucher Reversal Confirmation Modal */}
      {reversalDialog.isOpen && reversalDialog.voucher && createPortal(
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className={`bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden my-auto ${isAr ? 'text-right' : 'text-left'}`}>
            <div className="bg-rose-600 px-6 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <RotateCcw className="h-5 w-5" />
                <div>
                  <h3
                    className="text-sm font-extrabold"
                    title={isAr ? 'تأكيد إلغاء وعكس السند المالي' : 'Confirm voucher reversal & void'}
                  >
                    {isAr ? 'عكس السند' : 'Reverse Voucher'}
                  </h3>
                  <CopyableCode
                    code={reversalDialog.voucher.id}
                    className="text-rose-100 hover:text-white [&_button]:text-rose-100 [&_button:hover]:text-white [&_button:hover]:bg-white/15 mt-0.5"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReversalDialog({ isOpen: false, voucher: null, reason: '' })}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
              <p className="text-slate-700 leading-relaxed">
                {isAr ? (
                  <>
                    تأكيد إلغاء السند <CopyableCode code={reversalDialog.voucher.id} className="text-rose-700 font-bold" /> بمبلغ{' '}
                    <strong className="font-mono font-bold">{reversalDialog.voucher.amount.toLocaleString()} {reversalDialog.voucher.currency || 'EGP'}</strong>؟
                  </>
                ) : (
                  <>
                    Void voucher <CopyableCode code={reversalDialog.voucher.id} className="text-rose-700 font-bold" /> for{' '}
                    <strong className="font-mono font-bold">{reversalDialog.voucher.amount.toLocaleString()} {reversalDialog.voucher.currency || 'EGP'}</strong>?
                  </>
                )}
              </p>
              <div
                className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-[11px] font-medium"
                title={isAr
                  ? 'سيقوم النظام تلقائياً بعكس الأثر المالي وإعادة/خصم الفئات الورقية من الخزينة لتصحيح الرصيد الدفتري.'
                  : 'The system will automatically post an inverse financial transaction and restore/deduct physical banknotes to re-align the ledger balance.'}
              >
                {isAr
                  ? 'سيتم عكس الأثر المالي والفئات تلقائياً.'
                  : 'Auto-posts inverse entry and adjusts banknotes.'}
              </div>

              <div>
                <label
                  className="block font-bold text-slate-700 mb-1"
                  title={isAr ? 'سبب الإلغاء والعكس (إلزامي للرقابة)' : 'Reversal reason (mandatory for audit)'}
                >
                  {isAr ? 'سبب الإلغاء:' : 'Reversal Reason:'}
                </label>
                <input
                  type="text"
                  required
                  value={reversalDialog.reason}
                  onChange={(e) => setReversalDialog((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder={isAr ? 'خطأ في الفئات / إلغاء طلب' : 'Note error / Cancelled order'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-1 focus:ring-rose-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 p-4 bg-slate-50 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setReversalDialog({ isOpen: false, voucher: null, reason: '' })}
                className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                {isAr ? 'تراجع' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isReversing}
                onClick={handleConfirmReversal}
                className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl shadow-md cursor-pointer disabled:opacity-50"
                title={isAr ? 'تأكيد إلغاء السند وعكس الرصيد والفئات' : 'Confirm reversal and adjust safe balance and banknotes'}
              >
                {isReversing
                  ? (isAr ? 'جاري العكس...' : 'Reversing...')
                  : (isAr ? 'تأكيد العكس' : 'Confirm Reversal')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 11. Cash Voucher Approval / Rejection Modal */}
      {approvalModal.isOpen && approvalModal.voucher && (
        <CashVoucherApprovalModal
          isOpen={approvalModal.isOpen}
          voucher={approvalModal.voucher}
          safe={safesList.find((s) => s.id === approvalModal.voucher.safeId) || activeSafe}
          currentUser={currentUser}
          treasuryConfig={treasuryConfig}
          initialMode={approvalModal.initialMode || 'approve'}
          onClose={() => setApprovalModal({ isOpen: false, voucher: null, initialMode: 'approve' })}
          onSuccess={() => {}}
        />
      )}

      {/* Floating Viewport-Safe Attachment Hover Popover (outside table overflow-x-auto) */}
      {hoveredAttachmentInfo && (
        <div
          style={getTooltipStyle(hoveredAttachmentInfo.rect)}
          className="fixed z-[9999] flex flex-col items-center p-2.5 bg-slate-900/95 backdrop-blur-md text-white rounded-xl shadow-2xl border border-slate-700 pointer-events-none text-[10px] space-y-1.5 transition-opacity duration-150 animate-fadeIn"
        >
          {hoveredAttachmentInfo.isImg && hoveredAttachmentInfo.url && (
            <div className="w-20 h-20 rounded-lg overflow-hidden border border-slate-700 bg-slate-950 flex items-center justify-center">
              <img
                src={hoveredAttachmentInfo.url}
                alt={hoveredAttachmentInfo.name}
                className="w-full h-full object-cover"
              />
            </div>
          )}
          {hoveredAttachmentInfo.isPdf && (
            <div className="w-14 h-14 rounded-lg bg-rose-950/60 border border-rose-700/60 flex items-center justify-center text-rose-300">
              <FileText className="h-7 w-7" />
            </div>
          )}
          {!hoveredAttachmentInfo.isImg && !hoveredAttachmentInfo.isPdf && (
            <div className="w-14 h-14 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300">
              <Paperclip className="h-6 w-6" />
            </div>
          )}
          <div className="font-bold truncate max-w-full text-center px-1" title={hoveredAttachmentInfo.name}>
            {hoveredAttachmentInfo.name}
          </div>
          <span className="text-[10px] text-slate-400 font-medium">
            {isAr ? 'اضغط للمعاينة' : 'Click to preview'}
          </span>
        </div>
      )}
    </div>
  );
}
